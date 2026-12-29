# Windows PowerShell 5.1. Profilo indipendente: non arresta altri server.
[CmdletBinding()]
# -Esatto: stesso motore e modello, senza la scorciatoia sugli esperti (per confronto).
param([switch]$Esatto, [switch]$CheckOnly, [switch]$PauseOnError)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$port = 8080
$lock = $null
$held = $false
$code = 1

function Get-ProfileInfo($cfg, [string]$folder) {
    if ($cfg.version -ne 2 -or @($cfg.models).Count -ne 1) {
        throw 'Serve un profilo Basalt v2 con un unico modello.'
    }
    $entry = $cfg.models[0]
    $ctx = $entry.'max-context'
    if ($null -eq $ctx) { $ctx = $cfg.engine.'max-context' }
    $vision = $entry.vision
    if ($null -eq $vision) { $vision = $cfg.engine.vision }
    if ([int]$ctx -lt 131072 -or [string]$vision -notmatch '^(cpu|dynamic|[0-9]+)$') {
        throw 'Il profilo deve prevedere almeno 131072 token e Vision attiva.'
    }
    if ($cfg.server.open -or $cfg.server.'mock-engine') {
        throw 'Il profilo non deve aprire il browser o usare un motore simulato.'
    }
    $path = [string]$entry.model
    if ([string]::IsNullOrWhiteSpace($path)) { throw 'Percorso modello mancante.' }
    if (![IO.Path]::IsPathRooted($path)) { $path = Join-Path $folder $path }
    [pscustomobject]@{ Model = [IO.Path]::GetFullPath($path); Context = $ctx; Vision = $vision }
}

try {
    $app = 'app'
    $selector = Join-Path $PSScriptRoot 'app-folder.txt'
    if (Test-Path -LiteralPath $selector -PathType Leaf) {
        $app = (Get-Content -LiteralPath $selector -Raw -Encoding UTF8).Trim()
        if ($app -notmatch '^app(?:-[A-Za-z0-9][A-Za-z0-9_.-]*)?$' -or $app.EndsWith('.')) {
            throw 'app-folder.txt deve indicare una sottocartella app o app-<versione>.'
        }
    }
    $dir = Get-Item -LiteralPath (Join-Path $root $app)
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Il motore non si trova in una cartella locale di Basalt.'
    }
    $exe = Join-Path $dir.FullName 'bin\basalt.exe'
    $cfgFile = Join-Path $PSScriptRoot $(if ($Esatto) { 'profilo-esatto.json' } else { 'profilo.json' })
    $venv = Join-Path $root '.venv-0.11.0'
    $cuda = Join-Path $root '.venv\Lib\site-packages\nvidia\cu13\bin\x86_64'
    $scripts = Join-Path $venv 'Scripts'
    foreach ($f in @($exe, $cfgFile, (Join-Path $scripts 'python.exe'), (Join-Path $cuda 'cudart64_13.dll'))) {
        if (!(Test-Path -LiteralPath $f -PathType Leaf)) { throw "File mancante: $f" }
    }
    $profileInfo = Get-ProfileInfo (Get-Content -LiteralPath $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json) $PSScriptRoot
    if (!(Test-Path -LiteralPath $profileInfo.Model -PathType Leaf)) { throw "Modello mancante: $($profileInfo.Model)" }
    $python = Join-Path $scripts 'python.exe'
    $serverArgs = @('serve', '--python', $python, '--config', $cfgFile, '--host', '127.0.0.1', '--port', "$port")
    if ($CheckOnly) {
        Write-Output "Model=$($profileInfo.Model) Context=$($profileInfo.Context) Vision=$($profileInfo.Vision)"
        Write-Output "$exe $($serverArgs -join ' ')"
        $env:PYTHONDONTWRITEBYTECODE = '1'
        & $exe config check $cfgFile --json --python $python
        exit $LASTEXITCODE
    }

    $lock = New-Object System.Threading.Mutex($false, 'Local\BasaltAuroraTurbo_8080')
    try { $held = $lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Avvio gia in corso o server gia attivo. Controlla la prima finestra Basalt.' }
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners | Where-Object { $_.Port -eq $port }) {
        throw "Porta $port occupata. Nessun programma interrotto. Chiudi il servizio precedente e riprova."
    }
    $env:PATH = "$cuda;$scripts;$env:PATH"
    $env:VIRTUAL_ENV = $venv
    $env:HF_HUB_DISABLE_TELEMETRY = '1'
    $env:PYTHONUTF8 = '1'
    Set-Location -LiteralPath $root
    try { $Host.UI.RawUI.WindowTitle = "Basalt | Aurora Custom NVFP4 $(if ($Esatto) { 'ESATTO' } else { 'TURBO sperimentale' }) | Ctrl+C per fermare" } catch {}
    Write-Host "Caricamento: $([IO.Path]::GetFileName($profileInfo.Model)) | contesto $($profileInfo.Context) | Vision $($profileInfo.Vision)"
    Write-Host "Al termine del caricamento: http://127.0.0.1:$port/   API: http://127.0.0.1:$port/v1" -ForegroundColor Cyan
    Write-Host 'Output massimo: imposta max_tokens 16384 nel client (Basalt non ha un limite lato server).' -ForegroundColor Yellow
    if (!$Esatto) { Write-Host 'TURBO sperimentale: piu veloce, ma le risposte possono essere meno accurate.' -ForegroundColor Yellow }
    Write-Host 'Lascia aperta la finestra. Per arrestare il server premi Ctrl+C.'
    & $exe @serverArgs
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw "Basalt si e' chiuso con codice $code." }
} catch {
    Write-Host "Basalt: $($_.Exception.Message)" -ForegroundColor Red
    if ($PauseOnError -and !$CheckOnly) { [void](Read-Host 'Premi Invio per chiudere') }
} finally {
    if ($held) { $lock.ReleaseMutex() }
    if ($null -ne $lock) { $lock.Dispose() }
}
exit $code
