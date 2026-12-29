<script lang="ts">
  import { fmtDateTimeShort, fmtDec, fmtDurationMs, fmtGb, fmtInt } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import { comparableRuns, compareBenchRuns, getRunsForModel, summarizeBenchByModel } from '../utils/bench';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  // Nessun modello è scelto in anticipo: vale la scelta dell'utente o, in sua assenza, quello attivo
  let chosenRunModelId = $state<string | null>(null);
  let chosenCompareModelId = $state<string | null>(null);
  let baseRunId = $state('');
  let candidateRunId = $state('');

  const startableModels = $derived(store.models.filter((m) => m.startable));
  const comparable = $derived(comparableRuns(store.benchResults));
  const comparableIds = $derived(new Set(comparable.map((r) => r.id)));
  const modelSummaries = $derived(summarizeBenchByModel(store.benchResults));

  const runModelId = $derived.by<string | null>(() => {
    const usable = (id: string | null) =>
      id !== null && startableModels.some((m) => m.manifest.id === id) ? id : null;
    const running =
      store.runState.state === 'ready' || store.runState.state === 'starting'
        ? (store.activeModel?.manifest.id ?? null)
        : null;
    return usable(chosenRunModelId) ?? usable(running);
  });

  // Il confronto parte sempre da un modello che ha prove
  const compareModelId = $derived.by<string | null>(() => {
    if (modelSummaries.some((s) => s.modelId === chosenCompareModelId)) return chosenCompareModelId;
    const best = modelSummaries.find((s) => s.runsCount >= 2) ?? modelSummaries[0];
    return best?.modelId ?? null;
  });

  const maxModelDecode = $derived.by(() => {
    let m = 1;
    for (const s of modelSummaries) {
      if (s.bestDecodeTps && s.bestDecodeTps > m) m = s.bestDecodeTps;
    }
    return m;
  });

  const modelBars = $derived(
    modelSummaries.map((s) => ({
      s,
      ratio: s.bestDecodeTps ? Math.max(0.04, s.bestDecodeTps / maxModelDecode) : 0,
    })),
  );

  const modelsWithMultipleRuns = $derived(modelSummaries.filter((s) => s.runsCount >= 2));

  const runsForSelectedModel = $derived(
    compareModelId === null ? [] : getRunsForModel(comparable, compareModelId),
  );

  $effect(() => {
    const runs = runsForSelectedModel;
    if (runs.length >= 2) {
      if (!runs.some((r) => r.id === candidateRunId)) {
        candidateRunId = runs[0].id;
      }
      if (!runs.some((r) => r.id === baseRunId) || baseRunId === candidateRunId) {
        baseRunId = runs[1].id;
      }
    } else if (runs.length === 1) {
      candidateRunId = runs[0].id;
      baseRunId = runs[0].id;
    } else {
      candidateRunId = '';
      baseRunId = '';
    }
  });

  const sameModelDelta = $derived.by(() => {
    const base = runsForSelectedModel.find((r) => r.id === baseRunId);
    const cand = runsForSelectedModel.find((r) => r.id === candidateRunId);
    if (!base || !cand) return null;
    return compareBenchRuns(base, cand);
  });

  const comparedDerived = $derived(
    sameModelDelta
      ? [...sameModelDelta.base.derived, ...sameModelDelta.candidate.derived]
      : [],
  );

  const FIELD_LABELS: Record<string, string> = {
    decodeTps: 'decode',
    prefillTps: 'lettura prompt',
    ttftMs: 'primo token',
    peakTempC: 'picco temperatura',
    peakVramBytes: 'picco VRAM',
  };

  function fieldLabel(field: string): string {
    return FIELD_LABELS[field] ?? field;
  }

  function modelName(id: string): string {
    return store.models.find((m) => m.manifest.id === id)?.manifest.name ?? id;
  }

  function fmtSignedPct(val: number | null): string {
    if (val === null) return 'Non disp.';
    const sign = val > 0 ? '+' : '';
    return `${sign}${val.toFixed(1).replace('.', ',')}%`;
  }
</script>

