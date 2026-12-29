<script lang="ts">
  import type { RunState, TelemetryTick } from '../contract';
  import type { ResolvedTheme } from '../themes';
  import { fmtDec } from '../format';

  interface Props {
    theme: ResolvedTheme;
    runState: RunState;
    tick: TelemetryTick | null;
    modelName: string | null;
    reducedMotion: boolean;
    hidden: boolean;
    onOpenMonitor: () => void;
  }

  let { theme, runState, tick, modelName, reducedMotion, hidden, onOpenMonitor }: Props = $props();

  let canvasEl: HTMLCanvasElement | undefined = $state();

  type Activity =
    | 'decode'
    | 'prefill'
    | 'starting'
    | 'ready-idle'
    | 'ready-no-telemetry'
    | 'stopping'
    | 'failed'
    | 'idle';

  const activity = $derived.by<Activity>(() => {
    if (runState.state === 'failed') return 'failed';
    if (runState.state === 'starting') return 'starting';
    if (runState.state === 'stopping') return 'stopping';
    if (runState.state === 'idle') return 'idle';
    const act = tick?.inference?.activity ?? null;
    // activity null (o inferenza assente) = il motore non dice cosa sta facendo: mai "Pronto"
    if (act === null) return 'ready-no-telemetry';
    if (act === 'decode') return 'decode';
    if (act === 'prefill') return 'prefill';
    return 'ready-idle';
  });

  // Con decodeTps null non c'è nulla da animare: nessun flusso di decode inventato
  const decodeKnown = $derived(
    tick?.inference?.decodeTps !== null && tick?.inference?.decodeTps !== undefined,
  );

  const isFlowing = $derived(
    !hidden &&
      !reducedMotion &&
      ((activity === 'decode' && decodeKnown) || activity === 'prefill' || activity === 'starting'),
  );

  const summaryText = $derived.by(() => {
    if (activity === 'decode') {
      return decodeKnown && tick?.inference?.decodeTps !== null && tick?.inference?.decodeTps !== undefined
        ? `${fmtDec(tick.inference.decodeTps)} tok/s`
        : 'Decode · non disp.';
    }
    if (activity === 'prefill') return 'Lettura prompt';
    if (activity === 'starting') return 'Caricamento';
    if (activity === 'stopping') return 'Arresto...';
    if (activity === 'ready-idle') return 'Pronto';
    if (activity === 'ready-no-telemetry') return 'Attività non disp.';
    if (activity === 'failed') return 'Errore';
    return 'Fermo';
  });

  function drawFrame(timeSec: number): void {
    const canvas = canvasEl;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, theme.from);
    grad.addColorStop(1, theme.to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const gateX = w * 0.34;
    const midY = h * 0.5;

    // Fenditura centrale
    ctx.strokeStyle =
      activity === 'failed'
        ? theme.accentErr
        : activity === 'prefill'
          ? theme.accentPrefill
          : theme.accentDecode;
    ctx.globalAlpha = activity === 'idle' ? 0.35 : 0.85;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(gateX, midY - h * 0.3);
    ctx.lineTo(gateX, midY + h * 0.3);
    ctx.stroke();

    if ((activity === 'decode' && decodeKnown) || activity === 'prefill' || activity === 'starting') {
      const col = activity === 'prefill' ? theme.accentPrefill : theme.accentDecode;
      const count = 12;
      for (let i = 0; i < count; i++) {
        const speed = 0.4 + (i % 4) * 0.16;
        const u = ((timeSec * speed + i * 0.17) % 1 + 1) % 1;
        const px = activity === 'prefill' ? u * gateX : gateX + 4 + u * (w - gateX);
        const spread = ((i % 5) - 2) * (h * 0.13) * (activity === 'prefill' ? 1 - u * 0.7 : 0.35 + u * 0.65);
        const py = midY + spread;
        ctx.globalAlpha = Math.min(1, u * 4) * Math.min(1, (1 - u) * 4) * 0.9;
        ctx.strokeStyle = col;
        ctx.lineWidth = i % 3 === 0 ? 2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(px - 8, py);
        ctx.lineTo(px, py);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  $effect(() => {
    void theme;
    void activity;
    void decodeKnown;
    if (!isFlowing) {
      drawFrame(0.6);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    let last = 0;
    const loop = (now: number) => {
      if (now - last >= 32) {
        last = now;
        drawFrame((now - t0) / 1000);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });
</script>

<button
  type="button"
  class="mini-flow-card"
  data-testid="sidebar-mini-flow"
  data-activity={activity}
  data-flowing={isFlowing}
  onclick={onOpenMonitor}
  title="Torna al Monitoraggio"
>
  <canvas bind:this={canvasEl} width="196" height="44" class="mini-flow-canvas" aria-hidden="true"></canvas>
  <div class="mini-flow-meta">
    <span class="mini-flow-model" title={modelName}>{modelName ?? (runState.state === 'ready' ? 'Motore esterno' : 'Nessun modello')}</span>
    <span class="mini-flow-val mono">{summaryText}</span>
  </div>
</button>

<style>
  .mini-flow-card {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    padding: 0;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    overflow: hidden;
    cursor: pointer;
    text-align: left;
    transition: border-color var(--dur-fast) var(--ease-spring);
  }
  .mini-flow-card:hover {
    border-color: var(--accent-decode);
  }
  .mini-flow-canvas {
    width: 100%;
    height: 44px;
    display: block;
    border-bottom: 1px solid var(--border-hairline);
  }
  .mini-flow-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-width: 0;
    gap: 6px;
    padding: 6px 8px;
    font-size: 11px;
  }
  .mini-flow-model {
    color: var(--ink-primary);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 1 1 auto;
  }
  .mini-flow-val {
    color: var(--accent-decode);
    font-weight: 600;
    flex-shrink: 0;
  }
</style>
