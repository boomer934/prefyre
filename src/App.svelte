<script lang="ts">
  import { onMount } from 'svelte';
  import { APP_NAME } from './lib/brand';
  import { createAppState } from './lib/state/appState.svelte';
  import { createTerminalRegistry } from './lib/terminal/xtermRegistry';
  import SidebarRail from './lib/components/SidebarRail.svelte';
  import ModelLibrary from './lib/components/ModelLibrary.svelte';
  import ThemePickerModal from './lib/components/ThemePickerModal.svelte';
  import CommandPalette from './lib/components/CommandPalette.svelte';
  import ExternalEngineModal from './lib/components/ExternalEngineModal.svelte';
  import ToastStack from './lib/components/ToastStack.svelte';
  import MonitorView from './lib/views/MonitorView.svelte';
  import LibraryView from './lib/views/LibraryView.svelte';
  import HarnessesView from './lib/views/HarnessesView.svelte';
  import BenchView from './lib/views/BenchView.svelte';
  import ChatView from './lib/views/ChatView.svelte';
  import SettingsView from './lib/views/SettingsView.svelte';

  const store = createAppState();
  let stageEl: HTMLElement | undefined = $state();

  $effect(() => {
    store.applyThemeEffect();
  });

  // Le istanze dei terminali stanno qui, sopra le schermate: cambiare vista non le distrugge
  const terminalViews = createTerminalRegistry({
    attach: store.attachTerminal,
    write: (id, data) => void store.writeTerminal(id, data),
    resize: (id, cols, rows) => void store.resizeTerminal(id, cols, rows),
    theme: () => store.activeTheme,
  });
  let shellEl: HTMLElement | undefined = $state();
  $effect(() => {
    const count = terminalViews.sync(store.terminals, store.activeTheme);
    // numero di istanze vive, leggibile da fuori (test e diagnosi)
    if (shellEl) shellEl.dataset.terminalInstances = String(count);
  });

  // Resetta lo scroll in cima al cambio schermata
  $effect(() => {
    void store.activeView;
    if (stageEl) stageEl.scrollTop = 0;
  });

  onMount(() => {
    document.title = APP_NAME;
    const stop = store.init();
    return () => {
      stop();
      terminalViews.disposeAll();
    };
  });

  const pendingModelName = $derived(
    store.externalPendingModelId
      ? (store.models.find((m) => m.manifest.id === store.externalPendingModelId)?.manifest.name ??
          store.externalPendingModelId)
      : null,
  );

  // con un dialogo aperto l'errore sta dentro il dialogo, non dietro il suo sfondo
  const dialogOpen = $derived(store.externalModalOpen || store.themeModalOpen);

  const attachedExternalPid = $derived(
    store.runState.state === 'ready' && !store.runState.owned ? store.runState.pid : null,
  );
</script>

