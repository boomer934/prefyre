import { expect, test, type Page } from '@playwright/test';
import { emitEvent, fakeCalls, inference, installFakeCore, readyState, tick } from './helpers/fakeTauri';

test.use({ viewport: { width: 1024, height: 680 } });

const harness = (id: string, name: string, installed = true) => ({
  id,
  name,
  installed,
  version: installed ? '1.0.0' : null,
  exePath: installed ? `${id}.cmd` : null,
  mode: 'embedded',
  localModels: 'supported',
  link: 'session',
  configuredForModelId: null,
  note: null,
});

const gpu = {
  name: 'GPU',
  utilPct: 87,
  tempC: 60,
  powerW: 320,
  coreMhz: 2700,
  fanPct: null,
  vramUsedBytes: 4_000_000_000,
  vramTotalBytes: 8_000_000_000,
  throttle: null,
  vramParts: null,
  pcieRxBytesPerSec: null,
  pcieTxBytesPerSec: null,
};

for (const [name, over] of [
  ['velocità', { activity: 'decode', decodeTps: 42, derived: ['decodeTps'] }],
  ['percentuale', { activity: 'prefill', prefillProgress: 0.4, derived: ['prefillProgress'] }],
] as const) {
  test(`${name}: «calcolato» accanto al numero grande si legge`, async ({ page }) => {
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/');
    await expect(page.getByTestId('monitor-view')).toBeVisible();
    await emitEvent(page, 'telemetry://tick', tick({ inference: inference(over) }));
    const tag = page.getByTestId('hero-primary-value').locator('.calc');
    await expect(tag).toHaveText('calcolato');
    // con la spaziatura del numero grande le lettere si accavallavano
    expect(await tag.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(48);
  });
}

test('i sottotitoli di Questo PC si leggono per intero, anche con i Dettagli aperti', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'telemetry://tick', tick({ gpu }));
  const subs = page.locator('.lower li .sub');
  await expect(subs.filter({ hasText: 'ventola non disponibile' })).toHaveCount(1);
  const whole = () =>
    subs.evaluateAll((els) =>
      els.every((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
    );
  expect(await whole()).toBe(true);
  await page.getByRole('button', { name: /dettagli/i }).first().click();
  await expect.poll(whole).toBe(true);
});

test('riga GPU: spazio prima di ogni punto centrale', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'telemetry://tick', tick({ gpu: { ...gpu, fanPct: 0, coreMhz: 922 } }));
  const sub = page.locator('.lower li .sub').filter({ hasText: 'ventola' });
  await expect(sub).toContainText('ventola 0% · 922 MHz', { useInnerText: true });
  expect(await sub.innerText()).not.toMatch(/\S·|·\S/);
});

test('comandi finestra: nessuna evidenziazione residua, il focus da tastiera si vede', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  await expect(page.getByTestId('monitor-view')).toBeVisible();
  const min = page.getByRole('button', { name: 'Riduci a icona' });
  const bg = () => min.evaluate((el) => getComputedStyle(el).backgroundColor);
  const off = 'rgba(0, 0, 0, 0)';
  // non è il primo pulsante della pagina
  expect(await page.evaluate(() => document.querySelector('button')?.getAttribute('aria-label'))).not.toBe('Riduci a icona');

  await min.hover();
  await expect.poll(bg).not.toBe(off);
  await page.mouse.move(400, 400);
  await expect.poll(bg).toBe(off);

  // clic, poi la finestra perde il fuoco col puntatore ancora sopra
  await min.click();
  await expect.poll(bg).toBe(off);
  await expect(min).not.toBeFocused();
  for (const leave of ['blur', 'visibilitychange']) {
    await min.hover({ position: { x: 10, y: 10 } });
    await min.hover({ position: { x: 20, y: 20 } });
    await expect.poll(bg).not.toBe(off);
    await page.evaluate((type) => {
      if (type === 'blur') return void window.dispatchEvent(new Event(type));
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event(type));
    }, leave);
    await expect.poll(bg).toBe(off);
    await page.mouse.move(400, 400);
  }

  await page.locator('.caption button').last().focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(min).toBeFocused();
  expect(await min.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await expect(min).toBeFocused();
});

