<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { DiscoveredModel, EngineKind, ModelEntry, ModelSettings } from '../contract';
  import { engineLabel, fmtContextShort, fmtDec, fmtGb, fmtTimeShort } from '../format';
  import type { AppStateStore, NavView } from '../state/appState.svelte';
  import {
    filterAndSortModels,
    hasRealProblems,
    summarizeModelCounts,
    type LibrarySortKey,
    type LibraryStatusFilter,
  } from '../utils/library';
  import ConfirmModal from '../components/ConfirmModal.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  let query = $state('');
  let statusFilter = $state<LibraryStatusFilter>('all');
  let engineFilter = $state<'all' | EngineKind>('all');
  let sortKey = $state<LibrarySortKey>('recommended');

  let selectedId = $state<string | null>(
    untrack(() => store.inspectedModelId),
  );
  /** riga o schermata richiesta con una bozza non salvata: si apre solo dopo conferma */
  let pendingSelectId = $state<string | null>(null);
  let pendingView = $state<NavView | null>(null);
  /** avvio (o altra azione) in attesa della stessa conferma */
  let pendingThen: (() => void) | null = null;
  let draft = $state<ModelSettings | null>(null);
  let draftModelId = $state<string | null>(null);
  let dirty = $state(false);
  let saving = $state(false);

  let removeTarget = $state<ModelEntry | null>(null);
  let configuringDiscovered = $state<DiscoveredModel | null>(null);
  let newModelName = $state('');
  /** null = porta non ancora indicata: senza manifesto suggerito non se ne inventa una */
  let newModelPort = $state<number | null>(null);
  /** null = contesto non noto: non se ne inventa uno e il manifesto resta null */
  let newModelContext = $state<number | null>(null);

  const engineOptions: Array<{ id: 'all' | EngineKind; label: string }> = [
    { id: 'all', label: 'Tutti i motori' },
    { id: 'basalt', label: 'Basalt' },
    { id: 'llamacpp', label: 'llama.cpp' },
    { id: 'fermion', label: 'Fermion' },
    { id: 'strata', label: 'Strata' },
    { id: 'ollama', label: 'Ollama' },
  ];

  const activeModelId = $derived(
    store.runState.state === 'ready' ||
      store.runState.state === 'starting' ||
      store.runState.state === 'stopping'
      ? store.runState.modelId
      : null,
  );

  const counts = $derived(summarizeModelCounts(store.models));

  const visibleModels = $derived(
    filterAndSortModels(store.models, {
      query,
      status: statusFilter,
      engine: engineFilter,
      sort: sortKey,
      activeModelId,
    }),
  );

  const selectedModel = $derived.by<ModelEntry | null>(() => {
    if (selectedId) {
      const found = store.models.find((m) => m.manifest.id === selectedId);
      if (found) return found;
    }
    // Senza una scelta dell'utente: il modello attivo, altrimenti il primo che si può avviare
    return (
      visibleModels.find((m) => m.manifest.id === activeModelId) ??
      visibleModels.find((m) => m.startable) ??
      visibleModels[0] ??
      store.models[0] ??
      null
    );
  });

  // La selezione si fissa alla prima apertura utile: fermare un modello non cambia il dettaglio
  $effect(() => {
    if (selectedId !== null || !(store.runStateKnown || store.sectionErrors.runState)) return;
    if (selectedModel) selectedId = selectedModel.manifest.id;
  });

  // Protegge le modifiche non salvate quando arriva models://changed
  $effect(() => {
    const m = selectedModel;
    if (!m) {
      draft = null;
      draftModelId = null;
      dirty = false;
      return;
    }
    if (m.manifest.id !== draftModelId || !dirty) {
      draft = { ...m.manifest.settings };
      draftModelId = m.manifest.id;
      dirty = false;
    }
  });

  function isEditable(key: keyof ModelSettings): boolean {
    if (!selectedModel) return false;
    return selectedModel.editableSettings.includes(key);
  }

  function applySelection(id: string): void {
    selectedId = id;
    store.inspectedModelId = id;
  }

  function requestSelect(id: string): void {
    if (dirty && draftModelId !== null && draftModelId !== id) {
      pendingSelectId = id;
      return;
    }
    applySelection(id);
  }

  function discardDraftAndLeave(): void {
    const id = pendingSelectId;
    const view = pendingView;
    const then = pendingThen;
    pendingSelectId = null;
    pendingView = null;
    pendingThen = null;
    dirty = false;
    if (id !== null) applySelection(id);
    if (view !== null) store.activeView = view;
    then?.();
  }

  function keepDraft(): void {
    pendingSelectId = null;
    pendingView = null;
    pendingThen = null;
  }

  onMount(() =>
    store.guardViewChange((to, then) => {
      if (!dirty) return false;
      pendingView = to;
      pendingThen = then ?? null;
      return true;
    }),
  );

  const draftModelName = $derived(
    store.models.find((m) => m.manifest.id === draftModelId)?.manifest.name ?? draftModelId,
  );

  const listRows = $derived(
    visibleModels.map((m) => ({
      m,
      isSel: selectedModel?.manifest.id === m.manifest.id,
      isAct: activeModelId === m.manifest.id,
      realProb: hasRealProblems(m),
    })),
  );

  const isThisActive = $derived(
    selectedModel !== null && activeModelId === selectedModel.manifest.id,
  );

  // Il manifesto dice la porta solo finché il modello non è in esecuzione
  const shownPort = $derived(
    isThisActive && store.runState.state === 'ready'
      ? store.runState.port
      : selectedModel?.manifest.endpoint.port,
  );

  function updateDraft<K extends keyof ModelSettings>(key: K, val: ModelSettings[K]): void {
    if (!draft) return;
    // La bozza fissa la riga: filtri e ordinamento non devono cambiarla sotto le mani
    selectedId = draftModelId;
    draft = { ...draft, [key]: val };
    dirty = true;
  }

  async function handleSave(): Promise<void> {
    if (!selectedModel || !draft) return;
    saving = true;
    try {
      const ok = await store.saveModelSettings(selectedModel.manifest.id, draft);
      if (ok) dirty = false;
    } finally {
      saving = false;
    }
  }

  async function handleRestore(): Promise<void> {
    if (!selectedModel) return;
    saving = true;
    try {
      const ok = await store.restoreModelSettings(selectedModel.manifest.id);
      if (ok) dirty = false;
    } finally {
      saving = false;
    }
  }

  async function confirmRemove(): Promise<void> {
    if (!removeTarget) return;
    const id = removeTarget.manifest.id;
    removeTarget = null;
    await store.removeManifest(id);
  }

  function openDiscoveredConfig(item: DiscoveredModel): void {
    configuringDiscovered = item;
    newModelName = item.suggestedManifest?.name ?? item.path.split('\\').pop() ?? 'Nuovo modello';
    newModelPort = item.suggestedManifest?.endpoint.port ?? null;
    newModelContext = item.suggestedManifest?.settings.contextTokens ?? null;
  }

  const newPortValid = $derived(
    newModelPort !== null &&
      Number.isInteger(newModelPort) &&
      newModelPort >= 1024 &&
      newModelPort <= 65535,
  );

  async function saveDiscoveredModel(): Promise<void> {
    if (!configuringDiscovered?.suggestedManifest || newModelPort === null || !newPortValid) return;
    const base = configuringDiscovered.suggestedManifest;
    const saved = await store.saveManifest({
      ...base,
      name: newModelName.trim() || base.name,
      endpoint: { ...base.endpoint, port: newModelPort },
      settings: {
        ...base.settings,
        port: newModelPort,
        contextTokens: newModelContext,
      },
    });
    if (saved) {
      requestSelect(saved.manifest.id);
      configuringDiscovered = null;
    }
  }

  function applyQuickFix(m: ModelEntry, code: string): void {
    if (code === 'memory-risk' && draft?.contextTokens && isEditable('contextTokens')) {
      const half = Math.floor(draft.contextTokens / 2);
      updateDraft('contextTokens', half);
      store.pushToast({
        tone: 'info',
        title: `Contesto ridotto a ${half.toLocaleString('it-IT')} token nella bozza`,
        detail: 'Premi Salva impostazioni per applicare.',
      });
    } else if (code === 'model-file-missing' || code === 'model-part-missing') {
      removeTarget = m;
    } else if (code === 'never-tested' && m.startable) {
      void store.startModel(m.manifest.id);
    }
  }
