import { expect, test } from '@playwright/test';
import { emitEvent, fakeCalls, inference, installFakeCore, readyState, tick } from './helpers/fakeTauri';

/** Ritocchi all'interfaccia, a 1280x800. */
test.use({ viewport: { width: 1280, height: 800 } });

const harness = (id: string, name: string, link: 'session' | 'config' = 'session') => ({
  id,
  name,
  installed: true,
  version: '1.0.0',
  exePath: null,
  mode: 'embedded',
  localModels: 'supported',
  link,
  configuredForModelId: link === 'config' ? 'alfa' : null,
  note: 'Nota lunga sul collegamento di questo harness al modello locale.',
});

const fiveHarnesses = [
  harness('claude-code', 'Claude Code'),
  harness('opencode', 'OpenCode', 'config'),
  harness('deepseek-harness', 'DeepSeek Harness', 'config'),
  harness('antigravity', 'Antigravity'),
  harness('hermes', 'Hermes', 'config'),
];

const session = {
  id: 't-1',
  harnessId: 'claude-code',
  modelId: null,
  cwd: 'D:\\Progetti\\Prova',
  startedAt: '2026-12-29T15:00:00Z',
  alive: true,
};

test('1: con un terminale aperto i cinque harness restano in elenco e il terminale ha almeno 420 px', async ({ page }) => {
  await installFakeCore(page, { responses: { list_harnesses: fiveHarnesses, list_terminals: [session] } });
  await page.goto('/?view=harnesses');
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  const cards = page.locator('[data-testid^="harness-card-"]');
  await expect(cards).toHaveCount(5);
  for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 });
  const term = (await page.getByTestId('xterm-pane').boundingBox())!;
  expect(term.height).toBeGreaterThanOrEqual(420);
  expect(term.y + term.height).toBeLessThanOrEqual(800);
  const subSize = await cards.first().locator('.sub').evaluate((el) => getComputedStyle(el).fontSize);
  expect(subSize).toBe('12.5px');
  await page.screenshot({ path: 'test-results/ritocchi/1-harness.png' });
});

test('1: la scheda di un terminale terminato si chiude anche se il core non lo conosce più', async ({ page }) => {
  await installFakeCore(page, {
    responses: { list_terminals: [session] },
    errors: { terminal_close: { code: 'not-found', message: 'Terminale t-1 non trovato' } },
  });
  await page.goto('/?view=harnesses');
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  await emitEvent(page, 'terminal://exit', { id: 't-1', exitCode: 0 });
  await page.getByRole('button', { name: /^Chiudi terminale / }).click();
  await expect(page.getByTestId('confirm-modal')).toHaveCount(0);
  await expect(page.getByTestId('xterm-pane')).toHaveCount(0);
  expect(await fakeCalls(page, 'terminal_close')).toHaveLength(1);
});

const model = (id: string, name: string, extra: Record<string, unknown> = {}, port = 9101) => ({
  manifest: {
    schemaVersion: 1,
    id,
    name,
    description: null,
    engine: 'llamacpp',
    modelFiles: [`D:\\Modelli\\${id}.gguf`],
    engineConfigPath: null,
    launch: { exe: 'llama-server.exe', args: [], cwd: null, env: {} },
    endpoint: { host: '127.0.0.1', port, healthPath: '/health', servedModel: id, openai: true, anthropic: false },
    settings: {
      port,
      contextTokens: 32768,
      kvType: 'q8_0',
      temperature: 0.6,
      topP: 0.95,
      topK: 40,
      minP: 0.05,
      reasoningEffort: null,
      maxOutputTokens: 4096,
    },
    capabilities: { tools: true, vision: false, reasoning: false },
    quantization: 'Q6_K',
    tags: [],
  },
  issues: [] as unknown[],
  startable: true,
  favorite: false,
  editableSettings: ['port', 'contextTokens'],
  sizeBytes: 3_000_000_000,
  lastUsedAt: null,
  lastTestedAt: null,
  bestDecodeTps: null,
  ...extra,
});

const longNames = ['Q4_K_M', 'Q6_K-mtp', 'Q8_0-vision', 'IQ3_XXS', 'Q5_K_S-draft'].map(
  (end) => `aurora-32b-custom-esempi-${end}`,
);

