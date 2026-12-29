# Windows PowerShell 5.1. Profilo indipendente per Fermion Lanterna-2 (128K).
# Non chiude altri server gia' attivi.
[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [switch]$PauseOnError,
    [int]$Ctx,
    [string]$KV,
    [string]$Effort,
    [int]$Port,
    [string]$Backend
)

$ErrorActionPreference = 'Stop'
$lock = $null
$held = $false
$code = 1

function Resolve-FermionExe {
    $cmd = Get-Command fermion -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) {
        return $cmd.Source
    }
    $fallback = Join-Path $env:USERPROFILE '.local\bin\fermion.exe'
    if (Test-Path -LiteralPath $fallback -PathType Leaf) {
        return $fallback
    }
    throw "Eseguibile fermion.exe non trovato nel PATH ne' in $fallback."
}

try {
    $cfgFile = Join-Path $PSScriptRoot 'profilo.json'
    if (!(Test-Path -LiteralPath $cfgFile -PathType Leaf)) {
        throw "File di profilo mancante: $cfgFile"
    }
    $cfg = Get-Content -LiteralPath $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json

    $fermionExe = Resolve-FermionExe
    $modelName = if ($cfg.model) { [string]$cfg.model } else { 'lanterna-2' }
    $servedName = if ($cfg.served_model_name) { [string]$cfg.served_model_name } else { $modelName }
    $bindHost = if ($cfg.host) { [string]$cfg.host } else { '127.0.0.1' }
    $effPort = if ($PSBoundParameters.ContainsKey('Port')) { $Port } else { [int]$cfg.port }
    $effCtx = if ($PSBoundParameters.ContainsKey('Ctx')) { $Ctx } else { [int]$cfg.ctx }
    $effKv = if ($PSBoundParameters.ContainsKey('KV')) { $KV.ToLowerInvariant() } else { ([string]$cfg.kv).ToLowerInvariant() }
    $effEffort = if ($PSBoundParameters.ContainsKey('Effort')) { $Effort.ToLowerInvariant() } else { ([string]$cfg.effort).ToLowerInvariant() }
    $effBackend = if ($PSBoundParameters.ContainsKey('Backend')) { $Backend.ToLowerInvariant() } else { ([string]$cfg.backend).ToLowerInvariant() }
    $maxNew = [int]$cfg.max_new
    $temp = [string]([double]$cfg.temperature)
    $topP = [string]([double]$cfg.top_p)
    $parallel = [int]$cfg.parallel
    $useSpec = [bool]$cfg.speculative
    $moeHostCtx = if ($null -ne $cfg.moe_host_ctx) { [int]$cfg.moe_host_ctx } else { $effCtx }
    $gpuForce = [bool]$cfg.gpu_force

    if ($effPort -lt 1 -or $effPort -gt 65535) { throw "Porta non valida: $effPort" }
    if ($effCtx -lt 512) { throw "Contesto non valido: $effCtx" }
    if ($effKv -notin @('auto', 'compact', 'balanced', 'fp16', 'fkv5')) { throw "Modalita' KV non valida: $effKv" }
    if ($effEffort -notin @('none', 'low', 'medium', 'high', 'xhigh')) { throw "Effort non valido: $effEffort" }
    if ($effBackend -notin @('auto', 'cuda', 'vulkan', 'cpu')) { throw "Backend non valido: $effBackend" }
    if ($parallel -lt 1) { throw "Valore parallel non valido: $parallel" }

    $modelsDir = if ($env:FERMION_MODEL_DIR) { $env:FERMION_MODEL_DIR } else { Join-Path $env:USERPROFILE '.fermion\models' }
    $modelFile = Join-Path $modelsDir 'lanterna-2-server.weights'
    $draftFile = Join-Path $modelsDir 'lanterna-2-draft-server.weights'
    $modelPresent = Test-Path -LiteralPath $modelFile -PathType Leaf
    $draftPresent = Test-Path -LiteralPath $draftFile -PathType Leaf

    $serverArgs = @(
        'serve', $modelName,
        '--served-model-name', $servedName,
        '--host', $bindHost,
        '--port', "$effPort",
        '--ctx', "$effCtx",
        '--kv', $effKv,
        '--effort', $effEffort,
        '--max-new', "$maxNew",
        '--temperature', $temp,
        '--top-p', $topP,
        '--parallel', "$parallel",
        '--backend', $effBackend
    )
    if (-not $useSpec) {
        $serverArgs += '--no-spec'
    }

    if ($CheckOnly) {
        Write-Output "FermionExe=$fermionExe"
        Write-Output "Config=$cfgFile"
        Write-Output "Model=$modelName ServedName=$servedName Backend=$effBackend"
        Write-Output "Ctx=$effCtx KV=$effKv Effort=$effEffort MaxNew=$maxNew Temp=$temp TopP=$topP Parallel=$parallel Speculative=$useSpec"
        Write-Output "Env: N2_MOE_HOST_CTX=$moeHostCtx FERMION_GPU_FORCE=$(if ($gpuForce) { '1' } else { '0' }) PYTHONUTF8=1"
        Write-Output "WeightsFile=$modelFile Present=$modelPresent"
        Write-Output "DraftFile=$draftFile Present=$draftPresent"
        Write-Output "Command=$fermionExe $($serverArgs -join ' ')"
        if (-not $modelPresent) {
            Write-Output "AVVISO: pesi principali non trovati in $modelFile."
            exit 2
        }
        exit 0
    }

    if (-not $modelPresent) {
        throw "Pesi principali mancanti: $modelFile. Esegui prima il download o verifica FERMION_MODEL_DIR."
    }

    $lock = New-Object System.Threading.Mutex($false, 'Local\FermionLanterna2_Esempio')
    try { $held = $lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $held = $true }
    if (-not $held) {
        throw 'Avvio gia'' in corso o server Lanterna-2 gia'' attivo. Controlla la finestra aperta.'
    }

    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners | Where-Object { $_.Port -eq $effPort }) {
        throw "Porta $effPort gia' occupata. Nessun processo e' stato interrotto. Chiudi il servizio precedente o usa -Port."
    }

    # Controlla eventuali altri motori AI in esecuzione (avvisa soltanto, senza chiuderli)
    $otherServers = Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessName -in @('basalt', 'llama-server', 'ollama', 'ollama_llama_server')
    }
    if ($otherServers) {
        $names = ($otherServers | Select-Object -ExpandProperty ProcessName -Unique) -join ', '
        Write-Host "AVVISO: altri server AI risultano attivi ($names). Su 8 GB VRAM conviene tenerne acceso uno solo." -ForegroundColor Yellow
    }

    # Verifica VRAM libera attuale (solo avviso informativo)
    if ($effBackend -in @('auto', 'cuda') -and (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
        try {
            $smi = (& nvidia-smi --query-gpu=memory.free,memory.total --format=csv,noheader,nounits | Select-Object -First 1)
            if ($smi) {
                $parts = $smi.Split(',') | ForEach-Object { [int]$_.Trim() }
                if ($parts.Count -ge 2) {
                    $freeMiB = $parts[0]
                    $totalMiB = $parts[1]
                    Write-Host ("VRAM libera rilevata: {0} MiB / {1} MiB" -f $freeMiB, $totalMiB) -ForegroundColor Gray
                    if ($freeMiB -lt 6500) {
                        Write-Host "AVVISO: VRAM libera sotto 6.5 GB. A 128K piu' layer esperti andranno in RAM (piu' lento); chiudi app GPU pesanti se vuoi la massima velocita'." -ForegroundColor Yellow
                    }
                }
            }
        } catch {}
    }

    $env:PYTHONUTF8 = '1'
    $env:N2_MOE_HOST_CTX = "$moeHostCtx"
    if ($gpuForce) {
        $env:FERMION_GPU_FORCE = '1'
    } else {
        Remove-Item Env:FERMION_GPU_FORCE -ErrorAction SilentlyContinue
    }

    Set-Location -LiteralPath $PSScriptRoot
    try {
        $Host.UI.RawUI.WindowTitle = "Fermion | Lanterna-2 26B ($($effKv.ToUpper()) $effCtx) | Ctrl+C per fermare"
    } catch {}

    Write-Host "=== Fermion Research - Lanterna-2 (26.4B) ===" -ForegroundColor Cyan
    Write-Host "Backend: $effBackend | Contesto: $effCtx | KV: $effKv | Effort: $effEffort | Parallel: $parallel | Speculative: $useSpec"
    Write-Host "Campionamento: max_new=$maxNew, temperature=$temp, top_p=$topP | N2_MOE_HOST_CTX=$moeHostCtx"
    Write-Host "Studio UI  : http://$($bindHost):$effPort/" -ForegroundColor Green
    Write-Host "API OpenAI : http://$($bindHost):$effPort/v1" -ForegroundColor Green
    Write-Host "Lascia aperta questa finestra. Per fermare il server premi Ctrl+C." -ForegroundColor Gray
    Write-Host ""

    & $fermionExe @serverArgs
    $code = $LASTEXITCODE
    if ($code -ne 0) {
        throw "fermion serve si e' chiuso con codice $code."
    }
} catch {
    Write-Host "Fermion: $($_.Exception.Message)" -ForegroundColor Red
    if ($PauseOnError -and -not $CheckOnly) {
        [void](Read-Host 'Premi Invio per chiudere')
    }
} finally {
    if ($held) { $lock.ReleaseMutex() }
    if ($null -ne $lock) { $lock.Dispose() }
}
exit $code
