<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { DiscoveredModel, EngineKind, ModelEntry, ModelSettings } from '../contract';
  import {
    engineLabel,
    fmtContextShort,
    fmtDec,
    fmtGb,
    fmtInt,
  } from '../format';
  import type { AppStateStore, NavView } from '../state/appState.svelte';
  import {
    filterAndSortModels,
    type LibrarySortKey,
    type LibraryStatusFilter,
  } from '../utils/library';
  import AppIcon from '../components/AppIcon.svelte';
  import ConfirmModal from '../components/ConfirmModal.svelte';
  import SectionNotice from '../components/SectionNotice.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const STATUS_OPTIONS: readonly { id: LibraryStatusFilter; label: string }[] = [
    { id: 'all', label: 'Tutti' },
    { id: 'startable', label: 'Avviabili' },
    { id: 'issues', label: 'Problemi' },
    { id: 'favorites', label: 'Preferiti' },
  ];

  const ENGINE_OPTIONS: readonly { id: 'all' | EngineKind; label: string }[] = [
    { id: 'all', label: 'Tutti i motori' },
    { id: 'basalt', label: 'Basalt' },
    { id: 'llamacpp', label: 'llama.cpp' },
    { id: 'fermion', label: 'Fermion' },
    { id: 'strata', label: 'Strata' },
    { id: 'ollama', label: 'Ollama' },
  ];

  const SORT_OPTIONS: readonly { id: LibrarySortKey; label: string }[] = [
    { id: 'recommended', label: 'Consigliati' },
    { id: 'speed', label: 'Velocità (tok/s)' },
    { id: 'size', label: 'Dimensione disco' },
    { id: 'lastUsed', label: 'Ultimo uso' },
    { id: 'name', label: 'Nome (A–Z)' },
  ];

  interface FieldDef {
    key: keyof ModelSettings;
    label: string;
    kind: 'int' | 'float' | 'text';
    max?: number;
    step?: number;
  }

  const EXEC_FIELDS: readonly FieldDef[] = [
    { key: 'port', label: 'Porta', kind: 'int' },
    { key: 'contextTokens', label: 'Contesto (token)', kind: 'int' },
    { key: 'kvType', label: 'Tipo KV', kind: 'text' },
    { key: 'maxOutputTokens', label: 'Max token uscita', kind: 'int' },
  ];

  const SAMPLE_FIELDS: readonly FieldDef[] = [
    { key: 'temperature', label: 'Temperatura', kind: 'float', max: 2, step: 0.05 },
    { key: 'topP', label: 'Top P', kind: 'float', max: 1, step: 0.05 },
    { key: 'minP', label: 'Min P', kind: 'float', max: 0.5, step: 0.01 },
    { key: 'topK', label: 'Top K', kind: 'int' },
    { key: 'reasoningEffort', label: 'Ragionamento', kind: 'text' },
  ];

  let query = $state('');
  let statusFilter = $state<LibraryStatusFilter>('all');
  let engineFilter = $state<'all' | EngineKind>('all');
  let sortKey = $state<LibrarySortKey>('recommended');
  let blockedExpanded = $state(false);

  let selectedId = $state<string | null>(untrack(() => store.inspectedModelId));
  let pendingSelectId = $state<string | null>(null);
  let pendingDiscovered = $state<DiscoveredModel | null>(null);
  let pendingView = $state<NavView | null>(null);
  let pendingThen: (() => void) | null = null;

  let draft = $state<ModelSettings | null>(null);
  let draftModelId = $state<string | null>(null);
  let dirty = $state(false);
  let saving = $state(false);

  let removeTarget = $state<ModelEntry | null>(null);
  let configuringDiscovered = $state<DiscoveredModel | null>(null);
  let newModelName = $state('');
  let newModelPort = $state<number | null>(null);
  let newModelContext = $state<number | null>(null);

  let sortBtnEl: HTMLButtonElement | undefined = $state();
  let sortPopEl: HTMLDivElement | undefined = $state();
  let sortPopStyle = $state('');

  let moreBtnEl: HTMLButtonElement | undefined = $state();
  let morePopEl: HTMLDivElement | undefined = $state();
  let morePopStyle = $state('');

  const activeModelId = $derived(
    store.runState.state === 'ready' ||
      store.runState.state === 'starting' ||
      store.runState.state === 'stopping'
      ? store.runState.modelId
      : null,
  );

  const statusIdx = $derived(Math.max(0, STATUS_OPTIONS.findIndex((o) => o.id === statusFilter)));
  const hasActiveFacet = $derived(engineFilter !== 'all' || sortKey !== 'recommended');

  const filteredModels = $derived(
    filterAndSortModels(store.models, {
      query,
      status: statusFilter,
      engine: engineFilter,
      sort: sortKey,
      activeModelId,
    }),
  );

  const startableRows = $derived(
    filteredModels
      .filter((m) => m.startable)
      .map((m) => ({
        model: m,
        live: activeModelId === m.manifest.id,
        hasMemoryRisk: m.issues.some((i) => i.code === 'memory-risk'),
      })),
  );

  const blockedRows = $derived(
    filteredModels
      .filter((m) => !m.startable)
      .map((m) => ({
        model: m,
        live: activeModelId === m.manifest.id,
        hasMemoryRisk: m.issues.some((i) => i.code === 'memory-risk'),
      })),
  );

  const showBlockedList = $derived(
    blockedExpanded || statusFilter === 'issues' || query.trim().length > 0,
  );

  const blockedSummary = $derived.by(() => {
    let missing = 0;
    let incomplete = 0;
    let other = 0;
    for (const row of blockedRows) {
      const code = row.model.issues[0]?.code;
      if (code === 'model-file-missing' || code === 'model-part-missing') missing++;
      else if (code === 'config-invalid') incomplete++;
      else other++;
    }
    const parts: string[] = [];
    if (missing > 0) parts.push(`${missing} file assenti`);
    if (incomplete > 0) parts.push(`${incomplete} config non valide`);
    if (other > 0) parts.push(`${other} altri blocchi`);
    return parts.join(' e ') || 'Mostra per vedere i dettagli';
  });

  const showDiscovered = $derived(
    store.discoveredModels.length > 0 && statusFilter === 'all' && query.trim().length === 0,
  );

  const selectedModel = $derived.by<ModelEntry | null>(() => {
    if (selectedId) {
      const found = store.models.find((m) => m.manifest.id === selectedId);
      if (found) return found;
    }
    return (
      filteredModels.find((m) => m.manifest.id === activeModelId) ??
      filteredModels.find((m) => m.startable) ??
      filteredModels[0] ??
      store.models[0] ??
      null
    );
  });

  const isThisActive = $derived(
    selectedModel !== null && activeModelId === selectedModel.manifest.id,
  );

  const shownPort = $derived(
    isThisActive && store.runState.state === 'ready'
      ? store.runState.port
      : selectedModel?.manifest.endpoint.port,
  );

  const capabilitiesText = $derived.by(() => {
    if (!selectedModel) return '';
    const c = selectedModel.manifest.capabilities;
    return [c.tools && 'Strumenti', c.reasoning && 'Ragionamento', c.vision && 'Visione']
      .filter(Boolean)
      .join(', ') || 'Solo testo';
  });

  const execFieldRows = $derived(buildFieldRows(EXEC_FIELDS));
  const sampleFieldRows = $derived(buildFieldRows(SAMPLE_FIELDS));

  const newPortValid = $derived(
    newModelPort !== null &&
      Number.isInteger(newModelPort) &&
      newModelPort >= 1024 &&
      newModelPort <= 65535,
  );

  const draftModelName = $derived(
    store.models.find((m) => m.manifest.id === draftModelId)?.manifest.name ?? draftModelId,
  );

  function buildFieldRows(defs: readonly FieldDef[]) {
    return defs.map((f) => ({
      ...f,
      editable: selectedModel?.editableSettings.includes(f.key) ?? false,
      value: draft ? draft[f.key] : null,
      inputId: `lib-f-${f.key}`,
    }));
  }

  function modelSpec(m: ModelEntry): string {
    return `${engineLabel(m.manifest.engine)} · ${m.manifest.quantization ?? '—'} · ${fmtContextShort(m.manifest.settings.contextTokens)}`;
  }

  function fmtShortDateTime(iso: string | null): string {
    if (!iso) return 'Mai usato';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Mai usato';
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  function formatSetting(key: keyof ModelSettings, val: ModelSettings[keyof ModelSettings]): string {
    if (val === null || val === undefined) return '';
    if ((key === 'temperature' || key === 'topP' || key === 'minP') && typeof val === 'number') {
      return fmtDec(val, 2);
    }
    return String(val);
  }

  function updateDraftFromInput(
    key: keyof ModelSettings,
    kind: 'int' | 'float' | 'text',
    raw: string,
  ): void {
    if (!draft) return;
    selectedId = draftModelId;
    if (kind === 'text') {
      draft = { ...draft, [key]: raw.trim() === '' ? null : raw };
    } else {
      const normalized = raw.trim().replace(',', '.');
      if (normalized === '') {
        draft = { ...draft, [key]: null };
      } else {
        const parsed = parseFloat(normalized);
        if (Number.isFinite(parsed)) {
          draft = { ...draft, [key]: kind === 'int' ? Math.round(parsed) : parsed };
        }
      }
    }
    dirty = true;
  }

  /** La configurazione di un modello scoperto ha campi diversi da quelli suggeriti. */
  const configDirty = $derived.by(() => {
    const base = configuringDiscovered?.suggestedManifest;
    if (!base) return false;
    return (
      newModelName !== base.name ||
      newModelPort !== base.endpoint.port ||
      newModelContext !== base.settings.contextTokens
    );
  });

  function requestSelect(id: string): void {
    if (configDirty || (dirty && draftModelId !== null && draftModelId !== id)) {
      pendingSelectId = id;
      pendingDiscovered = null;
      return;
    }
    selectedId = id;
    store.inspectedModelId = id;
    configuringDiscovered = null;
  }

  // un preferito cliccato nella barra laterale apre il suo dettaglio anche se la Libreria è già aperta
  let seenRequest = untrack(() => store.inspectRequest);
  $effect(() => {
    const wanted = store.inspectedModelId;
    const request = store.inspectRequest;
    untrack(() => {
      // lo stesso preferito di prima conta solo se copre la configurazione di un modello nuovo
      const asked = request !== seenRequest;
      seenRequest = request;
      if (wanted === null) return;
      if (wanted === selectedId && !(asked && configuringDiscovered)) return;
      requestSelect(wanted);
      if (pendingSelectId !== null) store.inspectedModelId = selectedId;
    });
  });

  function requestConfigureDiscovered(item: DiscoveredModel): void {
    if (configDirty && item.path === configuringDiscovered?.path) return;
    if (configDirty || (dirty && draftModelId !== null)) {
      pendingDiscovered = item;
      pendingSelectId = null;
      return;
    }
    openDiscoveredForm(item);
  }

  function openDiscoveredForm(item: DiscoveredModel): void {
    configuringDiscovered = item;
    newModelName =
      item.suggestedManifest?.name ?? item.path.split(/[\\/]/).pop() ?? 'Nuovo modello';
    newModelPort = item.suggestedManifest?.endpoint.port ?? null;
    newModelContext = item.suggestedManifest?.settings.contextTokens ?? null;
  }

  function discardDraftAndProceed(): void {
    const id = pendingSelectId;
    const disc = pendingDiscovered;
    const view = pendingView;
    const then = pendingThen;
    pendingSelectId = null;
    pendingDiscovered = null;
    pendingView = null;
    pendingThen = null;
    dirty = false;
    if (view !== null) configuringDiscovered = null;
    if (disc) openDiscoveredForm(disc);
    else if (id !== null) {
      selectedId = id;
      store.inspectedModelId = id;
      configuringDiscovered = null;
    }
    if (view !== null) store.activeView = view;
    then?.();
  }

  function keepDraft(): void {
    pendingSelectId = null;
    pendingDiscovered = null;
    pendingView = null;
    pendingThen = null;
  }

  function discardDraft(): void {
    if (!selectedModel) return;
    draft = { ...selectedModel.manifest.settings };
    dirty = false;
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

  async function handleRestore(modelId?: string): Promise<void> {
    const id = modelId ?? selectedModel?.manifest.id;
    if (!id) return;
    store.closePopover();
    saving = true;
    try {
      const ok = await store.restoreModelSettings(id);
      if (ok && draftModelId === id) dirty = false;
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
      selectedId = saved.manifest.id;
      store.inspectedModelId = saved.manifest.id;
      configuringDiscovered = null;
    }
  }

  function applyQuickFix(m: ModelEntry, code: string): void {
    if (code === 'memory-risk' && draft?.contextTokens && selectedModel?.editableSettings.includes('contextTokens')) {
      const half = Math.floor(draft.contextTokens / 2);
      draft = { ...draft, contextTokens: half };
      selectedId = draftModelId;
      dirty = true;
      store.pushToast({
        tone: 'info',
        title: `Contesto ridotto a ${fmtInt(half)} token nella bozza`,
        detail: 'Premi Salva impostazioni per applicare.',
      });
    } else if (code === 'model-file-missing' || code === 'model-part-missing') {
      removeTarget = m;
    } else if (code === 'never-tested' && m.startable) {
      void store.startModel(m.manifest.id);
    }
  }

  function updateAnchorMenuStyle(btn: HTMLElement | undefined, pop: HTMLElement | undefined): string {
    if (!btn || !pop) return '';
    const r = btn.getBoundingClientRect();
    const w = Math.max(pop.offsetWidth, 210);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    const top = r.bottom + 6;
    const originX = r.left + r.width / 2 - left;
    return `left:${left}px;top:${top}px;transform-origin:${originX}px 0;`;
  }

  function handleMenuKeyDown(ev: KeyboardEvent, pop: HTMLElement | undefined, btn: HTMLElement | undefined): void {
    if (!pop) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      store.closePopover();
      btn?.focus();
      return;
    }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const items = Array.from(pop.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));
    if (items.length === 0) return;
    ev.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'ArrowDown') items[(cur + 1) % items.length].focus();
    else items[(cur <= 0 ? items.length : cur) - 1].focus();
  }

  $effect(() => {
    if (selectedId !== null || !(store.runStateKnown || store.sectionErrors.runState)) return;
    if (selectedModel) selectedId = selectedModel.manifest.id;
  });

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

  $effect(() => {
    const pop = store.activePopover;
    if (pop !== 'sort' && pop !== 'more') return;
    const btn = pop === 'sort' ? sortBtnEl : moreBtnEl;
    const getPop = () => (pop === 'sort' ? sortPopEl : morePopEl);
    requestAnimationFrame(() => {
      const pEl = getPop();
      if (pop === 'sort') sortPopStyle = updateAnchorMenuStyle(btn, pEl);
      else morePopStyle = updateAnchorMenuStyle(btn, pEl);
      pEl?.querySelector<HTMLButtonElement>('[role^="menuitem"]')?.focus();
    });
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (getPop()?.contains(target) || btn?.contains(target)) return;
      store.closePopover();
    };
    const onResize = () => {
      const pEl = getPop();
      if (pop === 'sort') sortPopStyle = updateAnchorMenuStyle(btn, pEl);
      else morePopStyle = updateAnchorMenuStyle(btn, pEl);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  });

  onMount(() =>
    store.guardViewChange((to, then) => {
      if (!dirty && !configDirty) return false;
      pendingView = to;
      pendingThen = then ?? null;
      return true;
    }),
  );
