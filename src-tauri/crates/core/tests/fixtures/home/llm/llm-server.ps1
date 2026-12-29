<#
.SYNOPSIS
  Avvia, ferma o mostra llama-server locale (porta 8090) con un profilo di modello.
.EXAMPLE
  powershell -NoProfile -File __ROOT__\llm\llm-server.ps1 start code
  powershell -NoProfile -File __ROOT__\llm\llm-server.ps1 start code -Ctx 65536
  powershell -NoProfile -File __ROOT__\llm\llm-server.ps1 status
  powershell -NoProfile -File __ROOT__\llm\llm-server.ps1 stop
#>
param(
  [ValidateSet('start', 'stop', 'status')][string]$Action = 'status',
  [ValidateSet('fast', 'code', 'best')][string]$Profile = 'code',
  [switch]$Think,            # attiva il ragionamento (più lento, a volte più preciso)
  [ValidateRange(0, 262144)][int]$Ctx = 0,   # contesto in token; 0 = quello del profilo. Oltre la VRAM, --fit sposta layer in RAM (più lento)
  [int]$Port = 8090
)
$ErrorActionPreference = 'Stop'
$root   = '__ROOT__\llm'
$bin    = Join-Path $root 'bin\llama-server.exe'
$pidFile = Join-Path $root 'server.pid'
$logDir = Join-Path $root 'logs'

# Profili di esempio per 8 GB di VRAM e 16 GB di RAM.
# Campionamento: alcuni GGUF portano temp 1.0 / top_p 0.95 (valori da "thinking"),
# che con chiamate di strumenti lunghe producono JSON rotti. Valori consigliati per uso senza ragionamento:
# temperatura più bassa per i profili che scrivono codice, presence penalty contro le ripetizioni del 4B.
$profiles = @{
  fast = @{ file = 'Aurora-mini-4B-UD-Q4_K_XL.gguf';       ctx = 32768
            extra = @('--temp', '0.7', '--top-p', '0.8', '--top-k', '20', '--min-p', '0', '--presence-penalty', '1.0') }
  code = @{ file = 'Aurora-mini-9B-UD-Q4_K_XL.gguf';       ctx = 24576
            extra = @('--temp', '0.6', '--top-p', '0.8', '--top-k', '20', '--min-p', '0') }
  best = @{ file = 'Aurora1.5-32B-UD-IQ3_XXS.gguf';  ctx = 32768
            extra = @('--temp', '0.6', '--top-p', '0.8', '--top-k', '20', '--min-p', '0') }
}

function Get-Running {
  try { $m = Invoke-RestMethod "http://127.0.0.1:$Port/v1/models" -TimeoutSec 2; return $m.data[0].id } catch { return $null }
}
function Get-RunningCtx {
  try { $p = Invoke-RestMethod "http://127.0.0.1:$Port/props" -TimeoutSec 2; return [int]$p.default_generation_settings.n_ctx } catch { return 0 }
}
function Stop-Ours {
  if (Test-Path $pidFile) {
    $id = [int](Get-Content $pidFile)
    $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'llama-server') {
      Stop-Process -Id $id -Force
      $null = $proc.WaitForExit(15000)
    }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
    # Aspetta che la porta sia libera (e la VRAM rilasciata) prima di avviare un altro modello
    for ($i = 0; $i -lt 15; $i++) {
      if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { break }
      Start-Sleep 1
    }
    Start-Sleep 1
  }
}

switch ($Action) {
  'status' { $r = Get-Running; if ($r) { "in esecuzione: $r, contesto $(Get-RunningCtx) (porta $Port)" } else { 'fermo' }; exit 0 }
  'stop'   { Stop-Ours; 'fermato'; exit 0 }
  'start' {
    $alias = "local-$Profile"
    $p = $profiles[$Profile]
    $want = if ($Ctx -gt 0) { $Ctx } else { $p.ctx }
    if ($want -lt 4096) { [Console]::Error.WriteLine('contesto minimo 4096 token'); exit 2 }
    $running = Get-Running
    # Stesso modello ma contesto diverso: va riavviato
    if ($running -eq $alias -and (Get-RunningCtx) -eq $want) { "già attivo: $alias, contesto $want"; exit 0 }
    if ($running -and -not (Test-Path $pidFile)) { [Console]::Error.WriteLine("porta $Port occupata da un server non avviato da questo script ($running)"); exit 4 }
    # Ferma sempre il nostro server precedente, anche se sta ancora caricando (non risponde a /v1/models)
    Stop-Ours
    $args = @('-m', (Join-Path $root "models\$($p.file)"), '-c', $want, '--fit', 'on', '-fa', 'on',
              '-ctk', 'q8_0', '-ctv', 'q8_0', '-t', '6', '-np', '1', '--jinja', '--alias', $alias,
              '--host', '127.0.0.1', '--port', $Port, '--no-webui', '--cache-reuse', '256')
    if (-not $Think) { $args += @('--reasoning', 'off') }
    # Accetta i messaggi di sistema che Claude Code aggiunge durante la conversazione.
    if ($Profile -eq 'code') {
      $args += @('--chat-template-file', (Join-Path $root 'modello-chat.jinja'))
    }
    $args += $p.extra
    New-Item -ItemType Directory -Force $logDir | Out-Null
    $logFile = Join-Path $logDir 'server.log'
    Remove-Item $logFile -ErrorAction SilentlyContinue
    $args += @('--log-file', $logFile)
    # Avvio staccato via WMI: llama-server non eredita stdin/stdout di chi chiama,
    # così chi usa "... | Out-Null" o una pipe non resta appeso finché il server è acceso.
    $cmdLine = '"' + $bin + '" ' + (($args | ForEach-Object { if ("$_" -match '\s') { '"' + $_ + '"' } else { "$_" } }) -join ' ')
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine; CurrentDirectory = $root; ProcessStartupInformation = $startup }
    if ($res.ReturnValue -ne 0) { [Console]::Error.WriteLine("avvio di llama-server fallito (WMI $($res.ReturnValue))"); exit 4 }
    $srvPid = [int]$res.ProcessId
    Set-Content $pidFile $srvPid
    for ($i = 0; $i -lt 180; $i++) {
      Start-Sleep 1
      if (-not (Get-Process -Id $srvPid -ErrorAction SilentlyContinue)) { [Console]::Error.WriteLine("llama-server terminato, vedi $logFile"); exit 4 }
      try { if ((Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2).status -eq 'ok') { "avviato: $alias, contesto $want (pid $srvPid)"; exit 0 } } catch {}
    }
    [Console]::Error.WriteLine('llama-server non pronto dopo 180 s'); exit 4
  }
}

