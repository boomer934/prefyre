# Lucciola-3B Q4_K_M per RTX 5060 8 GB / 16 GB RAM.
# Server OpenAI-compatibile su http://127.0.0.1:8080/v1 (la stessa porta che usa Hermes).
#
# Indicazioni d'esempio (generazione, 1 utente, flash attention):
#   128K, KV q4_0: lento             -> la VRAM non basta, Windows sposta ~1,4 GB in RAM condivisa
#    96K, KV q4_0: veloce            -> tutto in VRAM (usa -Ctx 98304 se non ti servono 128K)
#    32K, KV q8_0: veloce            -> massima precisione della cache
# Il modello ha 44 layer effettivi (22 x 2 loop): la cache KV a 128K pesa 6,3 GB in q4_0
# e 12 GB in q8_0, quindi a 128K solo q4_0 entra in GPU. Ridurre -ngl o -ub non aiuta.
#
# Campionamento della scheda del modello: agenti e strumenti temp 1.0, top_p 0.95, top_k 20 (predefinito);
# chat e domande secche -Chat (temp 0.6). Ragionamento attivo; -NoThink lo spegne (più veloce, meno preciso).
param(
  [switch]$Chat,
  [switch]$NoThink,
  [int]$Ctx = 131072,
  [ValidateSet('q8_0', 'q4_0', 'f16')][string]$KV = 'q4_0',
  [int]$Port = 8080
)
$M = '__ROOT__\llm\models'
$temp = if ($Chat) { '0.6' } else { '1.0' }
$a = @(
  '-m', "$M\Lucciola-3B-Q4_K_M.gguf", '--alias', 'lucciola-3b',
  '--host', '127.0.0.1', '--port', $Port,
  '-c', $Ctx, '-np', '1', '-ngl', '99', '--fit', 'off',
  '-fa', 'on', '-ctk', $KV, '-ctv', $KV,
  '-b', '2048', '-ub', '512', '-t', '6',
  '--jinja', '--reasoning-format', 'auto',
  '--temp', $temp, '--top-p', '0.95', '--top-k', '20', '--min-p', '0',
  '--cache-reuse', '256', '--no-webui'
)
if ($NoThink) { $a += @('--reasoning', 'off') }
& '__ROOT__\llm\bin\llama-server.exe' @a @args
