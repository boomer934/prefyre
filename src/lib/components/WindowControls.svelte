<script lang="ts">
  import { onMount } from 'svelte';
  import type { AppStateStore } from '../state/appState.svelte';
  import {
    getWindowMaximized,
    minimizeWindow,
    subscribeWindowMaximized,
    toggleMaximizeWindow,
  } from '../utils/windowControls';

  /**
   * Comandi della finestra, fuori da `.app-shell`: restano sopra lo scrim e non diventano
   * `inert` con un foglio aperto, così rispondono al primo clic.
   */
  let { store }: { store: AppStateStore } = $props();

  let isMaximized = $state(false);

  // Evidenziazione sotto il puntatore gestita a mano: in WebView2 la finestra si riduce prima di
  // `mouseleave` e `:hover` resta acceso al ripristino. Si accende solo se il puntatore si muove.
  let hot = $state<string | null>(null);
  const release = () => (hot = null);
  const hover = (id: string) => ({
    'data-hot': hot === id ? '' : undefined,
    onpointermove: () => (hot = id),
    onpointerleave: release,
  });
  /** Dopo un clic da puntatore il pulsante lascia il focus; da tastiera (`detail` 0) lo tiene. */
  function afterClick(e: MouseEvent): void {
    release();
    if (e.detail > 0) (e.currentTarget as HTMLButtonElement).blur();
  }

  onMount(() => {
    let unsub: (() => void) | undefined;
    let disposed = false;
    void getWindowMaximized().then((max) => {
      if (!disposed) isMaximized = max;
    });
    void subscribeWindowMaximized((max) => {
      if (!disposed) isMaximized = max;
    }).then((fn) => {
      if (disposed) fn();
      else unsub = fn;
    });
    return () => {
      disposed = true;
      unsub?.();
    };
  });
</script>

<svelte:window onblur={release} />
<svelte:document onvisibilitychange={() => document.hidden && release()} />

<div class="caption">
  <button
    type="button"
    aria-label="Riduci a icona"
    title="Riduci a icona"
    {...hover('min')}
    onclick={(e) => {
      afterClick(e);
      void minimizeWindow();
    }}
  >
    <svg viewBox="0 0 10 10" aria-hidden="true">
      <path d="M0 5.5h10" />
    </svg>
  </button>
  <button
    type="button"
    aria-label={isMaximized ? 'Ripristina' : 'Ingrandisci'}
    title={isMaximized ? 'Ripristina' : 'Ingrandisci'}
    {...hover('max')}
    onclick={(e) => {
      afterClick(e);
      void toggleMaximizeWindow().then((max) => (isMaximized = max));
    }}
  >
    {#if isMaximized}
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <rect x="0.5" y="2.5" width="7" height="7" rx="1" />
        <path d="M2.5 2.5V1.5A1 1 0 0 1 3.5.5h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" />
      </svg>
    {:else}
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <rect x="0.5" y="0.5" width="9" height="9" rx="1.5" />
      </svg>
    {/if}
  </button>
  <button
    type="button"
    aria-label="Chiudi"
    title="Chiudi"
    {...hover('close')}
    onclick={(e) => {
      afterClick(e);
      void store.requestAppClose();
    }}
  >
    <svg viewBox="0 0 10 10" aria-hidden="true">
      <path d="M0 0l10 10M10 0L0 10" />
    </svg>
  </button>
</div>