test('2: i nomi lunghi si leggono fino in fondo, con il nome completo al passaggio del mouse', async ({ page }) => {
  await installFakeCore(page, {
    responses: { list_models: longNames.map((n, i) => model(`q${i}`, n, {}, 9101 + i)) },
  });
  await page.goto('/');
  for (const where of ['monitor', 'library'] as const) {
    if (where === 'monitor') await page.locator('#b-now').click();
    else {
      await page.keyboard.press('Escape');
      await page.getByTestId('nav-library').click();
    }
    const list = page.getByTestId(where === 'monitor' ? 'model-switcher-popover' : 'library-full-list');
    for (const name of longNames) {
      const el = list.getByTitle(name, { exact: true });
      await expect(el).toHaveText(name);
      expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    }
    await page.screenshot({ path: `test-results/ritocchi/2-${where}.png` });
  }
});

test('3: a motore fermo le metriche dicono che non gira nessun motore', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  const metrics = page.getByRole('region', { name: 'Metriche di inferenza dal vivo' });
  // a motore fermo non ci sono metriche dal vivo: lo dice il titolo, senza incolpare il motore
  await expect(page.getByTestId('active-model-title')).toHaveText('Nessun modello acceso');
  await expect(metrics).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Non disponibile da questo motore');
  await page.keyboard.press('Control+i');
  await page.getByTestId('dock-tab-engine').click();
  await expect(page.getByTestId('inspector-pane')).toContainText('Nessun motore in esecuzione');

  await emitEvent(page, 'run://state', readyState('alfa'));
  await emitEvent(page, 'telemetry://tick', tick({ inference: inference() }));
  await expect(metrics).toContainText('Non disponibile da questo motore');
  await expect(page.locator('body')).not.toContainText('Nessun motore in esecuzione');
});

test('4: la prova di velocità mancante dipende dal record, non dal mai avviato', async ({ page }) => {
  const used = model('usato', 'Usato 7B', {
    lastUsedAt: '2026-12-29T15:00:00Z',
    issues: [{ severity: 'warning', code: 'never-tested', message: 'Mai provato', fix: null }],
  });
  // già avviato (nessun never-tested) ma senza record
  const started = model('avviato', 'Avviato 7B', {}, 9102);
  await installFakeCore(page, { responses: { list_models: [used, started] } });
  await page.goto('/?view=library');
  const list = page.getByTestId('library-full-list');
  const detail = page.getByTestId('library-detail-pane');
  for (const name of ['Usato 7B', 'Avviato 7B']) {
    await list.getByRole('button', { name: new RegExp(name) }).last().click();
    await expect(detail).toContainText('Nessuna prova');
  }
  await list.getByRole('button', { name: /Usato 7B/ }).last().click();
  await expect(detail).toContainText('Mai avviato da Prefyre');
  await expect(page.locator('body')).not.toContainText('Mai provato');
});

const mixed = [
  model('bloccato', 'Aaa bloccato', { startable: false }, 9101),
  model('primo', 'Bbb primo', {}, 9102),
  model('secondo', 'Ccc secondo', {}, 9103),
];

test('5: la Libreria si apre sul primo modello avviabile, poi vale la scelta dell’utente', async ({ page }) => {
  await installFakeCore(page, { responses: { list_models: mixed } });
  await page.goto('/?view=library');
  const title = page.getByTestId('library-detail-pane').getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Bbb primo');
  await page.getByRole('button', { name: 'Motore e ordine' }).click();
  await page.getByRole('menuitemradio', { name: /Nome/ }).click();
  await page.keyboard.press('Escape');
  await expect(title).toHaveText('Bbb primo');

  await page.getByRole('button', { name: 'Mostra', exact: true }).click(); // gruppo dei bloccati, richiuso
  await page.getByTestId('library-full-list').getByRole('button', { name: /Aaa bloccato/ }).last().click();
  await expect(title).toHaveText('Aaa bloccato');
  await page.getByTestId('nav-monitor').click();
  await page.getByTestId('nav-library').click();
  await expect(title).toHaveText('Aaa bloccato');
});

test('5: con un modello attivo la Libreria si apre su quello', async ({ page }) => {
  await installFakeCore(page, { responses: { list_models: mixed, get_run_state: readyState('secondo') } });
  await page.goto('/?view=library');
  const title = page.getByTestId('library-detail-pane').getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Ccc secondo');
  // fermato il modello, il dettaglio resta dov'era
  await emitEvent(page, 'run://state', { state: 'idle' });
  await expect(page.getByTestId('library-detail-pane').getByRole('button', { name: 'Avvia', exact: true })).toBeVisible();
  await expect(title).toHaveText('Ccc secondo');
});

