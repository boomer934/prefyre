<script lang="ts">
  import type { BenchResult } from '../contract';
  import { fmtDateTimeShort, fmtDec, fmtDurationMs, fmtGb, fmtInt } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import {
    comparableRuns,
    compareBenchRuns,
    isComparableRun,
    summarizeBenchByModel,
  } from '../utils/bench';
  import SectionNotice from '../components/SectionNotice.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  type MetricKey = 'decodeTps' | 'prefillTps' | 'ttftMs' | 'peakTempC';

  const METRICS: readonly {
    key: MetricKey;
    label: string;
    dir: 1 | -1;
    format: (v: number | null) => string;
  }[] = [
    { key: 'decodeTps', label: 'Decode', dir: 1, format: (v) => (v === null ? 'Non disp.' : `${fmtDec(v)} tok/s`) },
    { key: 'prefillTps', label: 'Lettura prompt', dir: 1, format: (v) => (v === null ? 'Non disp.' : `${fmtInt(v)} tok/s`) },
    { key: 'ttftMs', label: 'Primo token', dir: -1, format: (v) => fmtDurationMs(v) },
    { key: 'peakTempC', label: 'Picco GPU', dir: -1, format: (v) => (v === null ? 'Non disp.' : `${Math.round(v)} °C`) },
  ];

  let activeMetric = $state<MetricKey>('decodeTps');
  let chosenRunModelId = $state<string | null>(null);
  let chosenCompareModelId = $state<string | null>(null);
  let baseRunId = $state('');
  let candidateRunId = $state('');

  const metricMeta = $derived(METRICS.find((m) => m.key === activeMetric) ?? METRICS[0]);
  const metricIdx = $derived(Math.max(0, METRICS.findIndex((m) => m.key === activeMetric)));

  const startableModels = $derived(store.models.filter((m) => m.startable));
  const comparable = $derived(comparableRuns(store.benchResults));
  const hasOlderRuns = $derived(
    store.benchResults.some((r) => !isComparableRun(r, store.benchResults)),
  );
  const summaries = $derived(summarizeBenchByModel(store.benchResults));

  const runModelId = $derived.by<string | null>(() => {
    const usable = (id: string | null) =>
      id !== null && startableModels.some((m) => m.manifest.id === id) ? id : null;
    const running =
      store.runState.state === 'ready' || store.runState.state === 'starting'
        ? (store.activeModel?.manifest.id ?? null)
        : null;
    // Senza un modello scelto o attivo non si misura nulla: nessun ripiego.
    return usable(chosenRunModelId) ?? usable(running);
  });

  const rankingRows = $derived.by(() => {
    const { key, dir } = metricMeta;
    const rows = summaries
      .map((s) => {
        const val =
          key === 'decodeTps'
            ? s.bestDecodeTps
            : key === 'prefillTps'
              ? s.bestPrefillTps
              : key === 'ttftMs'
                ? s.bestTtftMs
                : s.peakTempC;
        return { summary: s, value: val };
      })
      .sort((a, b) => {
        if (a.value === null && b.value === null) return 0;
        if (a.value === null) return 1;
        if (b.value === null) return -1;
        return dir * (b.value - a.value);
      });
    const maxVal = Math.max(1, ...rows.map((r) => r.value ?? 0));
    return rows.map((r) => ({
      ...r,
      ratio: r.value !== null ? Math.max(0.06, Math.min(1, r.value / maxVal)) : 0,
    }));
  });

  const compareModelId = $derived.by<string | null>(() => {
    if (chosenCompareModelId && summaries.some((s) => s.modelId === chosenCompareModelId)) {
      return chosenCompareModelId;
    }
    return rankingRows[0]?.summary.modelId ?? null;
  });

  const runsChrono = $derived.by<BenchResult[]>(() => {
    if (!compareModelId) return [];
    return comparable
      .filter((r) => r.modelId === compareModelId)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  });

  const runsNewestFirst = $derived([...runsChrono].reverse());

  const chartPoints = $derived.by(() => {
    const key = metricMeta.key;
    const valid = runsChrono.filter((r) => r[key] !== null);
    if (valid.length === 0) return [];
    const W = 420;
    const vals = valid.map((r) => r[key] as number);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const points = valid.map((r, i) => {
      const x = valid.length === 1 ? W / 2 : 40 + (i * (W - 80)) / (valid.length - 1);
      const val = r[key] as number;
      const y = 92 - ((val - lo) / (hi - lo || 1)) * 56;
      return {
        run: r,
        x,
        y,
        label: metricMeta.format(val),
        derived: r.derived.includes(key),
        labelled: false,
        dateLabel: shortDateTime(r.at),
        selected: r.id === baseRunId || r.id === candidateRunId,
      };
    });
    const taken: number[] = [];
    const last = points[points.length - 1];
    for (const p of [last, points[0], ...points.filter((q) => q.selected), ...points]) {
      if (p.labelled || taken.some((x) => Math.abs(x - p.x) < 80)) continue;
      p.labelled = true;
      taken.push(p.x);
    }
    return points;
  });

  const chartPolyline = $derived(
    chartPoints.length > 1 ? chartPoints.map((p) => `${p.x},${p.y}`).join(' ') : '',
  );

  const sameModelDelta = $derived.by(() => {
    const base = runsChrono.find((r) => r.id === baseRunId);
    const cand = runsChrono.find((r) => r.id === candidateRunId);
    if (!base || !cand) return null;
    return compareBenchRuns(base, cand);
  });

  const deltaRows = $derived.by(() => {
    if (!sameModelDelta) return [];
    const { base, candidate } = sameModelDelta;
    const derivedSet = new Set([...base.derived, ...candidate.derived]);

    const makePctRow = (
      label: string,
      field: keyof BenchResult,
      from: number | null,
      to: number | null,
      fmt: (v: number | null) => string,
      dir: 1 | -1,
    ) => {
      const deltaPct = from !== null && to !== null && from !== 0 ? ((to - from) / from) * 100 : null;
      const tone =
        deltaPct === null || Math.abs(deltaPct) < 0.05
          ? 'dim'
          : deltaPct * dir > 0
            ? 'ok'
            : 'err';
      const signed =
        deltaPct === null
          ? '—'
          : `${deltaPct > 0 ? '+' : deltaPct < 0 ? '−' : ''}${fmtDec(Math.abs(deltaPct))}%`;
      return {
        label,
        values: `${fmt(from)} → ${fmt(to)}`,
        derived: derivedSet.has(field),
        delta: signed,
        tone,
      };
    };

    const tempDiff =
      base.peakTempC !== null && candidate.peakTempC !== null
        ? candidate.peakTempC - base.peakTempC
        : null;
    const tempTone = tempDiff === null || tempDiff === 0 ? 'dim' : tempDiff < 0 ? 'ok' : 'err';
    const tempSigned =
      tempDiff === null
        ? '—'
        : `${tempDiff > 0 ? '+' : tempDiff < 0 ? '−' : ''}${Math.abs(tempDiff)} °C`;

    return [
      makePctRow('Decode', 'decodeTps', base.decodeTps, candidate.decodeTps, (v) => fmtDec(v), 1),
      makePctRow('Lettura prompt', 'prefillTps', base.prefillTps, candidate.prefillTps, (v) => fmtInt(v), 1),
      makePctRow('Primo token', 'ttftMs', base.ttftMs, candidate.ttftMs, (v) => fmtDurationMs(v), -1),
      {
        label: 'Picco GPU',
        values: `${base.peakTempC !== null ? `${base.peakTempC}°` : '—'} → ${candidate.peakTempC !== null ? `${candidate.peakTempC}°` : '—'}`,
        derived: derivedSet.has('peakTempC'),
        delta: tempSigned,
        tone: tempTone,
      },
      makePctRow('Picco VRAM', 'peakVramBytes', base.peakVramBytes, candidate.peakVramBytes, (v) => fmtGb(v), -1),
    ];
  });

  const historyRows = $derived(
    store.benchResults.map((run) => ({
      run,
      comparable: isComparableRun(run, store.benchResults),
    })),
  );

  function modelName(id: string): string {
    return store.models.find((m) => m.manifest.id === id)?.manifest.name ?? id;
  }

  function shortDateTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  function shortEngineLabel(version: string | null): string {
    if (!version) return '—';
    return version.replace(/^\S+\s+/, '');
  }

  function gpuPeakText(tempC: number | null, vramBytes: number | null): string {
    const parts: string[] = [];
    if (tempC !== null) parts.push(`${tempC} °C`);
    if (vramBytes !== null) parts.push(fmtGb(vramBytes));
    return parts.join(' · ') || 'Non disp.';
  }

  $effect(() => {
    const runs = runsChrono;
    if (runs.length >= 2) {
      if (!runs.some((r) => r.id === candidateRunId)) {
        candidateRunId = runs[runs.length - 1].id;
      }
      if (!runs.some((r) => r.id === baseRunId) || baseRunId === candidateRunId) {
        const fallback = [...runs].reverse().find((r) => r.id !== candidateRunId) ?? runs[0];
        baseRunId = fallback.id;
      }
    } else if (runs.length === 1) {
      candidateRunId = runs[0].id;
      baseRunId = runs[0].id;
    } else {
      candidateRunId = '';
      baseRunId = '';
    }
  });
