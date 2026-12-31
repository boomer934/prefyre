<script lang="ts">
  import type { AppSettings } from '../contract';
  import { fmtDec } from '../format';
  import type { GlobalErrorBanner } from '../state/appState.svelte';
  import {
    DEFAULT_CUSTOM_THEME,
    normalizeHex,
    resolveCustomTheme,
    resolvePresetTheme,
    THEME_PRESETS,
    type ResolvedTheme,
  } from '../themes';
  import { focusTrap } from '../utils/focusTrap';
  import ToastStack from './ToastStack.svelte';

  interface Props {
    open: boolean;
    themeSetting: AppSettings['theme'];
    activeTheme: ResolvedTheme;
    onSelectPreset: (presetId: string) => void;
    onApplyCustom: (custom: { from: string; to: string; angleDeg: number }) => void;
    onClose: () => void;
    errorBanner?: GlobalErrorBanner | null;
    onDismissError?: () => void;
  }

  let {
    open,
    themeSetting,
    activeTheme,
    onSelectPreset,
    onApplyCustom,
    onClose,
    errorBanner = null,
    onDismissError = () => {},
  }: Props = $props();

  let customFrom = $state(DEFAULT_CUSTOM_THEME.from);
  let customTo = $state(DEFAULT_CUSTOM_THEME.to);
  let customAngle = $state(DEFAULT_CUSTOM_THEME.angleDeg);

  $effect(() => {
    if (open && themeSetting.custom) {
      customFrom = themeSetting.custom.from;
      customTo = themeSetting.custom.to;
      customAngle = themeSetting.custom.angleDeg;
    }
  });

  const presetThemes = THEME_PRESETS.map((def) => ({
    def,
    resolved: resolvePresetTheme(def.id),
  }));

  const customPreview = $derived(
    resolveCustomTheme({
      from: normalizeHex(customFrom, DEFAULT_CUSTOM_THEME.from),
      to: normalizeHex(customTo, DEFAULT_CUSTOM_THEME.to),
      angleDeg: customAngle,
    }),
  );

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
    class="scrim"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-modal-title"
      style="width: 700px"
      data-testid="theme-picker-modal"
      {@attach focusTrap(() => ({ active: open, onEscape: onClose }))}
    >
      <div class="row">
        <h2 id="theme-modal-title" class="grow">Temi</h2>
        <span class="sub num" data-testid="active-wcag-badge">
          {activeTheme.name}, contrasto minimo {fmtDec(activeTheme.contrast.minOverallContrast)}:1
        </span>
      </div>

      {#if errorBanner}
        <div style="margin-top: 14px">
          <ToastStack toasts={[]} {errorBanner} onDismissToast={() => {}} {onDismissError} />
        </div>
      {/if}

      <div class="body">
        <div class="themes" role="group" aria-label="Temi predefiniti">
          {#each presetThemes as item (item.def.id)}
            <button
              type="button"
              aria-pressed={themeSetting.preset === item.def.id}
              data-testid="theme-preset-{item.def.id}"
              onclick={() => onSelectPreset(item.def.id)}
            >
              <i
                style="background: linear-gradient({item.def.angleDeg}deg, {item.def.from}, {item.def.to})"
              ></i>
              <b>{item.def.name}</b>
              <span class="sub">{item.resolved.polarity === 'light' ? 'Chiaro' : 'Scuro'}</span>
            </button>
          {/each}
        </div>

        <div class="gh">
          <h2>Personalizzato</h2>
          <span class="sub num">
            {customPreview.polarity === 'light' ? 'Chiaro' : 'Scuro'}, contrasto minimo {fmtDec(customPreview.contrast.minOverallContrast)}:1{#if customPreview.contrast.veilApplied}, colori {customPreview.polarity === 'light' ? 'schiariti' : 'scuriti'} per la leggibilità{/if}
          </span>
        </div>

        <div class="row" style="gap: 18px; align-items: stretch">
          <i
            aria-hidden="true"
            style="width: 150px; flex: none; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line-2); background: linear-gradient({customAngle}deg, {customPreview.from}, {customPreview.to})"
          ></i>

          <div class="grp grow">
            <div class="li">
              <span class="lab">Colore iniziale</span>
              <input
                type="color"
                class="chip-c"
                value={normalizeHex(customFrom, DEFAULT_CUSTOM_THEME.from)}
                aria-label="Colore iniziale"
                oninput={(e) => {
                  customFrom = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                }}
              />
              <input
                class="field mono"
                style="width: 96px"
                value={customFrom}
                maxlength={7}
                aria-label="Colore iniziale, codice"
                oninput={(e) => {
                  customFrom = (e.currentTarget as HTMLInputElement).value;
                }}
              />
            </div>

            <div class="li">
              <span class="lab">Colore finale</span>
              <input
                type="color"
                class="chip-c"
                value={normalizeHex(customTo, DEFAULT_CUSTOM_THEME.to)}
                aria-label="Colore finale"
                oninput={(e) => {
                  customTo = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                }}
              />
              <input
                class="field mono"
                style="width: 96px"
                value={customTo}
                maxlength={7}
                aria-label="Colore finale, codice"
                oninput={(e) => {
                  customTo = (e.currentTarget as HTMLInputElement).value;
                }}
              />
            </div>

            <div class="li">
              <span class="lab">Angolo</span>
              <input
                type="range"
                min="0"
                max="360"
                step="1"
                bind:value={customAngle}
                style="--v: {customAngle / 3.6}%"
                aria-label="Angolo del gradiente"
              />
              <span class="num" style="width: 40px; text-align: right">{customAngle}°</span>
            </div>
          </div>
        </div>
      </div>

      <div class="foot">
        <button
          type="button"
          class="btn"
          data-testid="apply-custom-theme"
          onclick={submitCustom}
        >
          Usa personalizzato
        </button>
        <button type="button" class="btn pri" data-autofocus onclick={onClose}>
          Fine
        </button>
      </div>
    </div>
  </div>
{/if}
