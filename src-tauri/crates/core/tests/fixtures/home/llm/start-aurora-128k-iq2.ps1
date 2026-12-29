# Aurora-32B UD-IQ2_XXS + DFlash2 drafter, contesto 128K, RTX 5060 8 GB / 16 GB RAM.
# KV su GPU in q4_0: per questa build --kv-placement host non è disponibile.
# Uso: .\start-aurora-128k-iq2.ps1 [-CpuMoe N] [-CacheMib N]
param([int]$CpuMoe = 28, [int]$CacheMib = 256)
$M = '__ROOT__\llm\models'
$env:PATH = "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.5\bin\x64;C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.5\bin;$env:PATH"
& '__ROOT__\llm\fork-llama\build\bin\bel-server.exe' `
  -m "$M\Aurora-32B-UD-IQ2_XXS-00001-of-00002.gguf" --ple "$M\Aurora-32B-UD-IQ2_XXS-00002-of-00002.gguf" `
  --host 127.0.0.1 --port 8080 `
  -c 131072 -b 256 -ub 256 `
  -ngl 99 -np 1 -t 6 -fa on `
  -ctk q4_0 -ctv q4_0 -kvu `
  --load-mode none --lazy-mode on `
  --cache-ram 0 --no-warmup --fit off `
  --n-cpu-moe $CpuMoe `
  -ot 'per_layer_token_embd\.weight=CPU' `
  --moe-cache-mib $CacheMib --moe-cache-cpu-share 0 `
  --prefill-min-tokens 4096 --prefill-ubatch 4096 `
  --spec-type draft-dflash2 `
  -md "$M\Aurora-32B-DFlash2-MXFP4.gguf" -ngld 99 `
  -ctkd bf16 -ctvd bf16 `
  --spec-draft-n-ubatch 64 --spec-draft-n-max 7 --spec-draft-n-min 1 --spec-draft-p-min 0 `
  --spec-draft-adaptive --spec-verify batched `
  --cuda-graph-min-free-mib 96
