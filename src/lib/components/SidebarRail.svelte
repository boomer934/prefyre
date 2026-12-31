<script lang="ts" module>
  declare const __APP_BUILD__: boolean;
</script>

<script lang="ts">
  import { MOCK_SCENARIOS, type MockScenarioId } from '../api';
  import { APP_NAME } from '../brand';
  import type { HarnessInfo } from '../contract';
  import { fmtDec, fmtGb, fmtInt } from '../format';
  import type { AppStateStore, NavView } from '../state/appState.svelte';
  import AppIcon, { type IconName } from './AppIcon.svelte';
  import BrandMark from './BrandMark.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const NAV_ITEMS: readonly { id: NavView; label: string; icon: IconName }[] = [
    { id: 'monitor', label: 'Monitoraggio', icon: 'pulse' },
    { id: 'library', label: 'Libreria', icon: 'lib' },
    { id: 'harnesses', label: 'Harness', icon: 'term' },
    { id: 'bench', label: 'Velocità', icon: 'gauge' },
    { id: 'chat', label: 'Chat rapida', icon: 'chat' },
    { id: 'settings', label: 'Impostazioni', icon: 'gear' },
  ];

  let simBtnEl: HTMLButtonElement | undefined = $state();
  let simPopEl: HTMLDivElement | undefined = $state();
  let simPopStyle = $state('');

  const favorites = $derived(
    store.models
      .filter((m) => m.favorite)
      .map((m) => ({
        model: m,
        live: isModelLive(m.manifest.id),
      })),
  );

  const openTerminals = $derived(
    store.terminals.map((t) => ({
      session: t,
      harness: harnessFor(t.harnessId),
    })),
  );

  const isBusy = $derived(store.runState.state !== 'idle' && store.runState.state !== 'failed');
  const isReady = $derived(store.runState.state === 'ready');

  const gpu = $derived(store.latestTick?.gpu ?? null);

  const gpuShortName = $derived.by(() => {
    if (!gpu?.name) return 'GPU';
    return gpu.name.replace(/^NVIDIA\s+GeForce\s+/i, '').trim() || gpu.name;
  });

  const vramRatio = $derived.by(() => {
    const used = gpu?.vramUsedBytes;
    const total = gpu?.vramTotalBytes;
    if (used === null || used === undefined || !total || total <= 0) return 0;
    return Math.max(0, Math.min(1, used / total));
  });

  const vramSummary = $derived.by(() => {
    const used = gpu?.vramUsedBytes;
    const total = gpu?.vramTotalBytes;
    if (used === null || used === undefined || !total || total <= 0) return 'Non disp.';
    return `${fmtDec(used / 1024 ** 3)} di ${fmtGb(total)}`;
  });

  const showMockScenarios = $derived(!__APP_BUILD__ && store.api.isMock);

  function isModelLive(id: string): boolean {
    const rs = store.runState;
    if (rs.state === 'idle' || rs.state === 'failed') return false;
    return rs.modelId === id;
  }

  function harnessFor(id: string): HarnessInfo | undefined {
    return store.harnesses.find((h) => h.id === id);
  }

  function harnessIcon(id: string): IconName {
    const h = harnessFor(id);
    if (h?.mode === 'window') return 'win';
    if (id === 'deepseek-harness') return 'globe';
    return 'term';
  }

  function folderBasename(path: string): string {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts.at(-1) ?? path;
  }

  function handleFavoriteClick(id: string, startable: boolean): void {
    if (isModelLive(id)) {
      store.activeView = 'monitor';
      return;
    }
    if (startable) {
      void store.startModel(id);
      return;
    }
    store.inspectModel(id);
    store.activeView = 'library';
  }

  function handleSelectScenario(id: MockScenarioId): void {
    store.selectScenario(id);
    store.closePopover();
    simBtnEl?.focus();
  }

  function updateSimPopPosition(): void {
    if (!simBtnEl || !simPopEl) return;
    const r = simBtnEl.getBoundingClientRect();
    const w = Math.min(Math.max(simPopEl.offsetWidth, 240), window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
    const maxH = Math.max(160, Math.min(window.innerHeight * 0.8, r.top - 14));
    simPopStyle = `left:${left}px;bottom:${window.innerHeight - r.top + 6}px;max-height:${maxH}px;overflow-y:auto;transform-origin:${r.left + r.width / 2 - left}px 100%;`;
  }

  function handleSimKeyDown(ev: KeyboardEvent): void {
    if (!simPopEl) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      store.closePopover();
      simBtnEl?.focus();
      return;
    }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp' && ev.key !== 'Home' && ev.key !== 'End') {
      return;
    }
    const items = Array.from(simPopEl.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    if (items.length === 0) return;
    ev.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'Home') items[0].focus();
    else if (ev.key === 'End') items[items.length - 1].focus();
    else if (ev.key === 'ArrowDown') items[(cur + 1) % items.length].focus();
    else items[(cur <= 0 ? items.length : cur) - 1].focus();
  }

  $effect(() => {
    if (store.activePopover !== 'sim') return;
    requestAnimationFrame(() => {
      updateSimPopPosition();
      simPopEl?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
    });

    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (simPopEl?.contains(target) || simBtnEl?.contains(target)) return;
      store.closePopover();
    };
    const onResize = () => updateSimPopPosition();

    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  });
