<script lang="ts">
  import { MOCK_SCENARIOS, type MockScenarioId } from '../api';
  import { APP_NAME } from '../brand';
  import type { HarnessInfo } from '../contract';
  import { fmtGb } from '../format';
  import type { AppStateStore, NavView } from '../state/appState.svelte';
  import BrandMark from './BrandMark.svelte';
  import MiniFlowBadge from './MiniFlowBadge.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  let mockPopoverOpen = $state(false);

  const vramRatio = $derived.by(() => {
    const u = store.latestTick?.gpu?.vramUsedBytes;
    const tot = store.latestTick?.gpu?.vramTotalBytes;
    if (u === null || u === undefined || !tot || tot <= 0) return null;
    return Math.max(0, Math.min(1, u / tot));
  });

  // Blocker 5: nome GPU reale dal contratto, MAI "RTX 5060" hardcoded!
  const gpuShortName = $derived.by(() => {
    const full = store.latestTick?.gpu?.name;
    if (!full) return 'GPU non rilevata';
    return full.replace(/^NVIDIA\s+GeForce\s+/i, '').trim() || full;
  });

  // Fix 6b: gradiente reale del tema chiaramente visibile anche su temi scuri (mai vuoto!)
  const themeSwatchStyle = $derived(
    `background: linear-gradient(${store.activeTheme.angleDeg}deg, ${store.activeTheme.rawFrom} 0%, ${store.activeTheme.accentDecode} 58%, ${store.activeTheme.rawTo} 100%);`,
  );

  function navTo(v: NavView): void {
    store.activeView = v;
  }

  function handleSelectScenario(id: MockScenarioId): void {
    store.selectScenario(id);
    mockPopoverOpen = false;
  }

  function handleQuickHarness(h: HarnessInfo): void {
    void store.openHarness(h);
  }
</script>