</script>

<div class="split" data-testid="library-view">
  <section class="pane-l" aria-label="Elenco modelli">
    <div class="top">
      <div class="row">
        <label class="search grow">
          <AppIcon name="search" size="sm" />
          <input
            type="search"
            class="field"
            bind:value={query}
            placeholder="Cerca fra {store.models.length} profili"
            aria-label="Cerca nella libreria"
            data-testid="library-search-input"
          />
        </label>
        <button
          bind:this={sortBtnEl}
          type="button"
          class="ib"
          id="b-sort"
          aria-label="Motore e ordine"
          title="Motore e ordine"
          aria-haspopup="menu"
          aria-expanded={store.activePopover === 'sort'}
          aria-pressed={hasActiveFacet}
          onclick={() => store.togglePopover('sort')}
        >
          <AppIcon name="sort" />
        </button>
        <button
          type="button"
          class="ib"
          aria-label="Scansiona cartelle"
          title="Scansiona cartelle"
          onclick={() => void store.refreshDiscovered()}
        >
          <AppIcon name="scan" />
        </button>
      </div>

      <div
        class="seg wide"
        role="group"
        aria-label="Filtra per stato"
        style="--n:{STATUS_OPTIONS.length};--k:{statusIdx}"
      >
        {#each STATUS_OPTIONS as opt (opt.id)}
          <button
            type="button"
            aria-pressed={statusFilter === opt.id}
            onclick={() => (statusFilter = opt.id)}
          >
            {opt.label}
          </button>
        {/each}
      </div>
    </div>

    <div class="list" data-testid="library-full-list">
      <SectionNotice
        error={store.sectionErrors.models}
        staleNote="L’elenco qui sotto è l’ultimo letto."
        onRetry={() => void store.retrySection('models')}
      />

      {#if showDiscovered}
        <h2>Nuovi sul disco</h2>
        <ul data-testid="discovered-models-section">
          {#each store.discoveredModels as d (d.path)}
            <li>
              <button
                type="button"
                class="mrow"
                data-testid="configure-discovered-btn"
                aria-current={configuringDiscovered?.path === d.path ? 'true' : undefined}
                onclick={() => requestConfigureDiscovered(d)}
              >
                <b>
                  <span class="cut">
                    {d.suggestedManifest?.name ?? d.path.split(/[\\/]/).pop()}
                  </span>
                </b>
                <span class="r">Configura</span>
                <span class="sub cut">{engineLabel(d.engineGuess)} · {fmtGb(d.sizeBytes)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      {#if startableRows.length > 0}
        <h2>Pronti all’avvio<span class="num">{startableRows.length}</span></h2>
        <ul>
          {#each startableRows as row (row.model.manifest.id)}
            <li>
              <button
                type="button"
                class="mrow"
                aria-current={!configuringDiscovered && selectedModel?.manifest.id === row.model.manifest.id
                  ? 'true'
                  : undefined}
                onclick={() => requestSelect(row.model.manifest.id)}
              >
                <b>
                  {#if row.live}
                    <i class={['dot', store.runState.state === 'ready' ? 'ok' : 'warn']} aria-hidden="true"></i>
                  {/if}
                  <span class="nm-full" title={row.model.manifest.name}>{row.model.manifest.name}</span>
                  {#if row.model.favorite}
                    <AppIcon name="starf" size="sm" />
                  {/if}
                </b>
                <span class="r num">
                  {#if row.model.bestDecodeTps !== null}
                    {fmtDec(row.model.bestDecodeTps)} <small>tok/s</small>
                  {/if}
                </span>
                <span class="sub cut">{modelSpec(row.model)}</span>
                <span class="sub r num">
                  {#if row.hasMemoryRisk}
                    <span class="warn">Rischio memoria</span>
                  {:else}
                    {fmtGb(row.model.sizeBytes)}
                  {/if}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      {#if blockedRows.length > 0}
        <h2>
          <span>Con blocchi, {blockedRows.length}</span>
          <button
            type="button"
            aria-expanded={showBlockedList}
            onclick={() => (blockedExpanded = !blockedExpanded)}
          >
            {showBlockedList ? 'Nascondi' : 'Mostra'}
          </button>
        </h2>
        {#if showBlockedList}
          <ul>
            {#each blockedRows as row (row.model.manifest.id)}
              <li>
                <button
                  type="button"
                  class="mrow"
                  aria-current={!configuringDiscovered && selectedModel?.manifest.id === row.model.manifest.id
                    ? 'true'
                    : undefined}
                  onclick={() => requestSelect(row.model.manifest.id)}
                >
                  <b><span class="nm-full" title={row.model.manifest.name}>{row.model.manifest.name}</span></b>
                  <span class="r"></span>
                  <span class="sub cut">{row.model.issues[0]?.message ?? 'Profilo non avviabile'}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="sub" style="padding: 0 10px">{blockedSummary}</p>
        {/if}
      {/if}

      {#if filteredModels.length === 0}
        <div style="padding: 28px 10px; text-align: center">
          <p class="dim" style="margin-bottom: 12px">
            Nessun modello corrisponde ai filtri attuali.
          </p>
          <button
            type="button"
            class="btn"
            onclick={() => {
              query = '';
              statusFilter = 'all';
              engineFilter = 'all';
              sortKey = 'recommended';
            }}
          >
            Azzera filtri
          </button>
        </div>
      {/if}
    </div>
  </section>

  <section class="det" aria-label="Dettaglio modello" data-testid="library-detail-pane">
    <div class="det-in">
      {#if configuringDiscovered}
        <div data-testid="discovered-config-form">
          <h1>
            {configuringDiscovered.suggestedManifest?.name ??
              configuringDiscovered.path.split(/[\\/]/).pop()}
          </h1>
          <p class="dim" style="margin-top: 6px" data-testid="discovered-description">
            {configuringDiscovered.suggestedManifest?.description ??
              'Modello rilevato automaticamente nella cartella locale.'}
          </p>

          <div class="gh">
            <h2>Nuovo profilo</h2>
            <span class="sub">
              {engineLabel(configuringDiscovered.engineGuess)} · {fmtGb(configuringDiscovered.sizeBytes)}
            </span>
          </div>

          <div class="grp">
            <div class="li">
              <label class="lab" for="c-n">Nome profilo</label>
              <input
                id="c-n"
                class="field"
                style="width: 260px"
                bind:value={newModelName}
                disabled={!configuringDiscovered.suggestedManifest}
              />
            </div>
            <div class="li">
              <label class="lab" for="c-p">Porta</label>
              <input
                id="c-p"
                type="number"
                class="field num"
                data-testid="discovered-port-input"
                required
                bind:value={newModelPort}
                min="1024"
                max="65535"
                aria-invalid={configuringDiscovered.suggestedManifest ? !newPortValid : undefined}
                disabled={!configuringDiscovered.suggestedManifest}
              />
            </div>
            <div class="li">
              <label class="lab" for="c-c">Contesto (token)</label>
              <input
                id="c-c"
                type="number"
                class="field num"
                data-testid="discovered-context-input"
                bind:value={newModelContext}
                placeholder="non noto"
                min="1"
                step="1024"
                disabled={!configuringDiscovered.suggestedManifest}
              />
            </div>
          </div>

          {#if !configuringDiscovered.suggestedManifest}
            <p class="gf err" data-testid="discovered-no-manifest">
              {configuringDiscovered.unavailableReason ??
                'Per questo file non c’è un manifesto suggerito'}: il profilo non si può salvare da qui.
            </p>
          {:else if !newPortValid}
            <p class="gf err">Indica una porta fra 1024 e 65535.</p>
          {:else}
            <p class="gf"><code>{configuringDiscovered.path}</code></p>
          {/if}

          <div class="row" style="justify-content: flex-end; margin-top: 20px">
            <button type="button" class="btn" onclick={() => (configuringDiscovered = null)}>
              Annulla
            </button>
            <button
              type="button"
              class="btn pri"
              data-testid="save-discovered-btn"
              disabled={!configuringDiscovered.suggestedManifest || !newPortValid}
              onclick={() => void saveDiscoveredModel()}
            >
              Salva profilo nella libreria
            </button>
          </div>
        </div>
      {:else if selectedModel && draft}
        <div class="det-h">
          <div class="grow">
            <h1>{selectedModel.manifest.name}</h1>
            <p>{selectedModel.manifest.description || 'Profilo senza descrizione.'}</p>
          </div>
          <div class="det-a">
            <button
              type="button"
              class="ib star"
              aria-label={selectedModel.favorite ? 'Togli dai preferiti' : 'Aggiungi ai preferiti'}
              title={selectedModel.favorite ? 'Togli dai preferiti' : 'Aggiungi ai preferiti'}
              aria-pressed={selectedModel.favorite}
              onclick={() => void store.toggleFavorite(selectedModel.manifest.id, !selectedModel.favorite)}
            >
              <AppIcon name={selectedModel.favorite ? 'starf' : 'star'} />
            </button>
            <button
              bind:this={moreBtnEl}
              type="button"
              class="ib"
              id="b-more"
              aria-label="Altre azioni"
              title="Altre azioni"
              aria-haspopup="menu"
              aria-expanded={store.activePopover === 'more'}
              onclick={() => store.togglePopover('more')}
            >
              <AppIcon name="more" />
            </button>
            <button
              type="button"
              class="btn"
              disabled={!selectedModel.startable}
              onclick={() => {
                store.activeView = 'bench';
                void store.runBench(selectedModel.manifest.id);
              }}
            >
              Prova velocità
            </button>
            {#if isThisActive && store.isExternalEngine}
              <button type="button" class="btn pri" onclick={() => void store.detachExternal()}>
                Scollega
              </button>
            {:else if isThisActive}
              <button type="button" class="btn pri" onclick={() => void store.stopModel()}>
                {store.runState.state === 'starting' ? 'Annulla caricamento' : 'Ferma'}
              </button>
            {:else}
              <button
                type="button"
                class="btn pri"
                disabled={!selectedModel.startable}
                onclick={() => void store.startModel(selectedModel.manifest.id)}
              >
                {activeModelId ? 'Cambia modello' : 'Avvia'}
              </button>
            {/if}
          </div>
        </div>

        <dl class="strip">
          <div>
            <dt>Miglior decode</dt>
            <dd class="num">
              {selectedModel.bestDecodeTps !== null
                ? `${fmtDec(selectedModel.bestDecodeTps)} tok/s`
                : 'Nessuna prova'}
            </dd>
          </div>
          <div>
            <dt>Dimensione su disco</dt>
            <dd class="num">{selectedModel.sizeBytes !== null ? fmtGb(selectedModel.sizeBytes) : 'Non disp.'}</dd>
          </div>
          <div>
            <dt>Ultimo utilizzo</dt>
            <dd class="num">{fmtShortDateTime(selectedModel.lastUsedAt)}</dd>
          </div>
          <div>
            <dt>Capacità</dt>
            <dd>{capabilitiesText}</dd>
          </div>
        </dl>

        {#if selectedModel.issues.length > 0}
          <div class="gh">
            <h2>{selectedModel.issues.length > 1 ? 'Segnalazioni' : 'Segnalazione'}</h2>
          </div>
          <div class="grp">
            {#each selectedModel.issues as iss (iss.code + iss.message)}
              <div class="issue">
                <AppIcon
                  name="warn"
                  class={iss.severity === 'blocking'
                    ? 'err'
                    : iss.code === 'never-tested'
                      ? 'dim'
                      : 'warn'}
                />
                <div class="grow">
                  <b style="font-weight: 550">
                    {iss.code === 'never-tested' ? 'Mai avviato da Prefyre' : iss.message}
                  </b>
                  {#if iss.fix}
                    <div class="sub">{iss.fix}</div>
                  {/if}
                </div>
                {#if iss.code === 'memory-risk' && selectedModel.editableSettings.includes('contextTokens') && draft.contextTokens}
                  <button
                    type="button"
                    class="btn"
                    onclick={() => applyQuickFix(selectedModel, iss.code)}
                  >
                    Dimezza il contesto
                  </button>
                {:else if iss.code === 'never-tested' && selectedModel.startable}
                  <button
                    type="button"
                    class="btn"
                    onclick={() => applyQuickFix(selectedModel, iss.code)}
                  >
                    Avvia prova
                  </button>
                {:else if iss.code === 'model-file-missing' || iss.code === 'model-part-missing'}
                  <button
                    type="button"
                    class="btn"
                    onclick={() => applyQuickFix(selectedModel, iss.code)}
                  >
                    Rimuovi profilo
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {/if}

        <div class="two">
          <div>
            <div class="gh"><h2>Esecuzione</h2></div>
            <div class="grp">
              {#each execFieldRows as f (f.key)}
                {#if !f.editable}
                  <div class="li">
                    <div class="lab">
                      {f.label}
                      <div class="sub">Sola lettura</div>
                    </div>
                    <span class="dim num">
                      {f.value === null || f.value === undefined
                        ? 'Non disponibile'
                        : formatSetting(f.key, f.value)}
                    </span>
                  </div>
                {:else}
                  <div class="li">
                    <label class="lab" for={f.inputId}>{f.label}</label>
                    <input
                      id={f.inputId}
                      class="field num"
                      value={formatSetting(f.key, f.value)}
                      placeholder={f.kind === 'text' ? 'Non impostato' : undefined}
                      inputmode={f.kind === 'text' ? undefined : 'decimal'}
                      oninput={(e) =>
                        updateDraftFromInput(
                          f.key,
                          f.kind,
                          (e.currentTarget as HTMLInputElement).value,
                        )}
                    />
                  </div>
                {/if}
              {/each}
            </div>
          </div>

          <div>
            <div class="gh">
              <h2>Campionamento</h2>
              <button
                type="button"
                class="btn plain"
                disabled={saving}
                onclick={() => void handleRestore()}
              >
                Ripristina predefiniti
              </button>
            </div>
            <div class="grp">
              {#each sampleFieldRows as f (f.key)}
                {#if !f.editable}
                  <div class="li">
                    <div class="lab">
                      {f.label}
                      <div class="sub">Sola lettura</div>
                    </div>
                    <span class="dim num">
                      {f.value === null || f.value === undefined
                        ? f.key === 'reasoningEffort'
                          ? 'Non supportato'
                          : 'Non disponibile'
                        : formatSetting(f.key, f.value)}
                    </span>
                  </div>
                {:else}
                  <div class="li">
                    <label class="lab" for={f.inputId}>{f.label}</label>
                    {#if f.kind === 'float' && f.max && f.step}
                      <input
                        type="range"
                        min="0"
                        max={f.max}
                        step={f.step}
                        value={typeof f.value === 'number' ? f.value : 0}
                        style="--v:{Math.max(0, Math.min(100, ((typeof f.value === 'number' ? f.value : 0) / f.max) * 100))}%;width:100px"
                        aria-label="{f.label}, cursore"
                        oninput={(e) =>
                          updateDraftFromInput(
                            f.key,
                            f.kind,
                            (e.currentTarget as HTMLInputElement).value,
                          )}
                      />
                    {/if}
                    <input
                      id={f.inputId}
                      class="field num"
                      style={f.kind === 'float' ? 'width:62px' : undefined}
                      value={formatSetting(f.key, f.value)}
                      placeholder={f.kind === 'text' ? 'Non impostato' : undefined}
                      inputmode={f.kind === 'text' ? undefined : 'decimal'}
                      oninput={(e) =>
                        updateDraftFromInput(
                          f.key,
                          f.kind,
                          (e.currentTarget as HTMLInputElement).value,
                        )}
                    />
                  </div>
                {/if}
              {/each}
            </div>
          </div>
        </div>

        <p class="gf">
          {selectedModel.editableSettings.length} modificabili, {Math.max(0, 9 - selectedModel.editableSettings.length)} in sola lettura. Ogni modifica salva automaticamente un backup.
        </p>

        <div class="gh"><h2>File dei pesi sul disco</h2></div>
        <div class="grp">
          {#each selectedModel.manifest.modelFiles as filePath (filePath)}
            <div class="li">
              <code class="cut lab" title={filePath}>{filePath}</code>
            </div>
          {/each}
        </div>
        <p class="gf">
          Profilo <code>{selectedModel.manifest.id}</code>, {engineLabel(selectedModel.manifest.engine)}, 127.0.0.1:{shownPort}
        </p>

        {#if dirty}
          <div class="savebar" data-testid="library-savebar">
            <span>Modifiche non salvate</span>
            <button type="button" class="btn plain" disabled={saving} onclick={discardDraft}>
              Scarta
            </button>
            <button
              type="button"
              class="btn pri"
              disabled={saving}
              onclick={() => void handleSave()}
            >
              Salva impostazioni
            </button>
          </div>
        {/if}
      {:else}
        <p class="dim">Seleziona un modello dall’elenco a sinistra per vedere i dettagli.</p>
      {/if}
    </div>
  </section>
</div>

{#if store.activePopover === 'sort'}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    bind:this={sortPopEl}
    class="pop menu"
    role="menu"
    aria-label="Motore e ordine"
    style={sortPopStyle}
    onkeydown={(e) => handleMenuKeyDown(e, sortPopEl, sortBtnEl)}
  >
    <div class="sub" style="padding: 8px 10px 4px">Motore</div>
    {#each ENGINE_OPTIONS as opt (opt.id)}
      <button
        type="button"
        class="mi"
        role="menuitemradio"
        aria-checked={engineFilter === opt.id}
        onclick={() => {
          engineFilter = opt.id;
          store.closePopover();
        }}
      >
        {#if engineFilter === opt.id}
          <AppIcon name="check" size="sm" />
        {:else}
          <span style="width: 15px; flex: none" aria-hidden="true"></span>
        {/if}
        <span class="cut">{opt.label}</span>
      </button>
    {/each}
    <div class="sub" style="padding: 8px 10px 4px">Ordine</div>
    {#each SORT_OPTIONS as opt (opt.id)}
      <button
        type="button"
        class="mi"
        role="menuitemradio"
        aria-checked={sortKey === opt.id}
        onclick={() => {
          sortKey = opt.id;
          store.closePopover();
        }}
      >
        {#if sortKey === opt.id}
          <AppIcon name="check" size="sm" />
        {:else}
          <span style="width: 15px; flex: none" aria-hidden="true"></span>
        {/if}
        <span class="cut">{opt.label}</span>
      </button>
    {/each}
  </div>
{/if}

{#if store.activePopover === 'more' && selectedModel}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    bind:this={morePopEl}
    class="pop menu"
    role="menu"
    aria-label="Altre azioni modello"
    style={morePopStyle}
    onkeydown={(e) => handleMenuKeyDown(e, morePopEl, moreBtnEl)}
  >
    <button
      type="button"
      class="mi"
      role="menuitem"
      onclick={() => store.openHarnessView(store.harnessesSelectedId, selectedModel.manifest.id)}
    >
      <AppIcon name="term" size="sm" />
      <span class="cut">Apri in un harness</span>
    </button>
    <button
      type="button"
      class="mi"
      role="menuitem"
      onclick={() => void handleRestore(selectedModel.manifest.id)}
    >
      <AppIcon name="scan" size="sm" />
      <span class="cut">Ripristina predefiniti</span>
    </button>
    <button
      type="button"
      class="mi bad"
      role="menuitem"
      data-testid="remove-profile-btn"
      onclick={() => {
        store.closePopover();
        removeTarget = selectedModel;
      }}
    >
      <AppIcon name="trash" size="sm" />
      <span class="cut">Rimuovi profilo</span>
    </button>
  </div>
{/if}

<ConfirmModal
  open={removeTarget !== null}
  title="Rimuovere questo profilo dalla libreria?"
  message={removeTarget
    ? `Si toglie solo il profilo di ${removeTarget.manifest.name}. I file dei pesi restano sul disco e potrai aggiungerlo di nuovo con una scansione.`
    : ''}
  confirmLabel="Rimuovi solo il profilo"
  danger
  onConfirm={() => void confirmRemove()}
  onCancel={() => (removeTarget = null)}
/>

<ConfirmModal
  open={pendingSelectId !== null || pendingDiscovered !== null || pendingView !== null}
  title="Scartare le modifiche non salvate?"
  message={configDirty
    ? `La configurazione di ${newModelName} non è stata salvata.`
    : `Le impostazioni modificate di ${draftModelName} non sono state salvate.`}
  confirmLabel="Scarta modifiche"
  danger
  onConfirm={discardDraftAndProceed}
  onCancel={keepDraft}
/>
