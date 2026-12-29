# Lince 6GB (27B) su llama-cpp-lince (CUDA 13.5).
# Server OpenAI-compatibile su http://127.0.0.1:8080/v1 per Hermes Agent.
#
# Parametri consigliati dal produttore del modello per tool calling e agenti:
#   temp 1.0, top_p 0.95, top_k 20, min_p 0, presence_penalty 1.5, reasoning-format deepseek.
#   Se ripete/altera nomi o ID esatti, abbassa -PresencePenalty verso 0.
param(
  [switch]$NoThink,
  [int]$Ctx = 131072,
  [ValidateSet('q4_0', 'q8_0', 'f16')][string]$KV = 'q4_0',
  [double]$PresencePenalty = 1.5,
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
$cudaBin = 'C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.5\bin'
if (Test-Path $cudaBin) { $env:PATH = "$cudaBin;$env:PATH" }

$bin = '__ROOT__\llm\llama-cpp-lince\build\bin\llama-server.exe'
$model = '__ROOT__\llm\models\lince-6gb.gguf'

$a = @(
  '-m', $model, '--alias', 'lince-6gb',
  '--host', '127.0.0.1', '--port', $Port,
  '-c', $Ctx, '-np', '1', '--fit', 'on',
  '-fa', 'on', '-ctk', $KV, '-ctv', $KV,
  '-t', '6',
  '--jinja', '--reasoning-format', 'deepseek',
  '--temp', '1.0', '--top-p', '0.95', '--top-k', '20', '--min-p', '0',
  '--presence-penalty', "$PresencePenalty",
  '--cache-reuse', '256', '--no-webui'
)
if ($NoThink) { $a += @('--reasoning', 'off') }

& $bin @a @args