<div class={['shell', store.activeView !== 'monitor' && 'wide-stage']} data-view={store.activeView} bind:this={shellEl}>
  <SidebarRail {store} />

  <main class="stage-shell">
    <div class="toast-lane" data-testid="toast-lane">
      <ToastStack
        toasts={store.toasts}
        errorBanner={null}
        onDismissToast={(id) => store.dismissToast(id)}
        onDismissError={() => store.clearErrorBanner()}
      />
    </div>

    <div class="stage" bind:this={stageEl}>
      <ToastStack
        toasts={[]}
        errorBanner={dialogOpen ? null : store.errorBanner}
        onDismissToast={(id) => store.dismissToast(id)}
        onDismissError={() => store.clearErrorBanner()}
      />

      {#key store.activeView}
        <div class={['view-frame', store.reducedMotion && 'no-anim']}>
          {#if store.activeView === 'monitor'}
            <MonitorView {store} />
          {:else if store.activeView === 'library'}
            <LibraryView {store} />
          {:else if store.activeView === 'harnesses'}
            <HarnessesView {store} {terminalViews} />
          {:else if store.activeView === 'bench'}
            <BenchView {store} />
          {:else if store.activeView === 'chat'}
            <ChatView {store} />
          {:else}
            <SettingsView {store} />
          {/if}
        </div>
      {/key}
    </div>
  </main>

  {#if store.activeView === 'monitor'}
    <ModelLibrary
      models={store.models}
      runState={store.runState}
      onStartModel={(id) => void store.startModel(id)}
      onStopModel={() => void store.stopModel()}
      onDetachExternal={() => void store.detachExternal()}
      onToggleFavorite={(id, fav) => void store.toggleFavorite(id, fav)}
      onInspectModel={(id) => {
        store.inspectedModelId = id;
        store.detailsOpen = true;
      }}
    />
  {/if}
</div>

<ThemePickerModal
  open={store.themeModalOpen}
  themeSetting={store.settings.theme}
  activeTheme={store.activeTheme}
  reducedMotion={store.reducedMotion}
  onSelectPreset={(id) => void store.selectPresetTheme(id)}
  onApplyCustom={(c) => void store.applyCustomTheme(c)}
  onClose={() => (store.themeModalOpen = false)}
  errorBanner={store.errorBanner}
  onDismissError={() => store.clearErrorBanner()}
/>

<CommandPalette
  open={store.cmdOpen}
  models={store.models}
  harnesses={store.harnesses}
  isExternalActive={store.isExternalEngine}
  hasActiveModel={store.runState.state === 'ready' || store.runState.state === 'starting'}
  activeModelId={store.runState.state === 'ready' ? store.runState.modelId : null}
  onClose={() => (store.cmdOpen = false)}
  onStartModel={(id) => void store.startModel(id)}
  onStopModel={() => void store.stopModel()}
  onDetachExternal={() => void store.detachExternal()}
  onOpenExternalDialog={() => void store.openExternalEngineDialog()}
  onOpenThemes={() => (store.themeModalOpen = true)}
  onSelectTheme={(id) => void store.selectPresetTheme(id)}
  onOpenHarness={(h) => void store.openHarness(h)}
  onRunBench={(id) => void store.runBench(id)}
  onNavigate={(v) => (store.activeView = v)}
  onCopyEndpoint={() => void store.copyEndpoint()}
/>

<ExternalEngineModal
  open={store.externalModalOpen}
  engines={store.externalEngines}
  {pendingModelName}
  attachedPid={attachedExternalPid}
  onAttach={(pid) => void store.attachExternal(pid)}
  onDetach={() => void store.detachExternal()}
  onStopConfirmed={(pid) => void store.stopExternal(pid, store.externalPendingModelId)}
  onClose={() => (store.externalModalOpen = false)}
  errorBanner={store.errorBanner}
  onDismissError={() => store.clearErrorBanner()}
/>

<style>
  .shell {
    display: grid;
    grid-template-columns: 226px minmax(0, 1fr) 432px;
    height: 100vh;
    width: 100vw;
    overflow: hidden;
    background: var(--bg-app);
  }

  .shell.wide-stage {
    grid-template-columns: 226px minmax(0, 1fr);
  }

  .stage-shell {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100vh;
    overflow: hidden;
  }

  .toast-lane {
    height: 38px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 6px 30px 2px;
    pointer-events: none;
    /* sopra lo sfondo dei dialoghi (il più alto è 75) */
    position: relative;
    z-index: 80;
  }

  .stage {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 30px 18px;
    gap: 16px;
  }

  .view-frame {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    gap: 16px;
    animation: view-enter 160ms var(--ease-spring);
  }
  .view-frame.no-anim {
    animation: none;
  }

  @keyframes view-enter {
    from {
      opacity: 0.72;
      transform: translateY(4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (max-width: 1320px) {
    .shell {
      grid-template-columns: 64px minmax(0, 1fr) 310px;
    }

    .shell.wide-stage {
      grid-template-columns: 64px minmax(0, 1fr);
    }

    .toast-lane {
      height: 32px;
      padding: 2px 16px 0;
    }

    .stage {
      padding: 2px 16px 10px;
      gap: 11px;
    }

    .view-frame {
      gap: 11px;
    }
  }
</style>
