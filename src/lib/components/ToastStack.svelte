<script lang="ts">
  import { untrack } from 'svelte';
  import type { GlobalErrorBanner, ToastItem } from '../state/appState.svelte';
  import AppIcon from './AppIcon.svelte';

  interface Props {
    toasts: ToastItem[];
    errorBanner?: GlobalErrorBanner | null;
    onDismissToast: (id: string) => void;
    onDismissError?: () => void;
  }

  let {
    toasts,
    errorBanner = null,
    onDismissToast,
    onDismissError = () => {},
  }: Props = $props();

  const orderedToasts = $derived([...toasts].reverse());

  // Se ne vedono due (prima gli errori, poi i più recenti): gli altri stanno dietro «Altri N»
  const MAX_VISIBLE = 2;
  let expanded = $state(false);
  const shown = $derived.by(() => {
    if (expanded) return orderedToasts;
    const errors = orderedToasts.filter((t) => t.tone === 'err');
    const others = orderedToasts.filter((t) => t.tone !== 'err');
    const picked = new Set([...errors, ...others].slice(0, MAX_VISIBLE));
    return orderedToasts.filter((t) => picked.has(t));
  });
  const floating = $derived(shown.filter((t) => t.tone !== 'err'));
  const errors = $derived(shown.filter((t) => t.tone === 'err'));
  const extra = $derived(Math.max(0, orderedToasts.length - MAX_VISIBLE));
  $effect(() => {
    if (extra === 0) expanded = false;
  });

  // Solo gli errori riservano spazio: la schermata si accorcia di quanto occupano
  let errorHeight = $state(0);
  $effect(() => {
    // nei dialoghi c'è solo il banner: lo spazio lo misura la pila dell'app
    if (errorBanner) return;
    const h = errors.length > 0 ? errorHeight + 16 : 0;
    document.documentElement.style.setProperty('--toast-h', `${h}px`);
  });

  // Un avviso normale non sposta nulla: se nell'angolo c'è un comando, sale lui sopra il comando
  let floatEl: HTMLDivElement | undefined = $state();
  let lift = $state(0);

  type Box = { left: number; right: number; top: number; bottom: number };
  const CONTROLS = ':is(button, input, select, textarea, a[href])';

  /** Riquadri dei comandi dentro `scope`, ritagliati a ciò che si vede davvero. */
  function commandBoxes(scope: string): Box[] {
    const controls = document.querySelectorAll(`${scope} ${CONTROLS}`);
    return [...controls].map((el) => {
      let { left, right, top, bottom } = el.getBoundingClientRect();
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).overflowY === 'visible') continue;
        const c = a.getBoundingClientRect();
        left = Math.max(left, c.left);
        right = Math.min(right, c.right);
        top = Math.max(top, c.top);
        bottom = Math.min(bottom, c.bottom);
      }
      return { left, right, top, bottom };
    }).filter((r) => r.right > r.left && r.bottom > r.top);
  }

  function dodge(): void {
    // sotto il puntatore non si muove: lo si sta per chiudere o premere
    if (!floatEl || floatEl.querySelector(':hover')) return;
    const own = floatEl.getBoundingClientRect();
    const base = own.bottom + lift;

    /** Di quanto salire per non toccare nessun riquadro; `null` se non c'è posto. */
    function liftOver(boxes: Box[]): number | null {
      let bottom = base;
      for (;;) {
        const top = bottom - own.height;
        const hits = boxes.filter((r) => r.left < own.right && r.right > own.left && r.top < bottom && r.bottom > top);
        if (hits.length === 0) return top < 0 ? null : Math.round(base - bottom);
        bottom = Math.min(...hits.map((r) => r.top)) - 4;
      }
    }

    // con un foglio aperto ciò che sta dietro non si usa: se non c'è posto per tutti, contano i suoi comandi
    const sheet = [...commandBoxes('[aria-modal="true"]'), ...commandBoxes('.caption')];
    // in mancanza d'altro si sta almeno sopra i pulsanti in fondo al foglio; senza fogli resta nell'angolo
    lift =
      liftOver([...commandBoxes('.app-shell'), ...sheet]) ??
      liftOver(sheet) ??
      liftOver(commandBoxes('[aria-modal="true"] .foot')) ??
      0;
  }

  $effect(() => {
    if (floating.length === 0) {
      lift = 0;
      return;
    }
    // la schermata sotto può cambiare o scorrere mentre l'avviso è visibile
    const first = requestAnimationFrame(() => untrack(dodge));
    const again = setInterval(dodge, 200);
    return () => {
      cancelAnimationFrame(first);
      clearInterval(again);
    };
  });

  function dotClass(tone: ToastItem['tone']): string {
    if (tone === 'ok') return 'ok';
    if (tone === 'warn') return 'warn';
    if (tone === 'err') return 'err';
    return '';
  }
</script>

{#if errorBanner}
  <div class="avviso" role="alert" data-testid="global-error-banner">
    <div class="err-copy">
      <strong>{errorBanner.title}</strong>
      <p class="sub">{errorBanner.cause}</p>
      <p class="sub">{errorBanner.suggestion}</p>
    </div>
    <div class="row">
      {#if errorBanner.actionLabel && errorBanner.onAction}
        <button
          type="button"
          class="btn"
          onclick={() => {
            errorBanner.onAction?.();
            onDismissError();
          }}
        >
          {errorBanner.actionLabel}
        </button>
      {/if}
      <button type="button" class="btn plain" onclick={onDismissError}>Chiudi</button>
    </div>
  </div>
{/if}

{#snippet item(t: ToastItem)}
  <div class="toast" role={t.tone === 'err' ? 'alert' : 'status'}>
    <i class={['dot', dotClass(t.tone)]} aria-hidden="true"></i>
    <div class="grow toast-text">
      <strong>{t.title}</strong>
      {#if t.detail}
        <div class="sub">{t.detail}</div>
      {/if}
    </div>
    {#if t.actionLabel && t.onAction}
      <button
        type="button"
        class="btn"
        onclick={() => {
          const id = t.id;
          t.onAction?.();
          onDismissToast(id);
        }}
      >
        {t.actionLabel}
      </button>
    {/if}
    <button
      type="button"
      class="ib"
      aria-label="Chiudi notifica"
      title="Chiudi notifica"
      onclick={() => onDismissToast(t.id)}
    >
      <AppIcon name="x" size="sm" />
    </button>
  </div>
{/snippet}

{#snippet more()}
  {#if extra > 0}
    <button type="button" class="btn toast-more" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
      {expanded ? 'Mostra meno' : `Altri ${extra}`}
    </button>
  {/if}
{/snippet}

{#if orderedToasts.length > 0}
  <div class="toast-stack-layer" aria-live="polite" aria-label="Notifiche" data-testid="toast-stack">
    <div class="toasts-float" bind:this={floatEl} style:--lift="{lift}px">
      {#each floating as t (t.id)}
        {@render item(t)}
      {/each}
      {#if errors.length === 0}{@render more()}{/if}
    </div>
    {#if errors.length > 0}
      <div class="toasts-err" bind:offsetHeight={errorHeight}>
        {#each errors as t (t.id)}
          {@render item(t)}
        {/each}
        {@render more()}
      </div>
    {/if}
  </div>
{/if}

<style>
  .err-copy {
    display: grid;
    gap: 2px;
  }

  .toast-text {
    overflow-wrap: anywhere;
  }

  .toast-text strong {
    display: block;
    font-weight: 550;
  }

  .toast-text .sub {
    margin-top: 2px;
  }
</style>
