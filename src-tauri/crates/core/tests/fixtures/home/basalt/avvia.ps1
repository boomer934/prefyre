# Avvia il server Basalt (Aurora-32B NVFP4) e apre il pannello nel browser.
# Uso:  doppio clic su "Avvia Basalt.bat"
#   oppure: powershell -ExecutionPolicy Bypass -File __ROOT__\basalt\avvia.ps1 [-Si] [-NoBrowser] [opzioni di basalt]
#   -Si         non fa domande (ferma un server già attivo, ignora la RAM bassa)
#   -NoBrowser  non apre il pannello
#   -Config     file di config nella cartella di Basalt (predefinito basalt_config.json;
#               basalt_config_veloce.json = kv q4_0, 128K, MTP, impostazioni alternative)
#   il resto passa a basalt, per esempio: --temperature 0.7 --reasoning-effort low
param(
    [switch]$Si,
    [switch]$NoBrowser,
    [string]$Config = "basalt_config.json",
    [Parameter(ValueFromRemainingArguments = $true)] $Resto
)

$ErrorActionPreference = "Stop"
$root   = $PSScriptRoot
$config = Join-Path $root $Config
$exe    = Join-Path $root "app\bin\basalt.exe"
$cuda   = Join-Path $root ".venv\Lib\site-packages\nvidia\cu13\bin\x86_64"
$minRamGB = 6   # sotto questa soglia di RAM libera il caricamento di solito fallisce

function Ask-Yes($domanda) {
    if ($Si) { return $true }
    $r = Read-Host "$domanda (s/n)"
    return $r -match '^(s|si|y|yes)$'
}

# 1. File necessari
foreach ($f in @($exe, $config, (Join-Path $cuda "cudart64_13.dll"))) {
    if (-not (Test-Path $f)) { Write-Host "Manca $f" -ForegroundColor Red; exit 1 }
}
try { $cfg = Get-Content $config -Raw | ConvertFrom-Json }
catch { Write-Host "basalt_config.json non e' un JSON valido: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
$port = 8080
if ($cfg.server -and $cfg.server.port) { $port = [int]$cfg.server.port }
$modello = Join-Path $root $cfg.models[0].model
if (-not (Test-Path $modello)) { Write-Host "Manca il modello $modello" -ForegroundColor Red; exit 1 }

# 2. Porta gia' occupata
$occupata = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($occupata) {
    Write-Host "La porta $port e' gia' in uso (forse Basalt e' gia' acceso)." -ForegroundColor Yellow
    if (Ask-Yes "Fermo il server attuale e riavvio?") {
        & (Join-Path $root "ferma.ps1") -Porta $port
    } else { exit 0 }
}

# 3. RAM libera
$os = Get-CimInstance Win32_OperatingSystem
$liberaGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
Write-Host "RAM libera: $liberaGB GB"
if ($liberaGB -lt $minRamGB) {
    Write-Host "Poca RAM libera (servono circa $minRamGB GB). I programmi che ne usano di piu':" -ForegroundColor Yellow
    Get-Process | Group-Object ProcessName |
        ForEach-Object { [pscustomobject]@{ Programma = $_.Name; GB = [math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum) / 1GB, 2) } } |
        Sort-Object GB -Descending | Select-Object -First 6 | Format-Table -AutoSize | Out-Host
    if (-not (Ask-Yes "Chiudi qualcosa e poi premi s per continuare, n per annullare")) { exit 0 }
}

# 4. Ambiente
$env:PATH = "$cuda;$root\.venv\Scripts;$env:PATH"
$env:VIRTUAL_ENV = "$root\.venv"
$env:HF_HUB_DISABLE_TELEMETRY = "1"
Set-Location $root
try { $Host.UI.RawUI.WindowTitle = "Basalt - porta $port (Ctrl+C per fermare)" } catch {}

# 5. Apre il pannello quando il server risponde
if (-not $NoBrowser) {
    Start-Job -ArgumentList $port -ScriptBlock {
        param($p)
        for ($i = 0; $i -lt 120; $i++) {
            try { Invoke-WebRequest "http://127.0.0.1:$p/health" -UseBasicParsing -TimeoutSec 2 | Out-Null; Start-Process "http://127.0.0.1:$p/"; return } catch { Start-Sleep 2 }
        }
    } | Out-Null
}

Write-Host "Avvio Basalt su http://127.0.0.1:$port  (API: http://127.0.0.1:$port/v1)" -ForegroundColor Green
Write-Host "Per fermarlo: Ctrl+C in questa finestra, oppure 'Ferma Basalt.bat'."
& $exe serve --config $config @Resto
$codice = $LASTEXITCODE
Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue
if ($codice -ne 0) { Write-Host "Basalt si e' chiuso con codice $codice." -ForegroundColor Red }
exit $codice
