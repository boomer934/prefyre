import { expect, test, type Page } from '@playwright/test';
import { emitEvent, inference, installFakeCore, readyState, tick } from './helpers/fakeTauri';

/** Conta i fotogrammi WebGL disegnati, per provare che il ciclo si ferma davvero. */
async function countDraws(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __DRAWS__: number };
    w.__DRAWS__ = 0;
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (mask: number) {
      w.__DRAWS__++;
      clear.call(this, mask);
    };
  });
}
const drawsIn = (page: Page, ms: number): Promise<number> =>
  page.evaluate(async (t) => {
    const w = window as unknown as { __DRAWS__: number };
    const before = w.__DRAWS__;
    await new Promise((r) => setTimeout(r, t));
    return w.__DRAWS__ - before;
  }, ms);

for (const [width, height] of [
  [1440, 900],
  [1024, 680],
] as const) {
  test(`flusso: valore al passaggio del mouse ai due estremi, ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?scenario=decode-basalt');
    const area = page.getByTestId('speed-history-chart');
    await expect(area).toBeVisible();
    await expect(area).toHaveAttribute('aria-label', /Velocità di generazione negli ultimi \d+ secondi: da .* media/);
    const box = (await area.boundingBox())!;
    const wrap = (await page.locator('.chamber-wrap').boundingBox())!;
    const tip = page.getByTestId('speed-chart-tooltip');

    for (const [x, when] of [
      [box.x + 1, /adesso$/],
      [box.x + box.width - 1, /\d+ s fa$/],
    ] as const) {
      await page.mouse.move(x, box.y + box.height / 2);
      await expect(tip).toHaveText(when);
      await expect(tip).toContainText(/\d+,\d tok\/s/);
      await expect(tip).toContainText('dalla media');
      const t = (await tip.boundingBox())!;
      expect(t.x).toBeGreaterThanOrEqual(wrap.x);
      expect(t.x + t.width).toBeLessThanOrEqual(wrap.x + wrap.width + 0.5);
    }
    await page.mouse.move(2, 2);
    await expect(tip).toHaveCount(0);
  });
}

test('flusso: etichette solo per i dati presenti', async ({ page }) => {
  await page.goto('/?scenario=decode-basalt');
  for (const id of ['vram', 'ram', 'ssd']) {
    await expect(page.getByTestId(`flow-lane-${id}`)).toContainText(/\d+,\d GB\s*\d+%/);
  }
  await expect(page.getByTestId('flow-discard')).toContainText(/Bozza scartata\s*\d+%/);

  await page.goto('/?scenario=decode-llamacpp');
  await expect(page.getByTestId('speed-history-chart')).toBeVisible();
  await expect(page.locator('[data-testid^="flow-lane-"]')).toHaveCount(1);
  await expect(page.getByTestId('flow-lane-model')).toContainText(/\S+.*\d+,\d GB/);
  await expect(page.getByTestId('flow-discard')).toHaveCount(0);

  await page.goto('/?scenario=null-data');
  await expect(page.getByTestId('chamber-webgl-canvas')).toBeVisible();
  await expect(page.getByTestId('speed-history-chart')).toHaveCount(0);
});

test('flusso: dal caricamento alla generazione senza ricaricare la vista', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
  });
  await page.goto('/?scenario=loading-to-decode');
  const wrap = page.locator('.chamber-wrap');
  for (const scene of ['loading', 'prefill', 'decode']) {
    await expect(wrap).toHaveAttribute('data-scene', scene, { timeout: 15_000 });
  }
  await expect(page.getByTestId('speed-history-chart')).toBeVisible();
  expect(errors).toEqual([]);
});

test('flusso: errore di avvio con causa, log, codice e comando', async ({ page }) => {
  await page.goto('/?scenario=failed');
  const panel = page.getByTestId('monitor-failed-panel');
  await expect(panel).toContainText('RAM esaurita');
  await expect(panel).toContainText('codice di uscita 1');
  await expect(panel.locator('.log')).toContainText('ERRORE');
  // causa, log e comando una volta sola in tutta la pagina
  await expect(page.getByRole('button', { name: 'Riprova avvio' })).toHaveCount(1);
  await expect(panel.getByRole('button', { name: 'Riprova avvio' })).toBeVisible();
  await expect(page.locator('main .log')).toHaveCount(1);
});

test('flusso: fermo a riposo e a finestra nascosta', async ({ page }) => {
  await countDraws(page);
  await page.goto('/?scenario=decode-basalt');
  await expect(page.getByTestId('speed-history-chart')).toBeVisible();
  expect(await drawsIn(page, 500)).toBeGreaterThan(5);

  const setHidden = (hidden: boolean): Promise<void> =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  await page.waitForTimeout(100);
  expect(await drawsIn(page, 1200)).toBe(0);
  await setHidden(false);
  await expect.poll(() => drawsIn(page, 300)).toBeGreaterThan(3);

  await page.goto('/?scenario=ready-idle');
  await expect(page.locator('.chamber-wrap')).toHaveAttribute('data-scene', 'ready');
  await expect.poll(() => drawsIn(page, 1200), { timeout: 15_000 }).toBe(0);
});

test('flusso: con movimento ridotto cambia solo all’arrivo dei dati', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await countDraws(page);
  await page.goto('/?scenario=decode-basalt');
  await expect(page.getByTestId('speed-history-chart')).toBeVisible();
  // due campioni al secondo: niente a che vedere con un'animazione
  expect(await drawsIn(page, 2000)).toBeLessThanOrEqual(8);
});

for (const backend of ['webgl2', 'canvas2d'] as const) {
  test(`flusso senza quote: nastro con nome e dimensione, fermo se l’attività non è dichiarata (${backend})`, async ({ page }) => {
    await countDraws(page);
    if (backend === 'canvas2d') {
      await page.addInitScript(() => {
        const w = window as unknown as { __DRAWS__: number };
        const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, t: string, o?: unknown) => unknown;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, o?: unknown) {
          return t === 'webgl2' ? null : get.call(this, t, o);
        } as typeof HTMLCanvasElement.prototype.getContext;
        const clear = CanvasRenderingContext2D.prototype.clearRect;
        CanvasRenderingContext2D.prototype.clearRect = function (x, y, cw, ch) {
          w.__DRAWS__++;
          clear.call(this, x, y, cw, ch);
        };
      });
    }
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/');
    const wrap = page.locator('.chamber-wrap');
    await expect(wrap).toHaveAttribute('data-backend', backend);
    await expect(wrap).toHaveAttribute('data-scene', 'silent');
    await expect(page.locator('[data-testid^="flow-lane-"]')).toHaveCount(1);
    await expect(page.getByTestId('flow-lane-model')).toHaveText(/^\s*Alfa 4B\s*2,8 GB\s*$/);
    await expect.poll(() => drawsIn(page, 1000), { timeout: 15_000 }).toBe(0);

    // la generazione lo anima, il riposo lo ferma di nuovo
    await emitEvent(page, 'telemetry://tick', tick({ inference: inference({ activity: 'decode', decodeTps: 60 }) }));
    await expect(wrap).toHaveAttribute('data-scene', 'decode');
    expect(await drawsIn(page, 500)).toBeGreaterThan(5);
    await emitEvent(page, 'telemetry://tick', tick({ inference: inference({ activity: 'idle', decodeTps: null }) }));
    await expect.poll(() => drawsIn(page, 1000), { timeout: 15_000 }).toBe(0);
    await expect(page.getByTestId('flow-lane-model')).toBeVisible();
  });
}

test('flusso senza quote: se la dimensione manca resta solo il nome', async ({ page }) => {
  await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
  await page.addInitScript(() => {
    const t = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> } })
      .__TAURI_INTERNALS__;
    const invoke = t.invoke;
    t.invoke = async (cmd, args) => {
      const r = await invoke(cmd, args);
      return cmd === 'list_models' ? (r as object[]).map((m) => ({ ...m, sizeBytes: null })) : r;
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('flow-lane-model')).toHaveText(/^\s*Alfa 4B\s*$/);
});
