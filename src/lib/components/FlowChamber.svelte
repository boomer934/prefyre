<script lang="ts">
  import { onMount } from 'svelte';
  import type { RunState, TelemetryTick } from '../contract';
  import type { ResolvedTheme } from '../themes';
  import { CameraSimulation } from '../camera/engine';
  import { createCameraRenderer, type CameraRenderer } from '../camera/webglRenderer';
  import { drawChamberHud } from '../camera/hudOverlay';
  import {
    buildAdaptiveSpeedSeries,
    findNearestSpeedPoint,
    type SpeedPoint,
  } from '../utils/speedChart';
  import { fmtDec, fmtTimeShort } from '../format';

  interface Props {
    theme: ResolvedTheme;
    runState: RunState;
    tick: TelemetryTick | null;
    history: TelemetryTick[];
    reducedMotion: boolean;
    hidden: boolean;
    onRetryModel?: () => void;
  }

  let {
    theme,
    runState,
    tick,
    history,
    reducedMotion,
    hidden,
    onRetryModel,
  }: Props = $props();

  let containerEl: HTMLDivElement | undefined = $state();
  let glCanvasEl: HTMLCanvasElement | undefined = $state();
  let hudCanvasEl: HTMLCanvasElement | undefined = $state();
  let rendererBackend = $state<'webgl2' | 'canvas2d'>('webgl2');
  let contextLost = $state(false);

  const sim = new CameraSimulation();
  let renderer: CameraRenderer | null = null;
  let rafId: number | null = null;
  let lastFrameTs = 0;

  let elapsedStartSec = $state(0);

  // Grafico velocità adattivo interattivo in basso (Fix #7)
  let chartWrapEl: HTMLDivElement | undefined = $state();
  let hoveredPoint = $state<SpeedPoint | null>(null);
  let hoverXPct = $state(0);

  const speedSeries = $derived(
    runState.state === 'starting' || runState.state === 'failed'
      ? null
      : buildAdaptiveSpeedSeries(history, 64),
  );

  const chartSvgPoints = $derived.by(() => {
    if (!speedSeries || speedSeries.points.length === 0) return { line: '', area: '', avgY: 50 };
    const pts = speedSeries.points.map((p) => {
      const x = p.xNorm * 1000;
      const y = 8 + (1 - p.yNorm) * 84;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const firstX = (speedSeries.points[0].xNorm * 1000).toFixed(1);
    const lastX = (speedSeries.points[speedSeries.points.length - 1].xNorm * 1000).toFixed(1);
    const avgY = 8 + (1 - speedSeries.avgYNorm) * 84;
    return {
      line: pts.join(' '),
      area: `${firstX},98 ${pts.join(' ')} ${lastX},98`,
      avgY,
    };
  });

  function handleChartPointerMove(ev: PointerEvent): void {
    if (!chartWrapEl || !speedSeries) return;
    const rect = chartWrapEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const xNorm = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    hoveredPoint = findNearestSpeedPoint(speedSeries, xNorm);
    hoverXPct = (hoveredPoint?.xNorm ?? xNorm) * 100;
  }

  function handleChartPointerLeave(): void {
    hoveredPoint = null;
  }

  function stopLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTs = 0;
  }

  function renderOneFrame(dtSec: number, isReduced: boolean): void {
    if (!renderer || contextLost) return;
    const snap = sim.step(dtSec, isReduced);
    renderer.render(snap, sim.instanceBuffer, sim.historyCurve);
  }

  function redrawHud(): void {
    if (!hudCanvasEl) return;
    drawChamberHud(hudCanvasEl, theme, sim.getSnapshot(), runState, tick, reducedMotion);
  }

  function ensureLoop(): void {
    const active = !contextLost && sim.shouldAnimate(reducedMotion, hidden);
    if (!active) {
      stopLoop();
      if (hidden || contextLost) return;
      renderOneFrame(0, true);
      redrawHud();
      return;
    }
    if (rafId !== null) return;
    lastFrameTs = performance.now();
    const minFrameMs = 9.5;
    const frame = (now: number) => {
      if (contextLost || !sim.shouldAnimate(reducedMotion, hidden)) {
        stopLoop();
        if (!hidden && !contextLost) {
          renderOneFrame(0, true);
          redrawHud();
        }
        return;
      }
      const elapsedMs = now - lastFrameTs;
      if (elapsedMs >= minFrameMs) {
        const dt = Math.min(0.064, Math.max(0.001, elapsedMs / 1000));
        lastFrameTs = now;
        renderOneFrame(dt, false);
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
  }

  function handleResize(): void {
    if (!containerEl || !renderer) return;
    const rect = containerEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1);
    renderOneFrame(0, reducedMotion);
    redrawHud();
  }

  onMount(() => {
    if (!glCanvasEl || !containerEl) return;
    renderer = createCameraRenderer(glCanvasEl, {
      onContextStateChange(lost) {
        contextLost = lost;
        if (lost) {
          stopLoop();
        } else {
          handleResize();
          ensureLoop();
        }
      },
      replaceCanvasForFallback() {
        const fresh = document.createElement('canvas');
        fresh.className = glCanvasEl!.className;
        fresh.setAttribute('data-testid', 'chamber-webgl-canvas');
        glCanvasEl!.parentElement?.replaceChild(fresh, glCanvasEl!);
        glCanvasEl = fresh;
        return fresh;
      },
    });
    rendererBackend = renderer.backend;
    renderer.setTheme(theme);
    sim.ingest(runState, tick, history);
    handleResize();
    ensureLoop();

    const ro = new ResizeObserver(() => handleResize());
    ro.observe(containerEl);

    return () => {
      stopLoop();
      ro.disconnect();
      renderer?.dispose();
      renderer = null;
    };
  });

  $effect(() => {
    const curTheme = theme;
    const curState = runState;
    const curTick = tick;
    const curHist = history;
    const curReduced = reducedMotion;
    const curHidden = hidden;

    if (renderer) {
      renderer.setTheme(curTheme);
    }
    sim.ingest(curState, curTick, curHist);
    if (!curHidden) {
      redrawHud();
    }
    void curReduced;
    ensureLoop();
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

<section class="chamber-wrap" aria-label="Camera di flusso dei token" data-backend={rendererBackend}>
  <div class="chamber-viewport" bind:this={containerEl}>
    <canvas
      bind:this={glCanvasEl}
      class="chamber-canvas"
      data-testid="chamber-webgl-canvas"
    ></canvas>
    <canvas
      bind:this={hudCanvasEl}
      class="chamber-hud"
      aria-hidden="true"
    ></canvas>

    {#if contextLost}
      <div class="context-lost-banner" role="status">
        Contesto grafico temporaneamente sospeso — ripristino automatico in corso.
      </div>
    {/if}

    <!-- Fix #7: Grafico linea velocità in basso con scala verticale adattata e tooltip esatto -->
    {#if speedSeries && speedSeries.points.length >= 2}
      <div
        class="speed-chart-band"
        bind:this={chartWrapEl}
        data-testid="speed-history-chart"
        onpointermove={handleChartPointerMove}
        onpointerleave={handleChartPointerLeave}
        role="img"
        aria-label="Andamento velocità decode da {speedSeries.minScale} a {speedSeries.maxScale} tok/s, media {fmtDec(speedSeries.avgTps)} tok/s"
      >
        <svg class="speed-svg" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="prefyreSpeedFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--accent-decode)" stop-opacity="0.28" />
              <stop offset="100%" stop-color="var(--accent-decode)" stop-opacity="0.02" />
            </linearGradient>
          </defs>
          <polygon points={chartSvgPoints.area} fill="url(#prefyreSpeedFill)" />
          <line
            x1="0"
            y1={chartSvgPoints.avgY}
            x2="1000"
            y2={chartSvgPoints.avgY}
            stroke="var(--ink-muted)"
            stroke-opacity="0.55"
            stroke-dasharray="5 5"
            stroke-width="1.2"
          />
          <polyline
            points={chartSvgPoints.line}
            fill="none"
            stroke="var(--accent-decode)"
            stroke-width="2.2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          {#if hoveredPoint}
            <line
              x1={hoveredPoint.xNorm * 1000}
              y1="0"
              x2={hoveredPoint.xNorm * 1000}
              y2="100"
              stroke="var(--ink-primary)"
              stroke-opacity="0.45"
              stroke-width="1.2"
            />
            <circle
              cx={hoveredPoint.xNorm * 1000}
              cy={8 + (1 - hoveredPoint.yNorm) * 84}
              r="5"
              fill="var(--accent-decode)"
              stroke="var(--bg-chamber)"
              stroke-width="2"
            />
          {/if}
        </svg>

        <div class="speed-axis mono" aria-hidden="true">
          <span>{speedSeries.maxScale} tok/s</span>
          <span>{speedSeries.minScale} tok/s</span>
        </div>
        <span class="speed-avg mono" aria-hidden="true">Media {fmtDec(speedSeries.avgTps)}</span>

        {#if hoveredPoint}
          <div
            class="speed-tooltip mono"
            data-testid="speed-chart-tooltip"
            style:left="{Math.max(10, Math.min(82, hoverXPct))}%"
          >
            <strong>{fmtDec(hoveredPoint.tps)} tok/s</strong>
            <span>{fmtTimeShort(hoveredPoint.at)}</span>
          </div>
        {/if}
      </div>
    {/if}

    {#if runState.state === 'failed'}
      <div class="chamber-failed-overlay" role="alert">
        <div class="failed-header">
          <strong class="failed-title">Avvio interrotto</strong>
          {#if runState.exitCode !== null}
            <span class="failed-code mono">Codice uscita {runState.exitCode}</span>
          {/if}
        </div>
        <p class="failed-msg">{runState.message}</p>
        {#if runState.logTail.length > 0}
          <pre class="failed-log mono">{runState.logTail.join('\n')}</pre>
        {/if}
        {#if onRetryModel}
          <div class="failed-actions">
            <button type="button" class="btn-secondary" onclick={onRetryModel}>
              Riprova avvio
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>

  <!-- Fix #3 (via gergo interno WebGL2·2Hz·pausa) + Fix #4 (niente terzo "Annulla caricamento") -->
  <footer class="chamber-foot">
    <div class="chamber-legend">
      <span class="legend-item">
        <span class="legend-dot decode"></span>
        <span>Decode / VRAM</span>
      </span>
      <span class="legend-item">
        <span class="legend-dot prefill"></span>
        <span>Prefill / RAM</span>
      </span>
      <span class="legend-item">
        <span class="legend-dot ssd"></span>
        <span>SSD</span>
      </span>
      <span class="legend-item">
        <span class="legend-ring"></span>
        <span>Bozza scartata</span>
      </span>
    </div>

    <div class="chamber-foot-right">
      {#if runState.state === 'starting'}
        <span class="start-elapsed mono" title="Tempo trascorso dall’avvio">
          Avvio da {elapsedStartSec.toFixed(1).replace('.', ',')} s
        </span>
      {:else if speedSeries}
        <span class="chart-hint">Passa il mouse sul grafico per i valori esatti</span>
      {/if}
    </div>
  </footer>
</section>

<style>
  .chamber-wrap {
    flex: 1 1 auto;
    min-height: 410px;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-chamber);
    overflow: hidden;
    position: relative;
  }

  .chamber-viewport {
    position: relative;
    flex: 1 1 auto;
    min-height: 360px;
    width: 100%;
    overflow: hidden;
  }

  .chamber-canvas,
  .chamber-hud {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }

  .chamber-hud {
    pointer-events: none;
  }

  .context-lost-banner {
    position: absolute;
    top: 44px;
    left: 20px;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    background: var(--accent-warn-soft);
    border: 1px solid var(--accent-warn);
    color: var(--accent-warn-ink);
    font-size: 12px;
  }

  /* Fix #7: Fascia inferiore pulita per il grafico velocità con scala adattata e tooltip */
  .speed-chart-band {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 24%;
    min-height: 62px;
    max-height: 118px;
    border-top: 1px solid var(--border-hairline);
    background: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.22) 100%);
    cursor: crosshair;
    z-index: 4;
  }

  .speed-svg {
    width: 100%;
    height: 100%;
    display: block;
  }

  .speed-axis {
    position: absolute;
    top: 4px;
    bottom: 4px;
    right: 10px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: flex-end;
    font-size: 10.5px;
    color: var(--ink-secondary);
    pointer-events: none;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  }

  .speed-axis span,
  .speed-avg {
    background: var(--bg-chamber);
    border-radius: 3px;
    padding: 0 5px;
  }

  /* a sinistra: non tocca i valori della scala nemmeno con il grafico basso */
  .speed-avg {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    font-size: 10.5px;
    color: var(--ink-secondary);
    pointer-events: none;
  }

  .speed-tooltip {
    position: absolute;
    top: 6px;
    transform: translateX(-50%);
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    color: var(--ink-primary);
    font-size: 11.5px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    pointer-events: none;
    white-space: nowrap;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
  }
  .speed-tooltip span {
    color: var(--ink-secondary);
    font-size: 10.5px;
  }

  .chamber-failed-overlay {
    position: absolute;
    left: 24px;
    right: 24px;
    bottom: 22px;
    padding: 14px 16px;
    border-radius: var(--radius-md);
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
    display: flex;
    flex-direction: column;
    gap: 8px;
    backdrop-filter: blur(8px);
    z-index: 6;
  }

  .failed-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .failed-title {
    font-size: 14px;
    font-weight: 700;
  }

  .failed-code {
    font-size: 11.5px;
    opacity: 0.9;
  }

  .failed-msg {
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
  }

  .failed-log {
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-chamber);
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    font-size: 11.5px;
    line-height: 1.5;
    max-height: 92px;
    overflow: auto;
  }

  .failed-actions {
    display: flex;
    justify-content: flex-end;
  }

  .chamber-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 16px;
    border-top: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    font-size: 11.5px;
    color: var(--ink-secondary);
    flex-shrink: 0;
  }

  .chamber-legend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 14px;
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }

  .legend-dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    display: inline-block;
  }

  .legend-dot.decode {
    background: var(--accent-decode);
  }
  .legend-dot.prefill {
    background: var(--accent-prefill);
  }
  .legend-dot.ssd {
    background: var(--ink-secondary);
  }

  .legend-ring {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid var(--ink-secondary);
    display: inline-block;
  }

  .chamber-foot-right {
    display: flex;
    align-items: center;
    gap: 12px;
    white-space: nowrap;
  }

  .chart-hint {
    font-size: 11px;
    color: var(--ink-muted);
  }

  .start-elapsed {
    font-size: 12px;
    color: var(--ink-primary);
    min-width: 10ch;
    text-align: right;
  }

  .btn-secondary {
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }

  /* Finestra media e bassa: le metriche sopra vanno su più righe, la camera cede spazio */
  @media (min-width: 1321px) and (max-width: 1500px) and (min-height: 761px) and (max-height: 960px) {
    .chamber-wrap {
      min-height: 368px;
    }
    .chamber-viewport {
      min-height: 318px;
    }
  }

  @media (max-width: 1320px), (max-height: 760px) {
    .chamber-wrap {
      flex: 0 0 auto;
      min-height: 236px;
      height: 252px;
    }

    .chamber-viewport {
      min-height: 196px;
    }

    .speed-chart-band {
      height: 26%;
      min-height: 48px;
    }

    .chamber-foot {
      padding: 6px 12px;
    }

    .chart-hint {
      display: none;
    }
  }
</style>
