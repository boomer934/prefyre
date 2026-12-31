<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { HarnessInfo, HarnessSetupPreview, TerminalSession } from '../contract';
  import type { AppStateStore } from '../state/appState.svelte';
  import type { TerminalRegistry } from '../terminal/xtermRegistry';
  import { parseUnifiedDiff } from '../utils/diff';
  import { focusTrap } from '../utils/focusTrap';
  import AppIcon, { type IconName } from '../components/AppIcon.svelte';
  import ConfirmModal from '../components/ConfirmModal.svelte';
  import SectionNotice from '../components/SectionNotice.svelte';
  import XtermPane from '../components/XtermPane.svelte';

  interface Props {
    store: AppStateStore;
    terminalViews: TerminalRegistry;
  }

  let { store, terminalViews }: Props = $props();

  let selectedFolder = $state('');
  let chosenFolder = false;
  let fullAccessSession = $state(false);
  let activePreview = $state<HarnessSetupPreview | null>(null);
  let previewLoading = $state(false);
  let applyingSetup = $state(false);
  let confirmRestoreFor = $state<HarnessInfo | null>(null);
  let confirmCloseFor = $state<TerminalSession | null>(null);

  let recBtnEl: HTMLButtonElement | undefined = $state();
  let recPopEl: HTMLDivElement | undefined = $state();
  let recPopStyle = $state('');
  let rootEl: HTMLDivElement | undefined = $state();

  const runningModelId = $derived(
    store.runState.state === 'ready' || store.runState.state === 'starting'
      ? (store.activeModel?.manifest.id ?? null)
      : null,
  );

  const isBusy = $derived(store.runState.state !== 'idle' && store.runState.state !== 'failed');

  const modelOptions = $derived(
    store.models.filter((m) => m.startable || m.manifest.id === runningModelId),
  );

  const selectedHarness = $derived(
    store.harnesses.find((h) => h.id === store.harnessesSelectedId) ?? store.harnesses[0] ?? null,
  );

  const activeTerminal = $derived(
    store.activeTerminalId
      ? (store.terminals.find((t) => t.id === store.activeTerminalId) ?? null)
      : null,
  );

  const targetModelId = $derived.by<string | null>(() => {
    const picked = store.harnessesModelId;
    if (picked && modelOptions.some((m) => m.manifest.id === picked)) return picked;
    if (runningModelId && modelOptions.some((m) => m.manifest.id === runningModelId)) {
      return runningModelId;
    }
    const configured = selectedHarness?.configuredForModelId;
    if (configured && modelOptions.some((m) => m.manifest.id === configured)) return configured;
    return null;
  });

  const previewFiles = $derived(
    (activePreview?.files ?? []).map((f) => ({ path: f.path, parsed: parseUnifiedDiff(f.diff) })),
  );

  const harnessRows = $derived(
    store.harnesses.map((h) => ({
      harness: h,
      icon: harnessIcon(h),
      subtitle: h.installed ? harnessSubtitle(h) : 'Assente',
    })),
  );

  const terminalTabs = $derived(
    store.terminals.map((t) => {
      const h = store.harnesses.find((x) => x.id === t.harnessId);
      return {
        session: t,
        name: h?.name ?? t.harnessId,
        folder: folderBasename(t.cwd),
      };
    }),
  );

  function harnessIcon(h: HarnessInfo): IconName {
    if (h.mode === 'window') return 'win';
    if (h.id === 'deepseek-harness') return 'globe';
    return 'term';
  }

  function modelName(id: string | null | undefined): string {
    if (!id) return '';
    return store.models.find((m) => m.manifest.id === id)?.manifest.name ?? id;
  }

  function harnessSubtitle(h: HarnessInfo): string {
    if (h.localModels === 'unsupported') return 'Usa i propri modelli';
    if (h.configuredForModelId) return `Collegato a ${modelName(h.configuredForModelId)}`;
    return 'Non configurato';
  }

  function harnessDescription(h: HarnessInfo): string {
    if (h.localModels === 'unsupported') return h.note ?? 'Usa i propri modelli.';
    if (h.id === 'deepseek-harness') {
      return 'Lavora nel browser: il terminale resta aperto per tenere acceso il server locale.';
    }
    return h.mode === 'window'
      ? (h.note ?? 'Si apre in una finestra propria.')
      : 'Si apre in un terminale qui dentro, collegato al modello locale.';
  }

  function linkText(link: HarnessInfo['link']): string {
    if (link === 'session') return 'Per sessione, nessun file globale toccato';
    if (link === 'config') return 'File di configurazione, con anteprima e backup';
    return 'Nessun collegamento locale';
  }

  function folderBasename(path: string): string {
    return path.split(/[\\/]+/).filter(Boolean).at(-1) ?? path;
  }

  function chooseFolder(folder: string): void {
    chosenFolder = true;
    selectedFolder = folder;
  }

  async function handlePickFolder(): Promise<void> {
    const picked = await store.pickFolder();
    if (picked) chooseFolder(picked);
  }

  async function handlePreview(h: HarnessInfo): Promise<void> {
    if (!targetModelId) return;
    previewLoading = true;
    try {
      activePreview = await store.previewHarnessSetup(h.id, targetModelId);
    } finally {
      previewLoading = false;
    }
  }

  async function handleApplyPreview(): Promise<void> {
    if (!activePreview) return;
    applyingSetup = true;
    try {
      const ok = await store.applyHarnessSetup(
        activePreview.harnessId,
        activePreview.modelId,
        activePreview.token,
      );
      if (ok) activePreview = null;
    } finally {
      applyingSetup = false;
    }
  }

  function requestCloseTerminal(t: TerminalSession): void {
    if (t.alive) {
      confirmCloseFor = t;
    } else {
      void closeAndRefocus(t.id);
    }
  }

  async function closeAndRefocus(id: string): Promise<void> {
    await store.closeTerminal(id);
    await tick();
    const activeTabBtn = rootEl?.querySelector<HTMLElement>('.tab.on > button:first-child');
    (activeTabBtn ?? rootEl?.querySelector<HTMLElement>('[data-testid^="open-harness-"]:not(:disabled)'))?.focus();
  }

  function confirmCloseTerminal(): void {
    const t = confirmCloseFor;
    confirmCloseFor = null;
    if (t) void closeAndRefocus(t.id);
  }

  function confirmRestore(): void {
    const h = confirmRestoreFor;
    confirmRestoreFor = null;
    if (h) void store.restoreHarness(h.id);
  }

  async function handleLaunch(h: HarnessInfo): Promise<void> {
    const useFullAccess = fullAccessSession;
    fullAccessSession = false;
    const session = await store.openHarness(h, selectedFolder || undefined, useFullAccess);
    if (session) chooseFolder(session.cwd);
  }

  function updateRecPopPosition(): void {
    if (!recBtnEl || !recPopEl) return;
    const r = recBtnEl.getBoundingClientRect();
    const w = Math.max(recPopEl.offsetWidth, 240);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    const top = r.bottom + 6;
    const originX = r.left + r.width / 2 - left;
    recPopStyle = `left:${left}px;top:${top}px;transform-origin:${originX}px 0;`;
  }

  function handleRecKeyDown(ev: KeyboardEvent): void {
    if (!recPopEl) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      store.closePopover();
      recBtnEl?.focus();
      return;
    }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const items = Array.from(recPopEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    if (items.length === 0) return;
    ev.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'ArrowDown') items[(cur + 1) % items.length].focus();
    else items[(cur <= 0 ? items.length : cur) - 1].focus();
  }

  $effect(() => {
    const recent = store.settings.recentFolders;
    if (chosenFolder) return;
    selectedFolder = recent[0] ?? '';
  });

  $effect(() => {
    if (store.activePopover !== 'rec') return;
    requestAnimationFrame(() => {
      updateRecPopPosition();
      recPopEl?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (recPopEl?.contains(target) || recBtnEl?.contains(target)) return;
      store.closePopover();
    };
    const onResize = () => updateRecPopPosition();
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  });

  onMount(() => void store.refreshSettings());
</script>

<div
  bind:this={rootEl}
  class="split"
  style="grid-template-columns: 288px minmax(0, 1fr)"
  data-testid="harnesses-view"
>
  <section class="pane-l" aria-label="Harness installati">
    <div class="list" style="padding-top: 14px">
      <SectionNotice
        error={store.sectionErrors.harnesses}
        onRetry={() => void store.retrySection('harnesses')}
      />
      <ul>
        {#each harnessRows as row (row.harness.id)}
          <li>
            <button
              type="button"
              class="hrow"
              data-testid="harness-card-{row.harness.id}"
              aria-current={store.harnessesSelectedId === row.harness.id && !activeTerminal
                ? 'true'
                : undefined}
              onclick={() => {
                store.harnessesSelectedId = row.harness.id;
                store.activeTerminalId = null;
              }}
            >
              <AppIcon name={row.icon} />
              <span class="grow">
                <b class="cut">{row.harness.name}</b>
                <span class="sub cut" style="display: block">{row.subtitle}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    </div>
  </section>

  <section class="tw" data-testid="terminals-section">
    {#if store.terminals.length > 0}
      <div class="tabs" role="navigation" aria-label="Schede terminale">
        {#each terminalTabs as tab (tab.session.id)}
          <div class={['tab', activeTerminal?.id === tab.session.id && 'on']}>
            <button
              type="button"
              aria-current={activeTerminal?.id === tab.session.id ? 'true' : undefined}
              title={tab.session.cwd}
              onclick={() => (store.activeTerminalId = tab.session.id)}
            >
              <i class={['dot', tab.session.alive ? 'ok' : 'off']} aria-hidden="true"></i>
              <span class="cut">{tab.name} · {tab.folder}</span>
            </button>
            <button
              type="button"
              class="ib x"
              aria-label="Chiudi terminale {tab.name}"
              title="Chiudi terminale {tab.name}"
              onclick={() => requestCloseTerminal(tab.session)}
            >
              <AppIcon name="x" size="sm" />
            </button>
          </div>
        {/each}
        <button
          type="button"
          class="ib"
          aria-label="Nuova sessione"
          title="Nuova sessione"
          aria-pressed={!activeTerminal}
          onclick={() => (store.activeTerminalId = null)}
        >
          <AppIcon name="plus" />
        </button>
      </div>
    {/if}

    {#if activeTerminal}
      {#key activeTerminal.id}
        <XtermPane session={activeTerminal} views={terminalViews} />
      {/key}
    {:else if selectedHarness}
      <div class="page" style="padding-top: 28px">
        <div class="new">
          <h1>{selectedHarness.name}</h1>
          <p class="dim" style="margin-top: 6px">
            {harnessDescription(selectedHarness)}
            <span class="num" style="white-space: nowrap">
              {selectedHarness.version ? `Versione ${selectedHarness.version}.` : 'Versione non rilevata.'}
            </span>
          </p>

          {#if selectedHarness.note && selectedHarness.note !== harnessDescription(selectedHarness)}
            <p class="sub" style="margin-top: 6px" data-testid="harness-note">{selectedHarness.note}</p>
          {/if}

          <div class="gh"><h2>Nuova sessione</h2></div>
          <div class="grp">
            <div class="li">
              <div class="lab"><label for="cwd">Cartella di lavoro</label></div>
              <input
                id="cwd"
                class="field l cut"
                style="width: auto; flex: 2.2"
                bind:value={selectedFolder}
                oninput={() => (chosenFolder = true)}
                placeholder="Scegli una cartella"
              />
              <button type="button" class="btn" onclick={() => void handlePickFolder()}>
                Sfoglia
              </button>
              {#if store.settings.recentFolders.length > 0}
                <button
                  bind:this={recBtnEl}
                  type="button"
                  class="ib"
                  id="b-rec"
                  aria-label="Cartelle recenti"
                  title="Cartelle recenti"
                  aria-haspopup="menu"
                  aria-expanded={store.activePopover === 'rec'}
                  onclick={() => store.togglePopover('rec')}
                >
                  <AppIcon name="updown" size="sm" />
                </button>
              {/if}
            </div>

            {#if selectedHarness.localModels !== 'unsupported'}
              <div class="li">
                <label class="lab" for="harness-model-select">Modello</label>
                <select
                  id="harness-model-select"
                  aria-label="Modello per configurazione"
                  data-testid="harness-model-select"
                  style="max-width: 280px"
                  value={targetModelId ?? ''}
                  onchange={(e) => (store.harnessesModelId = e.currentTarget.value || null)}
                >
                  {#if targetModelId === null}
                    <option value="">Scegli un modello</option>
                  {/if}
                  {#each modelOptions as m (m.manifest.id)}
                    <option value={m.manifest.id}>{m.manifest.name}</option>
                  {/each}
                </select>
              </div>
            {/if}

            <div class="li">
              <div class="lab">
                Collegamento
                <div class="sub">{linkText(selectedHarness.link)}</div>
              </div>
              {#if selectedHarness.link === 'config' && selectedHarness.localModels !== 'unsupported'}
                {#if selectedHarness.configuredForModelId}
                  <button
                    type="button"
                    class="btn plain"
                    data-testid="restore-setup-{selectedHarness.id}"
                    onclick={() => (confirmRestoreFor = selectedHarness)}
                  >
                    Ripristina
                  </button>
                {/if}
                <button
                  type="button"
                  class="btn"
                  data-testid="preview-setup-{selectedHarness.id}"
                  disabled={previewLoading || !targetModelId}
                  title={targetModelId ? undefined : 'Scegli prima un modello'}
                  onclick={() => void handlePreview(selectedHarness)}
                >
                  Anteprima modifiche
                </button>
              {/if}
            </div>

            <div class="li">
              <div class="lab">
                Accesso completo per questa sessione
                <div class={['sub', fullAccessSession && 'warn']}>
                  {fullAccessSession
                    ? 'L’harness potrà eseguire comandi e modificare file senza conferme intermedie.'
                    : 'Si disattiva da solo dopo l’avvio.'}
                </div>
              </div>
              <button
                type="button"
                class="sw"
                role="switch"
                aria-checked={fullAccessSession}
                aria-label="Accesso completo per questa sessione"
                data-testid="full-access-checkbox"
                onclick={() => (fullAccessSession = !fullAccessSession)}
              ></button>
            </div>
          </div>

          <div class="row" style="justify-content: flex-end; margin-top: 20px">
            {#if !selectedHarness.installed}
              <span class="sub grow" data-testid="harness-missing">
                {selectedHarness.name} non è installato su questo PC: installalo, poi riapri Prefyre.
              </span>
            {:else if !isBusy && selectedHarness.localModels !== 'unsupported'}
              <span class="sub grow">
                Nessun modello acceso: l’harness non avrà a chi parlare finché non ne avvii uno.
              </span>
            {/if}
            <button
              type="button"
              class="btn pri big"
              data-testid="open-harness-{selectedHarness.id}"
              disabled={!selectedHarness.installed}
              onclick={() => void handleLaunch(selectedHarness)}
            >
              {selectedHarness.mode === 'window' ? 'Apri finestra' : 'Apri terminale'}
            </button>
          </div>
        </div>
      </div>
    {/if}
  </section>
</div>

{#if store.activePopover === 'rec'}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    bind:this={recPopEl}
    class="pop menu"
    role="menu"
    aria-label="Cartelle recenti"
    style={recPopStyle}
    onkeydown={handleRecKeyDown}
  >
    <div class="sub" style="padding: 8px 10px 4px">Cartelle recenti</div>
    {#each store.settings.recentFolders as folder (folder)}
      <button
        type="button"
        class="mi"
        role="menuitem"
        onclick={() => {
          chooseFolder(folder);
          store.closePopover();
        }}
      >
        <AppIcon name="folder" size="sm" />
        <span class="cut">{folder}</span>
      </button>
    {/each}
  </div>
{/if}

{#if activePreview}
  <div
    class="scrim"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) activePreview = null;
    }}
  >
    <div
      class="sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="diff-sheet-title"
      style="width: 600px"
      data-testid="harness-diff-panel"
      {@attach focusTrap(() => ({ active: activePreview !== null, onEscape: () => (activePreview = null) }))}
    >
      <h2 id="diff-sheet-title">
        Collega {store.harnesses.find((h) => h.id === activePreview?.harnessId)?.name ?? activePreview.harnessId} a {modelName(activePreview.modelId)}
      </h2>
      <p>
        {previewFiles.length > 1
          ? 'Prefyre cambierà questi file e ne terrà una copia di riserva.'
          : 'Prefyre cambierà questo file e ne terrà una copia di riserva.'}
      </p>

      <div class="body">
        {#each previewFiles as f (f.path)}
          <div style="margin-bottom: 12px">
            <div class="row sub">
              <code class="grow cut">{f.path}</code>
              <span class="num">
                <span class="ok">+{f.parsed.stats.additions}</span>
                <span class="err">−{f.parsed.stats.deletions}</span>
              </span>
            </div>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div class="diff" tabindex="0">
              {#each f.parsed.lines as ln, idx (idx)}
                <span class={ln.kind === 'add' ? 'a' : ln.kind === 'del' ? 'd' : ''}>{ln.text}</span>
              {/each}
            </div>
          </div>
        {/each}
      </div>

      <div class="foot">
        <button type="button" class="btn" data-autofocus onclick={() => (activePreview = null)}>
          Annulla
        </button>
        <button
          type="button"
          class="btn pri"
          data-testid="apply-harness-diff-btn"
          disabled={applyingSetup}
          onclick={() => void handleApplyPreview()}
        >
          Applica con backup
        </button>
      </div>
    </div>
  </div>
{/if}

<ConfirmModal
  open={confirmCloseFor !== null}
  title="Chiudere il terminale attivo?"
  message={confirmCloseFor
    ? `La sessione ${store.harnesses.find((h) => h.id === confirmCloseFor?.harnessId)?.name ?? confirmCloseFor.harnessId} in ${confirmCloseFor.cwd} è ancora in esecuzione.`
    : ''}
  note="Chiudendo la scheda il processo si interrompe e il contenuto va perso."
  confirmLabel="Chiudi terminale"
  danger
  onConfirm={confirmCloseTerminal}
  onCancel={() => (confirmCloseFor = null)}
/>

<ConfirmModal
  open={confirmRestoreFor !== null}
  title="Ripristinare la configurazione?"
  message={confirmRestoreFor
    ? `La configurazione di ${confirmRestoreFor.name} torna a quella salvata nel backup. Le modifiche fatte ai file dopo il collegamento verranno sovrascritte.`
    : ''}
  confirmLabel="Ripristina"
  danger
  onConfirm={confirmRestore}
  onCancel={() => (confirmRestoreFor = null)}
/>
