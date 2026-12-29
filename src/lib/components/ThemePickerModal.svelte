<script lang="ts">
  import type { AppSettings } from '../contract';
  import { focusTrap } from '../utils/focusTrap';
  import type { GlobalErrorBanner } from '../state/appState.svelte';
  import ToastStack from './ToastStack.svelte';
  import {
    DEFAULT_CUSTOM_THEME,
    normalizeHex,
    resolveCustomTheme,
    resolvePresetTheme,
    THEME_PRESETS,
    type ResolvedTheme,
  } from '../themes';

  interface Props {
    open: boolean;
    themeSetting: AppSettings['theme'];
    activeTheme: ResolvedTheme;
    reducedMotion: boolean;
    onSelectPreset: (presetId: string) => void;
    onApplyCustom: (custom: { from: string; to: string; angleDeg: number }) => void;
    onClose: () => void;
    /** errore da mostrare qui: dietro lo sfondo del dialogo non si raggiunge */
    errorBanner?: GlobalErrorBanner | null;
    onDismissError?: () => void;
  }

  let {
    open,
    themeSetting,
    activeTheme,
    reducedMotion,
    onSelectPreset,
    onApplyCustom,
    onClose,
    errorBanner = null,
    onDismissError = () => {},
  }: Props = $props();

  let customFrom = $state(DEFAULT_CUSTOM_THEME.from);
  let customTo = $state(DEFAULT_CUSTOM_THEME.to);
  let customAngle = $state(DEFAULT_CUSTOM_THEME.angleDeg);

  // Sincronizza gli input con l'eventuale tema custom salvato
  $effect(() => {
    if (open && themeSetting.custom) {
      customFrom = themeSetting.custom.from;
      customTo = themeSetting.custom.to;
      customAngle = themeSetting.custom.angleDeg;
    }
  });

  const presetThemes = THEME_PRESETS.map((p) => ({
    def: p,
    resolved: resolvePresetTheme(p.id),
  }));

  const customPreview = $derived(
    resolveCustomTheme({
      from: normalizeHex(customFrom, DEFAULT_CUSTOM_THEME.from),
      to: normalizeHex(customTo, DEFAULT_CUSTOM_THEME.to),
      angleDeg: customAngle,
    }),
  );

  // Gestione leggera di un solo ciclo rAF condiviso per le mini-camere animate del selettore
  const canvasMap: Record<string, HTMLCanvasElement> = {};

  function attachMiniCanvas(key: string) {
    return (node: HTMLCanvasElement) => {
      canvasMap[key] = node;
      return () => {
        if (canvasMap[key] === node) {
          delete canvasMap[key];
        }
      };
    };
  }

  function drawMiniChamber(canvas: HTMLCanvasElement, t: ResolvedTheme, timeSec: number): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;

    const rad = (t.angleDeg * Math.PI) / 180;
    const dx = Math.sin(rad) * w * 0.5;
    const dy = -Math.cos(rad) * h * 0.5;
    const grad = ctx.createLinearGradient(w * 0.5 - dx, h * 0.5 - dy, w * 0.5 + dx, h * 0.5 + dy);
    grad.addColorStop(0, t.from);
    grad.addColorStop(1, t.to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const gateX = w * 0.34;
    const midY = h * 0.5;

    // Tre condotti convergenti
    const lanes = [
      { y0: h * 0.22, col: t.accentDecode },
      { y0: h * 0.5, col: t.accentPrefill },
      { y0: h * 0.78, col: t.inkSecondary },
    ];
    for (const ln of lanes) {
      ctx.beginPath();
      ctx.moveTo(0, ln.y0);
      ctx.bezierCurveTo(gateX * 0.45, ln.y0, gateX * 0.75, midY, gateX, midY);
      ctx.strokeStyle = ln.col;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Fenditura focale
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = t.polarity === 'light' ? t.accentDecode : '#FFF8EC';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(gateX, midY - h * 0.26);
    ctx.lineTo(gateX, midY + h * 0.26);
    ctx.stroke();

    // Fascio particelle decode animato (18 filamenti leggeri per anteprima)
    for (let i = 0; i < 18; i++) {
      const speed = 0.28 + (i % 5) * 0.1;
      const u = ((timeSec * speed + i * 0.19) % 1 + 1) % 1;
      const px = gateX + 4 + u * (w - gateX);
      const lane = ((i % 7) - 3) / 3;
      const spread = (h * 0.08 + h * 0.34 * Math.pow(u, 0.6)) * lane;
      const py = midY + spread + Math.sin(u * 5 + timeSec * 2.4 + i) * 2.2;
      const len = 8 + (i % 4) * 5;
      ctx.globalAlpha = Math.min(1, u * 5) * Math.min(1, (1 - u) * 4) * (i % 3 === 0 ? 0.92 : 0.62);
      ctx.strokeStyle = i % 5 === 0 ? t.accentPrefill : t.accentDecode;
      ctx.lineWidth = i % 3 === 0 ? 2.1 : 1.3;
      ctx.beginPath();
      ctx.moveTo(px - len, py);
      ctx.lineTo(px, py);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  $effect(() => {
    if (!open) return;
    const renderAll = (timeSec: number) => {
      for (const item of presetThemes) {
        const c = canvasMap[item.def.id];
        if (c) drawMiniChamber(c, item.resolved, timeSec);
      }
      const customC = canvasMap['custom'];
      if (customC) drawMiniChamber(customC, customPreview, timeSec);
    };

    if (reducedMotion) {
      renderAll(0.8);
      return;
    }

    let id = 0;
    const start = performance.now();
    const tick = (now: number) => {
      renderAll((now - start) / 1000);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  });

  function submitCustom(): void {
    onApplyCustom({
      from: normalizeHex(customFrom, DEFAULT_CUSTOM_THEME.from),
      to: normalizeHex(customTo, DEFAULT_CUSTOM_THEME.to),
      angleDeg: customAngle,
    });
  }
</script>

{#if open}
  <div
    class="modal-backdrop"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="theme-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-modal-title"
      data-testid="theme-picker-modal"
      {@attach focusTrap(() => ({ active: open, onEscape: onClose }))}
    >
      <header class="modal-head">
        <div>
          <h2 id="theme-modal-title" class="modal-title">Temi e gradienti</h2>
          <p class="modal-sub">
            8 temi predefiniti a gradiente lineare + tema personalizzato con verifica reale WCAG AA.
          </p>
        </div>

        <div class="modal-head-right">
          <span
            class={['wcag-badge mono', activeTheme.contrast.passesAA && 'pass']}
            data-testid="active-wcag-badge"
            title="Contrasto minimo reale verificato su testo primario, secondario, attenuato e avvisi lungo l'intero gradiente"
          >
            {activeTheme.contrast.passesAA ? 'WCAG AA' : 'Contrasto'} ·
            {activeTheme.contrast.minOverallContrast.toFixed(1).replace('.', ',')}:1
          </span>
          <button type="button" class="btn-close" data-autofocus onclick={onClose}>Chiudi</button>
        </div>
      </header>

      <ToastStack toasts={[]} {errorBanner} onDismissToast={() => {}} {onDismissError} />

      <div class="preset-grid">
        {#each presetThemes as item (item.def.id)}
          <button
            type="button"
            class={['preset-card', themeSetting.preset === item.def.id && 'selected']}
            data-testid="theme-preset-{item.def.id}"
            onclick={() => onSelectPreset(item.def.id)}
          >
            <div class="mini-chamber-box">
              <canvas
                {@attach attachMiniCanvas(item.def.id)}
                width="240"
                height="86"
                class="mini-chamber-canvas"
              ></canvas>
              <span class="polarity-pill">{item.def.polarity === 'light' ? 'Chiaro' : 'Scuro'}</span>
            </div>
            <div class="preset-meta">
              <div class="preset-name-row">
                <span class="preset-name">{item.def.name}</span>
                <span class="preset-swatches">
                  <span class="swatch-dot" style:background={item.resolved.accentDecode}></span>
                  <span class="swatch-dot" style:background={item.resolved.accentPrefill}></span>
                </span>
              </div>
              <div class="preset-sub-row">
                <span class="preset-char">{item.def.character}</span>
                <span class="preset-cr mono">
                  {item.resolved.contrast.minOverallContrast.toFixed(1).replace('.', ',')}:1
                </span>
              </div>
            </div>
          </button>
        {/each}
      </div>

      <section class="custom-section" aria-label="Tema personalizzato">
        <div class="custom-head">
          <div>
            <h3 class="custom-title">Tema personalizzato</h3>
            <p class="custom-hint">
              Il gradiente vive su sfondo, camera e accenti; polarità, superfici e testi si calibrano
              automaticamente per restare almeno 4,5:1 su ogni punto del gradiente.
            </p>
          </div>
          <button
            type="button"
            class="btn-apply-custom"
            data-testid="apply-custom-theme"
            onclick={submitCustom}
          >
            Usa personalizzato
          </button>
        </div>

        <div class="custom-body">
          <div class="custom-controls">
            <label class="field">
              <span class="field-lbl">Colore iniziale</span>
              <div class="color-row">
                <input
                  type="color"
                  aria-label="Selettore colore iniziale"
                  value={normalizeHex(customFrom, DEFAULT_CUSTOM_THEME.from)}
                  oninput={(e) => {
                    customFrom = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                  }}
                />
                <input
                  type="text"
                  class="hex-input mono"
                  value={customFrom}
                  maxlength={7}
                  aria-label="Codice esadecimale colore iniziale"
                  oninput={(e) => {
                    customFrom = (e.currentTarget as HTMLInputElement).value;
                  }}
                />
              </div>
            </label>

            <label class="field">
              <span class="field-lbl">Colore finale</span>
              <div class="color-row">
                <input
                  type="color"
                  aria-label="Selettore colore finale"
                  value={normalizeHex(customTo, DEFAULT_CUSTOM_THEME.to)}
                  oninput={(e) => {
                    customTo = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                  }}
                />
                <input
                  type="text"
                  class="hex-input mono"
                  value={customTo}
                  maxlength={7}
                  aria-label="Codice esadecimale colore finale"
                  oninput={(e) => {
                    customTo = (e.currentTarget as HTMLInputElement).value;
                  }}
                />
              </div>
            </label>

            <label class="field angle-field">
              <span class="field-lbl">Angolo <strong class="mono">{customAngle}°</strong></span>
              <input
                type="range"
                min="0"
                max="359"
                step="1"
                bind:value={customAngle}
                aria-label="Angolo del gradiente"
              />
            </label>
          </div>

          <div class="custom-preview-box">
            <canvas
              {@attach attachMiniCanvas('custom')}
              width="240"
              height="86"
              class="mini-chamber-canvas"
            ></canvas>
            <div class="custom-cr-line mono">
              <span>
                Contrasto minimo: {customPreview.contrast.minOverallContrast.toFixed(1).replace('.', ',')}:1
              </span>
              {#if customPreview.contrast.veilApplied}
                <span class="veil-note">Velo di contrasto attivo</span>
              {:else}
                <span>{customPreview.polarity === 'light' ? 'Polarità chiara' : 'Polarità scura'}</span>
              {/if}
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.58);
    backdrop-filter: blur(6px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    z-index: 60;
  }

  .theme-modal {
    width: min(960px, 100%);
    max-height: 92vh;
    overflow-y: auto;
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    padding: 20px 22px 22px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
    display: flex;
    flex-direction: column;
    gap: 18px;
    color: var(--ink-primary);
  }

  .modal-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }

  .modal-title {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .modal-sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-secondary);
  }

  .modal-head-right {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
  }

  .wcag-badge {
    font-size: 12px;
    padding: 4px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
  }

  .wcag-badge.pass {
    border-color: var(--accent-ok);
    color: var(--accent-ok);
  }

  .btn-close {
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-close:hover {
    background: var(--bg-hover);
  }

  .preset-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
  }

  .preset-card {
    display: flex;
    flex-direction: column;
    padding: 0;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    overflow: hidden;
    text-align: left;
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-spring), transform var(--dur-fast) var(--ease-spring);
  }

  .preset-card:hover {
    border-color: var(--border-strong);
    transform: translateY(-1px);
  }

  .preset-card.selected {
    border-color: var(--accent-decode);
    box-shadow: 0 0 0 1px var(--accent-decode);
  }

  .mini-chamber-box {
    position: relative;
    width: 100%;
    aspect-ratio: 240 / 86;
    overflow: hidden;
    border-bottom: 1px solid var(--border-hairline);
  }

  .mini-chamber-canvas {
    width: 100%;
    height: 100%;
    display: block;
  }

  .polarity-pill {
    position: absolute;
    top: 6px;
    right: 6px;
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 3px;
    background: rgba(12, 12, 12, 0.65);
    color: #f4f2ee;
  }

  .preset-meta {
    padding: 9px 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .preset-name-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .preset-name {
    font-size: 13px;
    font-weight: 650;
    color: var(--ink-primary);
    min-width: 0;
    line-height: 1.25;
  }

  .preset-swatches {
    display: inline-flex;
    gap: 4px;
  }

  .swatch-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
  }

  .preset-sub-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11.5px;
    color: var(--ink-secondary);
  }

  .preset-char {
    line-height: 1.3;
    min-width: 0;
  }

  .preset-cr {
    font-size: 11px;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .custom-section {
    border-top: 1px solid var(--border-hairline);
    padding-top: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .custom-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
  }

  .custom-title {
    margin: 0;
    font-size: 14.5px;
    font-weight: 700;
  }

  .custom-hint {
    margin: 3px 0 0;
    font-size: 12.5px;
    color: var(--ink-secondary);
    max-width: 60ch;
  }

  .btn-apply-custom {
    padding: 7px 14px;
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
    font-size: 12.5px;
    font-weight: 650;
    cursor: pointer;
    flex-shrink: 0;
  }

  .custom-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 300px;
    gap: 16px;
    align-items: center;
  }

  .custom-controls {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field-lbl {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  .color-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .color-row input[type='color'] {
    width: 34px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
  }

  .hex-input {
    width: 100%;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12.5px;
  }

  .angle-field input[type='range'] {
    width: 100%;
    accent-color: var(--accent-decode);
    margin-top: 6px;
  }

  .custom-preview-box {
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg-surface);
  }

  .custom-cr-line {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    padding: 7px 10px;
    font-size: 11px;
    line-height: 1.35;
    color: var(--ink-secondary);
    border-top: 1px solid var(--border-hairline);
  }
  .custom-cr-line > span {
    white-space: nowrap;
  }

  .veil-note {
    color: var(--accent-warn-ink);
  }

  @media (max-width: 820px) {
    .preset-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .custom-body {
      grid-template-columns: 1fr;
    }

    .custom-controls {
      grid-template-columns: 1fr;
    }
  }
</style>
