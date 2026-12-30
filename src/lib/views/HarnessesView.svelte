<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { HarnessInfo, HarnessSetupPreview, TerminalSession } from '../contract';
  import type { AppStateStore } from '../state/appState.svelte';
  import { parseUnifiedDiff } from '../utils/diff';
  import XtermPane from '../components/XtermPane.svelte';
  import type { TerminalRegistry } from '../terminal/xtermRegistry';
  import ConfirmModal from '../components/ConfirmModal.svelte';

  interface Props {
    store: AppStateStore;
    terminalViews: TerminalRegistry;
  }

  let { store, terminalViews }: Props = $props();

  let selectedFolder = $state('');
  let fullAccessSession = $state(false);
  // Nessun modello è scelto in anticipo: vale quello scelto dall'utente o, in sua assenza, quello attivo
  let chosenModelId = $state<string | null>(null);
  let activePreview = $state<HarnessSetupPreview | null>(null);
  let previewLoading = $state(false);
  let applyingSetup = $state(false);
  let confirmRestoreFor = $state<HarnessInfo | null>(null);
  let confirmCloseFor = $state<TerminalSession | null>(null);

  // l'elenco si rilegge entrando: una cartella può essere sparita da allora
  onMount(() => void store.refreshSettings());

  /** la cartella è stata scelta o scritta: una lettura che arriva dopo non la cambia */
  let chosenFolder = false;

  function chooseFolder(folder: string): void {
    chosenFolder = true;
    selectedFolder = folder;
  }

  $effect(() => {
    const recent = store.settings.recentFolders;
    if (chosenFolder) return;
    // la preselezione segue l'elenco: una cartella non più proposta non resta
    selectedFolder = recent[0] ?? '';
  });

  // Un modello in errore o in arresto non conta come attivo
  const runningModelId = $derived(
    store.runState.state === 'ready' || store.runState.state === 'starting'
      ? (store.activeModel?.manifest.id ?? null)
      : null,
  );

  const modelOptions = $derived(
    store.models.filter((m) => m.startable || m.manifest.id === runningModelId),
  );

  const targetModelId = $derived.by<string | null>(() => {
    if (chosenModelId && modelOptions.some((m) => m.manifest.id === chosenModelId)) return chosenModelId;
    return runningModelId;
  });

  // Con un terminale aperto (anche terminato) le schede diventano una riga e il terminale prende il resto
  const compact = $derived(store.terminals.length > 0);

  function shortFolderLabel(folder: string): string {
    if (folder.length <= 36) return folder;
    const sep = folder.includes('\\') ? '\\' : '/';
    const parts = folder.split(/[\\/]+/).filter(Boolean);
    if (parts.length <= 2) return folder;
    return `…${sep}${parts.slice(-2).join(sep)}`;
  }

  const visibleRecentFolders = $derived(
    compact ? store.settings.recentFolders.slice(0, 3) : store.settings.recentFolders,
  );

  // le altre stanno in un menu: non occupano righe e restano raggiungibili
  const otherRecentFolders = $derived(store.settings.recentFolders.slice(visibleRecentFolders.length));

  const previewFiles = $derived(
    (activePreview?.files ?? []).map((f) => ({ path: f.path, parsed: parseUnifiedDiff(f.diff) })),
  );

  const activeTerminal = $derived(
    store.terminals.find((t) => t.id === store.activeTerminalId) ?? store.terminals[0] ?? null,
  );

  function linkLabel(link: HarnessInfo['link']): string {
    if (link === 'session') return 'Collegamento per sessione (nessun file globale toccato)';
    if (link === 'config') return 'Configurazione file (con anteprima diff e backup)';
    return 'Nessun collegamento locale';
  }

  async function handlePickFolder(): Promise<void> {
    const picked = await store.pickFolder();
    if (picked) {
      chooseFolder(picked);
    }
  }

  async function handlePreview(h: HarnessInfo): Promise<void> {
    const modelId = targetModelId;
    if (!modelId) return;
    previewLoading = true;
    try {
      activePreview = await store.previewHarnessSetup(h.id, modelId);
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

  /** Un terminale ancora attivo si chiude solo dopo conferma: il processo verrebbe interrotto. */
  function requestCloseTerminal(t: TerminalSession): void {
    if (t.alive) {
      confirmCloseFor = t;
    } else {
      void closeAndRefocus(t.id);
    }
  }

  let pageEl: HTMLElement | undefined = $state();

  /** La scheda sparisce con il suo pulsante: il focus va alla scheda attiva, o al primo «Apri». */
  async function closeAndRefocus(id: string): Promise<void> {
    await store.closeTerminal(id);
    await tick();
    const tab = pageEl?.querySelector<HTMLElement>('.term-tab.active .term-tab-btn');
    (tab ?? pageEl?.querySelector<HTMLElement>('[data-testid^="open-harness-"]:not(:disabled)'))?.focus();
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
    // Accesso completo non resta MAI attivo per la sessione successiva
    fullAccessSession = false;
    const session = await store.openHarness(h, selectedFolder || undefined, useFullAccess);
    // la cartella può essere cambiata durante l'avvio
    if (session) chooseFolder(session.cwd);
  }
</script>

<section bind:this={pageEl} class={['harness-page', compact && 'compact']} aria-label="Harness e terminali" data-testid="harnesses-view">
  <header class="page-head">
    <div>
      <h1>Harness e terminali</h1>
      <p class="page-sub">
        Collega i 5 harness al modello locale attivo con anteprima delle differenze, backup automatico e terminali a schede.
      </p>
    </div>
  </header>

  {#if store.sectionErrors.harnesses}
    <div class="sec-err" role="alert">
      <strong>Sezione Harness non ancora disponibile dal core:</strong>
      {store.sectionErrors.harnesses.message}
      <button type="button" class="btn-outline-sm" onclick={() => void store.refreshAllSections()}>
        Riprova
      </button>
    </div>
  {/if}

  <!-- Controlli cartella di lavoro, modello e accesso completo per singola sessione -->
  <section class="launch-controls" aria-label="Configurazione sessione harness">
    <div class="ctrl-row">
      <div class="cwd-group">
        <label class="field-lbl" for="harness-cwd-input">Cartella di lavoro</label>
        <div class="cwd-input-row">
          <input
            id="harness-cwd-input"
            type="text"
            class="mono cwd-input"
            bind:value={selectedFolder}
            oninput={() => (chosenFolder = true)}
            placeholder="Scegli una cartella con Sfoglia..."
          />
          <button type="button" class="btn-outline-sm" onclick={() => void handlePickFolder()}>
            Sfoglia cartella
          </button>
        </div>
        {#if store.settings.recentFolders.length > 0}
          <div class="recent-folders" aria-label="Cartelle recenti">
            <span class="recent-lbl">Recenti:</span>
            {#each visibleRecentFolders as folder (folder)}
              <button
                type="button"
                class={['recent-chip mono', selectedFolder === folder && 'active']}
                title={folder}
                onclick={() => chooseFolder(folder)}
              >
                {shortFolderLabel(folder)}
              </button>
            {/each}
            {#if otherRecentFolders.length > 0}
              <select
                class={['recent-chip mono', otherRecentFolders.includes(selectedFolder) && 'active']}
                aria-label="Altre cartelle recenti"
                data-testid="recent-more"
                value={otherRecentFolders.includes(selectedFolder) ? selectedFolder : ''}
                onchange={(e) => chooseFolder(e.currentTarget.value)}
              >
                <option value="" disabled>Altre ({otherRecentFolders.length})</option>
                {#each otherRecentFolders as folder (folder)}
                  <option value={folder}>{folder}</option>
                {/each}
              </select>
            {/if}
          </div>
        {/if}
      </div>

      <div class="model-pick-group">
        <label class="field-lbl" for="harness-model-select">Modello per configurazione</label>
        <select
          id="harness-model-select"
          class="ctrl-select"
          data-testid="harness-model-select"
          value={targetModelId ?? ''}
          title={modelOptions.find((m) => m.manifest.id === targetModelId)?.manifest.name}
          onchange={(e) => (chosenModelId = e.currentTarget.value || null)}
        >
          {#if targetModelId === null}
            <option value="" disabled>Scegli un modello...</option>
          {/if}
          {#each modelOptions as m (m.manifest.id)}
            <option value={m.manifest.id}>{m.manifest.name}</option>
          {/each}
        </select>
        {#if targetModelId === null}
          <p class="model-hint" data-testid="harness-model-hint">
            Nessun modello attivo: scegline uno per vedere l’anteprima della configurazione.
          </p>
        {/if}
      </div>
    </div>

    <!-- Accesso completo: scelta esplicita per singola sessione, mai attivo di default -->
    <div class={['access-bar', fullAccessSession && 'armed']}>
      <label class="access-toggle">
        <input
          type="checkbox"
          bind:checked={fullAccessSession}
          data-testid="full-access-checkbox"
        />
        <span>
          <strong>Accesso completo per questa singola sessione</strong>
          <small>
            (Disattivo per impostazione predefinita · si disattiva automaticamente dopo l’avvio)
          </small>
        </span>
      </label>
      {#if fullAccessSession}
        <span class="access-warn" role="alert">
          Attenzione: l’harness potrà eseguire comandi e modificare file senza conferme intermedie in questa sessione.
        </span>
      {/if}
    </div>
  </section>

  <!-- I 5 Harness -->
  <div class="harness-grid" data-testid="harnesses-grid">
    {#each store.harnesses as h (h.id)}
      <article
        class="harness-card"
        data-testid="harness-card-{h.id}"
        title={compact
          ? [linkLabel(h.link), h.note, h.localModels === 'unsupported' ? 'Non supporta modelli locali' : null]
              .filter(Boolean)
              .join(' · ')
          : undefined}
      >
        <div class="hc-top">
          <div class="hc-title-grp">
            <strong>{h.name}</strong>
            <span class="mono hc-ver">{h.version ? `v${h.version}` : 'Versione non rilevata'}</span>
          </div>
          <div class="hc-badges">
            <span class={['hc-badge', h.installed ? 'ok' : 'err']}>
              {h.installed ? 'Installato' : 'Assente'}
            </span>
            <span class="hc-badge">
              {h.mode === 'window' ? 'Modalità finestra' : 'Terminale integrato'}
            </span>
            {#if h.localModels === 'unsupported'}
              <span class="hc-badge warn">Non supporta modelli locali</span>
            {/if}
          </div>
        </div>

        <p class="hc-link">{linkLabel(h.link)}</p>
        {#if h.note}
          <p class="hc-note">{h.note}</p>
        {/if}

        <div class="hc-foot">
          <span class="hc-status mono">
            {#if h.localModels === 'unsupported'}
              Usa i propri modelli
            {:else if h.configuredForModelId}
              Collegato a: {h.configuredForModelId}
            {:else}
              Non configurato
            {/if}
          </span>

          <div class="hc-btns">
            {#if h.link === 'config' && h.localModels !== 'unsupported'}
              <button
                type="button"
                class="btn-outline-sm"
                data-testid="preview-setup-{h.id}"
                disabled={previewLoading || targetModelId === null}
                title={targetModelId === null ? 'Scegli prima un modello' : undefined}
                onclick={() => void handlePreview(h)}
              >
                Anteprima diff
              </button>
              {#if h.configuredForModelId}
                <button
                  type="button"
                  class="btn-outline-sm"
                  data-testid="restore-setup-{h.id}"
                  onclick={() => (confirmRestoreFor = h)}
                >
                  Ripristina
                </button>
              {/if}
            {/if}
            <button
              type="button"
              class="btn-primary-sm"
              data-testid="open-harness-{h.id}"
              disabled={!h.installed}
              onclick={() => void handleLaunch(h)}
            >
              {h.mode === 'window' ? 'Apri finestra' : 'Apri terminale'}
            </button>
          </div>
        </div>
      </article>
    {/each}
  </div>

  <!-- Anteprima modifiche con differenze (Diff), Applica, Ripristina -->
  {#if activePreview}
    <section class="diff-panel" aria-label="Anteprima differenze configurazione" data-testid="harness-diff-panel">
      <header class="diff-head">
        <div>
          <strong>Anteprima modifiche — {activePreview.harnessId} → {activePreview.modelId}</strong>
          <span class="mono diff-tok">Token integrità: {activePreview.token}</span>
        </div>
        <div class="diff-btns">
          <button type="button" class="btn-outline-sm" onclick={() => (activePreview = null)}>
            Annulla
          </button>
          <button
            type="button"
            class="btn-primary-sm"
            data-testid="apply-harness-diff-btn"
            disabled={applyingSetup}
            onclick={() => void handleApplyPreview()}
          >
            Applica (con backup)
          </button>
        </div>
      </header>

      {#each previewFiles as f (f.path)}
        <div class="diff-file">
          <div class="diff-file-head mono">
            <span>{f.path}</span>
            <span>+{f.parsed.stats.additions} / -{f.parsed.stats.deletions}</span>
          </div>
          <pre class="diff-code mono">{#each f.parsed.lines as ln, idx (idx)}<span class="diff-line {ln.kind}">{ln.text}</span>{/each}</pre>
        </div>
      {/each}
    </section>
  {/if}

  <!-- Terminali a schede con xterm.js -->
  <section class="term-section" aria-label="Terminali integrati" data-testid="terminals-section">
    <div class="term-tabs-bar" role="navigation" aria-label="Schede terminale">
      {#each store.terminals as t (t.id)}
        <div class={['term-tab', activeTerminal?.id === t.id && 'active']}>
          <button
            type="button"
            aria-current={activeTerminal?.id === t.id ? 'true' : undefined}
            class="term-tab-btn"
            onclick={() => (store.activeTerminalId = t.id)}
          >
            <span class={['term-dot', t.alive && 'alive']}></span>
            <span>{t.harnessId}</span>
            <span class="mono term-cwd">{t.cwd.split('\\').pop() || t.cwd}</span>
          </button>
          <button
            type="button"
            class="term-close"
            aria-label="Chiudi terminale {t.harnessId}"
            onclick={() => requestCloseTerminal(t)}
          >
            ×
          </button>
        </div>
      {/each}
      {#if store.terminals.length === 0}
        <span class="term-empty-hint" data-testid="terminals-empty-hint">
          Nessun terminale aperto. Premi “Apri terminale” su Claude Code, OpenCode, DeepSeek Harness o Hermes, oppure “Apri finestra” su Antigravity.
        </span>
      {/if}
    </div>

    {#if activeTerminal}
      {#key activeTerminal.id}
        <XtermPane session={activeTerminal} views={terminalViews} />
      {/key}
    {/if}
  </section>
</section>

<ConfirmModal
  open={confirmCloseFor !== null}
  title="Chiudere il terminale attivo?"
  message={confirmCloseFor
    ? `La sessione ${confirmCloseFor.harnessId} in ${confirmCloseFor.cwd} è ancora in esecuzione.`
    : ''}
  note="Chiudendo la scheda il processo viene interrotto e il contenuto del terminale va perso."
  confirmLabel="Chiudi terminale"
  danger
  onConfirm={confirmCloseTerminal}
  onCancel={() => (confirmCloseFor = null)}
/>

<ConfirmModal
  open={confirmRestoreFor !== null}
  title="Ripristinare la configurazione?"
  message={confirmRestoreFor
    ? `La configurazione di ${confirmRestoreFor.name} torna a quella salvata nel backup.`
    : ''}
  note="Le modifiche fatte ai file dopo il collegamento verranno sovrascritte."
  confirmLabel="Ripristina"
  danger
  onConfirm={confirmRestore}
  onCancel={() => (confirmRestoreFor = null)}
/>

<style>
  .harness-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1 1 auto;
    min-height: 0;
  }

  .page-head h1 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
  }
  .page-sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-secondary);
  }

  .sec-err {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 12px;
    border-radius: var(--radius-md);
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
    font-size: 12.5px;
  }

  .launch-controls {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ctrl-row {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(200px, 0.8fr);
    gap: 14px;
    align-items: start;
  }

  .field-lbl {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-secondary);
    margin-bottom: 5px;
  }

  .cwd-input-row {
    display: flex;
    gap: 8px;
  }
  .cwd-input {
    flex: 1 1 auto;
    padding: 6px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12px;
  }

  .recent-folders {
    margin-top: 7px;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }
  .recent-lbl {
    font-size: 11px;
    color: var(--ink-muted);
    flex-shrink: 0;
  }
  .recent-chip {
    padding: 2px 7px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: transparent;
    color: var(--ink-secondary);
    font-size: 11px;
    cursor: pointer;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .recent-chip.active {
    border-color: var(--accent-decode);
    background: var(--accent-decode-soft);
    color: var(--ink-primary);
  }

  .ctrl-select {
    width: 100%;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12.5px;
  }

  .access-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface-2);
    font-size: 12.5px;
  }
  .access-bar.armed {
    border-color: var(--accent-warn);
    background: var(--accent-warn-soft);
    color: var(--accent-warn-ink);
  }
  .access-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }
  .access-toggle small {
    color: var(--ink-secondary);
    margin-left: 4px;
  }
  .access-bar.armed .access-toggle small {
    color: var(--accent-warn-ink);
  }
  .access-warn {
    font-size: 12px;
    font-weight: 600;
  }

  .harness-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
    gap: 10px;
  }

  .harness-card {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .hc-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .hc-title-grp {
    display: flex;
    align-items: baseline;
    gap: 7px;
  }
  .hc-ver {
    font-size: 11px;
    color: var(--ink-muted);
  }
  .hc-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .hc-badge {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1.5px 6px;
    border-radius: 3px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface-2);
    color: var(--ink-secondary);
  }
  .hc-badge.ok {
    border-color: var(--accent-ok);
    color: var(--accent-ok);
  }
  .hc-badge.warn {
    border-color: var(--accent-warn);
    background: var(--accent-warn-soft);
    color: var(--accent-warn-ink);
  }
  .hc-badge.err {
    border-color: var(--accent-err);
    color: var(--accent-err-ink);
  }
  .hc-link,
  .hc-note {
    margin: 0;
    font-size: 12px;
    color: var(--ink-secondary);
  }
  .hc-foot {
    margin-top: auto;
    padding-top: 8px;
    border-top: 1px solid var(--border-hairline);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .hc-status {
    font-size: 11px;
    color: var(--ink-muted);
  }
  .hc-btns {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .diff-panel {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--accent-prefill);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .diff-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .diff-tok {
    display: block;
    font-size: 11px;
    color: var(--ink-muted);
  }
  .diff-btns {
    display: flex;
    gap: 8px;
  }
  .diff-file {
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    overflow: hidden;
  }
  .diff-file-head {
    display: flex;
    justify-content: space-between;
    padding: 5px 10px;
    background: var(--bg-surface-2);
    font-size: 11.5px;
    color: var(--ink-secondary);
    border-bottom: 1px solid var(--border-hairline);
  }
  .diff-code {
    margin: 0;
    padding: 8px 10px;
    background: var(--bg-chamber);
    font-size: 11.5px;
    line-height: 1.5;
    overflow-x: auto;
    display: flex;
    flex-direction: column;
  }
  .diff-line {
    display: block;
    padding: 0 4px;
  }
  .diff-line.add {
    color: var(--accent-ok);
    background: rgba(109, 212, 134, 0.08);
  }
  .diff-line.del {
    color: var(--accent-err-ink);
    background: rgba(240, 100, 82, 0.1);
  }
  .diff-line.hunk {
    color: var(--accent-prefill);
  }
  .diff-line.meta {
    color: var(--ink-muted);
  }

  .term-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1 1 auto;
    min-height: 300px;
  }
  .term-tabs-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .term-tab {
    display: inline-flex;
    align-items: center;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
  }
  .term-tab.active {
    border-color: var(--accent-decode);
    background: var(--bg-selected);
  }
  .term-tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 9px;
    border: none;
    background: transparent;
    color: var(--ink-primary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .term-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ink-muted);
  }
  .term-dot.alive {
    background: var(--accent-ok);
  }
  .term-cwd {
    font-size: 11px;
    color: var(--ink-secondary);
    font-weight: 400;
  }
  .term-close {
    align-self: stretch;
    min-width: 26px;
    border: none;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 15px;
    padding: 0 7px 0 2px;
    cursor: pointer;
  }
  .term-empty-hint {
    font-size: 12.5px;
    color: var(--ink-muted);
  }

  .model-hint {
    margin: 5px 0 0;
    font-size: 12.5px;
    color: var(--ink-secondary);
  }

  /* Con un terminale aperto tutto il resto si stringe: a 1280x800 al terminale restano almeno 420 px */
  .compact {
    gap: 5px;
  }
  .compact .page-head h1 {
    font-size: 18px;
  }
  .compact .page-sub {
    display: none;
  }
  .compact .launch-controls {
    padding: 6px 10px;
    gap: 4px;
  }
  .compact .field-lbl {
    margin-bottom: 3px;
  }
  .compact .recent-folders {
    margin-top: 4px;
    flex-wrap: wrap;
    overflow-x: visible;
  }
  .compact select.recent-chip {
    max-width: 160px;
    background: var(--bg-surface-2);
  }
  .compact .recent-chip {
    max-width: 240px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .compact .access-bar {
    padding: 3px 10px;
  }
  .compact .access-toggle small {
    display: none;
  }
  .compact .harness-grid {
    grid-template-columns: none;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 8px;
    flex-shrink: 0;
  }
  .compact .harness-card {
    padding: 7px 9px;
    min-width: 0;
  }
  .compact .hc-badges,
  .compact .hc-ver,
  .compact .hc-link,
  .compact .hc-note,
  .compact .hc-status {
    display: none;
  }
  .compact .hc-foot {
    padding-top: 0;
    border-top: none;
  }
  .compact .term-section {
    gap: 5px;
    min-height: 460px;
  }

  .btn-primary-sm,
  .btn-outline-sm {
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .btn-primary-sm {
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
  }
  .btn-outline-sm {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  @media (max-width: 1080px) {
    .ctrl-row {
      grid-template-columns: 1fr;
    }
  }
</style>