<nav class="rail" aria-label="Navigazione principale">
  <div class="brand">
    <BrandMark size={26} />
    <span class="brand-name">{APP_NAME}</span>
  </div>

  <button
    type="button"
    class="cmd-trigger"
    onclick={() => (store.cmdOpen = true)}
    title="Apri tavolozza comandi (Ctrl+K)"
  >
    <span class="cmd-label">Comandi rapidi</span>
    <kbd class="kbd">Ctrl K</kbd>
    <svg class="cmd-icon-only" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  </button>

  <div class="nav">
    <button
      type="button"
      class={['nav-item', store.activeView === 'monitor' && 'active']}
      aria-current={store.activeView === 'monitor' ? 'page' : undefined}
      onclick={() => navTo('monitor')}
      title="Monitoraggio"
      data-testid="nav-monitor"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <path d="M3 12h4l3-7 4 14 3-7h4" />
      </svg>
      <span class="nav-lbl">Monitoraggio</span>
    </button>

    <button
      type="button"
      class={['nav-item', store.activeView === 'library' && 'active']}
      aria-current={store.activeView === 'library' ? 'page' : undefined}
      onclick={() => navTo('library')}
      title="Libreria completa"
      data-testid="nav-library"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h10" />
      </svg>
      <span class="nav-lbl">Libreria</span>
      <span class="nav-count mono">{store.models.length}</span>
    </button>

    <button
      type="button"
      class={['nav-item', store.activeView === 'harnesses' && 'active']}
      aria-current={store.activeView === 'harnesses' ? 'page' : undefined}
      onclick={() => navTo('harnesses')}
      title="Harness e terminali"
      data-testid="nav-harnesses"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <path d="M4 7l5 5-5 5M12 17h8" />
      </svg>
      <span class="nav-lbl">Harness</span>
      <span class="nav-count mono">{store.harnesses.filter((h) => h.installed).length}</span>
    </button>

    <button
      type="button"
      class={['nav-item', store.activeView === 'bench' && 'active']}
      aria-current={store.activeView === 'bench' ? 'page' : undefined}
      onclick={() => navTo('bench')}
      title="Prove di velocità"
      data-testid="nav-bench"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <path d="M4 19h16M7 16v-5M12 16V7M17 16v-8" />
      </svg>
      <span class="nav-lbl">Velocità</span>
    </button>

    <button
      type="button"
      class={['nav-item', store.activeView === 'chat' && 'active']}
      aria-current={store.activeView === 'chat' ? 'page' : undefined}
      onclick={() => navTo('chat')}
      title="Chat rapida"
      data-testid="nav-chat"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 1 1 18 0z" />
      </svg>
      <span class="nav-lbl">Chat rapida</span>
    </button>

    <button
      type="button"
      class={['nav-item', store.activeView === 'settings' && 'active']}
      aria-current={store.activeView === 'settings' ? 'page' : undefined}
      onclick={() => navTo('settings')}
      title="Impostazioni"
      data-testid="nav-settings"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
      <span class="nav-lbl">Impostazioni</span>
    </button>
  </div>

  <!-- Continuità visiva §4: mini-flusso animato nella barra laterale nelle altre schermate -->
  {#if store.activeView !== 'monitor'}
    <div class="rail-miniflow-wrap">
      <MiniFlowBadge
        theme={store.activeTheme}
        runState={store.runState}
        tick={store.latestTick}
        modelName={store.activeModel?.manifest.name ?? null}
        reducedMotion={store.reducedMotion}
        hidden={store.pageHidden}
        onOpenMonitor={() => navTo('monitor')}
      />
    </div>
  {:else}
    <div class="rail-divider"></div>

    <div class="rail-harnesses-block">
      <div class="rail-section-title">Apri in harness</div>
      <div class="rail-harnesses">
        {#each store.harnesses as h (h.id)}
          <button
            type="button"
            class="harness-btn"
            onclick={() => handleQuickHarness(h)}
            title={h.note ?? h.name}
          >
            <span class="harness-name-grp">
              <span
                class={[
                  'harness-dot',
                  h.configuredForModelId !== null && 'linked',
                  h.localModels === 'unsupported' && 'warn',
                ]}
              ></span>
              <span class="harness-name-txt">{h.name}</span>
            </span>
            <span class="harness-mode-tag">{h.mode === 'window' ? 'Finestra' : 'CLI'}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="rail-foot">
    <button
      type="button"
      class="theme-open-btn"
      data-testid="open-theme-picker"
      onclick={() => (store.themeModalOpen = true)}
      title="Scegli tema e gradiente ({store.activeTheme.name})"
    >
      <span class="theme-btn-lbl">Tema: {store.activeTheme.name}</span>
      <!-- Fix 6b: cerchio con gradiente reale del tema attivo -->
      <span
        class="theme-swatch-mini"
        data-testid="rail-theme-swatch"
        style={themeSwatchStyle}
        aria-hidden="true"
      ></span>
    </button>

    <div class="hw-mini">
      <div class="hw-mini-row">
        <span class="hw-gpu-name" title={store.latestTick?.gpu?.name ?? 'GPU non rilevata'}>
          {gpuShortName}
        </span>
        <strong class="mono">
          {store.latestTick?.gpu?.tempC !== null && store.latestTick?.gpu?.tempC !== undefined
            ? `${store.latestTick.gpu.tempC} °C`
            : 'Non disp.'}
        </strong>
      </div>
      <div class="hw-mini-row">
        <span>VRAM</span>
        <strong class="mono">
          {store.latestTick?.gpu?.vramUsedBytes !== null &&
          store.latestTick?.gpu?.vramUsedBytes !== undefined &&
          store.latestTick?.gpu?.vramTotalBytes !== null &&
          store.latestTick?.gpu?.vramTotalBytes !== undefined
            ? `${fmtGb(store.latestTick.gpu.vramUsedBytes)} / ${fmtGb(store.latestTick.gpu.vramTotalBytes)}`
            : 'Non disp.'}
        </strong>
      </div>
      <div class="mini-bar">
        <div class="mini-bar-fill" style:transform="scaleX({vramRatio ?? 0})"></div>
      </div>
    </div>

    <!-- Reviewer fix: badge "Dati simulati" sempre visibile anche sotto 1320px! -->
    {#if store.api.isMock}
      <div class="sim-badge-wrap">
        <button
          type="button"
          class="sim-badge"
          data-testid="mock-scenario-trigger"
          aria-expanded={mockPopoverOpen}
          onclick={() => (mockPopoverOpen = !mockPopoverOpen)}
          title="Apri controllo scenari simulati"
        >
          <span class="sim-dot"></span>
          <span class="sim-txt">Dati simulati</span>
        </button>

        {#if mockPopoverOpen}
          <div class="sim-popover" role="dialog" aria-label="Scenari simulati" data-testid="mock-scenario-popover">
            <div class="sim-pop-head">
              <strong>Scenari simulati</strong>
              <button type="button" class="sim-pop-close" onclick={() => (mockPopoverOpen = false)}>
                Chiudi
              </button>
            </div>
            <div class="sim-pop-list">
              {#each MOCK_SCENARIOS as sc (sc.id)}
                <button
                  type="button"
                  class={['sim-pop-item', store.currentScenario === sc.id && 'active']}
                  data-testid="scenario-{sc.id}"
                  onclick={() => handleSelectScenario(sc.id)}
                >
                  <span class="sim-item-lbl">{sc.label}</span>
                  <span class="sim-item-desc">{sc.description}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</nav>

<style>
  .rail {
    background: var(--bg-rail);
    border-right: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    padding: 18px 14px 14px;
    gap: 12px;
    min-width: 0;
    position: relative;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 2px 6px;
  }

  .brand-name {
    font-size: 16.5px;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: var(--ink-primary);
  }

  .cmd-trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    color: var(--ink-secondary);
    font-size: 12.5px;
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-spring), background var(--dur-fast) var(--ease-spring);
  }
  .cmd-trigger:hover {
    background: var(--bg-surface-2);
    border-color: var(--border-strong);
    color: var(--ink-primary);
  }
  .cmd-icon-only {
    display: none;
  }

  .kbd {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 1px 5px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  .nav {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .nav-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 13.5px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-spring), color var(--dur-fast) var(--ease-spring);
  }
  .nav-item:hover {
    background: var(--bg-hover);
    color: var(--ink-primary);
  }
  .nav-item.active {
    background: var(--bg-surface);
    border-color: var(--border-hairline);
    color: var(--ink-primary);
  }
  .nav-item.active svg {
    color: var(--accent-decode);
  }
  .nav-count {
    margin-left: auto;
    font-size: 11px;
    color: var(--ink-muted);
  }

  .rail-divider {
    height: 1px;
    background: var(--border-hairline);
    margin: 2px 4px;
  }

  .rail-miniflow-wrap {
    margin-top: 4px;
  }

  .rail-section-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
    padding: 0 8px 4px;
  }

  .rail-harnesses {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .harness-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 12.5px;
    cursor: pointer;
    text-align: left;
  }
  .harness-btn:hover {
    background: var(--bg-hover);
    color: var(--ink-primary);
  }
  .harness-name-grp {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .harness-name-txt {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .harness-mode-tag {
    font-size: 11px;
    color: var(--ink-muted);
    flex-shrink: 0;
  }
  .harness-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ink-muted);
    flex-shrink: 0;
  }
  .harness-dot.linked {
    background: var(--accent-ok);
  }
  .harness-dot.warn {
    background: var(--accent-warn);
  }

  .rail-foot {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .theme-open-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    font-size: 12.5px;
    font-weight: 550;
    cursor: pointer;
  }
  .theme-open-btn:hover {
    border-color: var(--border-strong);
    background: var(--bg-surface-2);
  }
  .theme-btn-lbl {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .theme-swatch-mini {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 1.5px solid var(--border-strong);
    flex-shrink: 0;
    display: inline-block;
  }

  .hw-mini {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 9px 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
  }
  .hw-mini-row {
    display: flex;
    justify-content: space-between;
    gap: 6px;
    font-size: 11.5px;
    color: var(--ink-secondary);
  }
  .hw-gpu-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hw-mini-row strong {
    color: var(--ink-primary);
    font-weight: 550;
    flex-shrink: 0;
  }
  .mini-bar {
    height: 4px;
    background: var(--border-hairline);
    border-radius: 2px;
    overflow: hidden;
  }
  .mini-bar-fill {
    height: 100%;
    background: var(--accent-decode);
    transform-origin: left center;
    transition: transform var(--dur-base) var(--ease-spring);
  }

  .sim-badge-wrap {
    position: relative;
  }

  .sim-badge {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-secondary);
    padding: 5px 8px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
  }
  .sim-badge:hover {
    background: var(--bg-hover);
    color: var(--ink-primary);
  }
  .sim-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent-prefill);
    flex-shrink: 0;
  }

  .sim-popover {
    position: absolute;
    left: 0;
    bottom: calc(100% + 8px);
    width: 316px;
    max-height: 460px;
    overflow-y: auto;
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    padding: 10px;
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.45);
    z-index: 45;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .sim-pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12.5px;
  }

  .sim-pop-close {
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--ink-secondary);
    border-radius: var(--radius-sm);
    padding: 2px 7px;
    font-size: 11px;
    cursor: pointer;
  }

  .sim-pop-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sim-pop-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 7px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .sim-pop-item:hover {
    background: var(--bg-hover);
  }
  .sim-pop-item.active {
    background: var(--bg-selected);
    border-color: var(--accent-decode);
  }
  .sim-item-lbl {
    font-size: 12px;
    font-weight: 650;
    color: var(--ink-primary);
  }
  .sim-item-desc {
    font-size: 11px;
    color: var(--ink-secondary);
  }

  @media (max-width: 1320px) {
    .rail {
      padding: 10px 6px;
      align-items: center;
      gap: 10px;
    }

    .brand {
      padding: 0;
      justify-content: center;
    }
    .brand-name,
    .cmd-label,
    .kbd,
    .nav-lbl,
    .nav-count,
    .rail-harnesses-block,
    .rail-miniflow-wrap,
    .hw-mini,
    .theme-btn-lbl {
      display: none;
    }

    .cmd-trigger {
      justify-content: center;
      padding: 8px;
    }
    .cmd-icon-only {
      display: block;
    }

    .nav-item {
      justify-content: center;
      padding: 8px;
    }

    .theme-open-btn {
      justify-content: center;
      padding: 7px;
    }

    /* Reviewer fix: "Dati simulati" resta visibile anche a 1024x680 come etichetta compatta */
    .sim-badge {
      padding: 4px 3px;
      flex-direction: column;
      gap: 2px;
      font-size: 9px;
      line-height: 1.1;
      text-align: center;
    }
    .sim-txt {
      display: block;
      word-break: break-word;
    }

    .sim-popover {
      left: 52px;
      bottom: 0;
    }
  }
</style>