{#snippet calc(fields: string[], names: string[])}
  {#if names.some((n) => fields.includes(n))}
    <span class="calc-tag" data-testid="bench-derived-{names[0]}">Calcolato</span>
  {/if}
{/snippet}

<section class="bench-page" aria-label="Prove di velocità" data-testid="bench-view">
  <header class="page-head">
    <div>
      <h1>Prove di velocità</h1>
      <p class="page-sub">
        Misura ripetibile di lettura prompt, generazione, primo token e picchi termici/VRAM.
      </p>
    </div>

    <div class="run-controls">
      <select
        aria-label="Modello da misurare"
        class="ctrl-select"
        data-testid="bench-model-select"
        value={runModelId ?? ''}
        title={runModelId === null ? undefined : modelName(runModelId)}
        onchange={(e) => (chosenRunModelId = e.currentTarget.value || null)}
      >
        {#if runModelId === null}
          <option value="" disabled>Scegli un modello...</option>
        {/if}
        {#each startableModels as m (m.manifest.id)}
          <option value={m.manifest.id}>{m.manifest.name}</option>
        {/each}
      </select>
      <button
        type="button"
        class="btn-primary"
        data-testid="run-bench-btn"
        disabled={store.benchProgress !== null || runModelId === null}
        title={runModelId === null ? 'Scegli prima un modello' : undefined}
        onclick={() => {
          if (runModelId !== null) void store.runBench(runModelId);
        }}
      >
        {store.benchProgress ? 'Prova in corso...' : 'Avvia prova'}
      </button>
    </div>
  </header>

  {#if store.sectionErrors.bench}
    <div class="sec-err" role="alert">
      <strong>Storico prove non disponibile dal core:</strong> {store.sectionErrors.bench.message}
      <button type="button" class="btn-outline-sm" onclick={() => void store.refreshAllSections()}>
        Riprova
      </button>
    </div>
  {/if}

  <!-- Avanzamento in tempo reale -->
  {#if store.benchProgress}
    <div class="bench-progress" role="status" data-testid="bench-progress-bar">
      <div class="bp-top">
        <strong>{modelName(store.benchProgress.modelId)} — {store.benchProgress.phase}</strong>
        <span class="mono" data-testid="bench-progress-value">
          {store.benchProgress.progress === null
            ? 'Avanzamento non disponibile'
            : `${Math.round(store.benchProgress.progress * 100)}%`}
        </span>
      </div>
      <div class="bp-track">
        <div class="bp-fill" style:transform="scaleX({store.benchProgress.progress ?? 0})"></div>
      </div>
    </div>
  {/if}

  <!-- Confronto fra modelli -->
  <section class="panel" aria-label="Confronto fra modelli" data-testid="bench-cross-model">
    <h2>Confronto fra modelli</h2>
    {#if modelSummaries.length > 0}
      <div class="bars-list">
        {#each modelBars as { s, ratio } (s.modelId)}
          <div class="bar-row">
            <div class="bar-meta">
              <strong>{modelName(s.modelId)}</strong>
              <span class="bar-details">
                <span class="mono bar-sub">
                  {s.latestEngineVersion ?? '—'} · {s.runsCount} {s.runsCount === 1 ? 'prova' : 'prove'} ·
                  Prefill {fmtInt(s.bestPrefillTps)} tok/s · TTFT {fmtDurationMs(s.bestTtftMs)} ·
                  Picco {s.peakTempC ?? '—'} °C / {fmtGb(s.peakVramBytes)}
                </span>
                {#if s.derived.length > 0}
                  <span class="calc-tag" data-testid="bench-derived-summary">
                    Calcolato: {s.derived.map(fieldLabel).join(', ')}
                  </span>
                {/if}
              </span>
            </div>
            <div class="bar-track-wrap">
              <div class="bar-track">
                <div class="bar-fill" style:transform="scaleX({ratio})"></div>
              </div>
              <span class="mono bar-val">{fmtDec(s.bestDecodeTps)} tok/s</span>
            </div>
          </div>
        {/each}
      </div>
    {:else}
      <p class="empty-msg">
        {store.benchResults.length === 0
          ? 'Nessuna prova registrata: premi “Avvia prova” per creare il primo riferimento.'
          : 'Nessuna prova confrontabile: premi “Avvia prova” per creare un nuovo riferimento.'}
      </p>
    {/if}
  </section>

  <!-- Confronto fra prove dello stesso modello -->
  <section class="panel" aria-label="Confronto fra prove dello stesso modello" data-testid="bench-same-model">
    <div class="same-head">
      <div>
        <h2>Confronto fra prove dello stesso modello</h2>
        <p class="sub-hint">Verifica miglioramenti dopo aggiornamenti del motore o cambi di parametri.</p>
      </div>
      {#if modelSummaries.length > 0}
      <select
        aria-label="Modello da confrontare"
        class="ctrl-select"
        data-testid="bench-compare-select"
        value={compareModelId ?? ''}
        onchange={(e) => (chosenCompareModelId = e.currentTarget.value || null)}
      >
        {#each modelsWithMultipleRuns as s (s.modelId)}
          <option value={s.modelId}>{modelName(s.modelId)} ({s.runsCount} prove)</option>
        {/each}
        {#if modelsWithMultipleRuns.length === 0 && modelSummaries.length > 0}
          {#each modelSummaries as s (s.modelId)}
            <option value={s.modelId}>{modelName(s.modelId)} ({s.runsCount} prova)</option>
          {/each}
        {/if}
      </select>
      {/if}
    </div>

    {#if runsForSelectedModel.length >= 2 && sameModelDelta}
      <div class="run-pickers">
        <label class="field">
          <span>Prova di riferimento (base)</span>
          <select class="ctrl-select mono" bind:value={baseRunId}>
            {#each runsForSelectedModel as r (r.id)}
              <option value={r.id}>
                {fmtDateTimeShort(r.at)} · {r.engineVersion ?? '—'} · {fmtDec(r.decodeTps)} tok/s
              </option>
            {/each}
          </select>
        </label>
        <label class="field">
          <span>Prova da confrontare</span>
          <select class="ctrl-select mono" bind:value={candidateRunId}>
            {#each runsForSelectedModel as r (r.id)}
              <option value={r.id}>
                {fmtDateTimeShort(r.at)} · {r.engineVersion ?? '—'} · {fmtDec(r.decodeTps)} tok/s
              </option>
            {/each}
          </select>
        </label>
      </div>

      <div class="delta-grid mono">
        <div class="delta-item">
          <span>Decode</span>
          <strong>
            {fmtDec(sameModelDelta.base.decodeTps)} → {fmtDec(sameModelDelta.candidate.decodeTps)} tok/s
          </strong>
          <em class={(sameModelDelta.decodeDelta ?? 0) >= 0 ? 'pos' : 'neg'}>
            {fmtSignedPct(sameModelDelta.decodeDeltaPct)}
          </em>
          {@render calc(comparedDerived, ['decodeTps'])}
        </div>

        <div class="delta-item">
          <span>Lettura prompt</span>
          <strong>
            {fmtInt(sameModelDelta.base.prefillTps)} → {fmtInt(sameModelDelta.candidate.prefillTps)} tok/s
          </strong>
          <em class={(sameModelDelta.prefillDelta ?? 0) >= 0 ? 'pos' : 'neg'}>
            {fmtSignedPct(sameModelDelta.prefillDeltaPct)}
          </em>
          {@render calc(comparedDerived, ['prefillTps'])}
        </div>

        <div class="delta-item">
          <span>Primo token (TTFT)</span>
          <strong>
            {fmtDurationMs(sameModelDelta.base.ttftMs)} → {fmtDurationMs(sameModelDelta.candidate.ttftMs)}
          </strong>
          <em class={(sameModelDelta.ttftDeltaMs ?? 0) <= 0 ? 'pos' : 'neg'}>
            {fmtSignedPct(sameModelDelta.ttftDeltaPct)}
          </em>
          {@render calc(comparedDerived, ['ttftMs'])}
        </div>

        <div class="delta-item">
          <span>Picco termico / VRAM</span>
          <strong>
            {sameModelDelta.candidate.peakTempC ?? '—'} °C · {fmtGb(sameModelDelta.candidate.peakVramBytes)}
          </strong>
          <em class={(sameModelDelta.tempDeltaC ?? 0) <= 0 ? 'pos' : 'neg'}>
            {sameModelDelta.tempDeltaC !== null
              ? `${sameModelDelta.tempDeltaC > 0 ? '+' : ''}${sameModelDelta.tempDeltaC} °C`
              : '—'}
          </em>
          {@render calc(comparedDerived, ['peakTempC', 'peakVramBytes'])}
        </div>
      </div>
    {:else}
      <p class="empty-msg">
        {modelSummaries.length === 0
          ? 'Nessuna prova da confrontare: scegli un modello in alto, premi “Avvia prova” e ripetila una seconda volta.'
          : 'Servono almeno 2 prove sullo stesso modello per calcolare le variazioni.'}
      </p>
    {/if}
  </section>

  <!-- Storico completo -->
  <section class="panel" aria-label="Storico prove">
    <h2>Storico prove ({store.benchResults.length})</h2>
    <div class="table-wrap">
      <table class="full-table">
        <thead>
          <tr>
            <th>Data e ora</th>
            <th>Modello</th>
            <th>Motore</th>
            <th class="num">Prompt</th>
            <th class="num">Uscita</th>
            <th class="num">Lettura prompt</th>
            <th class="num">Decode</th>
            <th class="num">TTFT</th>
            <th class="num">Picco GPU</th>
          </tr>
        </thead>
        <tbody>
          {#each store.benchResults as b (b.id)}
            <tr>
              <td class="mono">
                <span class="val-nowrap">{fmtDateTimeShort(b.at)}</span>
                {#if !comparableIds.has(b.id)}
                  <span class="old-note">Testo di prova precedente, non confrontabile</span>
                {/if}
              </td>
              <td><strong>{modelName(b.modelId)}</strong></td>
              <td class="mono">{b.engineVersion ?? '—'}</td>
              <td class="mono num">{fmtInt(b.promptTokens)}{@render calc(b.derived, ['promptTokens'])}</td>
              <td class="mono num">{fmtInt(b.outputTokens)}{@render calc(b.derived, ['outputTokens'])}</td>
              <td class="mono num"><span class="val-nowrap">{fmtInt(b.prefillTps)} tok/s</span>{@render calc(b.derived, ['prefillTps'])}</td>
              <td class="mono num">
                <strong class="val-nowrap">{fmtDec(b.decodeTps)} tok/s</strong>{@render calc(b.derived, ['decodeTps'])}
              </td>
              <td class="mono num"><span class="val-nowrap">{fmtDurationMs(b.ttftMs)}</span>{@render calc(b.derived, ['ttftMs'])}</td>
              <td class="mono num">
                <span class="val-nowrap">{b.peakTempC ?? '—'} °C</span> · <span class="val-nowrap">{fmtGb(b.peakVramBytes)}</span>{@render calc(b.derived, ['peakTempC', 'peakVramBytes'])}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
</section>

<style>
  .bench-page {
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
    flex-wrap: wrap;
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

  /* un nome lungo non allarga il menu fin sotto gli avvisi in alto al centro */
  .run-controls select {
    max-width: 280px;
  }

  .run-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .ctrl-select {
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12.5px;
  }
  .old-note {
    display: block;
    font-family: var(--font-ui);
    font-size: 11px;
    color: var(--ink-secondary);
  }

  .calc-tag {
    font-family: var(--font-ui);
    font-size: 10.5px;
    font-weight: 600;
    margin-left: 5px;
    padding: 1px 6px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    color: var(--ink-secondary);
    white-space: nowrap;
  }
  .btn-primary {
    padding: 7px 14px;
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
    font-size: 12.5px;
    font-weight: 650;
    cursor: pointer;
  }
  .btn-outline-sm {
    padding: 4px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12px;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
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

  .bench-progress {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--accent-decode);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .bp-top {
    display: flex;
    justify-content: space-between;
    font-size: 12.5px;
  }
  .bp-track {
    height: 6px;
    background: var(--border-hairline);
    border-radius: 3px;
    overflow: hidden;
  }
  .bp-fill {
    height: 100%;
    background: var(--accent-decode);
    transform-origin: left center;
    transition: transform 150ms linear;
  }

  .panel {
    padding: 14px 16px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .panel h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
  }
  .sub-hint {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--ink-secondary);
  }

  .bars-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .bar-row {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .bar-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 13px;
  }
  .bar-details {
    display: flex;
    align-items: baseline;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
    margin-left: auto;
  }
  .bar-sub {
    font-size: 11.5px;
    color: var(--ink-muted);
  }
  .bar-track-wrap {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .bar-track {
    flex: 1 1 auto;
    height: 8px;
    border-radius: 4px;
    background: var(--border-hairline);
    overflow: hidden;
  }
  .bar-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--accent-prefill), var(--accent-decode));
    transform-origin: left center;
  }
  .bar-val {
    min-width: 10ch;
    text-align: right;
    font-size: 12.5px;
    font-weight: 650;
    white-space: nowrap;
  }

  .same-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .run-pickers {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--ink-secondary);
  }

  .delta-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }
  .delta-item {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .delta-item .calc-tag {
    align-self: flex-start;
    margin-left: 0;
  }
  .delta-item > span:first-child {
    font-family: var(--font-ui);
    font-size: 11.5px;
    color: var(--ink-secondary);
  }
  .delta-item strong {
    font-size: 12.5px;
    color: var(--ink-primary);
  }
  .delta-item em {
    font-style: normal;
    font-size: 12px;
    font-weight: 700;
  }
  .delta-item em.pos {
    color: var(--accent-ok);
  }
  .delta-item em.neg {
    color: var(--accent-err-ink);
  }

  .table-wrap {
    overflow-x: auto;
  }
  .full-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  .full-table th {
    text-align: left;
    padding: 8px 10px;
    color: var(--ink-muted);
    border-bottom: 1px solid var(--border-hairline);
    font-weight: 600;
  }
  .full-table td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
  }
  .full-table .num {
    text-align: right;
  }
  .full-table td.num,
  .val-nowrap {
    white-space: nowrap;
  }

  .empty-msg {
    margin: 0;
    color: var(--ink-muted);
    font-size: 13px;
  }

  @media (max-width: 1320px) {
    .full-table th,
    .full-table td {
      padding: 7px 7px;
    }
  }

  @media (max-width: 1080px) {
    .delta-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .run-pickers {
      grid-template-columns: 1fr;
    }
  }
</style>