test('6: senza prove non c’è un menu vuoto, ma cosa fare', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/?view=bench');
  await expect(page.getByTestId('bench-compare-select')).toHaveCount(0);
  await expect(page.getByTestId('bench-view')).toContainText('Nessuna prova registrata: premi “Avvia prova” per iniziare.');
});

test('7: l’avviso sta in basso a destra e non copre comandi in nessuna vista', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      list_models: longNames.map((n, i) => model(`q${i}`, n, {}, 9101 + i)),
      list_harnesses: fiveHarnesses,
      list_terminals: [session],
      get_run_state: readyState('q0'),
    },
  });
  await page.goto('/');
  for (const view of ['monitor', 'library', 'harnesses', 'bench', 'chat', 'settings']) {
    await page.getByTestId(`nav-${view}`).click();
    const term = view === 'harnesses' ? page.getByTestId('xterm-pane') : null;
    const before = term ? (await term.boundingBox())!.height : null;
    await emitEvent(page, 'run://state', { state: 'starting', modelId: 'q0', phase: 'Avvio', progress: null, startedAt: '2026-12-29T15:00:00Z', pid: 4242, port: 9101 });
    await emitEvent(page, 'run://state', readyState('q0'));
    const toast = page.locator('.toast').first();
    await expect(toast).toContainText('Modello pronto');
    // il caso peggiore: un avviso lungo, alla larghezza massima
    await toast.locator('strong').evaluate((el) => (el.textContent += ' con un testo lungo abbastanza da riempire tutta la larghezza'));
    // ingresso a molla: si misura a movimento finito
    await toast.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.waitForTimeout(450);
    const overlaps = await toast.evaluate((el) => {
      const t = el.getBoundingClientRect();
      // ciò che una zona scorrevole ha già tagliato fuori non è coperto: si vede scorrendo
      const covers = (r: DOMRect, from: Element | null) => {
        let { left, right, top, bottom } = r;
        for (let a = from; a && a !== document.body; a = a.parentElement) {
          if (getComputedStyle(a).overflowY === 'visible') continue;
          const c = a.getBoundingClientRect();
          left = Math.max(left, c.left);
          right = Math.min(right, c.right);
          top = Math.max(top, c.top);
          bottom = Math.min(bottom, c.bottom);
        }
        return right > left && bottom > top && left < t.right && right > t.left && top < t.bottom && bottom > t.top;
      };
      const hits: string[] = [];
      // un avviso normale galleggia per pochi secondi: può passare sul testo, mai sui comandi
      for (const c of document.querySelectorAll('button, select, input, textarea, a[href], [role="tab"], [role="listbox"]')) {
        if (el.contains(c)) continue;
        const r = c.getBoundingClientRect();
        if (r.width > 0 && covers(r, c.parentElement)) hits.push(`comando: ${c.getAttribute('aria-label') ?? c.textContent?.trim()}`);
      }
      return hits;
    });
    expect(overlaps, view).toEqual([]);
    // in basso a destra; se lì c'è un comando sale, ma resta allineato a destra
    const box = (await toast.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.width).toBeLessThanOrEqual(420);
    expect(1280 - (box.x + box.width)).toBeCloseTo(16, 0);
    expect(await page.getByTestId('toast-stack').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    if (term) expect((await term.boundingBox())!.height).toBeCloseTo(before!, 1);
    await page.screenshot({ path: `test-results/ritocchi/7-${view}.png` });
    await toast.getByRole('button', { name: 'Chiudi notifica' }).click();
    await expect(page.locator('.toast')).toHaveCount(0);
  }
});

test('8: con numeri grandi la legenda della mappa resta intera, voce per voce', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      get_run_state: readyState('alfa'),
      get_expert_map: { total: 10240, tier: Array(576).fill(0), routed: [] },
    },
  });
  await page.goto('/');
  await page.keyboard.press('Control+i');
  await page.getByTestId('dock-tab-engine').click();
  const panel = page.getByTestId('inspector-pane');
  const legend = panel.getByText('Senza dato 9664');
  await expect(legend).toContainText('VRAM 576 · RAM 0 · SSD 0');
  // il riepilogo va a capo dentro il pannello, senza uscirne
  expect(await legend.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await panel.screenshot({ path: 'test-results/ritocchi/8-legenda.png' });
});

