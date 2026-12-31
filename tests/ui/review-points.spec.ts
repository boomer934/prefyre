import { expect, test, type Page } from '@playwright/test';
import {
  emitEvent,
  fakeCalls,
  inference,
  installFakeCore,
  pendingCount,
  readyState,
  resolveCall,
  rejectCall,
  tick,
} from './helpers/fakeTauri';

/** Punti 7–19 della revisione PR 5. */

const session = {
  id: 't-1',
  harnessId: 'claude-code',
  modelId: null,
  cwd: 'D:\\Progetti\\Prova',
  startedAt: '2026-12-29T15:00:00Z',
  alive: true,
};

const configHarness = {
  id: 'opencode',
  name: 'OpenCode',
  installed: true,
  version: null,
  exePath: null,
  mode: 'embedded',
  localModels: 'supported',
  link: 'config',
  configuredForModelId: 'alfa',
  note: null,
};

async function openTerminal(page: Page): Promise<void> {
  await page.goto('/?view=harnesses');
  await page.getByTestId('open-harness-claude-code').click();
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
}

const b64 = (s: string) => btoa(s);

test.describe('Punti 7–19 della revisione PR 5', () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test('7: un errore Tauri in forma di stringa mostra la causa', async ({ page }) => {
    await installFakeCore(page, {
      errors: { start_model: 'porta 9101 occupata da un altro programma' },
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Avvia' }).first().click();
    await expect(page.getByTestId('toast-stack')).toContainText(
      'Porta 9101 occupata da un altro programma',
    );
  });

  test('8: chiudere un terminale attivo richiede conferma', async ({ page }) => {
    await installFakeCore(page, { responses: { open_harness: session } });
    await openTerminal(page);
    const close = page.getByRole('button', { name: 'Chiudi terminale Claude Code' });
    await close.click();
    const modal = page.getByTestId('confirm-modal');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'Annulla' }).click();
    expect(await fakeCalls(page, 'terminal_close')).toHaveLength(0);
    await close.click();
    await page.getByTestId('confirm-modal-ok').click();
    await expect.poll(async () => (await fakeCalls(page, 'terminal_close')).length).toBe(1);
  });

  test('8: Ripristina richiede conferma', async ({ page }) => {
    await installFakeCore(page, {
      responses: { list_harnesses: [configHarness], restore_harness: configHarness },
    });
    await page.goto('/?view=harnesses');
    await page.getByTestId('restore-setup-opencode').click();
    await expect(page.getByTestId('confirm-modal')).toBeVisible();
    expect(await fakeCalls(page, 'restore_harness')).toHaveLength(0);
    await page.getByTestId('confirm-modal-ok').click();
    await expect.poll(async () => (await fakeCalls(page, 'restore_harness')).length).toBe(1);
  });

  test('9: dopo "Pulisci chat" il delta finale non fa ricomparire messaggi', async ({ page }) => {
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/?view=chat');
    await page.getByTestId('chat-input').fill('ciao');
    await page.getByTestId('chat-send-btn').click();
    await expect.poll(async () => (await fakeCalls(page, 'chat_send')).length).toBe(1);
    const chatId = (await fakeCalls(page, 'chat_send'))[0].args.chatId as string;
    const delta = { chatId, reasoning: false, error: null };
    await emitEvent(page, 'chat://delta', { ...delta, text: 'parziale', done: false });
    await expect(page.getByTestId('chat-messages')).toContainText('parziale');
    await page.getByRole('button', { name: 'Pulisci chat' }).click();
    await emitEvent(page, 'chat://delta', { ...delta, text: 'arrivato-tardi', done: true });
    await page.waitForTimeout(150);
    await expect(page.locator('article.msg')).toHaveCount(0);
    await expect(page.getByTestId('chat-messages')).not.toContainText('arrivato-tardi');
  });

  test('10: get_build_info vecchia non sovrascrive quella nuova', async ({ page }) => {
    await installFakeCore(page, { deferred: ['get_build_info'] });
    await page.goto('/?details=build');
    await expect.poll(() => pendingCount(page, 'get_build_info')).toBe(1);
    await emitEvent(page, 'run://state', readyState('alfa'));
    await emitEvent(page, 'run://state', readyState('beta', { pid: 5151 }));
    await expect.poll(() => pendingCount(page, 'get_build_info')).toBe(3);
    const build = (version: string) => ({
      engine: 'llamacpp',
      version,
      commit: null,
      exePath: 'x.exe',
      configPath: null,
      effectiveArgs: [],
      details: [],
    });
    await resolveCall(page, 'get_build_info', build('versione-nuova'), 2);
    await expect(page.getByTestId('inspector-pane')).toContainText('versione-nuova');
    await resolveCall(page, 'get_build_info', build('versione-vecchia'), 1);
    await resolveCall(page, 'get_build_info', build('versione-vecchia'), 0);
    await page.waitForTimeout(150);
    await expect(page.getByTestId('inspector-pane')).toContainText('versione-nuova');
  });

  test('10: cambio diretto di modello, i numeri del precedente spariscono subito', async ({ page }) => {
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/');
    await expect(page.getByTestId('model-switcher-trigger')).toContainText('Alfa 4B');
    await emitEvent(page, 'telemetry://tick', tick({ inference: inference({ decodeTps: 87.5 }) }));
    await expect(page.getByTestId('hero-primary-value')).toContainText('87,5');
    await emitEvent(page, 'run://state', readyState('beta', { pid: 5151, port: 9102 }));
    await expect(page.getByTestId('model-switcher-trigger')).toContainText('Beta 8B');
    await expect(page.locator('main')).not.toContainText('87,5');
    await expect(page.getByTestId('run-state-pill')).toContainText('Attività non disponibile');
  });

  test('11: un harness terminato prima della risposta non resta "Attivo"', async ({ page }) => {
    await installFakeCore(page, { deferred: ['open_harness'] });
    await page.goto('/?view=harnesses');
    await page.getByTestId('open-harness-claude-code').click();
    await expect.poll(() => pendingCount(page, 'open_harness')).toBe(1);
    await emitEvent(page, 'terminal://exit', { id: 't-1', exitCode: 1 });
    await resolveCall(page, 'open_harness', session);
    const pane = page.getByTestId('xterm-pane');
    await expect(pane).toContainText('terminato');
    await expect(pane).not.toContainText('Attivo');
  });

  test('12: vista Motore senza GPU né esperti dice che non ci sono dati estesi', async ({ page }) => {
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/?details=engine');
    await expect(page.getByTestId('inspector-pane')).toContainText('non espone dati estesi');
  });

  test('12: una cella senza dato non è SSD e la mappa si legge da tastiera', async ({ page }) => {
    await installFakeCore(page, {
      responses: {
        get_run_state: readyState('alfa'),
        get_expert_map: { total: 4, tier: [0, 1], routed: [10, 20] },
      },
    });
    await page.goto('/?details=engine');
    const section = page.getByTestId('expert-map-section');
    const pane = page.getByTestId('inspector-pane');
    await expect(pane).toContainText('VRAM 1 · RAM 1 · SSD 0');
    await expect(pane).toContainText('Senza dato 2');
    await expect(section).toHaveAttribute('aria-label', /1 in VRAM, 1 in RAM, 0 su SSD/);
    await section.focus();
    await page.keyboard.press('End');
    await expect(pane).toContainText(
      'Parte 3: Non disp., utilizzi non disponibili',
    );
  });

  test('13 e 19: lasciando il Monitoraggio il contesto WebGL viene rilasciato', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/');
    const canvas = await page.getByTestId('chamber-webgl-canvas').elementHandle();
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-view')).toBeVisible();
    expect(
      await canvas!.evaluate((c) => (c as HTMLCanvasElement).getContext('webgl2')?.isContextLost()),
    ).toBe(true);
  });

  test('19: perdita e ripristino del contesto WebGL', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/');
    const canvas = page.getByTestId('chamber-webgl-canvas');
    await expect(canvas).toBeVisible();
    await canvas.evaluate((c) => {
      const ext = (c as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
      (window as unknown as { __EXT__: WEBGL_lose_context }).__EXT__ = ext;
      ext.loseContext();
    });
    await expect(page.locator('.context-lost-banner')).toBeVisible();
    await page.evaluate(() =>
      (window as unknown as { __EXT__: WEBGL_lose_context }).__EXT__.restoreContext(),
    );
    await expect(page.locator('.context-lost-banner')).toHaveCount(0);
  });

  for (const [label, breakIt] of [
    ['senza WebGL2', 'context'],
    ['con shader non creabili', 'shader'],
  ] as const) {
    test(`19: ripiego 2D ${label}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript((mode) => {
        if (mode === 'shader') {
          WebGL2RenderingContext.prototype.createShader = () => null;
          return;
        }
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
          if (type === 'webgl2') return null;
          return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
        } as typeof original;
      }, breakIt);
      await installFakeCore(page);
      await page.goto('/');
      await expect(page.locator('.chamber-wrap')).toHaveAttribute('data-backend', 'canvas2d');
      await expect(page.getByTestId('chamber-webgl-canvas')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test('14: ogni risposta conserva il nome del modello che l\'ha scritta', async ({ page }) => {
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/?view=chat');
    await page.getByTestId('chat-input').fill('ciao');
    await page.getByTestId('chat-send-btn').click();
    await expect.poll(async () => (await fakeCalls(page, 'chat_send')).length).toBe(1);
    const chatId = (await fakeCalls(page, 'chat_send'))[0].args.chatId as string;
    await emitEvent(page, 'chat://delta', { chatId, text: 'salve', reasoning: false, done: true, error: null });
    await emitEvent(page, 'run://state', readyState('beta', { pid: 5151 }));
    await expect(page.getByTestId('model-switcher-trigger')).toContainText('Beta 8B');
    await expect(page.locator('article.msg:not(.u) .m')).toContainText('Alfa 4B');
  });

  test('15: cambiando riga con una bozza non salvata arriva l\'avviso', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/?view=library');
    const list = page.getByTestId('library-full-list');
    const detail = page.getByTestId('library-detail-pane');
    await list.getByRole('button', { name: /^Alfa 4B/ }).click();
    const input = detail.locator('input:not([disabled])').first();
    await input.fill('12345');
    await list.getByRole('button', { name: /^Beta 8B/ }).click();
    const modal = page.getByTestId('confirm-modal');
    await expect(modal).toContainText('Alfa 4B');
    await modal.getByRole('button', { name: 'Annulla' }).click();
    await expect(detail.locator('h1')).toHaveText('Alfa 4B');
    await expect(input).toHaveValue('12345');
    await list.getByRole('button', { name: /^Beta 8B/ }).click();
    await page.getByTestId('confirm-modal-ok').click();
    await expect(detail.locator('h1')).toHaveText('Beta 8B');
  });

  test('16: opzione di movimento attiva evidenziata, data nello storico e nel confronto', async ({ page }) => {
    const run = (id: string, at: string) => ({
      id,
      modelId: 'alfa',
      at,
      engineVersion: null,
      promptTokens: 1,
      outputTokens: 1,
      prefillTps: 1,
      decodeTps: 1,
      ttftMs: 1,
      peakTempC: null,
      peakVramBytes: null,
      derived: [],
      promptVersion: 2,
    });
    await installFakeCore(page, {
      responses: { list_bench: [run('a', '2026-12-29T12:00:00'), run('b', '2026-12-28T12:00:00')] },
    });
    await page.goto('/?view=settings');
    const group = page.getByRole('group', { name: 'Preferenza movimento' });
    const active = group.getByRole('button', { name: 'Sistema' });
    await expect(active).toHaveAttribute('aria-pressed', 'true');
    const border = (name: string) =>
      group.getByRole('button', { name }).evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(await border('Sistema')).not.toBe(await border('Ridotto'));

    await page.getByTestId('nav-bench').click();
    const view = page.getByTestId('bench-view');
    await expect(view.locator('td[title="29/12/2026 12:00:00"]')).toHaveText('29/12 12:00');
    await expect(view.getByRole('combobox', { name: 'Prova di riferimento' })).toContainText('28/12 12:00');
  });

  test('17: i link del terminale sono solo http/https e chiedono conferma in italiano', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    await installFakeCore(page, { responses: { open_harness: session } });
    await openTerminal(page);
    const link = (url: string, text: string) => `\x1b]8;;${url}\x07${text}\x1b]8;;\x07\r\n`;
    await emitEvent(page, 'terminal://data', {
      id: 't-1',
      dataBase64: b64(link('file:///C:/Windows/win.ini', 'link-file') + link('https://example.com/pagina', 'link-web')),
    });
    const clickText = async (text: string) => {
      const span = page.locator('.xterm-rows span', { hasText: text }).first();
      await expect(span).toBeVisible();
      const box = (await span.boundingBox())!;
      await page.mouse.move(box.x + 12, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.up();
    };
    await clickText('link-file');
    await page.waitForTimeout(200);
    await expect(page.getByTestId('confirm-modal')).toHaveCount(0);

    await clickText('link-web');
    const modal = page.getByTestId('confirm-modal');
    await expect(modal).toContainText('Aprire questo collegamento?');
    await expect(modal).toContainText('https://example.com/pagina');
    await page.getByTestId('confirm-modal-ok').click();
    // lo apre il browser di sistema, attraverso il plugin: nessuna finestra della webview
    await expect.poll(async () => (await fakeCalls(page, 'plugin:opener|open_url')).length).toBe(1);
    expect((await fakeCalls(page, 'plugin:opener|open_url'))[0]).toMatchObject({
      args: { url: 'https://example.com/pagina' },
    });
    expect(dialogs).toEqual([]);
    expect(page.context().pages()).toHaveLength(1);
  });
});

test.describe('Secondo giro: log, bozza, porta e disposizione', () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  test('Riprova con una riga di log in arrivo non duplica e non mescola', async ({ page }) => {
    await installFakeCore(page, { deferred: ['get_logs'] });
    await page.goto('/?details=logs');
    await expect.poll(() => pendingCount(page, 'get_logs')).toBe(1);
    await resolveCall(page, 'get_logs', ['riga-a', 'riga-b', 'riga-c']);
    await expect(page.getByTestId('inspector-pane')).toContainText('riga-c');

    // La rilettura dei log parte da un errore della sezione: il primo tentativo fallisce
    await page.reload();
    await expect.poll(() => pendingCount(page, 'get_logs')).toBe(1);
    await rejectCall(page, 'get_logs', { code: 'io', message: 'log non leggibile', detail: null });
    await page.getByTestId('inspector-pane').getByRole('button', { name: 'Riprova' }).click();
    await expect.poll(() => pendingCount(page, 'get_logs')).toBe(1);
    await emitEvent(page, 'log://line', 'riga-d');
    // il core restituisce solo la coda, riga appena arrivata compresa
    await resolveCall(page, 'get_logs', ['riga-b', 'riga-c', 'riga-d']);

    await expect
      .poll(async () => (await page.getByTestId('inspector-pane').innerText()).match(/riga-[a-d]/g))
      .toEqual(['riga-b', 'riga-c', 'riga-d']);
  });
});

test.describe('Secondo giro: bozza, porta e disposizione', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('la bozza non salvata trattiene anche il cambio di schermata', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/?view=library');
    const input = page.getByTestId('library-detail-pane').locator('input:not([disabled])').first();
    await input.fill('12345');
    const modal = page.getByTestId('confirm-modal');

    const routes: [string, () => Promise<void>][] = [
      ['barra laterale', () => page.getByTestId('nav-monitor').click()],
      [
        'Ctrl+K',
        async () => {
          await page.keyboard.press('Control+K');
          await page.getByTestId('command-palette').getByText('Vai a Chat rapida').click();
        },
      ],
      ['pulsante Avvia', () => page.getByTestId('library-detail-pane').getByRole('button', { name: 'Avvia' }).click()],
    ];
    for (const [label, go] of routes) {
      await go();
      await expect(modal, label).toBeVisible();
      await modal.getByRole('button', { name: 'Annulla' }).click();
      await expect(page.getByTestId('library-view'), label).toBeVisible();
      await expect(input, label).toHaveValue('12345');
    }

    await page.getByTestId('nav-settings').click();
    await page.getByTestId('confirm-modal-ok').click();
    await expect(page.getByTestId('settings-view')).toBeVisible();
    // lasciata la Libreria non resta nessun blocco
    await page.getByTestId('nav-monitor').click();
    await expect(page.getByTestId('run-state-pill')).toBeVisible();
  });

  test('con una bozza non salvata Avvia chiede prima di avviare', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/?view=library');
    await page.getByTestId('library-detail-pane').locator('input:not([disabled])').first().fill('12345');
    const start = page.getByTestId('library-detail-pane').getByRole('button', { name: 'Avvia' });
    const modal = page.getByTestId('confirm-modal');

    await start.click();
    await expect(modal).toBeVisible();
    expect(await fakeCalls(page, 'start_model')).toHaveLength(0);
    await modal.getByRole('button', { name: 'Annulla' }).click();
    await page.waitForTimeout(200);
    expect(await fakeCalls(page, 'start_model')).toHaveLength(0);
    await expect(page.getByTestId('library-view')).toBeVisible();

    await start.click();
    await page.getByTestId('confirm-modal-ok').click();
    await expect.poll(async () => (await fakeCalls(page, 'start_model')).length).toBe(1);
    await expect(page.getByTestId('library-view')).toHaveCount(0);
  });

  test('modello nuovo con contesto non noto: si salva con null', async ({ page }) => {
    const suggestedManifest = {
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
    await installFakeCore(page, {
      responses: {
        discover_models: [
          { path: 'C:\\llm\\nuovo.gguf', engineGuess: 'llamacpp', sizeBytes: 1000, suggestedManifest, unavailableReason: null },
        ],
      },
    });
    await page.goto('/?view=library');
    await page.getByTestId('configure-discovered-btn').click();
    await expect(page.getByTestId('discovered-context-input')).toHaveValue('');
    await page.getByTestId('save-discovered-btn').click();
    await expect.poll(async () => (await fakeCalls(page, 'save_manifest')).length).toBe(1);
    expect((await fakeCalls(page, 'save_manifest'))[0].args).toMatchObject({
      manifest: { settings: { contextTokens: null } },
    });
  });

  test('modello nuovo senza manifesto suggerito: porta vuota e obbligatoria', async ({ page }) => {
    await installFakeCore(page, {
      responses: {
        discover_models: [
          { path: 'C:\\llm\\nuovo.gguf', engineGuess: 'llamacpp', sizeBytes: 1000, suggestedManifest: null, unavailableReason: 'Nessun motore per questa architettura' },
        ],
      },
    });
    await page.goto('/?view=library');
    await page.getByTestId('configure-discovered-btn').click();
    const port = page.getByTestId('discovered-port-input');
    await expect(port).toHaveValue('');
    await expect(port).toHaveAttribute('required', '');
    await expect(page.getByTestId('save-discovered-btn')).toBeDisabled();
    await expect(page.getByTestId('discovered-no-manifest')).toContainText('Nessun motore per questa architettura');
    await expect(page.getByTestId('discovered-context-input')).toHaveValue('');
    await expect(page.getByTestId('discovered-context-input')).toHaveAttribute('placeholder', 'non noto');
    // Senza manifesto suggerito il profilo non si può comporre: campi spenti e salvataggio negato
    await expect(page.getByRole('button', { name: 'Salva profilo nella libreria' })).toBeDisabled();
    await expect(port).toBeDisabled();
  });

  test('Velocità: dettagli a destra ed etichetta Calcolato della sua misura', async ({ page }) => {
    const run = (id: string, at: string) => ({
      id,
      modelId: 'alfa',
      at,
      engineVersion: '1.0',
      promptTokens: 512,
      outputTokens: 128,
      prefillTps: 900,
      decodeTps: 90,
      ttftMs: 300,
      peakTempC: 60,
      peakVramBytes: 4_000_000_000,
      derived: ['ttftMs'],
      promptVersion: 2,
    });
    await installFakeCore(page, {
      responses: { list_bench: [run('a', '2026-12-29T12:00:00'), run('b', '2026-12-28T12:00:00')] },
    });
    await page.goto('/?view=bench');
    // La marcatura sta accanto alla sua misura, nella classifica e nel confronto
    const view = page.getByTestId('bench-view');
    await view.getByRole('button', { name: 'Primo token', exact: true }).click();
    const ranking = page.getByTestId('bench-cross-model').locator('.rk .v').first();
    await expect(ranking.locator('small')).toHaveText('calcolato');
    const values = page.getByTestId('bench-same-model').locator('dt:has-text("Primo token") + dd');
    const tag = values.locator('small');
    await expect(tag).toHaveText('calcolato');
    expect((await tag.boundingBox())!.width).toBeLessThan((await values.boundingBox())!.width / 2);
    await expect(page.getByTestId('bench-same-model').locator('dt:has-text("Decode") + dd small')).toHaveCount(0);
  });
});

test.describe('Secondo giro: istanze del terminale vive quanto la sessione', () => {
  test.use({ viewport: { width: 1440, height: 1100 } });

  const pasteStub = async (page: Page) =>
    page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: async () => 'riga1\nriga2', writeText: async () => {} },
      });
    });
  const lastWrite = async (page: Page) =>
    (await fakeCalls(page, 'terminal_write')).at(-1)?.args.data as string | undefined;
  const send = (page: Page, text: string) =>
    emitEvent(page, 'terminal://data', { id: 't-1', dataBase64: b64(text) });
  const bulk = `${'x'.repeat(78)}\r\n`.repeat(4000); // oltre 300 KB

  for (const [label, modes] of [
    ['incolla protetto', '\x1b[?2004h'],
    ['schermo alternativo', '\x1b[?1049h\x1b[?2004h'],
  ] as const) {
    test(`${label}: resta dopo oltre 300 KB, cambio schermata e ritorno`, async ({ page }) => {
      await pasteStub(page);
      await installFakeCore(page, { responses: { open_harness: session } });
      await openTerminal(page);
      await send(page, modes);
      await send(page, 'inizio-sessione\r\n');
      await send(page, bulk);
      await send(page, 'fine-uscita');
      await expect(page.locator('.xterm-rows')).toContainText('fine-uscita');

      await page.getByTestId('nav-settings').click();
      await expect(page.getByTestId('settings-view')).toBeVisible();
      await send(page, '\r\nscritto-altrove');
      await page.getByTestId('nav-harnesses').click();
      await expect(page.locator('.xterm-rows')).toContainText('scritto-altrove');

      await page.getByRole('button', { name: 'Incolla' }).click();
      await expect.poll(() => lastWrite(page)).toBe('\x1b[200~riga1\rriga2\x1b[201~');
      if (label === 'schermo alternativo') {
        // uscendo dallo schermo alternativo torna quello normale: l'istanza è la stessa
        await send(page, '\x1b[?1049l\r\ndi-nuovo-normale');
        await expect(page.locator('.xterm-rows')).toContainText('di-nuovo-normale');
        await expect(page.locator('.xterm-rows')).not.toContainText('scritto-altrove');
      }
    });
  }

  test('una domanda del programma (ESC[6n) ha risposta a riquadro nascosto', async ({ page }) => {
    await installFakeCore(page, { responses: { open_harness: session } });
    await openTerminal(page);
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('xterm-pane')).toHaveCount(0);
    await send(page, 'abc\x1b[6n');
    await expect.poll(() => lastWrite(page)).toBe('\x1b[1;4R');
  });

  test('risponde anche una sessione il cui riquadro non è mai stato mostrato', async ({ page }) => {
    await installFakeCore(page, { responses: { list_terminals: [session] } });
    await page.goto('/?view=settings');
    await expect(page.locator('.app-shell')).toHaveAttribute('data-terminal-instances', '1');
    await send(page, '\x1b[6n');
    await expect.poll(() => lastWrite(page)).toBe('\x1b[1;1R');
  });

  test('chiudendo la sessione non resta nessuna istanza', async ({ page }) => {
    await installFakeCore(page, { responses: { open_harness: session } });
    await openTerminal(page);
    const shell = page.locator('.app-shell');
    await expect(shell).toHaveAttribute('data-terminal-instances', '1');
    await page.getByTestId('nav-settings').click();
    await expect(shell).toHaveAttribute('data-terminal-instances', '1');
    await page.getByTestId('nav-harnesses').click();
    await page.getByRole('button', { name: 'Chiudi terminale Claude Code' }).click();
    await page.getByTestId('confirm-modal-ok').click();
    await expect(shell).toHaveAttribute('data-terminal-instances', '0');
    await expect(page.locator('.xterm')).toHaveCount(0);
    await send(page, 'dopo-la-chiusura\x1b[6n');
    await page.waitForTimeout(200);
    expect(await fakeCalls(page, 'terminal_write')).toHaveLength(0);
    await expect(shell).toHaveAttribute('data-terminal-instances', '0');
  });
});

test('il motore esterno compare quando parte e sparisce quando si chiude', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  const button = page.getByRole('button', { name: /Motore esterno rilevato/ });
  await expect(button).toHaveCount(0);
  const set = (value: unknown) =>
    page.evaluate((v) => (window as unknown as { __FAKE__: { setResponse(c: string, v: unknown): void } }).__FAKE__.setResponse('list_external_engines', v), value);
  await set([{ pid: 4242, engine: 'llamacpp', port: 9199, command: 'llama-server.exe', startedAt: '2026-12-29T15:00:00Z' }]);
  await expect(button).toBeVisible({ timeout: 8000 });
  await set([]);
  await expect(button).toHaveCount(0, { timeout: 8000 });
});

test('la lettura del prompt mostra il valore dell\'ultima richiesta', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      get_run_state: { state: 'ready', modelId: 'alfa', startedAt: '2026-12-29T15:00:00Z', readyAt: null, pid: 10, owned: true, port: 9101 },
    },
  });
  await page.goto('/');
  await expect(page.getByTestId('prefill-waiting')).toBeVisible();
  await emitEvent(page, 'request://update', {
    id: '1-1', at: '2026-12-29T15:01:00Z', promptTokens: 100, outputTokens: 20, prefillTps: 812, decodeTps: 50,
    ttftMs: null, durationMs: 900, status: 'done', cachedTokens: null, draftAcceptance: null, finishReason: null, hitRate: null, path: null, derived: [],
  });
  await expect(page.getByTestId('last-prefill')).toContainText('812');
  await expect(page.getByText('ultima richiesta', { exact: true })).toBeVisible();
});
