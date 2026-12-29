<script lang="ts">
  import type { EngineKind, Issue, ModelEntry, RunState } from '../contract';
  import { engineLabel, fmtContextShort, fmtDec, fmtGb } from '../format';

  interface Props {
    models: ModelEntry[];
    runState: RunState;
    onStartModel: (id: string) => void;
    onStopModel: () => void;
    onDetachExternal: () => void;
    onToggleFavorite: (id: string, next: boolean) => void;
    onInspectModel: (id: string) => void;
  }

  let {
    models,
    runState,
    onStartModel,
    onStopModel,
    onDetachExternal,
    onToggleFavorite,
    onInspectModel,
  }: Props = $props();

  let query = $state('');
  let engineFilter = $state<'all' | EngineKind>('all');
  let blockedOpen = $state(false);
  let expandedWarnIds = $state<Record<string, boolean>>({});

  const engineOptions: Array<{ id: 'all' | EngineKind; label: string }> = [
    { id: 'all', label: 'Tutti' },
    { id: 'basalt', label: 'Basalt' },
    { id: 'llamacpp', label: 'llama.cpp' },
    { id: 'fermion', label: 'Fermion' },
    { id: 'strata', label: 'Strata' },
    { id: 'ollama', label: 'Ollama' },
  ];

  const activeModelId = $derived(
    runState.state === 'ready' || runState.state === 'starting' || runState.state === 'stopping'
      ? runState.modelId
      : null,
  );

  // Blocker 4: riconosci sempre il motore esterno da !runState.owned
  const isExternalActive = $derived(runState.state === 'ready' && !runState.owned);

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (engineFilter !== 'all' && m.manifest.engine !== engineFilter) return false;
      if (!q) return true;
      return (
        m.manifest.name.toLowerCase().includes(q) ||
        m.manifest.id.toLowerCase().includes(q) ||
        m.manifest.engine.toLowerCase().includes(q) ||
        (m.manifest.quantization?.toLowerCase().includes(q) ?? false)
      );
    });
  });

  const startableList = $derived.by(() => {
    return filtered
      .filter((m) => m.startable)
      .sort((a, b) => {
        if (a.manifest.id === activeModelId) return -1;
        if (b.manifest.id === activeModelId) return 1;
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
        return a.manifest.name.localeCompare(b.manifest.name, 'it');
      });
  });

  const blockedList = $derived(filtered.filter((m) => !m.startable));

  const startableRows = $derived(
    startableList.map((m) => ({
      m,
      warnings: realWarnings(m),
      isThisActive: m.manifest.id === activeModelId,
    })),
  );

  const blockedBreakdown = $derived.by(() => {
    let missingFile = 0;
    let missingPart = 0;
    let other = 0;
    for (const m of blockedList) {
      const code = m.issues.find((i) => i.severity === 'blocking')?.code;
      if (code === 'model-file-missing') missingFile++;
      else if (code === 'model-part-missing') missingPart++;
      else other++;
    }
    const parts: string[] = [];
    if (missingFile > 0) parts.push(`${missingFile} file assenti`);
    if (missingPart > 0) parts.push(`${missingPart} GGUF incompleti`);
    if (other > 0) parts.push(`${other} altri blocchi`);
    return parts.join(' · ');
  });

  const totalStartable = $derived(models.filter((m) => m.startable).length);

  /** Fix #1: solo problemi reali (escluso never-tested, che resta una nota discreta in linea) */
  function realWarnings(m: ModelEntry): Issue[] {
    return m.issues.filter((i) => i.severity === 'warning' && i.code !== 'never-tested');
  }

  function shortWarningLabel(issue: Issue): string {
    if (issue.code === 'memory-risk') return 'Rischio memoria RAM';
    if (issue.code === 'port-conflict') return 'Conflitto porta';
    if (issue.code === 'last-start-failed') return 'Ultimo avvio fallito';
    return issue.message;
  }

  function toggleWarnDetail(id: string): void {
    expandedWarnIds = { ...expandedWarnIds, [id]: !expandedWarnIds[id] };
  }