const openMenu = async (page: Page) => {
  await page.getByRole('button', { name: 'Scegli l’harness' }).click();
  return page.getByRole('menu', { name: 'Scegli l’harness' });
};
const running = {
  get_run_state: readyState('alfa'),
  list_harnesses: [harness('claude-code', 'Claude Code'), harness('opencode', 'OpenCode', false)],
  pick_folder: 'D:\\Progetti\\Prova',
  open_harness: null,
};

test('menu degli harness: non installato è indicato e spento, l’altro parte subito', async ({ page }) => {
  await installFakeCore(page, { responses: running });
  await page.goto('/');
  const menu = await openMenu(page);
  const missing = menu.getByRole('menuitem', { name: /OpenCode/ });
  await expect(missing).toContainText('Non installato');
  await expect(missing).toBeDisabled();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: /Claude Code/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await fakeCalls(page, 'open_harness')).length).toBe(1);
  expect((await fakeCalls(page, 'open_harness'))[0].args).toMatchObject({ harnessId: 'claude-code' });
});

test('tavolozza comandi: l’harness parte subito', async ({ page }) => {
  await installFakeCore(page, { responses: running });
  await page.goto('/');
  await expect(page.getByTestId('monitor-view')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('Apri Claude Code');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await fakeCalls(page, 'open_harness')).length).toBe(1);
  expect((await fakeCalls(page, 'open_harness'))[0].args).toMatchObject({ harnessId: 'claude-code' });
});

const suggested = {
  schemaVersion: 1,
  id: 'nuovo',
  name: 'nuovo',
  description: null,
  engine: 'llamacpp',
  modelFiles: ['C:\\llm\\nuovo.gguf'],
  engineConfigPath: null,
  launch: { exe: 'llama-server.exe', args: [], cwd: null, env: {} },
  endpoint: { host: '127.0.0.1', port: 8090, healthPath: '/health', servedModel: 'nuovo', openai: true, anthropic: true },
  settings: {
    port: null, contextTokens: null, kvType: null, temperature: null, topP: null,
    topK: null, minP: null, reasoningEffort: null, maxOutputTokens: null,
  },
  capabilities: { tools: true, vision: false, reasoning: true },
  quantization: null,
  tags: [],
};

for (const draft of [false, true]) {
  test(`Configura aperto: il preferito già scelto riapre il dettaglio (${draft ? 'con bozza' : 'senza bozza'})`, async ({ page }) => {
    const model = {
      manifest: { ...suggested, id: 'preferito', name: 'Preferito rotto' },
      origin: 'file',
      startable: false,
      issues: [{ code: 'model-file-missing', severity: 'error', message: 'File assente' }],
      favorite: true,
      editableSettings: [],
      sizeBytes: null,
      lastUsedAt: null,
      lastTestedAt: null,
      bestDecodeTps: null,
    };
    await installFakeCore(page, {
      responses: {
        list_models: [model],
        discover_models: [
          { path: 'C:\\llm\\nuovo.gguf', engineGuess: 'llamacpp', sizeBytes: 1000, suggestedManifest: suggested, unavailableReason: null },
        ],
      },
    });
    // sotto i 1180 px la barra è stretta e i preferiti non ci sono
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?view=library');
    const favorite = page.locator('.side').getByRole('button', { name: /Preferito rotto/ });
    await favorite.click();
    await page.getByTestId('configure-discovered-btn').click();
    const port = page.getByTestId('discovered-port-input');
    await expect(port).toBeVisible();
    if (draft) await port.fill('8123');
    await favorite.click();
    const confirm = page.getByTestId('confirm-modal');
    if (draft) {
      await expect(confirm).toContainText('La configurazione di nuovo non è stata salvata');
      await confirm.getByRole('button', { name: 'Annulla' }).click();
      await expect(port).toHaveValue('8123');
      await favorite.click();
      await confirm.getByRole('button', { name: 'Scarta modifiche' }).click();
    } else {
      await expect(confirm).toHaveCount(0);
    }
    await expect(port).toHaveCount(0);
    await expect(page.getByTestId('library-detail-pane')).toContainText('Preferito rotto');
  });
}
