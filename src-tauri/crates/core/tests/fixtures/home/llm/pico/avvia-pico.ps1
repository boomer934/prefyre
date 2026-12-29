# Avvia Pico 2.0 4B (Q6_K, 2 loop interni) e apre la chat nel browser.
# Chiudere la finestra ferma il server.
param(
    [int]$Ctx = 131072,
    [ValidateSet('per_loop', 'last_loop')][string]$Cache = 'per_loop',
    [ValidateRange(1, 4)][int]$Loops = 2,
    [int]$Port = 8091,
    [switch]$NoBrowser
)
$Host.UI.RawUI.WindowTitle = "Pico 2.0 4B - $Loops loop - ctx $Ctx"
$dir = $PSScriptRoot
$url = "http://127.0.0.1:$Port"

try {
    Invoke-RestMethod "$url/health" -TimeoutSec 2 | Out-Null
    Write-Host "Pico e' gia' in esecuzione su $url"
    if (-not $NoBrowser) { Start-Process $url }
    return
} catch {}

$altri = Get-Process llama-server, basalt -ErrorAction SilentlyContinue
if ($altri) {
    Write-Warning "Altri modelli in esecuzione ($($altri.Name -join ', ')): 8 GB di VRAM potrebbero non bastare."
}

if (-not $NoBrowser) {
    # apre il browser quando il modello e' pronto
    $attesa = "foreach(`$i in 1..120){Start-Sleep 1; try{Invoke-RestMethod $url/health -TimeoutSec 2|Out-Null; Start-Process $url; break}catch{}}"
    Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', $attesa
}

& "$dir\llama.cpp\build\bin\llama-server.exe" `
    -m "$dir\models\Pico2.0-4B-Q6_K.gguf" --alias pico --host 127.0.0.1 --port $Port `
    -ngl 999 -c $Ctx --parallel 1 -t 6 -b 512 -ub 512 --flash-attn on -ctk q8_0 -ctv q8_0 `
    --fit off --no-context-shift --jinja --reasoning on `
    --temp 1.0 --top-p 0.95 --top-k 0 --min-p 0 --repeat-penalty 1 `
    --override-kv "pico2.num_loops=int:$Loops,pico2.recurrent_kv_cache_mode=str:$Cache"

if ($LASTEXITCODE -ne 0) { Read-Host "Server terminato con errore $LASTEXITCODE. Invio per chiudere" }
