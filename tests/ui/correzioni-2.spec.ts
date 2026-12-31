import { expect, test } from '@playwright/test';
import { emitEvent, fakeCalls, inference, installFakeCore, readyState, tick } from './helpers/fakeTauri';

const request = (over: Record<string, unknown>) => ({
  id: '1-1', at: '2026-12-29T15:01:00Z', promptTokens: 100, outputTokens: 20, prefillTps: 812, decodeTps: 50,
  ttftMs: null, durationMs: 900, status: 'done', cachedTokens: null, draftAcceptance: null, finishReason: null,
  hitRate: null, path: null, derived: [], ...over,
});

const external = { pid: 4242, engine: 'llamacpp', port: 9199, command: 'llama-server.exe', startedAt: '2026-12-29T15:00:00Z' };

test('punti 1 e 2: le richieste di un avvio precedente non diventano "Ultima richiesta"', async ({ page }) => {
  await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
  await page.goto('/');
  await expect(page.getByTestId('prefill-waiting')).toHaveText('Arriva a fine richiesta');
  await emitEvent(page, 'request://update', request({ at: '2026-12-29T14:00:00Z' }));
  await expect(page.getByTestId('prefill-waiting')).toBeVisible();
  await expect(page.getByTestId('last-prefill')).toHaveCount(0);
  await emitEvent(page, 'request://update', request({ id: '1-2' }));
  await expect(page.getByTestId('last-prefill')).toContainText('812');
});

test('punto 3: nessun totale del prompt stimato dall\'avanzamento', async ({ page }) => {
  await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
  await page.goto('/');
  await expect(page.getByTestId('prefill-waiting')).toBeVisible();
  await emitEvent(page, 'telemetry://tick', tick({
    inference: inference({ activity: 'prefill', decodeTps: null, prefillProgress: 0.5, contextUsed: 4321 }),
  }));
  await expect(page.locator('main')).toContainText(/4\D?321/);
  await expect(page.locator('body')).not.toContainText(/8\D?642/);
});

test('punto 4: senza avanzamento dal motore la prova è indeterminata', async ({ page }) => {
  await installFakeCore(page, { deferred: ['run_bench'] });
  await page.goto('/?view=bench');
  await page.getByTestId('bench-model-select').selectOption('alfa');
  await page.getByTestId('run-bench-btn').click();
  const box = page.getByTestId('bench-progress-bar');
  await expect(box.getByTestId('bench-indeterminate')).toBeVisible();
  await expect(box.getByTestId('bench-progress-value')).toHaveText('In corso');
  await expect(box.locator('.bar')).toHaveCount(0);
  await expect(box).not.toContainText('%');
});

test('punti 6 e 7: barra del titolo attiva sopra un foglio, poi il fuoco torna a chi l\'ha aperto', async ({ page }) => {
  await installFakeCore(page, { responses: { list_external_engines: [external] } });
  await page.goto('/');
  const opener = page.getByRole('button', { name: /Motore esterno rilevato/ });
  await opener.click();
  await expect(page.locator('[aria-modal="true"]')).toBeVisible();
  const caption = page.locator('.caption');
  await caption.getByRole('button', { name: 'Riduci a icona' }).click();
  await caption.getByRole('button', { name: 'Ingrandisci' }).click();
  await caption.getByRole('button', { name: 'Chiudi' }).click();
for (const cmd of ['minimize', 'toggle_maximize', 'close']) {
    await expect.poll(async () => (await fakeCalls(page, `plugin:window|${cmd}`)).length).toBe(1);
  }
  expect(await fakeCalls(page, 'plugin:window|destroy')).toHaveLength(0);
  await expect(page.locator('.drag-strip[data-tauri-drag-region]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('punto 13: in Libreria un preferito non avviabile apre il suo dettaglio', async ({ page }) => {
  await installFakeCore(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a?: unknown): Promise<unknown> } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const res = await invoke(cmd, args);
      if (cmd !== 'list_models') return res;
      return (res as { manifest: { id: string } }[]).map((m) =>
        m.manifest.id === 'beta' ? { ...m, favorite: true, startable: false } : m,
      );
    };
  });
  await page.goto('/?view=library');
  const detail = page.getByTestId('library-detail-pane');
  await expect(detail).toContainText('Alfa 4B');
  await page.locator('nav, aside').getByRole('button', { name: /Beta 8B/ }).first().click();
  await expect(detail).toContainText('Beta 8B');
});
