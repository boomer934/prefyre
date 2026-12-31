# Componenti di terze parti

Prefyre è distribuito con licenza MIT (vedi [LICENSE](LICENSE)). Include o usa componenti altrui,
ciascuno con la propria licenza. L'icona e il marchio sono originali di questo progetto.

Elenco ricavato da `package-lock.json` (dipendenze di produzione) e da `src-tauri/Cargo.lock`
(`cargo metadata`). I testi completi delle licenze stanno nei repository indicati e nei pacchetti
scaricati da npm e crates.io.

## Caratteri (SIL Open Font License 1.1)

Inclusi nell'app come file locali, senza richieste di rete.

- Inter, Copyright 2020 The Inter Project Authors (<https://github.com/rsms/inter>).
  Testo completo in [public/fonts/LICENZA-Inter-OFL.txt](public/fonts/LICENZA-Inter-OFL.txt).
- JetBrains Mono, Copyright 2020 The JetBrains Mono Project Authors
  (<https://github.com/JetBrains/JetBrainsMono>).
  Testo completo in [public/fonts/LICENZA-JetBrainsMono-OFL.txt](public/fonts/LICENZA-JetBrainsMono-OFL.txt).

## Codice riscritto

La curva dei nastri del flusso (`src/lib/camera/flowGeometry.ts`) è la cubica di `linkHorizontal` di
[d3-shape](https://github.com/d3/d3-shape), riscritta. Licenza ISC:

```
Copyright 2010-2022 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

## Interfaccia (npm)

| Componente | Licenza | Sorgente |
| --- | --- | --- |
| Svelte | MIT | <https://github.com/sveltejs/svelte> |
| xterm.js (`@xterm/xterm`, `addon-fit`, `addon-search`) | MIT | <https://github.com/xtermjs/xterm.js> |
| Tauri (`@tauri-apps/api`, `plugin-opener`) | MIT o Apache-2.0 | <https://github.com/tauri-apps/tauri> |

Le altre dipendenze di produzione installate da npm sono MIT o Apache-2.0.

## App e CLI (Rust)

La maggior parte dei crate è MIT, Apache-2.0 o a scelta fra le due (Tauri compreso). Con obblighi
diversi:

| Crate | Licenza | Sorgente |
| --- | --- | --- |
| `cssparser`, `cssparser-macros` | MPL-2.0 | <https://github.com/servo/rust-cssparser> |
| `selectors` | MPL-2.0 | <https://github.com/servo/stylo> |
| `dtoa-short` | MPL-2.0 | <https://github.com/upsuper/dtoa-short> |
| `option-ext` | MPL-2.0 | <https://github.com/soc/option-ext> |
| `tao`, `sync_wrapper` | Apache-2.0 | <https://github.com/tauri-apps/tao>, <https://github.com/Actyx/sync_wrapper> |
| `brotli`, `brotli-decompressor`, `alloc-no-stdlib`, `alloc-stdlib` | BSD-3-Clause (e MIT) | <https://github.com/dropbox/rust-brotli> |
| `encoding_rs` | (Apache-2.0 o MIT) e BSD-3-Clause | <https://github.com/hsivonen/encoding_rs> |
| `dpi` | Apache-2.0 e MIT | <https://github.com/rust-windowing/winit> |
| crate ICU4X (`icu_*`, `zerovec`, `yoke`, `zerofrom`, `zerotrie`, `tinystr`, `litemap`, `writeable`, `potential_utf`) | Unicode-3.0 | <https://github.com/unicode-org/icu4x> |
| `unicode-ident` | (MIT o Apache-2.0) e Unicode-3.0 | <https://github.com/dtolnay/unicode-ident> |
| `libloading` | ISC | <https://github.com/nagisa/rust_libloading> |
| `foldhash` | Zlib | <https://github.com/orlp/foldhash> |
| `zlib-rs` | Zlib | <https://github.com/trifectatechfoundation/zlib-rs> |

I crate MPL-2.0 sono usati senza modifiche: il loro sorgente è disponibile ai collegamenti sopra.

## Testi di licenza richiesti

### libloading (ISC)

```text
Copyright © 2015, Simonas Kazlauskas

Permission to use, copy, modify, and/or distribute this software for any purpose with or without
fee is hereby granted, provided that the above copyright notice and this permission notice appear
in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### foldhash e zlib-rs (Zlib)

Copyright (c) 2024 Orson Peters (foldhash); (C) 2024 Trifecta Tech Foundation (zlib-rs).

```text
This software is provided 'as-is', without any express or implied warranty. In no event will the
authors be held liable for any damages arising from the use of this software.

Permission is granted to anyone to use this software for any purpose, including commercial
applications, and to alter it and redistribute it freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim that you wrote the
   original software. If you use this software in a product, an acknowledgment in the product
   documentation would be appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be misrepresented as being
   the original software.
3. This notice may not be removed or altered from any source distribution.
```

## Motori e harness

Basalt, llama.cpp, Ollama, Fermion, Strata, Claude Code, OpenCode, Hermes, DeepSeek Harness e
Antigravity **non** sono inclusi: Prefyre avvia quelli già installati. I nomi appartengono ai
rispettivi autori.