</script>

<section class="lib-page" aria-label="Libreria completa modelli" data-testid="library-view">
  <header class="page-head">
    <div>
      <h1>Libreria modelli ({counts.total})</h1>
      <p class="page-sub">
        {counts.startable} pronti all’avvio · {counts.blocked} con blocchi su disco ·
        {counts.favorites} preferiti
      </p>
    </div>
    <div class="head-actions">
      <button type="button" class="btn-outline" onclick={() => void store.refreshDiscovered()}>
        Scansiona cartelle
      </button>
    </div>
  </header>

  {#if store.sectionErrors.models}
    <div class="sec-err" role="alert">
      <strong>Impossibile caricare il catalogo:</strong> {store.sectionErrors.models.message}
      <button type="button" class="btn-outline-sm" onclick={() => void store.refreshAllSections()}>
        Riprova
      </button>
    </div>
  {/if}

  <!-- Modelli nuovi trovati su disco da configurare (DiscoveredModel) -->
  {#if store.discoveredModels.length > 0}
    <section class="discovered-strip" aria-label="Modelli nuovi trovati da configurare" data-testid="discovered-models-section">
      <div class="disc-head">
        <strong>Modelli nuovi trovati da configurare ({store.discoveredModels.length})</strong>
        <span class="disc-hint">Rilevati nelle cartelle modelli configurate su questo PC.</span>
      </div>
      <div class="disc-list">
        {#each store.discoveredModels as d (d.path)}
          <div class="disc-row">
            <div class="disc-info">
              <span class="disc-name">{d.suggestedManifest?.name ?? d.path.split('\\').pop()}</span>
              <span class="mono disc-path">{engineLabel(d.engineGuess)} · {fmtGb(d.sizeBytes)} · {d.path}</span>
            </div>
            <button
              type="button"
              class="btn-primary-sm"
              data-testid="configure-discovered-btn"
              onclick={() => openDiscoveredConfig(d)}
            >
              Configura
            </button>
          </div>
        {/each}
      </div>

      {#if configuringDiscovered}
        <div class="disc-form" data-testid="discovered-config-form">
          <div class="disc-form-grid">
            <label class="field">
              <span>Nome profilo</span>
              <input type="text" bind:value={newModelName} />
            </label>
            <label class="field">
              <span>Porta</span>
              <input
                type="number"
                class="mono"
                data-testid="discovered-port-input"
                bind:value={newModelPort}
                min="1024"
                max="65535"
                required
                aria-invalid={!newPortValid}
              />
            </label>
            <label class="field">
              <span>Contesto (token)</span>
              <input
                type="number"
                class="mono"
                data-testid="discovered-context-input"
                bind:value={newModelContext}
                placeholder="non noto"
                min="1"
                step="1024"
              />
            </label>
          </div>
          {#if configuringDiscovered.suggestedManifest?.description}
            <p class="disc-hint" data-testid="discovered-description">
              {configuringDiscovered.suggestedManifest.description}
            </p>
          {/if}
          {#if !configuringDiscovered.suggestedManifest}
            <p class="disc-hint" data-testid="discovered-no-manifest">
              {configuringDiscovered.unavailableReason ??
                'Per questo file non c’è un manifesto suggerito'}: il profilo non si può salvare da qui.
            </p>
          {:else if !newPortValid}
            <p class="disc-hint">Indica una porta fra 1024 e 65535.</p>
          {/if}
          <div class="disc-form-actions">
            <button type="button" class="btn-outline-sm" onclick={() => (configuringDiscovered = null)}>
              Annulla
            </button>
            <button
              type="button"
              class="btn-primary-sm"
              data-testid="save-discovered-btn"
              disabled={!configuringDiscovered.suggestedManifest || !newPortValid}
              onclick={() => void saveDiscoveredModel()}
            >
              Salva profilo nella libreria
            </button>
          </div>
        </div>
      {/if}
    </section>
  {/if}

  <!-- Barra ricerca, filtri e ordinamento -->
  <div class="toolbar">
    <input
      type="search"
      class="search-input"
      bind:value={query}
      placeholder="Cerca per nome, ID, quantizzazione, tag o motore..."
      aria-label="Cerca nella libreria completa"
      data-testid="library-search-input"
    />

    <div class="filter-pills" role="group" aria-label="Filtra per stato">
      <button
        type="button"
        class={['pill-btn', statusFilter === 'all' && 'active']}
        aria-pressed={statusFilter === 'all'}
        onclick={() => (statusFilter = 'all')}
      >
        Tutti ({counts.total})
      </button>
      <button
        type="button"
        class={['pill-btn', statusFilter === 'startable' && 'active']}
        aria-pressed={statusFilter === 'startable'}
        onclick={() => (statusFilter = 'startable')}
      >
        Avviabili ({counts.startable})
      </button>
      <button
        type="button"
        class={['pill-btn', statusFilter === 'issues' && 'active']}
        aria-pressed={statusFilter === 'issues'}
        onclick={() => (statusFilter = 'issues')}
      >
        Con problemi ({counts.withIssues})
      </button>
      <button
        type="button"
        class={['pill-btn', statusFilter === 'favorites' && 'active']}
        aria-pressed={statusFilter === 'favorites'}
        onclick={() => (statusFilter = 'favorites')}
      >
        Preferiti ({counts.favorites})
      </button>
    </div>

    <div class="select-group">
      <select aria-label="Filtra per motore" bind:value={engineFilter} class="ctrl-select">
        {#each engineOptions as opt (opt.id)}
          <option value={opt.id}>{opt.label}</option>
        {/each}
      </select>

      <select aria-label="Ordina modelli" bind:value={sortKey} class="ctrl-select" data-testid="library-sort-select">
        <option value="recommended">Ordine: Consigliati</option>
        <option value="speed">Ordine: Velocità (tok/s)</option>
        <option value="size">Ordine: Dimensione disco</option>
        <option value="lastUsed">Ordine: Ultimo uso</option>
        <option value="name">Ordine: Nome (A–Z)</option>
      </select>
    </div>
  </div>

  <!-- Master-detail split -->
  <div class="lib-split">
    <ul class="model-list" aria-label="Elenco modelli filtrati" data-testid="library-full-list">
      {#each listRows as { m, isSel, isAct, realProb } (m.manifest.id)}
        <li class={['list-row', isSel && 'selected', isAct && 'running']}>
          <button
            type="button"
            class={['fav-btn', m.favorite && 'fav']}
            aria-pressed={m.favorite}
            aria-label={m.favorite ? `Togli ${m.manifest.name} dai preferiti` : `Aggiungi ${m.manifest.name} ai preferiti`}
            onclick={() => void store.toggleFavorite(m.manifest.id, !m.favorite)}
          >
            ★
          </button>

          <button
            type="button"
            class="row-main"
            aria-current={isSel ? 'true' : undefined}
            onclick={() => requestSelect(m.manifest.id)}
          >
            <div class="row-top">
              <strong class="row-name" title={m.manifest.name}>{m.manifest.name}</strong>
              <span class="engine-badge">{engineLabel(m.manifest.engine)}</span>
              {#if isAct}
                <span class="run-tag">{store.isExternalEngine ? 'Esterno' : 'Attivo'}</span>
              {/if}
            </div>
            <div class="row-bottom mono">
              <span>{m.manifest.quantization ?? '—'} · {fmtContextShort(m.manifest.settings.contextTokens)} · {fmtGb(m.sizeBytes)}</span>
              <span class="row-right">
                {#if !m.startable}
                  <span class="tag-err">Bloccato</span>
                {:else if realProb}
                  <span class="tag-warn">Rischio memoria</span>
                {:else if m.bestDecodeTps !== null}
                  <span class="tag-tps">{fmtDec(m.bestDecodeTps)} tok/s</span>
                {:else}
                  <span class="tag-muted">Nessuna prova di velocità</span>
                {/if}
              </span>
            </div>
          </button>
        </li>
      {/each}

      {#if visibleModels.length === 0}
        <li class="empty-state">
          <p>Nessun modello corrisponde ai filtri attuali.</p>
          <button
            type="button"
            class="btn-outline-sm"
            onclick={() => {
              query = '';
              statusFilter = 'all';
              engineFilter = 'all';
            }}
          >
            Azzera filtri
          </button>
        </li>
      {/if}
    </ul>

    <!-- Scheda di dettaglio completa -->
    <div class="detail-pane" data-testid="library-detail-pane">
      {#if selectedModel && draft}
        <header class="det-head">
          <div>
            <h2>{selectedModel.manifest.name}</h2>
            <p class="mono det-id">
              {selectedModel.manifest.id} · {engineLabel(selectedModel.manifest.engine)} ·
              127.0.0.1:{shownPort}
            </p>
          </div>
          <div class="det-actions">
            {#if isThisActive && store.isExternalEngine}
              <button type="button" class="btn-outline" onclick={() => void store.detachExternal()}>
                Scollega
              </button>
            {:else if isThisActive}
              <button type="button" class="btn-danger" onclick={() => void store.stopModel()}>
                Ferma
              </button>
            {:else}
              <button
                type="button"
                class="btn-primary"
                disabled={!selectedModel.startable}
                onclick={() => void store.startModel(selectedModel.manifest.id)}
              >
                {activeModelId ? 'Cambia modello' : 'Avvia'}
              </button>
            {/if}
            <button
              type="button"
              class="btn-outline"
              disabled={!selectedModel.startable}
              onclick={() => {
                store.activeView = 'bench';
                void store.runBench(selectedModel.manifest.id);
              }}
            >
              Prova velocità
            </button>
            <button
              type="button"
              class="btn-danger-outline"
              data-testid="remove-profile-btn"
              onclick={() => (removeTarget = selectedModel)}
            >
              Rimuovi profilo
            </button>
          </div>
        </header>

        {#if selectedModel.manifest.description}
          <p class="det-desc">{selectedModel.manifest.description}</p>
        {/if}

        <div class="det-stats mono">
          <div class="stat-item">
            <span>Dimensione su disco</span>
            <strong>{fmtGb(selectedModel.sizeBytes)}</strong>
          </div>
          <div class="stat-item">
            <span>Miglior velocità decode</span>
            <strong>
              {selectedModel.bestDecodeTps !== null ? `${fmtDec(selectedModel.bestDecodeTps)} tok/s` : 'Nessuna prova di velocità'}
            </strong>
          </div>
          <div class="stat-item">
            <span>Ultimo utilizzo</span>
            <strong>{selectedModel.lastUsedAt ? fmtTimeShort(selectedModel.lastUsedAt) : 'Mai usato'}</strong>
          </div>
          <div class="stat-item">
            <span>Capacità</span>
            <strong>
              {[
                selectedModel.manifest.capabilities.tools && 'Strumenti',
                selectedModel.manifest.capabilities.reasoning && 'Ragionamento',
                selectedModel.manifest.capabilities.vision && 'Visione',
              ]
                .filter(Boolean)
                .join(' · ') || 'Solo testo'}
            </strong>
          </div>
        </div>

        <!-- Elenco problemi con rimedio azionabile -->
        {#if selectedModel.issues.length > 0}
          <section class="issues-box" aria-label="Segnalazioni e rimedi">
            <h3>Segnalazioni ({selectedModel.issues.length})</h3>
            {#each selectedModel.issues as iss (iss.code + iss.message)}
              <div class={['issue-row', iss.severity === 'blocking' ? 'err' : iss.code === 'never-tested' ? 'note' : 'warn']}>
                <div>
                  <strong>{iss.code === 'never-tested' ? 'Mai avviato da Prefyre' : iss.message}</strong>
                  {#if iss.fix}
                    <p>{iss.fix}</p>
                  {/if}
                </div>
                {#if iss.code === 'memory-risk' && isEditable('contextTokens') && draft?.contextTokens}
                  <button
                    type="button"
                    class="btn-outline-sm"
                    onclick={() => applyQuickFix(selectedModel, iss.code)}
                  >
                    Dimezza il contesto
                  </button>
                {:else if iss.code === 'never-tested' && selectedModel.startable}
                  <button
                    type="button"
                    class="btn-outline-sm"
                    onclick={() => applyQuickFix(selectedModel, iss.code)}
                  >
                    Avvia prova
                  </button>
                {:else if iss.severity === 'blocking'}
                  <button
                    type="button"
                    class="btn-outline-sm"
                    onclick={() => applyQuickFix(selectedModel, iss.code)}
                  >
                    Rimuovi profilo
                  </button>
                {/if}
              </div>
            {/each}
          </section>
        {/if}

        <!-- Impostazioni modificabili: SOLO i campi presenti in editableSettings -->
        <section class="det-settings" aria-label="Impostazioni del modello">
          <div class="det-sec-head">
            <h3>Impostazioni modello</h3>
            <span class="mono muted-sm">
              {selectedModel.editableSettings.length} modificabili · {9 - selectedModel.editableSettings.length} in sola lettura
            </span>
          </div>

          <div class="settings-form-grid">
            <label class="field">
              <span>Porta {#if !isEditable('port')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                class="mono"
                disabled={!isEditable('port')}
                value={draft.port ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('port', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="field">
              <span>Contesto (token) {#if !isEditable('contextTokens')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                class="mono"
                disabled={!isEditable('contextTokens')}
                value={draft.contextTokens ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('contextTokens', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="field">
              <span>Tipo KV {#if !isEditable('kvType')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="text"
                class="mono"
                disabled={!isEditable('kvType')}
                value={draft.kvType ?? ''}
                placeholder="Non disponibile"
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('kvType', v.trim() === '' ? null : v);
                }}
              />
            </label>

            <label class="field">
              <span>Temperatura {#if !isEditable('temperature')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                step="0.05"
                class="mono"
                disabled={!isEditable('temperature')}
                value={draft.temperature ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('temperature', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="field">
              <span>Top P {#if !isEditable('topP')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                step="0.05"
                class="mono"
                disabled={!isEditable('topP')}
                value={draft.topP ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('topP', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="field">
              <span>Top K {#if !isEditable('topK')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                class="mono"
                disabled={!isEditable('topK')}
                value={draft.topK ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('topK', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="field">
              <span>Min P {#if !isEditable('minP')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                step="0.01"
                class="mono"
                disabled={!isEditable('minP')}
                value={draft.minP ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('minP', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="field">
              <span>Ragionamento {#if !isEditable('reasoningEffort')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="text"
                class="mono"
                disabled={!isEditable('reasoningEffort')}
                value={draft.reasoningEffort ?? ''}
                placeholder="Non supportato"
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('reasoningEffort', v.trim() === '' ? null : v);
                }}
              />
            </label>

            <label class="field">
              <span>Max token uscita {#if !isEditable('maxOutputTokens')}<em class="ro-badge">Sola lettura</em>{/if}</span>
              <input
                type="number"
                class="mono"
                disabled={!isEditable('maxOutputTokens')}
                value={draft.maxOutputTokens ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateDraft('maxOutputTokens', v === '' ? null : Number(v));
                }}
              />
            </label>
          </div>

          <div class="det-settings-foot">
            <span class="muted-sm">
              {dirty ? 'Modifiche non salvate' : 'Ogni modifica salva automaticamente un backup.'}
            </span>
            <div class="det-settings-btns">
              <button type="button" class="btn-outline-sm" disabled={saving} onclick={() => void handleRestore()}>
                Ripristina predefiniti
              </button>
              <button
                type="button"
                class="btn-primary-sm"
                disabled={saving || selectedModel.editableSettings.length === 0}
                onclick={() => void handleSave()}
              >
                Salva impostazioni
              </button>
            </div>
          </div>
        </section>

        <section class="files-box">
          <h3>File dei pesi sul disco</h3>
          {#each selectedModel.manifest.modelFiles as fp (fp)}
            <code class="mono file-path">{fp}</code>
          {/each}
        </section>
      {:else}
        <p class="empty-state">Seleziona un modello dall’elenco a sinistra per vedere i dettagli.</p>
      {/if}
    </div>
  </div>
</section>

<!-- Conferma esplicita prima di togliere un profilo: chiarisce che i pesi sul disco restano intatti -->
<ConfirmModal
  open={removeTarget !== null}
  title="Rimuovere questo profilo dalla libreria?"
  message={removeTarget ? `Stai per rimuovere il manifesto di "${removeTarget.manifest.name}" (${removeTarget.manifest.id}).` : ''}
  note="I file dei pesi sul disco restano intatti e non verranno cancellati né spostati. Potrai sempre aggiungerlo di nuovo con una scansione."
  confirmLabel="Rimuovi solo il profilo"
  danger={true}
  onConfirm={() => void confirmRemove()}
  onCancel={() => (removeTarget = null)}
/>

<ConfirmModal
  open={pendingSelectId !== null || pendingView !== null}
  title="Scartare le modifiche non salvate?"
  message={`Le impostazioni modificate di "${draftModelName}" non sono state salvate.`}
  note="Annulla per restare sulla scheda e premere Salva impostazioni."
  confirmLabel="Scarta modifiche"
  danger
  onConfirm={discardDraftAndLeave}
  onCancel={keepDraft}
/>

<style>
  .lib-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1 1 auto;
    min-height: 0;
  }

  .page-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
  }
  .page-head h1 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
  }
  .page-sub {
    margin: 4px 0 0;
    color: var(--ink-secondary);
    font-size: 13px;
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

  .discovered-strip {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--accent-prefill);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .disc-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 13px;
  }
  .disc-hint {
    font-size: 12px;
    color: var(--ink-secondary);
  }
  .disc-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .disc-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
  }
  .disc-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .disc-name {
    font-size: 13px;
    font-weight: 650;
  }
  .disc-path {
    font-size: 11px;
    color: var(--ink-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .disc-form {
    padding: 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .disc-form-grid {
    display: grid;
    grid-template-columns: 1.5fr 0.7fr 1fr;
    gap: 10px;
  }
  .disc-form-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .search-input {
    flex: 1 1 220px;
    padding: 7px 11px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 13px;
  }
  .filter-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .pill-btn {
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--ink-secondary);
    font-size: 12px;
    font-weight: 550;
    cursor: pointer;
  }
  .pill-btn.active {
    border-color: var(--accent-decode);
    background: var(--accent-decode-soft);
    color: var(--ink-primary);
  }
  .select-group {
    display: flex;
    gap: 8px;
  }
  .ctrl-select {
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12.5px;
  }

  .lib-split {
    display: grid;
    grid-template-columns: minmax(300px, 0.95fr) minmax(360px, 1.35fr);
    gap: 14px;
    flex: 1 1 auto;
    min-height: 0;
  }

  .model-list {
    margin: 0;
    list-style: none;
    overflow-y: auto;
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .list-row {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 8px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
  }
  .list-row:hover {
    background: var(--bg-hover);
  }
  .list-row.selected {
    background: var(--bg-selected);
    border-color: var(--accent-decode);
  }

  .fav-btn {
    border: none;
    background: transparent;
    color: var(--ink-muted);
    font-size: 14px;
    cursor: pointer;
    padding: 1px 3px;
  }
  .fav-btn.fav {
    color: var(--accent-decode);
  }

  .row-main {
    flex: 1 1 auto;
    min-width: 0;
    border: none;
    background: transparent;
    padding: 0;
    text-align: left;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .row-top {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .row-name {
    font-size: 13px;
    color: var(--ink-primary);
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .engine-badge {
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 3px;
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    flex-shrink: 0;
  }
  .run-tag {
    margin-left: auto;
    font-size: 10.5px;
    font-weight: 700;
    color: var(--accent-ok);
  }
  .row-bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    color: var(--ink-muted);
  }
  .tag-tps {
    color: var(--ink-primary);
    font-weight: 600;
  }
  .tag-warn {
    color: var(--accent-warn-ink);
  }
  .tag-err {
    color: var(--accent-err-ink);
  }
  .tag-muted {
    color: var(--ink-muted);
  }

  .detail-pane {
    overflow-y: auto;
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .det-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .det-head h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .det-id {
    margin: 3px 0 0;
    font-size: 11.5px;
    color: var(--ink-secondary);
  }
  .det-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .det-desc {
    margin: 0;
    font-size: 13px;
    color: var(--ink-secondary);
  }

  .det-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
  }
  .stat-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .stat-item span {
    font-size: 11px;
    color: var(--ink-muted);
  }
  .stat-item strong {
    font-size: 12.5px;
    color: var(--ink-primary);
  }

  .issues-box,
  .det-settings,
  .files-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .issues-box h3,
  .det-settings h3,
  .files-box h3 {
    margin: 0;
    font-size: 13.5px;
    font-weight: 700;
  }
  .issue-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
  }
  .issue-row p {
    margin: 2px 0 0;
    font-size: 11.5px;
    opacity: 0.92;
  }
  .issue-row.err {
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
  }
  .issue-row.warn {
    background: var(--accent-warn-soft);
    border: 1px solid var(--accent-warn);
    color: var(--accent-warn-ink);
  }
  .issue-row.note {
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
  }

  .det-sec-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .muted-sm {
    font-size: 11.5px;
    color: var(--ink-muted);
  }
  .settings-form-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px 12px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11.5px;
    color: var(--ink-secondary);
  }
  .field span {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .field input {
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12px;
  }
  .field input:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .ro-badge {
    font-style: normal;
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 3px;
    border: 1px solid var(--border-hairline);
    color: var(--ink-muted);
  }

  .det-settings-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 6px;
  }
  .det-settings-btns {
    display: flex;
    gap: 8px;
  }

  .file-path {
    display: block;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
    font-size: 11.5px;
    color: var(--ink-secondary);
    word-break: break-all;
  }

  .btn-primary,
  .btn-primary-sm,
  .btn-outline,
  .btn-outline-sm,
  .btn-danger,
  .btn-danger-outline {
    padding: 7px 13px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .btn-primary,
  .btn-primary-sm {
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
  }
  .btn-outline,
  .btn-outline-sm {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
  }
  .btn-danger,
  .btn-danger-outline {
    border: 1px solid var(--accent-err);
    background: var(--accent-err-soft);
    color: var(--accent-err-ink);
  }
  .btn-primary-sm,
  .btn-outline-sm {
    padding: 5px 10px;
    font-size: 12px;
  }
  button:disabled {
    opacity: 0.48;
    cursor: not-allowed;
  }

  .empty-state {
    padding: 24px 12px;
    text-align: center;
    color: var(--ink-muted);
    font-size: 13px;
  }

  @media (max-width: 1180px) {
    .lib-split {
      grid-template-columns: 1fr;
    }
    .det-stats {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .settings-form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
