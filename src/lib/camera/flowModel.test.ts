import { describe, expect, it } from 'vitest';
import type { RunState, TelemetryTick } from '../contract';
import { FlowRibbonModel } from './flowModel';

const ready = { state: 'ready' } as RunState;
const at = (s: number, tps: number) =>
  ({
    at: `2026-12-29T15:00:0${s}Z`,
    experts: null,
    inference: { activity: 'decode', decodeTps: tps, draftAcceptance: null },
  }) as unknown as TelemetryTick;

describe('FlowRibbonModel.readAt', () => {
  it('restituisce sempre un campione ricevuto, mai un valore interpolato', () => {
    const model = new FlowRibbonModel();
    const history = [at(0, 10), at(1, 50)];
    model.ingest(ready, history[1], history);
    for (let k = 0; k <= 1; k += 0.05) expect([10, 50]).toContain(model.readAt(k)?.tps);
    expect(model.readAt(0.4)).toEqual({ secondsAgo: 0, tps: 50 });
    expect(model.readAt(0.6)).toEqual({ secondsAgo: 1, tps: 10 });
  });
});
