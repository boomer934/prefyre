<script lang="ts">
  import { onMount } from 'svelte';
  import type { RunState, TelemetryTick } from '../contract';
  import type { ResolvedTheme } from '../themes';
  import { FlowRibbon } from '../camera/flowRibbon';
  import { EDGE_X, streamFraction, type FlowLayout } from '../camera/flowGeometry';
  import { paletteFor } from '../camera/flowPainters';
  import { fmtDec, fmtGb, fmtPct } from '../format';

  interface Props {
    theme: ResolvedTheme;
    runState: RunState;
    tick: TelemetryTick | null;
    history: TelemetryTick[];
    reducedMotion: boolean;
    hidden: boolean;
    onRetryModel?: () => void;
    /** Pixel in alto coperti dalla testata della vista: i nastri restano sotto. */
    topInset?: number;
    /** Falso se causa, log, codice e «Riprova» sono già mostrati dalla vista. */
    showFailure?: boolean;
    /** Falso se il tempo trascorso dall'avvio è già mostrato nella testata. */
    showElapsed?: boolean;
    /** Nome e dimensione su disco del modello: etichetta del nastro unico, quando le quote non ci sono. */
    modelName?: string | null;
    modelSizeBytes?: number | null;
  }

  let {
    theme,
    runState,
    tick,
    history,
    reducedMotion,
    hidden,
    onRetryModel,
    topInset = 0,
    showFailure = true,
    showElapsed = true,
    modelName = null,
    modelSizeBytes = null,
  }: Props = $props();

  const TIER_NAMES = { vram: 'VRAM', ram: 'RAM', ssd: 'SSD' } as const;

  let containerEl: HTMLDivElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();
  let flow = $state.raw<FlowRibbon | null>(null);
  let backend = $state<'webgl2' | 'canvas2d'>('webgl2');
  let contextLost = $state(false);
  let layout = $state.raw<FlowLayout | null>(null);
  let width = $state(0);

  let pointer = $state<number | null>(null);
  let elapsedStartSec = $state(0);

  const palette = $derived(paletteFor(theme));
  const lanes = $derived(layout?.lanes.filter((l) => l.alpha > 0.01) ?? []);
  const streamReady = $derived((layout?.stream.alpha ?? 0) > 0.9);

  // `tick` e `history` rinfrescano i valori letti dal modello, che non è reattivo
  const summary = $derived.by(() => {
    void tick;
    void history;
    return streamReady ? (flow?.model.summary() ?? null) : null;
  });
  const reading = $derived.by(() => {
    void tick;
    void history;
    return pointer === null || !streamReady ? null : (flow?.model.readAt(streamFraction(pointer)) ?? null);
  });
  const readingDelta = $derived.by(() => {
    if (!reading || !summary) return '';
    const d = reading.tps - summary.mean;
    return `${d > 0 ? '+' : ''}${fmtDec(d).replace('-', '−')} dalla media`;
  });
  const discarded = $derived(
    tick?.inference?.draftAcceptance === null || tick?.inference?.draftAcceptance === undefined
      ? null
      : 1 - tick.inference.draftAcceptance,
  );

  /** Riquadro stretto: il testo dell'errore conta più dei nastri fermi e li copre. */
  const failureCovers = $derived(lanes.length > 0 && width - (layout?.engine.x ?? 0) <= 360);

  function ago(seconds: number): string {
    return seconds < 0.5 ? 'adesso' : `${Math.round(seconds)} s fa`;
  }

  function handlePointer(ev: PointerEvent): void {
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    pointer = rect.width > 0 ? Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) : null;
  }

  function handleResize(): void {
    if (!containerEl || !flow) return;
    const rect = containerEl.getBoundingClientRect();
    width = rect.width;
    flow.resize(rect.width, rect.height, window.devicePixelRatio || 1);
  }

  onMount(() => {
    if (!canvasEl || !containerEl) return;
    const created = new FlowRibbon(canvasEl, {
      palette,
      onLayout(l) {
        // la geometria riusa gli stessi oggetti a ogni fotogramma: qui serve una copia
        layout = {
          scene: l.scene,
          lanes: l.lanes.map((a) => ({ ...a })),
          engine: { ...l.engine },
          stream: { ...l.stream },
          prompt: { ...l.prompt },
          discard: { ...l.discard },
        };
      },
      onBackend(b) {
        contextLost = b === 'lost';
        if (b !== 'lost') backend = b;
      },
    });
    flow = created;
    const ro = new ResizeObserver(handleResize);
    ro.observe(containerEl);
    return () => {
      ro.disconnect();
      flow = null;
      created.dispose();
    };
  });

  $effect(() => flow?.setPalette(palette));
  $effect(() => flow?.setInsets({ top: topInset + 18, bottom: 34, left: 150 }));
  $effect(() => flow?.setHidden(hidden));
  $effect(() => flow?.setReducedMotion(reducedMotion));
  $effect(() => flow?.setData(runState, tick, history));

  // spostandosi fra schermi con scala diversa il riquadro non cambia misura, la densità sì
  $effect(() => {
    if (!flow) return;
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  });

  $effect(() => {
    if (runState.state !== 'starting') {
      elapsedStartSec = 0;
      return;
    }
    const startedMs = Date.parse(runState.startedAt) || Date.now();
    const update = () => {
      elapsedStartSec = Math.max(0, (Date.now() - startedMs) / 1000);
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  });
</script>

<section
  class="chamber-wrap"
  aria-label="Flusso del modello"
  data-backend={backend}
  data-scene={layout?.scene}
  style:--flow-vram={palette.vram}
  style:--flow-ram={palette.ram}
  style:--flow-ssd={palette.ssd}
>
  <div class="chamber-viewport" bind:this={containerEl}>
    <canvas
      bind:this={canvasEl}
      class="chamber-canvas"
      data-testid="chamber-webgl-canvas"
      aria-hidden="true"
    ></canvas>

    {#if lanes.length > 0}
      <ul class="lanes" aria-label={lanes.some((l) => l.id !== 'model') ? 'Dove sta il modello' : 'Modello in memoria'}>
        {#each lanes as lane (lane.id)}
          <li
            class={['lane', lane.id === 'model' && 'whole']}
            data-testid="flow-lane-{lane.id}"
            style:transform="translate({EDGE_X}px, {lane.y}px)"
            style:max-width={lane.id === 'model' ? `${Math.max(0, (layout?.engine.x ?? 0) - EDGE_X - 24)}px` : undefined}
            style:opacity={lane.alpha}
          >
            <div>
              {#if lane.id === 'model'}
                <span class="whole-name" title={modelName}>{modelName ?? 'Modello'}</span>
                {#if modelSizeBytes !== null && modelSizeBytes > 0}
                  <strong title="Dimensione su disco">{fmtGb(modelSizeBytes)}</strong>
                {/if}
              {:else}
                <span class="lane-name" style:--c="var(--flow-{lane.id})">{TIER_NAMES[lane.id]}</span>
                <strong>{fmtGb(lane.bytes)}</strong>
                <span class="lane-share">{fmtPct(lane.share)}</span>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}

    {#if layout && layout.discard.alpha > 0.01 && discarded !== null}
      <div
        class="discard"
        data-testid="flow-discard"
        style:transform="translate({layout.discard.x}px, {layout.discard.y}px)"
        style:opacity={layout.discard.alpha}
      >
        <div>Bozza scartata <strong>{fmtPct(discarded)}</strong></div>
      </div>
    {/if}

    {#if layout && layout.stream.alpha > 0.01}
      <div class="axis" aria-hidden="true" style:left="{layout.stream.x0}px" style:opacity={reading ? 0 : layout.stream.alpha}>
        <span>adesso</span>
        <span>{ago(layout.stream.windowSec)}</span>
      </div>
    {/if}

    {#if layout && summary}
      <div
        class="scrub-area"
        data-testid="speed-history-chart"
        role="img"
        aria-label="Velocità di generazione negli ultimi {Math.round(summary.seconds)} secondi: da {fmtDec(
          summary.min,
        )} a {fmtDec(summary.max)} tok/s, media {fmtDec(summary.mean)} tok/s"
        style:left="{layout.stream.x0}px"
        style:width="{Math.max(0, width - layout.stream.x0)}px"
        style:top="{topInset}px"
        onpointermove={handlePointer}
        onpointerdown={handlePointer}
        onpointerleave={() => (pointer = null)}
      >
        {#if reading && pointer !== null}
          <i class="scrub-line" style:left="{pointer * 100}%"></i>
          <!-- la scheda scorre da un bordo all'altro restando sempre dentro il riquadro -->
          <div
            class="scrub-tip"
            data-testid="speed-chart-tooltip"
            style:left="{pointer * 100}%"
            style:transform="translateX({-pointer * 100}%)"
          >
            <strong>{fmtDec(reading.tps)} tok/s</strong>
            <span>{readingDelta}</span>
            <span>{ago(reading.secondsAgo)}</span>
          </div>
        {/if}
      </div>
    {/if}

    {#if showElapsed && runState.state === 'starting'}
      <span class="start-elapsed" title="Tempo trascorso dall’avvio">Avvio da {fmtDec(elapsedStartSec)} s</span>
    {/if}

    {#if contextLost}
      <div class="context-lost-banner" role="status">
        Contesto grafico temporaneamente sospeso — ripristino automatico in corso.
      </div>
    {/if}

    {#if showFailure && runState.state === 'failed'}
      <div
        class={['failure', failureCovers && 'covering']}
        role="alert"
        style:left="{failureCovers ? 0 : lanes.length > 0 ? (layout?.engine.x ?? 0) + 32 : 56}px"
      >
        <strong class="failure-title">Avvio interrotto</strong>
        <p>{runState.message}</p>
        {#if runState.logTail.length > 0}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <pre class="mono" tabindex="0" aria-label="Log dell’avvio">{runState.logTail.join('\n')}</pre>
        {/if}
        <div class="failure-actions">
          {#if onRetryModel}
            <button type="button" onclick={onRetryModel}>Riprova avvio</button>
          {/if}
          {#if runState.exitCode !== null}
            <span>Codice uscita {runState.exitCode}</span>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</section>

<style>
  .chamber-wrap {
    flex: 1 1 auto;
    min-height: 280px;
    display: flex;
    position: relative;
  }

  .chamber-viewport {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    font-size: 12.5px;
    line-height: 1.4;
    color: var(--ink-secondary);
    font-variant-numeric: tabular-nums;
  }

  .chamber-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }

  .lanes {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .lane,
  .discard {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    white-space: nowrap;
  }

  .lane > div,
  .discard > div {
    transform: translateY(-50%);
  }

  .lane-name {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  /* nastro unico: una riga sola appoggiata sopra il nastro */
  .lane.whole > div {
    display: flex;
    align-items: baseline;
    gap: 10px;
    transform: translateY(calc(-100% - 9px));
  }

  .whole-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: auto;
  }

  .lane-name::before {
    content: '';
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--c);
  }

  .lane strong {
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--ink-primary);
  }

  .lane-share {
    margin-left: 4px;
  }

  .discard strong {
    font-weight: 600;
    color: var(--ink-primary);
  }

  .axis {
    position: absolute;
    right: 28px;
    bottom: 8px;
    display: flex;
    justify-content: space-between;
    pointer-events: none;
  }

  .scrub-area {
    position: absolute;
    bottom: 0;
    touch-action: pan-y;
  }

  .scrub-line {
    position: absolute;
    top: 16px;
    bottom: 40px;
    width: 1px;
    margin-left: -0.5px;
    background: var(--ink-muted);
    pointer-events: none;
  }

  .scrub-tip {
    position: absolute;
    bottom: 6px;
    display: flex;
    align-items: baseline;
    gap: 9px;
    padding: 5px 11px;
    border-radius: 10px;
    background: var(--bg-elevated);
    box-shadow:
      0 0 0 1px var(--border-hairline),
      0 6px 20px rgba(0, 0, 0, 0.22);
    white-space: nowrap;
    pointer-events: none;
  }

  .scrub-tip strong {
    font-weight: 600;
    color: var(--ink-primary);
  }

  .start-elapsed {
    position: absolute;
    right: 28px;
    bottom: 8px;
  }

  .context-lost-banner {
    position: absolute;
    top: 16px;
    left: 28px;
    padding: 6px 12px;
    border-radius: 10px;
    background: var(--accent-warn-soft);
    color: var(--accent-warn-ink);
  }

  .failure {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 28px;
    max-width: 640px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 8px;
  }

  .failure.covering {
    left: 0;
    right: 0;
    max-width: none;
    padding: 0 28px;
    background: var(--bg-surface);
  }

  .failure-title {
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.2;
    color: var(--ink-primary);
  }

  .failure p {
    margin: 0;
    font-size: 13.5px;
  }

  .failure pre {
    margin: 4px 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--bg-surface-2);
    color: var(--ink-secondary);
    font-size: 11.5px;
    line-height: 1.5;
    min-height: 44px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .failure-actions {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .failure-actions button {
    height: 32px;
    padding: 0 15px;
    border: 0;
    border-radius: 16px;
    background: var(--btn-primary-bg, var(--ink-primary));
    color: var(--btn-primary-ink);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .failure-actions button:focus-visible,
  .failure pre:focus-visible {
    outline: 2px solid var(--ink-primary);
    outline-offset: 2px;
  }
</style>