test('9: la mappa conta celle, non singoli esperti', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      get_run_state: readyState('alfa'),
      get_expert_map: { total: 576, tier: Array(576).fill(1), routed: Array(576).fill(3) },
    },
  });
  await page.goto('/');
  await page.keyboard.press('Control+i');
  await page.getByTestId('dock-tab-engine').click();
  const panel = page.getByTestId('inspector-pane');
  const map = page.getByTestId('expert-map-section');
  await expect(map).toHaveAccessibleName(/^576 parti dei pesi: 0 in VRAM, 576 in RAM, 0 su SSD/);
  await expect(panel).toContainText('VRAM 0 · RAM 576 · SSD 0');
  await map.focus();
  await page.keyboard.press('End');
  await expect(panel).toContainText('Parte 575: RAM, usata 3 volte');
});

const bench = (id: string, decodeTps: number, promptVersion: number | null) => ({
  id,
  modelId: 'alfa',
  at: `2026-12-29T1${id}:00:00Z`,
  engineVersion: null,
  promptTokens: 2048,
  outputTokens: 256,
  prefillTps: 500,
  decodeTps,
  ttftMs: 300,
  peakTempC: 60,
  peakVramBytes: 5_000_000_000,
  derived: [],
  promptVersion,
});

test('10: le prove col testo precedente restano visibili ma non si confrontano', async ({ page }) => {
  await installFakeCore(page, { responses: { list_bench: [bench('3', 50, 2), bench('2', 90, null), bench('1', 95, 1)] } });
  await page.goto('/?view=bench');
  await expect(page.getByTestId('bench-cross-model')).toContainText('1 prova');
  await expect(page.getByTestId('bench-cross-model')).not.toContainText('95,0');
  await expect(page.getByTestId('bench-same-model')).toContainText('Servono almeno 2 prove');
  const history = page.locator('table');
  await expect(history.locator('tbody tr.dim')).toHaveCount(2);
  await expect(page.getByText('Le prove con un testo precedente non entrano nel confronto.')).toBeVisible();
  await expect(history).toContainText('95,0');
});

test('10: nelle richieste recenti i campi calcolati sono segnati', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      get_requests: [
        {
          id: 'r1',
          at: '2026-12-29T15:00:00Z',
          status: 'done',
          promptTokens: 100,
          reusedTokens: null,
          outputTokens: 20,
          prefillTps: null,
          decodeTps: 40,
          ttftMs: 250,
          durationMs: 900,
          finishReason: null,
          hitRate: null,
          path: null,
          derived: ['ttftMs', 'durationMs'],
        },
      ],
    },
  });
  await page.goto('/');
  await page.keyboard.press('Control+i');
  await page.getByTestId('dock-tab-requests').click();
  const panel = page.getByTestId('inspector-pane');
  await expect(panel.getByText('calcolato', { exact: true })).toHaveCount(2);
});

for (const [width, height] of [
  [1280, 800],
  [1440, 900],
  [1600, 1000],
  [1920, 1080],
  [2560, 1440],
]) {
  test(`11 (${width}x${height}): metriche e fascia hardware senza testi tagliati o sovrapposti`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.facts')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Stato hardware' })).toBeVisible();
    // ogni testo sta dentro la propria colonna e nessuna etichetta è accorciata
    const fuori = await page.locator('.facts > div, .pc li').evaluateAll((columns) =>
      columns.flatMap((column) => {
        const limit = column.getBoundingClientRect().right - parseFloat(getComputedStyle(column).paddingRight);
        const walker = document.createTreeWalker(column, NodeFilter.SHOW_TEXT);
        const bad: string[] = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          if (range.getBoundingClientRect().right > limit + 1) bad.push(node.textContent.trim());
        }
        for (const label of column.querySelectorAll<HTMLElement>('dt, b')) {
          if (label.scrollWidth > label.clientWidth + 1 && label.clientWidth > 0) bad.push(`tagliata: ${label.textContent}`);
        }
        return bad;
      }),
    );
    expect(fuori).toEqual([]);
  });
}
