# Basalt Max 0.8.0 - copia indipendente. Ctrl+C per fermare.
param(
    [switch]$Si, [switch]$CheckOnly,
    [switch]$NoBrowser,
    [string]$Config = "basalt_config_max_0.8.0.json",
    [Parameter(ValueFromRemainingArguments = $true)] $Resto
)

$ErrorActionPreference = "Stop"
$root   = $PSScriptRoot
$config = Join-Path $root $Config
$exe    = Join-Path $root "app-0.8.0\bin\basalt.exe"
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
catch { Write-Host "basalt_config_max_0.8.0.json non e' un JSON valido: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
$port = 8080
if ($cfg.server -and $cfg.server.port) { $port = [int]$cfg.server.port }
$modello = Join-Path $root $cfg.models[0].model
if (-not (Test-Path $modello)) { Write-Host "Manca il modello $modello" -ForegroundColor Red; exit 1 }

$python = Join-Path $root '.venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $python -PathType Leaf)) { throw "Manca $python" }
$serverArgs = @('serve','--python',$python,'--config',$config,'--host','127.0.0.1')
if ($CheckOnly) {
    $env:PYTHONDONTWRITEBYTECODE = '1'
    Write-Output "$exe $($serverArgs -join ' ')"
    & $exe config check $config --json --python $python
    exit $LASTEXITCODE
}

# Non fermare un server in uso; anche l'altro profilo usa la 8080.
$occupata = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $port }
if ($occupata) {
    Write-Host "Porta $port gia' in uso. Chiudi il server precedente prima di riaprire Max." -ForegroundColor Yellow
    [void](Read-Host 'Premi Invio per chiudere')
    exit 1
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
try { $Host.UI.RawUI.WindowTitle = "Basalt Max 0.8.0 - porta $port (Ctrl+C per fermare)" } catch {}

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
& $exe @serverArgs @Resto
$codice = $LASTEXITCODE
Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue
if ($codice -ne 0) { Write-Host "Basalt si e' chiuso con codice $codice." -ForegroundColor Red }
exit $codice