</script>

{#snippet calc(run: BenchResult, field: string, other?: string)}
  {#if run.derived.includes(field) || (other !== undefined && run.derived.includes(other))}<span class="dim" style="margin-right: 5px">calcolato</span>{/if}
{/snippet}

<div class="page" data-testid="bench-view">
  <div class="ph">
    <div>
      <h1>Prove di velocità</h1>
      <p>Lo stesso testo per tutti: lettura, generazione, primo token e picchi della GPU.</p>
    </div>
    <div class="row">
      <select
        aria-label="Modello da misurare"
        data-testid="bench-model-select"
        style="max-width: 230px"
        value={runModelId ?? ''}
        onchange={(e) => (chosenRunModelId = e.currentTarget.value || null)}
      >
        {#if startableModels.length === 0}
          <option value="">Nessun modello avviabile</option>
        {:else if runModelId === null}
          <option value="">Scegli un modello</option>
        {/if}
        {#each startableModels as m (m.manifest.id)}
          <option value={m.manifest.id}>{m.manifest.name}</option>
        {/each}
      </select>
      <button
        type="button"
        class="btn pri"
        data-testid="run-bench-btn"
        disabled={store.benchProgress !== null || runModelId === null}
        title={runModelId === null ? 'Scegli prima un modello' : undefined}
        onclick={() => {
          if (runModelId !== null) void store.runBench(runModelId);
        }}
      >
        {store.benchProgress ? 'Prova in corso' : 'Avvia prova'}
      </button>
    </div>
  </div>

  <SectionNotice
    error={store.sectionErrors.bench}
    onRetry={() => void store.retrySection('bench')}
  />

  {#if store.benchProgress}
    <div
      class="grp"
      role="status"
      data-testid="bench-progress-bar"
      style="padding: 14px 20px 18px; margin-bottom: 14px"
    >
      <div class="row num">
        <b class="grow">{modelName(store.benchProgress.modelId)}</b>
        <span class="dim">{store.benchProgress.phase}</span>
        <b data-testid="bench-progress-value">
          {store.benchProgress.progress === null
            ? 'In corso'
            : `${Math.round(store.benchProgress.progress * 100)}%`}
        </b>
      </div>
      {#if store.benchProgress.progress === null}
        <div class="prog ind" aria-hidden="true" data-testid="bench-indeterminate"><i></i></div>
        <p class="sub">Il motore non dice a che punto è.</p>
      {:else}
        <div class="bar" aria-hidden="true">
          <i style:width="{Math.round(store.benchProgress.progress * 100)}%"></i>
        </div>
      {/if}
    </div>
  {/if}

  <div class="vel">
    <section class="grp" aria-label="Confronto fra modelli" data-testid="bench-cross-model">
      <div class="hd">
        <h2>Modelli</h2>
        <div
          class="seg"
          role="group"
          aria-label="Misura"
          style="--n:{METRICS.length};--k:{metricIdx}"
        >
          {#each METRICS as m (m.key)}
            <button
              type="button"
              aria-pressed={activeMetric === m.key}
              onclick={() => (activeMetric = m.key)}
            >
              {m.label}
            </button>
          {/each}
        </div>
      </div>

      {#each rankingRows as row (row.summary.modelId)}
        <button
          type="button"
          class="rk"
          aria-pressed={compareModelId === row.summary.modelId}
          onclick={() => (chosenCompareModelId = row.summary.modelId)}
        >
          <span class="t">
            <b class="cut">{modelName(row.summary.modelId)}</b>
            <span class="sub cut">
              {row.summary.latestEngineVersion ?? '—'}, {row.summary.runsCount} {row.summary.runsCount === 1 ? 'prova' : 'prove'}
            </span>
            <span class="v num">{metricMeta.format(row.value)}{#if row.summary.derived.includes(activeMetric)}<small class="calc" title="Calcolato da Prefyre">calcolato</small>{/if}</span>
          </span>
          <span class="bb" style="display: block">
            <i style:width="{Math.round(row.ratio * 100)}%"></i>
          </span>
        </button>
      {:else}
        <p class="dim" style="padding: 12px 0">
          {store.benchResults.length === 0
            ? 'Nessuna prova registrata: premi “Avvia prova” per iniziare.'
            : 'Nessuna prova confrontabile con il testo attuale.'}
        </p>
      {/each}
    </section>

    <section
      class="grp"
      aria-label="Confronto fra prove dello stesso modello"
      data-testid="bench-same-model"
    >
      <div class="hd">
        <h2 class="cut">{compareModelId ? modelName(compareModelId) : 'Andamento'}</h2>
        <span class="sub">{metricMeta.label}</span>
      </div>

      {#if chartPoints.length > 0}
        <svg
          class="runs"
          viewBox="0 0 420 132"
          role="img"
          aria-label="Prove di {compareModelId ? modelName(compareModelId) : ''} nel tempo"
        >
          {#if chartPolyline}
            <polyline points={chartPolyline} />
          {/if}
          {#each chartPoints as p (p.run.id)}
            <g class={p.selected ? 'sel' : ''}>
              <circle cx={p.x} cy={p.y} r="5" />
              <title>{p.dateLabel}: {p.label}{p.derived ? ' (calcolato)' : ''}</title>
              {#if p.labelled}
                <text x={p.x} y={p.y - 14} text-anchor="middle">{p.label}{p.derived ? ' *' : ''}</text>
                <text x={p.x} y="126" text-anchor="middle">{p.dateLabel}</text>
              {/if}
            </g>
          {/each}
        </svg>
        {#if chartPoints.some((p) => p.derived)}
          <p class="sub">* calcolato da Prefyre</p>
        {/if}
      {/if}

      {#if runsChrono.length >= 2 && sameModelDelta}
        <div class="cmp">
          <label>
            Riferimento
            <select aria-label="Prova di riferimento" bind:value={baseRunId}>
              {#each runsNewestFirst as r (r.id)}
                <option value={r.id}>
                  {shortDateTime(r.at)} · {shortEngineLabel(r.engineVersion)}
                </option>
              {/each}
            </select>
          </label>
          <label>
            Da confrontare
            <select aria-label="Prova da confrontare" bind:value={candidateRunId}>
              {#each runsNewestFirst as r (r.id)}
                <option value={r.id}>
                  {shortDateTime(r.at)} · {shortEngineLabel(r.engineVersion)}
                </option>
              {/each}
            </select>
          </label>
        </div>

        <dl class="dl">
          {#each deltaRows as row (row.label)}
            <dt class="dim">{row.label}</dt>
            <dd class="num">
              {row.values}{#if row.derived}<small class="dim" title="Calcolato da Prefyre">calcolato</small>{/if}
            </dd>
            <dd class={['num', row.tone]}>{row.delta}</dd>
          {/each}
        </dl>
      {:else}
        <p class="dim" style="margin-top: 12px">
          Servono almeno 2 prove sullo stesso modello per calcolare le variazioni.
        </p>
      {/if}
    </section>
  </div>

  <div class="gh">
    <h2>Storico prove</h2>
    <span class="sub num">{store.benchResults.length}</span>
  </div>
  <div class="grp" style="overflow-x: auto">
    <table>
      <thead>
        <tr>
          <th>Data e ora</th>
          <th>Modello</th>
          <th>Motore</th>
          <th class="r">Prompt</th>
          <th class="r">Uscita</th>
          <th class="r">Lettura prompt</th>
          <th class="r">Decode</th>
          <th class="r">Primo token</th>
          <th class="r">Picco GPU</th>
        </tr>
      </thead>
      <tbody>
        {#each historyRows as row (row.run.id)}
          <tr class={['num', !row.comparable && 'dim']}>
            <td class="dim" title={fmtDateTimeShort(row.run.at)}>{shortDateTime(row.run.at)}</td>
            <td style="white-space: normal; overflow-wrap: anywhere; min-width: 130px"><b style="font-weight: 550">{modelName(row.run.modelId)}</b></td>
            <td class="dim">{row.run.engineVersion ?? '—'}</td>
            <td class="r">{@render calc(row.run, 'promptTokens')}{fmtInt(row.run.promptTokens)}</td>
            <td class="r">{@render calc(row.run, 'outputTokens')}{fmtInt(row.run.outputTokens)}</td>
            <td class="r">{@render calc(row.run, 'prefillTps')}{fmtInt(row.run.prefillTps)}</td>
            <td class="r">{@render calc(row.run, 'decodeTps')}<b style="font-weight: 600">{fmtDec(row.run.decodeTps)}</b></td>
            <td
              class="r"
              title={row.run.derived.includes('ttftMs') ? 'Calcolato da Prefyre' : undefined}
            >
              {#if row.run.derived.includes('ttftMs')}<span class="dim" style="margin-right: 5px">calcolato</span>{/if}{fmtDurationMs(row.run.ttftMs)}
            </td>
            <td class="r">{@render calc(row.run, 'peakTempC', 'peakVramBytes')}{gpuPeakText(row.run.peakTempC, row.run.peakVramBytes)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if hasOlderRuns}
    <p class="gf">Le prove con un testo precedente non entrano nel confronto.</p>
  {/if}
</div>