</script>

<aside class="library" aria-label="Libreria modelli" data-testid="model-library">
  <header class="lib-head">
    <div class="lib-title-row">
      <h2 class="lib-title">Libreria modelli</h2>
      <span class="lib-count mono" data-testid="library-counts">
        {models.length} profili · {totalStartable} avviabili
      </span>
    </div>

    <div class="lib-search-wrap">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <input
        type="search"
        class="lib-search"
        bind:value={query}
        placeholder="Cerca tra {models.length} profili, motori o quant..."
        aria-label="Cerca modelli"
      />
    </div>

    <div class="engine-chips" role="tablist" aria-label="Filtra per motore">
      {#each engineOptions as opt (opt.id)}
        <button
          type="button"
          role="tab"
          aria-selected={engineFilter === opt.id}
          class={['engine-chip', engineFilter === opt.id && 'active']}
          onclick={() => (engineFilter = opt.id)}
        >
          {opt.label}
        </button>
      {/each}
    </div>
  </header>

  <div class="lib-section-bar">
    <span>Pronti all’avvio</span>
    <span class="mono">{startableList.length}</span>
  </div>

  <div class="lib-scroll" role="tabpanel" data-testid="startable-models-list">
    {#each startableRows as { m, warnings, isThisActive } (m.manifest.id)}
      <article class={['model-row', isThisActive && 'active']}>
        <div class="model-top">
          <button
            type="button"
            class={['fav-btn', m.favorite && 'fav']}
            aria-pressed={m.favorite}
            aria-label={m.favorite ? `Rimuovi ${m.manifest.name} dai preferiti` : `Aggiungi ${m.manifest.name} ai preferiti`}
            onclick={() => onToggleFavorite(m.manifest.id, !m.favorite)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill={m.favorite ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M12 2.8l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.6 6.2 20.7l1.1-6.5-4.7-4.6 6.5-.9z" />
            </svg>
          </button>

          <button
            type="button"
            class="model-name-btn"
            onclick={() => onInspectModel(m.manifest.id)}
            title={m.manifest.name}
          >
            {m.manifest.name}
          </button>

          {#if isThisActive && isExternalActive}
            <button
              type="button"
              class="row-action"
              onclick={onDetachExternal}
              title="Scollega dal motore esterno senza chiuderlo"
            >
              Scollega
            </button>
          {:else if isThisActive}
            <button
              type="button"
              class="row-action stop"
              onclick={onStopModel}
            >
              {runState.state === 'starting' && runState.modelId === m.manifest.id ? 'Annulla caricamento' : 'Ferma'}
            </button>
          {:else}
            <button
              type="button"
              class="row-action"
              onclick={() => onStartModel(m.manifest.id)}
            >
              {activeModelId ? 'Cambia' : 'Avvia'}
            </button>
          {/if}
        </div>

        <div class="model-meta">
          <span class="engine-tag">{engineLabel(m.manifest.engine)}</span>
          <span class="mono meta-specs" data-testid="sidebar-model-specs">
            <span class="meta-spec-item">{m.manifest.quantization ?? '—'}</span>
            <span class="meta-sep" aria-hidden="true">·</span>
            <span class="meta-spec-item">{fmtContextShort(m.manifest.settings.contextTokens)}</span>
            <span class="meta-sep" aria-hidden="true">·</span>
            <span class="meta-spec-item">{fmtGb(m.sizeBytes)}</span>
          </span>
          {#if m.bestDecodeTps !== null}
            <span class="mono meta-tps">{fmtDec(m.bestDecodeTps)} tok/s</span>
          {:else}
            <!-- Fix #1: nota breve discreta "Nessuna prova di velocità" sulla riga (niente riquadro arancione) -->
            <span class="never-tested-note" data-testid="never-tested-note">Nessuna prova di velocità</span>
          {/if}
        </div>

        <!-- Fix #1: riquadro avviso solo per problemi veri, su UNA riga con dettaglio apribile -->
        {#if warnings.length > 0}
          <div class="model-warn" data-testid="model-real-warning">
            <div class="warn-oneline">
              <span class="warn-short">{shortWarningLabel(warnings[0])}</span>
              <button
                type="button"
                class="warn-detail-btn"
                aria-expanded={Boolean(expandedWarnIds[m.manifest.id])}
                onclick={() => toggleWarnDetail(m.manifest.id)}
              >
                {expandedWarnIds[m.manifest.id] ? 'Chiudi' : 'Dettagli'}
              </button>
            </div>
            {#if expandedWarnIds[m.manifest.id]}
              <div class="warn-expanded">
                <p>{warnings[0].message}</p>
                {#if warnings[0].fix}
                  <p class="warn-fix">{warnings[0].fix}</p>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </article>
    {/each}
    {#if startableList.length === 0}
      <p class="empty-msg">Nessun modello avviabile corrisponde al filtro.</p>
    {/if}
  </div>

  <!-- Fascia ancorata al fondo per i 18 profili con blocchi -->
  <div class="blocked-dock" data-testid="blocked-models-dock">
    <button
      type="button"
      class="blocked-toggle"
      aria-expanded={blockedOpen}
      onclick={() => (blockedOpen = !blockedOpen)}
    >
      <div class="blocked-summary">
        <strong class="blocked-title">{blockedList.length} profili con blocchi</strong>
        <span class="blocked-sub">{blockedBreakdown || 'Nessun blocco'}</span>
      </div>
      <span class="blocked-btn-txt">{blockedOpen ? 'Nascondi' : 'Mostra'}</span>
    </button>

    {#if blockedOpen}
      <div class="blocked-list" data-testid="blocked-models-list">
        {#each blockedList as m (m.manifest.id)}
          <div class="blocked-item">
            <div class="blocked-item-head">
              <button
                type="button"
                class="blocked-name-btn"
                title={m.manifest.name}
                onclick={() => onInspectModel(m.manifest.id)}
              >
                {m.manifest.name}
              </button>
              <span class="engine-tag">{engineLabel(m.manifest.engine)}</span>
            </div>
            {#if m.issues[0]}
              <p class="blocked-reason">{m.issues[0].message}</p>
              {#if m.issues[0].fix}
                <p class="blocked-fix">{m.issues[0].fix}</p>
              {/if}
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>
</aside>

<style>
  .library {
    background: var(--bg-library);
    border-left: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    height: 100vh;
    min-width: 0;
    overflow: hidden;
  }

  .lib-head {
    padding: 16px 16px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
  }

  .lib-title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .lib-title {
    margin: 0;
    font-size: 15.5px;
    font-weight: 700;
    letter-spacing: -0.015em;
  }

  .lib-count {
    font-size: 11.5px;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  .lib-search-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    color: var(--ink-muted);
  }

  .lib-search {
    width: 100%;
    border: none;
    background: transparent;
    color: var(--ink-primary);
    font-size: 12.5px;
    outline: none;
  }
  .lib-search::placeholder {
    color: var(--ink-muted);
  }

  .engine-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .engine-chip {
    padding: 3.5px 9px;
    border-radius: 999px;
    border: 1px solid var(--border-hairline);
    background: transparent;
    color: var(--ink-secondary);
    font-size: 11.5px;
    font-weight: 550;
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-spring), background var(--dur-fast) var(--ease-spring);
  }
  .engine-chip:hover {
    border-color: var(--border-strong);
    color: var(--ink-primary);
  }
  .engine-chip.active {
    border-color: var(--accent-decode);
    background: var(--accent-decode-soft);
    color: var(--ink-primary);
  }

  .lib-section-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 16px 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .lib-scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 4px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .model-row {
    padding: 9px 11px;
    border-radius: var(--radius-md);
    border: 1px solid transparent;
    background: transparent;
    display: flex;
    flex-direction: column;
    gap: 5px;
    transition: background var(--dur-fast) var(--ease-spring), border-color var(--dur-fast) var(--ease-spring);
  }
  .model-row:hover {
    background: var(--bg-hover);
    border-color: var(--border-hairline);
  }
  .model-row.active {
    background: var(--bg-selected);
    border-color: var(--accent-decode);
  }

  .model-top {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .fav-btn {
    border: none;
    background: transparent;
    padding: 2px;
    color: var(--ink-muted);
    cursor: pointer;
    flex-shrink: 0;
    display: inline-flex;
  }
  .fav-btn.fav {
    color: var(--accent-decode);
  }

  .model-name-btn {
    border: none;
    background: transparent;
    padding: 0;
    text-align: left;
    font-size: 13.5px;
    font-weight: 650;
    color: var(--ink-primary);
    cursor: pointer;
    overflow-wrap: anywhere;
    min-width: 0;
    flex: 1 1 auto;
  }
  .model-name-btn:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .row-action {
    padding: 3.5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }
  .row-action:hover {
    background: var(--bg-surface-2);
  }
  .row-action.stop {
    border-color: var(--accent-err);
    background: var(--accent-err-soft);
    color: var(--accent-err-ink);
  }

  .model-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 7px;
    font-size: 11.5px;
    color: var(--ink-secondary);
    padding-left: 20px;
  }

  .engine-tag {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    flex-shrink: 0;
  }

  .meta-specs {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0 4px;
    color: var(--ink-muted);
    min-width: 0;
  }

  .meta-spec-item {
    white-space: nowrap;
  }

  .meta-tps {
    color: var(--ink-primary);
    font-weight: 550;
    white-space: nowrap;
    flex-shrink: 0;
    margin-left: auto;
  }

  .never-tested-note {
    font-size: 11px;
    color: var(--ink-muted);
    white-space: nowrap;
    flex-shrink: 0;
    margin-left: auto;
  }

  @media (max-width: 1320px) {
    .model-meta {
      font-size: 11px;
      gap: 3px 6px;
    }
  }

  /* Fix #1: memory-risk e problemi reali su UNA sola riga con dettaglio apribile */
  .model-warn {
    margin-left: 20px;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--accent-warn-soft);
    border: 1px solid var(--accent-warn);
    color: var(--accent-warn-ink);
    font-size: 11.5px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .warn-oneline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .warn-short {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .warn-detail-btn {
    border: none;
    background: transparent;
    color: var(--accent-warn-ink);
    font-size: 11px;
    font-weight: 700;
    text-decoration: underline;
    cursor: pointer;
    padding: 0;
    flex-shrink: 0;
  }

  .warn-expanded {
    border-top: 1px solid rgba(255, 255, 255, 0.14);
    padding-top: 4px;
    line-height: 1.4;
  }
  .warn-expanded p {
    margin: 0 0 2px;
  }
  .warn-fix {
    opacity: 0.92;
  }

  .empty-msg {
    padding: 18px 8px;
    text-align: center;
    color: var(--ink-muted);
    font-size: 12.5px;
  }

  .blocked-dock {
    border-top: 1px solid var(--border-strong);
    background: var(--bg-surface);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
  }

  .blocked-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 10px 14px;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .blocked-toggle:hover {
    background: var(--bg-hover);
  }

  .blocked-summary {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .blocked-title {
    font-size: 12.5px;
    color: var(--accent-warn-ink);
  }

  .blocked-sub {
    font-size: 11px;
    color: var(--ink-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .blocked-btn-txt {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-primary);
    flex-shrink: 0;
  }

  .blocked-list {
    max-height: 40vh;
    overflow-y: auto;
    border-top: 1px solid var(--border-hairline);
    padding: 8px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .blocked-item {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .blocked-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .blocked-name-btn {
    border: none;
    background: transparent;
    padding: 0;
    font-size: 12.5px;
    font-weight: 650;
    color: var(--ink-primary);
    cursor: pointer;
    text-align: left;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .blocked-name-btn:hover {
    text-decoration: underline;
  }

  .blocked-reason {
    margin: 0;
    font-size: 11.5px;
    color: var(--accent-err-ink);
  }

  .blocked-fix {
    margin: 0;
    font-size: 11px;
    color: var(--ink-secondary);
  }
</style>
