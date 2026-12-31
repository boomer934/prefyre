<script lang="ts">
  import { onMount } from 'svelte';
  import { fmtDec, fmtPct } from '../format';
  import type { AppStateStore, NavView } from '../state/appState.svelte';
  import AppIcon from './AppIcon.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const VIEW_TITLES: Record<NavView, string> = {
    monitor: 'Monitoraggio',
    library: 'Libreria',
    harnesses: 'Harness',
    bench: 'Velocità',
    chat: 'Chat rapida',
    settings: 'Impostazioni',
  };

  type RunMode = 'idle' | 'starting' | 'stopping' | 'failed' | 'ready' | 'prefill' | 'decode' | 'unknown';

  const PHASE_META: Record<RunMode, { label: string; dot: string }> = {
    idle: { label: 'Fermo', dot: 'off' },
    starting: { label: 'Caricamento', dot: 'warn' },
    stopping: { label: 'Arresto in corso', dot: 'warn' },
    failed: { label: 'Errore avvio', dot: 'err' },
    ready: { label: 'Pronto in attesa', dot: 'ok' },
    prefill: { label: 'Lettura del prompt', dot: 'ok' },
    decode: { label: 'Decode attivo', dot: 'ok' },
    unknown: { label: 'Attività non disponibile', dot: '' },
  };

  let windowWidth = $state(typeof window !== 'undefined' ? window.innerWidth : 1440);

  const isDocked = $derived(
    store.activeView === 'monitor' && store.detailsOpen && windowWidth >= 1240,
  );

  const mode = $derived.by<RunMode>(() => {
    const rs = store.runState;
    if (rs.state !== 'ready') return rs.state;
    const activity = store.latestTick?.inference?.activity ?? null;
    if (!activity) return 'unknown';
    return activity === 'idle' ? 'ready' : activity;
  });

  const phase = $derived(PHASE_META[mode]);

  const displayName = $derived(
    store.isExternalEngine && !store.activeModel
      ? 'Motore esterno'
      : (store.activeModel?.manifest.name ?? 'Nessun modello acceso'),
  );

  const liveValue = $derived.by(() => {
    const inf = store.latestTick?.inference;
    if (mode === 'decode' && inf?.decodeTps !== null && inf?.decodeTps !== undefined) {
      return `${fmtDec(inf.decodeTps)} tok/s`;
    }
    if (mode === 'prefill' && inf?.prefillProgress !== null && inf?.prefillProgress !== undefined) {
      return fmtPct(inf.prefillProgress);
    }
    if (mode === 'starting' && store.runState.state === 'starting' && store.runState.progress !== null) {
      return fmtPct(store.runState.progress);
    }
    return '';
  });

  const progressRatio = $derived.by<number | null>(() => {
    if (mode === 'starting' && store.runState.state === 'starting') {
      return store.runState.progress;
    }
    if (mode === 'prefill') {
      return store.latestTick?.inference?.prefillProgress ?? null;
    }
    return null;
  });

  const isIndeterminate = $derived(
    mode === 'starting' && store.runState.state === 'starting' && store.runState.progress === null,
  );

  onMount(() => {
    const onResize = () => {
      windowWidth = window.innerWidth;
    };
    window.addEventListener('resize', onResize);


    return () => {
      window.removeEventListener('resize', onResize);
    };
  });
</script>

<header
  class={['tb', store.activeView !== 'monitor' && 'solid', isDocked && 'docked']}
  data-tauri-drag-region
>
  <div class="tb-l" data-tauri-drag-region>
    <button
      type="button"
      class="ib"
      aria-label="Barra laterale (Ctrl B)"
      title="Barra laterale (Ctrl B)"
      onclick={() => store.toggleSidebar()}
    >
      <AppIcon name="side" />
    </button>
    <b class="cut" data-tauri-drag-region>{VIEW_TITLES[store.activeView]}</b>
  </div>

  <div class="now" data-tauri-drag-region>
    <button
      type="button"
      class="now-c"
      id="b-now"
      data-testid="model-switcher-trigger"
      aria-haspopup="dialog"
      aria-expanded={store.activePopover === 'now'}
      title="Cambia modello"
      onclick={() => store.togglePopover('now')}
    >
      <i class={['dot', phase.dot]} aria-hidden="true"></i>
      <strong class="cut">{displayName}</strong>
      <span class="sub cut">{mode === 'idle' ? 'Scegli un modello' : phase.label}</span>
      {#if liveValue}
        <span class="v num">{liveValue}</span>
      {/if}
      <AppIcon name="updown" size="sm" />
      {#if isIndeterminate}
        <i class="p ind" aria-hidden="true"></i>
      {:else if progressRatio !== null}
        <i
          class="p"
          aria-hidden="true"
          style:width="{Math.max(0, Math.min(100, progressRatio * 100))}%"
        ></i>
      {/if}
    </button>

    {#if store.isExternalEngine}
      <button
        type="button"
        class="ib"
        aria-label="Scollega il motore esterno senza chiuderlo"
        title="Scollega il motore esterno senza chiuderlo"
        onclick={() => void store.detachExternal()}
      >
        <AppIcon name="x" />
      </button>
    {:else if store.runState.state === 'ready' || store.runState.state === 'starting'}
      <button
        type="button"
        class="ib stop"
        aria-label={store.runState.state === 'starting'
          ? 'Annulla caricamento'
          : `Ferma ${displayName}`}
        title={store.runState.state === 'starting'
          ? 'Annulla caricamento'
          : `Ferma ${displayName}`}
        onclick={() => void store.stopModel()}
      >
        <AppIcon name="stop" />
      </button>
    {/if}
  </div>

  <div class="tb-r" data-tauri-drag-region>
    <button
      type="button"
      class="ib"
      aria-label="Comandi rapidi (Ctrl K)"
      title="Comandi rapidi (Ctrl K)"
      onclick={() => {
        store.closePopover();
        store.cmdOpen = true;
      }}
    >
      <AppIcon name="search" />
    </button>

    {#if store.activeView === 'monitor'}
      <button
        type="button"
        class="ib"
        aria-label="Dettagli (Ctrl I)"
        title="Dettagli (Ctrl I)"
        aria-pressed={store.detailsOpen}
        onclick={() => store.toggleDetails()}
      >
        <AppIcon name="insp" />
      </button>
    {/if}

  </div>
</header>
