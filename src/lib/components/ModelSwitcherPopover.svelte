<script lang="ts">
  import type { EngineKind } from '../contract';
  import { engineLabel, fmtContextShort, fmtDec, fmtGb } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import AppIcon from './AppIcon.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const ENGINE_FILTERS: readonly { id: 'all' | EngineKind; label: string }[] = [
    { id: 'all', label: 'Tutti' },
    { id: 'basalt', label: 'Basalt' },
    { id: 'llamacpp', label: 'llama.cpp' },
    { id: 'fermion', label: 'Fermion' },
    { id: 'strata', label: 'Strata' },
    { id: 'ollama', label: 'Ollama' },
  ];

  let query = $state('');
  let engineFilter = $state<'all' | EngineKind>('all');
  let popEl: HTMLDivElement | undefined = $state();
  let searchEl: HTMLInputElement | undefined = $state();
  let popStyle = $state('');

  const isBusy = $derived(store.runState.state !== 'idle' && store.runState.state !== 'failed');
  const isReady = $derived(store.runState.state === 'ready');

  const blockedCount = $derived(store.models.filter((m) => !m.startable).length);

  const filteredModels = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return store.models
      .filter((m) => {
        if (!m.startable) return false;
        if (engineFilter !== 'all' && m.manifest.engine !== engineFilter) return false;
        if (!q) return true;
        return (
          `${m.manifest.name} ${m.manifest.id} ${m.manifest.quantization ?? ''} ${engineLabel(m.manifest.engine)}`
            .toLowerCase()
            .includes(q)
        );
      })
      .sort((a, b) => {
        const aLive = isModelLive(a.manifest.id) ? 1 : 0;
        const bLive = isModelLive(b.manifest.id) ? 1 : 0;
        if (aLive !== bLive) return bLive - aLive;
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
        return (b.bestDecodeTps ?? 0) - (a.bestDecodeTps ?? 0);
      })
      .map((m) => ({
        model: m,
        id: m.manifest.id,
        live: isModelLive(m.manifest.id),
        hasMemoryRisk: m.issues.some((i) => i.code === 'memory-risk'),
      }));
  });

  const engineIndex = $derived(Math.max(0, ENGINE_FILTERS.findIndex((e) => e.id === engineFilter)));

  function isModelLive(id: string): boolean {
    const rs = store.runState;
    if (rs.state === 'idle' || rs.state === 'failed') return false;
    return rs.modelId === id;
  }

  function specText(m: (typeof store.models)[number]): string {
    return `${engineLabel(m.manifest.engine)} · ${m.manifest.quantization ?? '—'} · ${fmtContextShort(m.manifest.settings.contextTokens)} · ${fmtGb(m.sizeBytes)}`;
  }

  function updatePosition(): void {
    const anchor = document.getElementById('b-now');
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = Math.min(480, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const top = r.bottom + 6;
    const originX = r.left + r.width / 2 - left;
    popStyle = `width:${w}px;left:${left}px;top:${top}px;max-height:min(560px,calc(100vh - 76px));transform-origin:${originX}px 0;`;
  }

  function closeAndRestore(): void {
    store.closePopover();
    document.getElementById('b-now')?.focus();
  }

  function handleKeyDown(ev: KeyboardEvent): void {
    if (!popEl) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closeAndRestore();
      return;
    }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const buttons = Array.from(popEl.querySelectorAll<HTMLButtonElement>('.srow .btn'));
    if (buttons.length === 0) return;
    ev.preventDefault();
    const cur = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'ArrowDown') buttons[(cur + 1) % buttons.length].focus();
    else buttons[(cur <= 0 ? buttons.length : cur) - 1].focus();
  }

  $effect(() => {
    if (store.activePopover !== 'now') return;
    query = '';
    updatePosition();
    requestAnimationFrame(() => {
      updatePosition();
      searchEl?.focus();
    });

    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      const anchor = document.getElementById('b-now');
      if (popEl?.contains(target) || anchor?.contains(target)) return;
      store.closePopover();
    };
    const onResize = () => updatePosition();

    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  });
</script>

{#if store.activePopover === 'now'}
  <div
    bind:this={popEl}
    class="pop"
    role="dialog"
    tabindex="-1"
    aria-label="Cambia modello"
    data-testid="model-switcher-popover"
    style={popStyle}
    onkeydown={handleKeyDown}
  >
    <div class="sw-h">
      <label class="search">
        <AppIcon name="search" size="sm" />
        <input
          bind:this={searchEl}
          class="field"
          type="search"
          bind:value={query}
          placeholder="Cerca modelli, motori o quantizzazioni"
          aria-label="Cerca modelli"
        />
      </label>

      <div
        class="seg wide"
        role="group"
        aria-label="Filtra per motore"
        style="--n:{ENGINE_FILTERS.length};--k:{engineIndex}"
      >
        {#each ENGINE_FILTERS as f (f.id)}
          <button
            type="button"
            aria-pressed={engineFilter === f.id}
            onclick={() => (engineFilter = f.id)}
          >
            {f.label}
          </button>
        {/each}
      </div>
    </div>

    <ul class="sw-l">
      {#each filteredModels as entry (entry.id)}
        <li class="srow">
          <div style="min-width: 0">
            <b>
              {#if entry.live}
                <i class={['dot', isReady ? 'ok' : 'warn']} aria-hidden="true"></i>
              {/if}
              <span class="nm-full" title={entry.model.manifest.name}>{entry.model.manifest.name}</span>
            </b>
            <span class="sub cut" style="display: block">
              {#if entry.hasMemoryRisk}
                <span class="warn">Rischio memoria RAM</span> ·
              {/if}
              {specText(entry.model)}
            </span>
          </div>
          <span class="num sub">
            {entry.model.bestDecodeTps !== null ? `${fmtDec(entry.model.bestDecodeTps)} tok/s` : ''}
          </span>
          {#if entry.live}
            {#if store.isExternalEngine}
              <button
                type="button"
                class="btn"
                onclick={() => {
                  store.closePopover();
                  void store.detachExternal();
                }}
              >
                Scollega
              </button>
            {:else}
              <button
                type="button"
                class="btn"
                onclick={() => {
                  store.closePopover();
                  void store.stopModel();
                }}
              >
                {store.runState.state === 'starting' ? 'Annulla' : 'Ferma'}
              </button>
            {/if}
          {:else}
            <button
              type="button"
              class="btn"
              onclick={() => {
                store.closePopover();
                void store.startModel(entry.id);
              }}
            >
              {isBusy ? 'Cambia' : 'Avvia'}
            </button>
          {/if}
        </li>
      {:else}
        <li class="dim" style="padding: 22px; text-align: center">
          {engineFilter === 'strata'
            ? 'Nessun profilo Strata avviabile.'
            : 'Nessun modello avviabile corrisponde al filtro.'}
        </li>
      {/each}
    </ul>

    <div class="sw-f">
      <span class="sub num">
        {blockedCount} {blockedCount === 1 ? 'profilo con blocchi' : 'profili con blocchi'}
      </span>
      <span class="row">
        {#if store.externalEngines.length > 0}
          <button
            type="button"
            class="btn plain"
            onclick={() => {
              store.closePopover();
              void store.openExternalEngineDialog();
            }}
          >
            Motore esterno
          </button>
        {/if}
        <button
          type="button"
          class="btn plain"
          onclick={() => {
            store.closePopover();
            store.activeView = 'library';
          }}
        >
          Apri la Libreria
        </button>
      </span>
    </div>
  </div>
{/if}