</script>

<nav
  class="side"
  aria-label="Navigazione principale"
  data-mini={store.sidebarCollapsed ? 'true' : undefined}
>
  <div class="side-top" data-tauri-drag-region>
    <BrandMark size={26} />
    <strong data-tauri-drag-region>{APP_NAME}</strong>
  </div>

  <div class="side-scroll">
    <ul class="sec">
      {#each NAV_ITEMS as item (item.id)}
        <li>
          <button
            type="button"
            class="nav-i"
            aria-current={store.activeView === item.id ? 'page' : undefined}
            title={item.label}
            data-testid="nav-{item.id}"
            onclick={() => (store.activeView = item.id)}
          >
            <AppIcon name={item.icon} />
            <span>{item.label}</span>
          </button>
        </li>
      {/each}
    </ul>

    {#if favorites.length > 0}
      <div class="favs">
        <h2>Preferiti</h2>
        <ul>
          {#each favorites as fav (fav.model.manifest.id)}
            <li>
              <button
                type="button"
                class="nav-i"
                title={fav.live
                  ? 'Apri Monitoraggio'
                  : fav.model.startable
                    ? `${isBusy ? 'Cambia: avvia ' : 'Avvia '}${fav.model.manifest.name}`
                    : `Apri ${fav.model.manifest.name} in Libreria`}
                onclick={() => handleFavoriteClick(fav.model.manifest.id, fav.model.startable)}
              >
                {#if fav.live}
                  <i class={['dot', isReady ? 'ok' : 'warn']} aria-hidden="true"></i>
                {/if}
                <span class="cut">{fav.model.manifest.name}</span>
                <span class="end num">
                  {fav.model.bestDecodeTps !== null ? fmtInt(fav.model.bestDecodeTps) : ''}
                </span>
                {#if !fav.live && fav.model.startable}
                  <span class="go" aria-hidden="true">
                    <AppIcon name="play" size="sm" />
                  </span>
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if store.terminals.length > 0}
      <div class="sec">
        <h2>Terminali aperti</h2>
        <ul>
          {#each openTerminals as entry (entry.session.id)}
            <li>
              <button
                type="button"
                class="nav-i"
                title={entry.session.cwd}
                onclick={() => {
                  store.activeTerminalId = entry.session.id;
                  store.activeView = 'harnesses';
                }}
              >
                <AppIcon name={harnessIcon(entry.session.harnessId)} />
                <span class="cut">{entry.harness?.name ?? entry.session.harnessId}</span>
                <span class="end">{folderBasename(entry.session.cwd)}</span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>

  <div class="side-foot">
    <div class="gpu" title={gpu?.name ?? 'GPU NVIDIA non rilevata'}>
      {#if gpu}
        <div class="row num">
          <span class="t">{gpuShortName}</span>
          <span>{gpu.tempC !== null ? `${gpu.tempC} °C` : 'Non disp.'}</span>
        </div>
        <div class="bar" aria-hidden="true">
          <i style:width="{Math.round(vramRatio * 100)}%"></i>
        </div>
        <div class="row num dim" style="margin-top: 6px">
          <span class="t">VRAM</span>
          <span class="t">{vramSummary}</span>
        </div>
      {:else}
        <span class="t dim">GPU NVIDIA non rilevata</span>
      {/if}
    </div>

    {#if showMockScenarios}
      <button
        bind:this={simBtnEl}
        type="button"
        class="nav-i"
        id="b-sim"
        data-testid="mock-scenario-trigger"
        aria-haspopup="menu"
        aria-expanded={store.activePopover === 'sim'}
        title="Dati simulati"
        onclick={() => store.togglePopover('sim')}
      >
        <AppIcon name="sort" />
        <span class="dim">Dati simulati</span>
      </button>

      {#if store.activePopover === 'sim'}
        <!-- svelte-ignore a11y_interactive_supports_focus -->
        <div
          bind:this={simPopEl}
          class="pop menu"
          role="menu"
          aria-label="Scenari simulati"
          data-testid="mock-scenario-popover"
          style={simPopStyle}
          onkeydown={handleSimKeyDown}
        >
          <div class="sub" style="padding: 8px 10px 4px">Scenari simulati</div>
          {#each MOCK_SCENARIOS as sc (sc.id)}
            <button
              type="button"
              class="mi"
              role="menuitemradio"
              aria-checked={store.currentScenario === sc.id}
              data-testid="scenario-{sc.id}"
              title={sc.description}
              onclick={() => handleSelectScenario(sc.id)}
            >
              {#if store.currentScenario === sc.id}
                <AppIcon name="check" size="sm" />
              {:else}
                <span style="width: 15px; flex: none" aria-hidden="true"></span>
              {/if}
              <span class="cut">{sc.label}</span>
            </button>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</nav>
