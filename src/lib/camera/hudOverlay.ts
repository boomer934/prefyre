import type { RunState, TelemetryTick } from '../contract';
import type { ResolvedTheme } from '../themes';
import type { CameraSnapshot } from './engine';

function fmtGb(bytes: number | null): string {
  if (bytes === null) return 'Non disponibile da questo motore';
  return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

function fmtSpeedBytes(bytesPerSec: number | null): string {
  if (bytesPerSec === null) return 'Non disponibile';
  const mb = bytesPerSec / 1024 ** 2;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2).replace('.', ',')} GB/s`;
  return `${Math.round(mb)} MB/s`;
}

/** Disegna una targhetta leggibile con fondo opaco morbido così nessuna curva attraversa il testo (Fix 6a). */
function drawLabelPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  bgColor: string,
  borderColor: string,
  align: CanvasTextAlign = 'left',
): void {
  const metrics = ctx.measureText(text);
  const padX = 7;
  const h = 20;
  const w = Math.ceil(metrics.width) + padX * 2;
  const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  const top = y - h / 2;

  ctx.save();
  ctx.fillStyle = bgColor;
  ctx.globalAlpha = 0.88;
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, 4);
  ctx.fill();

  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + padX, y + 0.5);
  ctx.restore();
}

/**
 * Disegna le annotazioni tecniche nitide sul livello 2D sovrapposto alla Camera WebGL2.
 * Viene chiamato SOLO su tick (2 Hz), resize o cambio tema: zero costo per frame a 180 Hz!
 */
export function drawChamberHud(
  canvas: HTMLCanvasElement,
  theme: ResolvedTheme,
  snapshot: CameraSnapshot,
  runState: RunState,
  tick: TelemetryTick | null,
  reducedMotion: boolean,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
  const wCss = canvas.clientWidth || 600;
  const hCss = canvas.clientHeight || 300;
  const w = Math.max(1, Math.round(wCss * dpr));
  const h = Math.max(1, Math.round(hCss * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, wCss, hCss);

  const compact = wCss < 640 || hCss < 260;
  const padX = compact ? 14 : 20;
  const padTop = compact ? 16 : 20;
  const monoFont = (size: number, weight = 500) =>
    `${weight} ${size}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
  const uiFont = (size: number, weight = 600) =>
    `${weight} ${size}px "Mona Sans", "Segoe UI", system-ui, sans-serif`;

  // 1. Etichetta in alto a sinistra (Blocker 3 + Fix #2 terminologia Prefill)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = uiFont(compact ? 11.5 : 12.5, 600);
  ctx.fillStyle = theme.inkSecondary;

  if (snapshot.regime === 'decode') {
    if (tick?.experts) {
      const hitStr =
        tick.experts.hitRate !== null
          ? `${(tick.experts.hitRate * 100).toFixed(1).replace('.', ',')}%`
          : 'Non disponibile da questo motore';
      ctx.fillText(`Esperti MoE · Hit ${hitStr}`, padX, padTop);
    } else {
      ctx.fillText('Esperti MoE: non disponibile da questo motore', padX, padTop);
    }
  } else if (snapshot.regime === 'prefill') {
    const used = tick?.inference?.contextUsed?.toLocaleString('it-IT') ?? '—';
    ctx.fillText(`Lettura del prompt · ${used} token letti`, padX, padTop);
  } else if (snapshot.regime === 'starting') {
    ctx.fillText(`Caricamento · ${snapshot.startingPhase || 'inizializzazione'}`, padX, padTop);
  } else if (snapshot.regime === 'stopping') {
    ctx.fillText('Arresto del modello in corso · rilascio VRAM', padX, padTop);
  } else if (snapshot.regime === 'ready-idle') {
    ctx.fillText('Modello pronto in attesa di richieste', padX, padTop);
  } else if (snapshot.regime === 'ready-no-telemetry') {
    ctx.fillText('Motore attivo · telemetria di inferenza non esposta', padX, padTop);
  } else if (snapshot.regime === 'failed') {
    ctx.fillStyle = theme.accentErrInk;
    ctx.fillText('Motore arrestato per errore', padX, padTop);
  } else {
    ctx.fillText('Nessun motore in esecuzione · camera ferma', padX, padTop);
  }

  // 2. Stato in alto a destra
  ctx.textAlign = 'right';
  ctx.font = monoFont(compact ? 11 : 12, 600);
  if (snapshot.regime === 'decode') {
    ctx.fillStyle = theme.accentDecode;
    const tps =
      tick?.inference?.decodeTps !== null && tick?.inference?.decodeTps !== undefined
        ? `${tick.inference.decodeTps.toFixed(1).replace('.', ',')} tok/s`
        : 'Non disponibile da questo motore';
    ctx.fillText(`DECODE · ${tps}`, wCss - padX, padTop);
  } else if (snapshot.regime === 'prefill') {
    ctx.fillStyle = theme.accentPrefill;
    const pct =
      tick?.inference?.prefillProgress !== null && tick?.inference?.prefillProgress !== undefined
        ? `${Math.round(tick.inference.prefillProgress * 100)}%`
        : 'In corso';
    const ptps =
      tick?.inference?.prefillTps !== null && tick?.inference?.prefillTps !== undefined
        ? `${Math.round(tick.inference.prefillTps).toLocaleString('it-IT')} tok/s`
        : 'Non disponibile';
    ctx.fillText(`LETTURA PROMPT · ${pct} · ${ptps}`, wCss - padX, padTop);
  } else if (snapshot.regime === 'starting') {
    ctx.fillStyle = theme.accentDecode;
    const progTxt =
      snapshot.startingProgress !== null
        ? `${Math.round(snapshot.startingProgress * 100)}%`
        : 'Avanzamento non esposto';
    ctx.fillText(`AVVIO · ${progTxt}`, wCss - padX, padTop);
  } else if (snapshot.regime === 'stopping') {
    ctx.fillStyle = theme.accentWarnInk;
    ctx.fillText('ARRESTO IN CORSO', wCss - padX, padTop);
  } else if (snapshot.regime === 'ready-idle') {
    ctx.fillStyle = theme.accentOk;
    ctx.fillText('PRONTO IN ATTESA', wCss - padX, padTop);
  } else if (snapshot.regime === 'ready-no-telemetry') {
    ctx.fillStyle = theme.inkSecondary;
    ctx.fillText('ATTIVITÀ NON DISPONIBILE', wCss - padX, padTop);
  } else if (snapshot.regime === 'failed') {
    ctx.fillStyle = theme.accentErrInk;
    const code =
      runState.state === 'failed' && runState.exitCode !== null
        ? `codice ${runState.exitCode}`
        : 'errore';
    ctx.fillText(`ERRORE · ${code}`, wCss - padX, padTop);
  } else {
    ctx.fillStyle = theme.inkMuted;
    ctx.fillText('FERMO · 0% GPU', wCss - padX, padTop);
  }

  // 3. Annotazioni interne per regime
  if (snapshot.regime === 'decode') {
    // Fix 6a: etichette condotti in targhette opache posizionate SOPRA le curve (0.17 / 0.41 / 0.65),
    // così nessuna curva né il grafico inferiore attraversano mai "SSD 10,7 GB"!
    if (tick?.experts) {
      ctx.font = monoFont(compact ? 10 : 11.5, 600);
      const offsetY = compact ? 15 : 18;

      drawLabelPill(
        ctx,
        `VRAM ${fmtGb(tick.experts.vramBytes)}`,
        padX,
        Math.max(40, hCss * 0.17 - offsetY),
        theme.accentDecode,
        theme.chamberHex,
        theme.accentDecode,
      );

      drawLabelPill(
        ctx,
        `RAM ${fmtGb(tick.experts.ramBytes)}`,
        padX,
        hCss * 0.41 - offsetY,
        theme.accentPrefill,
        theme.chamberHex,
        theme.accentPrefill,
      );

      drawLabelPill(
        ctx,
        `SSD ${fmtGb(tick.experts.diskBytes)}`,
        padX,
        hCss * 0.65 - offsetY,
        theme.inkSecondary,
        theme.chamberHex,
        theme.inkSecondary,
      );
    }

    // Etichetta gate MTP al centro
    const gx = snapshot.gateX * wCss;
    const gy = snapshot.gateY * hCss;
    ctx.font = monoFont(compact ? 10 : 11.5, 600);
    if (tick?.inference?.draftAcceptance !== null && tick?.inference?.draftAcceptance !== undefined) {
      const pct = Math.round(tick.inference.draftAcceptance * 100);
      drawLabelPill(
        ctx,
        `MTP ${pct}%`,
        gx,
        Math.max(42, gy - (compact ? 42 : 76)),
        theme.inkPrimary,
        theme.chamberHex,
        theme.inkSecondary,
        'center',
      );
    } else {
      drawLabelPill(
        ctx,
        'Bozza MTP: non disponibile da questo motore',
        gx,
        Math.max(42, gy - (compact ? 38 : 68)),
        theme.inkMuted,
        theme.chamberHex,
        theme.inkMuted,
        'center',
      );
    }
  } else if (snapshot.regime === 'prefill') {
    const targetP = tick?.inference?.prefillProgress ?? snapshot.smoothPrefillProgress;
    const fx = (0.2 + Math.max(0, Math.min(1, targetP)) * 0.6) * wCss;
    const fy = snapshot.gateY * hCss;
    const roomRight = wCss - fx > 240;
    ctx.textAlign = roomRight ? 'left' : 'right';
    const labelX = roomRight ? fx + 24 : fx - 24;
    const labelY = roomRight ? fy : Math.max(58, fy - 90);
    ctx.font = monoFont(compact ? 11 : 13, 600);
    ctx.fillStyle = theme.inkPrimary;
    const pct =
      tick?.inference?.prefillProgress !== null && tick?.inference?.prefillProgress !== undefined
        ? `${Math.round(tick.inference.prefillProgress * 100)}%`
        : 'In corso';
    ctx.fillText(`LETTURA DEL PROMPT · ${pct}`, labelX, labelY - 9);
    ctx.font = monoFont(compact ? 10 : 11.5, 400);
    ctx.fillStyle = theme.inkSecondary;
    const used = tick?.inference?.contextUsed?.toLocaleString('it-IT') ?? '—';
    ctx.fillText(`${used} token letti`, labelX, labelY + 10);
  } else if (snapshot.regime === 'starting') {
    ctx.font = monoFont(compact ? 10 : 11.5, 600);
    const offsetY = compact ? 15 : 18;

    const vramUsed = tick?.gpu?.vramUsedBytes ?? null;
    const vramTot = tick?.gpu?.vramTotalBytes ?? null;
    drawLabelPill(
      ctx,
      vramUsed !== null && vramTot !== null
        ? `VRAM GPU · ${fmtGb(vramUsed)} / ${fmtGb(vramTot)}`
        : 'VRAM GPU · Non disponibile',
      padX,
      Math.max(40, hCss * 0.18 - offsetY),
      theme.accentDecode,
      theme.chamberHex,
      theme.accentDecode,
    );

    drawLabelPill(
      ctx,
      tick
        ? `RAM Sistema · ${fmtGb(tick.system.ramUsedBytes)} / ${fmtGb(tick.system.ramTotalBytes)}`
        : 'RAM Sistema · Non disponibile',
      padX,
      hCss * 0.45 - offsetY,
      theme.accentPrefill,
      theme.chamberHex,
      theme.accentPrefill,
    );

    drawLabelPill(
      ctx,
      `Lettura SSD · ${fmtSpeedBytes(tick?.system.diskReadBytesPerSec ?? null)}`,
      padX,
      hCss * 0.72 - offsetY,
      theme.inkSecondary,
      theme.chamberHex,
      theme.inkSecondary,
    );

    const cx = snapshot.gateX * wCss;
    const cy = 0.45 * hCss;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy + 4, compact ? 34 : 46, 0, Math.PI * 2);
    ctx.fillStyle = theme.chamberHex;
    ctx.globalAlpha = 0.86;
    ctx.fill();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.font = monoFont(compact ? 13 : 17, 600);
    ctx.fillStyle = theme.inkPrimary;
    if (snapshot.startingProgress !== null) {
      ctx.fillText(`${Math.round(snapshot.startingProgress * 100)}%`, cx, cy - 3);
      ctx.font = uiFont(compact ? 10 : 11, 500);
      ctx.fillStyle = theme.inkSecondary;
      ctx.fillText('dal motore', cx, cy + 16);
    } else {
      ctx.fillText('In corso', cx, cy - 3);
      ctx.font = uiFont(compact ? 10 : 11, 500);
      ctx.fillStyle = theme.inkSecondary;
      ctx.fillText('attesa /health', cx, cy + 16);
    }
  } else if (snapshot.regime === 'ready-idle') {
    ctx.textAlign = 'center';
    ctx.font = uiFont(compact ? 12 : 13.5, 600);
    ctx.fillStyle = theme.inkSecondary;
    ctx.fillText(
      'Modello pronto in memoria · invia una richiesta da Chat rapida o da un harness',
      wCss * 0.5,
      hCss * 0.41 + (compact ? 42 : 58),
    );
  } else if (snapshot.regime === 'ready-no-telemetry') {
    ctx.textAlign = 'center';
    ctx.font = uiFont(compact ? 12 : 13.5, 600);
    ctx.fillStyle = theme.inkSecondary;
    ctx.fillText(
      'Motore attivo · questo motore non espone metriche live di flusso',
      wCss * 0.5,
      hCss * 0.41 + (compact ? 42 : 58),
    );
  } else if (snapshot.regime === 'stopping') {
    ctx.textAlign = 'center';
    ctx.font = uiFont(compact ? 12 : 13.5, 600);
    ctx.fillStyle = theme.accentWarnInk;
    ctx.fillText(
      'Arresto ordinato in corso · attesa liberazione VRAM',
      wCss * 0.5,
      hCss * 0.41 + (compact ? 42 : 58),
    );
  } else if (snapshot.regime === 'idle') {
    ctx.textAlign = 'center';
    ctx.font = uiFont(compact ? 12 : 13.5, 600);
    ctx.fillStyle = theme.inkSecondary;
    ctx.fillText(
      'Avvia un modello dalla libreria per attivare il flusso',
      wCss * 0.5,
      hCss * 0.41 + (compact ? 42 : 58),
    );
  }

  if (reducedMotion) {
    ctx.textAlign = 'left';
    ctx.font = monoFont(10, 500);
    ctx.fillStyle = theme.inkMuted;
    ctx.fillText('Movimento ridotto attivo', padX, hCss - 10);
  }

  ctx.restore();
}
