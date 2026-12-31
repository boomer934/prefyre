<script lang="ts">
  import WindowControls from './lib/components/WindowControls.svelte';
  import { onMount } from 'svelte';
  import { APP_NAME } from './lib/brand';
  import { createAppState } from './lib/state/appState.svelte';
  import { createTerminalRegistry } from './lib/terminal/xtermRegistry';
  import SidebarRail from './lib/components/SidebarRail.svelte';
  import TopToolbar from './lib/components/TopToolbar.svelte';
  import ModelSwitcherPopover from './lib/components/ModelSwitcherPopover.svelte';
  import ThemePickerModal from './lib/components/ThemePickerModal.svelte';
  import CommandPalette from './lib/components/CommandPalette.svelte';
  import ExternalEngineModal from './lib/components/ExternalEngineModal.svelte';
  import ConfirmModal from './lib/components/ConfirmModal.svelte';
  import ToastStack from './lib/components/ToastStack.svelte';
  import MonitorView from './lib/views/MonitorView.svelte';
  import LibraryView from './lib/views/LibraryView.svelte';
  import HarnessesView from './lib/views/HarnessesView.svelte';
  import BenchView from './lib/views/BenchView.svelte';
  import ChatView from './lib/views/ChatView.svelte';
  import SettingsView from './lib/views/SettingsView.svelte';

  const store = createAppState();
  let shellEl: HTMLDivElement | undefined = $state();

  $effect(() => {
    store.applyThemeEffect();
  });

  $effect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.moto = store.reducedMotion ? 'reduced' : '';
      document.documentElement.dataset.reducedMotion = String(store.reducedMotion);
    }
  });

  // Le istanze dei terminali restano qui, sopra le schermate: cambiare vista non le distrugge
  const terminalViews = createTerminalRegistry({
    attach: store.attachTerminal,
    write: (id, data) => void store.writeTerminal(id, data),
    resize: (id, cols, rows) => void store.resizeTerminal(id, cols, rows),
    theme: () => store.activeTheme,
  });

  $effect(() => {
    const count = terminalViews.sync(store.terminals, store.activeTheme);
    if (shellEl) shellEl.dataset.terminalInstances = String(count);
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

  const attachedExternalPid = $derived(
    store.runState.state === 'ready' && !store.runState.owned ? store.runState.pid : null,
  );

  const anyModalOpen = $derived(
    store.themeModalOpen || store.cmdOpen || store.externalModalOpen || store.quitConfirmOpen,
  );

  const quitMessage = $derived.by(() => {
    const aliveTerminals = store.terminals.filter((t) => t.alive).length;
    const items: string[] = [];
    if (aliveTerminals > 0) {
      items.push(aliveTerminals === 1 ? 'un harness aperto' : `${aliveTerminals} harness aperti`);
    }
    if (store.activeChatId !== null || store.benchProgress !== null) {
      items.push('la risposta o la prova in corso');
    }
    if (items.length === 0) {
      return 'Si ferma tutto ciò che Prefyre ha avviato.';
    }
    return `Uscendo si chiude: ${items.join(' e ')}.`;
  });

  function handleConfirmQuit(): void {
    store.quitConfirmOpen = false;
    store.pushToast({
      tone: 'info',
      title: 'Nel browser la finestra non si chiude da qui',
      detail: 'Nell’app desktop la chiusura ferma harness, risposte e motori avviati da Prefyre.',
    });
  }
</script>

{#if anyModalOpen}
  <!-- con un foglio aperto la finestra si trascina ancora dalla fascia in alto -->
  <div class="drag-strip" data-tauri-drag-region></div>
{/if}

<div
  class="app-shell"
  data-side={store.sidebarCollapsed ? 'mini' : 'full'}
  data-view={store.activeView}
  inert={anyModalOpen ? true : undefined}
  bind:this={shellEl}
>
  <SidebarRail {store} />

  <main class="main">
    <TopToolbar {store} />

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
  </main>
</div>

<!-- dopo l'app: non sono il primo controllo della pagina; fuori da `inert` -->
<WindowControls {store} />

<ModelSwitcherPopover {store} />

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

<ThemePickerModal
  open={store.themeModalOpen}
  themeSetting={store.settings.theme}
  activeTheme={store.activeTheme}
  onSelectPreset={(id) => void store.selectPresetTheme(id)}
  onApplyCustom={(c) => void store.applyCustomTheme(c)}
  onClose={() => (store.themeModalOpen = false)}
  errorBanner={store.errorBanner}
  onDismissError={() => store.clearErrorBanner()}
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

<ConfirmModal
  open={store.quitConfirmOpen}
  title="Uscire da Prefyre?"
  message={quitMessage}
  confirmLabel="Esci"
  onConfirm={handleConfirmQuit}
  onCancel={() => (store.quitConfirmOpen = false)}
/>

<ToastStack
  toasts={store.toasts}
  errorBanner={null}
  onDismissToast={(id) => store.dismissToast(id)}
/>
