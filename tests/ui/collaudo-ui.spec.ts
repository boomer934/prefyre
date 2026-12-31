import { expect, test } from '@playwright/test';
import { emitEvent, fakeCalls, inference, installFakeCore, readyState, tick } from './helpers/fakeTauri';

function makeModel(overrides: {
  id: string;
  name: string;
  engine?: 'basalt' | 'llamacpp' | 'fermion' | 'strata' | 'ollama' | 'custom';
  port?: number;
  anthropic?: boolean;
  contextTokens?: number | null;
  kvType?: string | null;
  quantization?: string | null;
  sizeBytes?: number | null;
  bestDecodeTps?: number | null;
}) {
  const port = overrides.port ?? 9101;
  return {
    manifest: {
      schemaVersion: 1,
      id: overrides.id,
      name: overrides.name,
      description: null,
      engine: overrides.engine ?? 'llamacpp',
      modelFiles: [`C:\\llm\\${overrides.id}.gguf`],
      engineConfigPath: null,
      launch: { exe: 'engine.exe', args: [], cwd: null, env: {} },
      endpoint: {
        host: '127.0.0.1',
        port,
        healthPath: '/health',
        servedModel: overrides.id,
        openai: true,
        anthropic: overrides.anthropic ?? false,
      },
      settings: {
        port,
        contextTokens: overrides.contextTokens === undefined ? 32768 : overrides.contextTokens,
        kvType: overrides.kvType === undefined ? 'q8_0' : overrides.kvType,
        temperature: 0.6,
        topP: 0.95,
        topK: 40,
        minP: 0.05,
        reasoningEffort: null,
        maxOutputTokens: 4096,
      },
      capabilities: { tools: true, vision: false, reasoning: false },
      quantization: overrides.quantization === undefined ? 'Q6_K' : overrides.quantization,
      tags: [],
    },
    issues: [],
    startable: true,
    favorite: false,
    editableSettings: ['port', 'contextTokens'],
    sizeBytes: overrides.sizeBytes === undefined ? 3_000_000_000 : overrides.sizeBytes,
    lastUsedAt: null,
    lastTestedAt: null,
    bestDecodeTps: overrides.bestDecodeTps === undefined ? null : overrides.bestDecodeTps,
  };
}

test('Punto 1: "Apri in Claude Code" appare solo se endpoint.anthropic è true', async ({ page }) => {
  const basalt = makeModel({
    id: 'basalt-claude',
    name: 'Basalt Anthropic',
    engine: 'basalt',
    port: 8080,
    anthropic: true,
  });
  const fermion = makeModel({
    id: 'fermion-lanterna',
    name: 'lanterna-2',
    engine: 'fermion',
    port: 8000,
    anthropic: false,
  });

  await installFakeCore(page, {
    responses: {
      list_models: [basalt, fermion],
      get_run_state: readyState('basalt-claude', { port: 8080 }),
    },
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Apri in Claude Code' })).toBeVisible();

  // Con Fermion (endpoint.anthropic = false) l'azione non compare
  await page.evaluate(() => {
    (window as unknown as { __FAKE__: { emit: (e: string, p: unknown) => void } }).__FAKE__.emit(
      'run://state',
      {
        state: 'ready',
        modelId: 'fermion-lanterna',
        startedAt: '2026-12-29T15:00:00Z',
        readyAt: '2026-12-29T15:00:10Z',
        pid: 4321,
        owned: true,
        port: 8000,
      },
    );
  });
  await expect(page.getByTestId('model-switcher-trigger')).toContainText('lanterna-2');
  await expect(page.getByRole('button', { name: 'Apri in Claude Code' })).toHaveCount(0);

  // Con motore esterno senza modello abbinato (modelId = null) l'azione non compare
  await page.evaluate(() => {
    (window as unknown as { __FAKE__: { emit: (e: string, p: unknown) => void } }).__FAKE__.emit(
      'run://state',
      {
        state: 'ready',
        modelId: null,
        startedAt: '2026-12-29T15:00:00Z',
        readyAt: null,
        pid: 5432,
        owned: false,
        port: 8081,
      },
    );
  });
  await expect(page.getByTestId('model-switcher-trigger')).toContainText('Motore esterno');
  await expect(page.getByTestId('external-note')).toContainText('sola lettura');
  await expect(page.getByRole('button', { name: 'Apri in Claude Code' })).toHaveCount(0);
});

test('Punto 2: nota discreta sopra il terminale solo per DeepSeek Harness, senza token né URL', async ({ page }) => {
  const deepseekSession = {
    id: 't-ds',
    harnessId: 'deepseek-harness',
    modelId: null,
    cwd: 'D:\\Progetti\\Prova',
    startedAt: '2026-12-29T15:00:00Z',
    alive: true,
  };
  const claudeSession = {
    id: 't-cc',
    harnessId: 'claude-code',
    modelId: null,
    cwd: 'D:\\Progetti\\Prova',
    startedAt: '2026-12-29T15:01:00Z',
    alive: true,
  };

  await installFakeCore(page, {
    responses: {
      list_harnesses: [
        {
          id: 'deepseek-harness',
          name: 'DeepSeek Harness',
          installed: true,
          version: '0.4.0-rc.1',
          exePath: null,
          mode: 'embedded',
          localModels: 'supported',
          link: 'session',
          configuredForModelId: null,
          note: null,
        },
        {
          id: 'claude-code',
          name: 'Claude Code',
          installed: true,
          version: '2.1.358',
          exePath: null,
          mode: 'embedded',
          localModels: 'supported',
          link: 'session',
          configuredForModelId: null,
          note: null,
        },
      ],
      list_terminals: [deepseekSession, claudeSession],
    },
  });
  await page.goto('/?view=harnesses');

  const note = page.getByTestId('deepseek-browser-note');
  await expect(note).toBeVisible();
  await expect(note).toContainText('DeepSeek Harness lavora nel browser');
  await expect(note).toContainText('resta aperto per tenere acceso il server locale');

  const noteBox = (await note.boundingBox())!;
  const hostBox = (await page.locator('.xterm-host').boundingBox())!;
  expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(hostBox.y + 1);

  const termSectionHtml = await page.getByTestId('terminals-section').innerHTML();
  const termSectionText = await page.getByTestId('terminals-section').innerText();
  expect(termSectionText.toLowerCase()).not.toContain('token');
  expect(termSectionHtml.toLowerCase()).not.toContain('token');
  expect(termSectionText).not.toContain('http://');
  expect(termSectionText).not.toContain('https://');
  expect(termSectionHtml).not.toContain('PREFYRE_API_KEY');

  // Altro harness: la nota non compare
  await page.getByRole('navigation', { name: 'Schede terminale' }).getByRole('button', { name: /^Claude Code ·/ }).click();
  await expect(page.getByTestId('deepseek-browser-note')).toHaveCount(0);
});

test('Punto 3: contesto nell’intestazione Ollama usa il valore dal vivo o omette ctx', async ({ page }) => {
  const ollamaNoManifestCtx = makeModel({
    id: 'ollama-prova',
    name: 'vista3-vl:4b-instruct',
    engine: 'ollama',
    port: 11434,
    contextTokens: null,
    kvType: null,
  });
  const ollamaWithManifestCtx = makeModel({
    id: 'ollama-sassolino',
    name: 'sassolino-1.5-9b',
    engine: 'ollama',
    port: 11435,
    contextTokens: 16384,
    kvType: null,
  });

  await installFakeCore(page, {
    responses: {
      list_models: [ollamaNoManifestCtx, ollamaWithManifestCtx],
      get_run_state: readyState('ollama-prova', { port: 11434 }),
      get_history: [],
    },
  });
  await page.goto('/');

  const context = page
    .getByRole('region', { name: 'Metriche di inferenza dal vivo' })
    .locator('dl > div')
    .filter({ hasText: 'Contesto attivo' });
  // Senza valore dal vivo non compare nessun totale
  await expect(context).toBeVisible();
  await expect(context).not.toContainText(/\d+K/);

  await emitEvent(page, 'telemetry://tick', tick({ inference: null }));
  await expect(context).not.toContainText(/\d+K/);

  await emitEvent(
    page,
    'telemetry://tick',
    tick({ inference: inference({ contextUsed: 763, contextTotal: 64512, decodeTps: 35.6 }) }),
  );
  await expect(context).toContainText(/763\s*di 63K/);

  // Con contesto nel manifesto diverso dal live, prevale il valore dal vivo
  await emitEvent(page, 'run://state', readyState('ollama-sassolino', { port: 11435, pid: 7777 }));
  await emitEvent(
    page,
    'telemetry://tick',
    tick({ inference: inference({ contextUsed: 500, contextTotal: 32768, decodeTps: 28.1 }) }),
  );
  await expect(context).toContainText(/500\s*di 32K/);
  await expect(context).not.toContainText('di 16K');
});

test('Punto 4: cache conversazioni mostra "Non disp." senza "/ 0,0 GB" e mantiene i valori reali', async ({
  page,
}) => {
  const basalt = makeModel({
    id: 'basalt-turbo',
    name: 'Basalt Turbo',
    engine: 'basalt',
    port: 8080,
    anthropic: true,
  });

  await installFakeCore(page, {
    responses: {
      list_models: [basalt],
      get_run_state: readyState('basalt-turbo', { port: 8080 }),
      get_history: [
        tick({
          conversationCache: {
            parked: null,
            bytes: null,
            budgetBytes: 0,
            evictions: null,
            restores: null,
            restoredTokens: null,
            diskConversations: null,
            diskBytes: null,
            diskBudgetBytes: 0,
          },
        }),
      ],
    },
  });
  await page.goto('/');
  await page.keyboard.press('Control+i');
  await page.getByTestId('dock-tab-engine').click();

  const convCache = page.getByTestId('engine-conv-cache');
  await expect(convCache).toBeVisible();
  const ram = convCache.locator('dt:has-text("In memoria") + dd');
  const disk = convCache.locator('dt:has-text("Su disco") + dd');
  await expect(ram).toHaveText('Non disp. · Non disp.');
  await expect(disk).toHaveText('Non disp. · Non disp.');
  await expect(convCache).not.toContainText('/ 0,0 GB');

  // Con valori reali presenti la visualizzazione normale resta invariata
  const GB = 1024 ** 3;
  await emitEvent(
    page,
    'telemetry://tick',
    tick({
      conversationCache: {
        parked: 3,
        bytes: Math.round(1.65 * GB),
        budgetBytes: Math.round(2.5 * GB),
        evictions: 1,
        restores: 7,
        restoredTokens: 64210,
        diskConversations: 5,
        diskBytes: Math.round(3.1 * GB),
        diskBudgetBytes: Math.round(8.0 * GB),
      },
    }),
  );
  await expect(ram).toHaveText('3 conv · 1,7 GB / 2,5 GB');
  await expect(disk).toHaveText('5 conv · 3,1 GB / 8,0 GB');
});

for (const vp of [
  { width: 1280, height: 800 },
  { width: 2560, height: 1440 },
]) {
  test(`Punto 5 (${vp.width}x${vp.height}): avviso non copre comandi e non sposta né ridimensiona il terminale`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    const basalt = makeModel({
      id: 'basalt-turbo',
      name: 'aurora-32b-custom-stq-8gb-turbo',
      engine: 'basalt',
      port: 8080,
      anthropic: true,
    });
    const session = {
      id: 't-1',
      harnessId: 'claude-code',
      modelId: 'basalt-turbo',
      cwd: 'D:\\Progetti\\Prova',
      startedAt: '2026-12-29T15:00:00Z',
      alive: true,
    };
    const benchDone = {
      id: 'b-new',
      modelId: 'basalt-turbo',
      at: '2026-12-29T20:17:22Z',
      engineVersion: '0.11.0',
      promptTokens: 877,
      outputTokens: 256,
      prefillTps: 632,
      decodeTps: 104.4,
      ttftMs: 1400,
      peakTempC: 53,
      peakVramBytes: Math.round(7.0 * 1024 ** 3),
      derived: ['ttftMs'],
      promptVersion: 2,
    };

    await installFakeCore(page, {
      responses: {
        list_models: [basalt],
        list_terminals: [session],
        get_run_state: readyState('basalt-turbo', { port: 8080 }),
        run_bench: benchDone,
        list_bench: [benchDone],
      },
    });
    await page.goto('/');

    const lane = page.getByTestId('toast-stack');
    for (const view of ['monitor', 'library', 'harnesses', 'bench', 'chat', 'settings'] as const) {
      await page.getByTestId(`nav-${view}`).click();
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
      );
      const stageBoxBefore = (await page.locator('.main').boundingBox())!;
      // chat e terminale aperto non hanno un titolo di pagina: lì l'ancora è il loro contenuto
      const anchor =
        view === 'chat'
          ? page.getByTestId('chat-input')
          : view === 'harnesses'
            ? page.getByRole('navigation', { name: 'Schede terminale' })
            : page.locator('.main h1').first();
      const h1Before = (await anchor.boundingBox())!;
      const term = view === 'harnesses' ? page.getByTestId('xterm-pane') : null;
      const termBefore = term ? (await term.boundingBox())! : null;

      if (view === 'bench') {
        await page.getByTestId('run-bench-btn').click();
      } else {
        await emitEvent(page, 'run://state', {
          state: 'starting',
          modelId: 'basalt-turbo',
          startedAt: '2026-12-29T15:00:00Z',
          phase: 'Avvio',
          progress: null,
        });
        await emitEvent(page, 'run://state', readyState('basalt-turbo', { port: 8080 }));
      }

      const toast = lane.locator('.toast').first();
      await expect(toast).toBeVisible();
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
      );
      if (view === 'bench') {
        await expect(toast).toContainText('Prova di velocità completata');
      }

      const stageBoxAfter = (await page.locator('.main').boundingBox())!;
      const h1After = (await anchor.boundingBox())!;
      expect(stageBoxAfter.y, view).toBeCloseTo(stageBoxBefore.y, 1);
            // In chat il campo di scrittura sale per non finire sotto l'avviso: resta intero e scoperto (sotto)
      if (view !== 'chat') expect(h1After.y, view).toBeCloseTo(h1Before.y, 1);
      expect(h1After.x, view).toBeCloseTo(h1Before.x, 1);
      if (term && termBefore) {
        const termAfter = (await term.boundingBox())!;
        expect(termAfter.height, view).toBeCloseTo(termBefore.height, 1);
        expect(termAfter.width, view).toBeCloseTo(termBefore.width, 1);
      }

      const laneBox = (await lane.boundingBox())!;
      const toastBox = (await toast.boundingBox())!;
      expect(toastBox.y).toBeGreaterThanOrEqual(laneBox.y - 1);
      expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(laneBox.y + laneBox.height + 1);

      // il tempo di scansare un eventuale comando
      await page.waitForTimeout(450);
      const overlaps = await toast.evaluate((el) => {
        const t = el.getBoundingClientRect();
        const hits: string[] = [];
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
        // un avviso normale galleggia per pochi secondi: può passare sul testo, mai sui comandi
        for (const c of document.querySelectorAll('button, select, input, textarea, a[href], [role="tab"], [role="listbox"]')) {
          if (el.contains(c)) continue;
          const r = c.getBoundingClientRect();
          if (r.width > 0 && covers(r, c.parentElement)) {
            hits.push(`ctrl:${c.textContent?.trim() || c.tagName}`);
          }
        }
        return hits;
      });
      expect(overlaps, `${view} @ ${vp.width}x${vp.height}`).toEqual([]);

      await toast.getByRole('button', { name: 'Chiudi notifica' }).click();
      await expect(page.locator('.toast')).toHaveCount(0);
    }
  });
}

for (const vp of [
  { width: 1280, height: 800 },
  { width: 2560, height: 1440 },
]) {
  test(`Punto 6a (${vp.width}x${vp.height}): quantizzazione e dimensione non tagliate nella Libreria laterale`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    const models = [
      makeModel({
        id: 'ollama-vista3-vl',
        name: 'Vista3 VL 4B Instruct',
        engine: 'ollama',
        port: 11434,
        contextTokens: null,
        quantization: 'Q4_K_M',
        sizeBytes: Math.round(4.4 * 1024 ** 3),
        bestDecodeTps: null,
      }),
      makeModel({
        id: 'llama-pico',
        name: 'Laboratorio-Esempio-Lab-Pico2.0-4B',
        engine: 'llamacpp',
        port: 8091,
        contextTokens: 131072,
        quantization: 'Q6_K',
        sizeBytes: Math.round(3.2 * 1024 ** 3),
        bestDecodeTps: null,
      }),
      makeModel({
        id: 'basalt-stq',
        name: 'aurora-32b-custom-stq-8gb-turbo',
        engine: 'basalt',
        port: 8080,
        contextTokens: 262144,
        quantization: 'STQ',
        sizeBytes: Math.round(23.7 * 1024 ** 3),
        bestDecodeTps: null,
      }),
    ];
    await installFakeCore(page, { responses: { list_models: models } });
    await page.goto('/?view=library');

    const list = page.getByTestId('library-full-list');
    for (const text of ['Q4_K_M', '4,4 GB', 'Q6_K', '3,2 GB', 'STQ', '23,7 GB']) {
      await expect(list).toContainText(text);
    }
    const cut = await list.locator('.sub, .nm-full').evaluateAll((els) =>
      els
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent?.trim()),
    );
    expect(cut).toEqual([]);
  });

  test(`Punto 6b (${vp.width}x${vp.height}): numeri e unità non spezzati nello Storico prove`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    const basalt = makeModel({
      id: 'aurora-32b-custom-stq-8gb-turbo',
      name: 'aurora-32b-custom-stq-8gb-turbo',
      engine: 'basalt',
      port: 8080,
    });
    const pico = makeModel({
      id: 'pico',
      name: 'Laboratorio-Esempio-Lab-Pico2.0-4B',
      engine: 'llamacpp',
      port: 8091,
    });
    await installFakeCore(page, {
      responses: {
        list_models: [basalt, pico],
        get_run_state: readyState('aurora-32b-custom-stq-8gb-turbo', { port: 8080 }),
        list_bench: [
          {
            id: 'b-1',
            modelId: 'aurora-32b-custom-stq-8gb-turbo',
            at: '2026-12-29T20:17:22',
            engineVersion: '0.11.0',
            promptTokens: 877,
            outputTokens: 256,
            prefillTps: 632,
            decodeTps: 104.4,
            ttftMs: 1400,
            peakTempC: 53,
            peakVramBytes: Math.round(7.0 * 1024 ** 3),
            derived: ['ttftMs'],
            promptVersion: 2,
          },
          {
            id: 'b-2',
            modelId: 'pico',
            at: '2026-12-29T20:16:44',
            engineVersion: 'b1',
            promptTokens: 926,
            outputTokens: 256,
            prefillTps: 1667,
            decodeTps: 57.8,
            ttftMs: 564,
            peakTempC: 55,
            peakVramBytes: Math.round(7.1 * 1024 ** 3),
            derived: ['ttftMs'],
            promptVersion: 2,
          },
        ],
      },
    });
    await page.goto('/?view=bench');

    const table = page.getByTestId('bench-view').getByRole('table').filter({ hasText: 'Primo token' });
    await expect(table.locator('tbody tr')).toHaveCount(2);
    // ogni numero con la sua unità sta su una riga sola
    const wrapped = await table.locator('tbody td.r').evaluateAll((cells) =>
      cells
        .filter((td) => {
          const range = document.createRange();
          range.selectNodeContents(td);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          return Math.max(...rects.map((r) => r.top)) - Math.min(...rects.map((r) => r.top)) > 10;
        })
        .map((td) => td.textContent?.trim()),
    );
    expect(wrapped).toEqual([]);
    expect(await table.evaluate((el) => el.parentElement!.scrollWidth > el.parentElement!.clientWidth + 1)).toBe(false);
    // la capsula del modello acceso resta dentro la finestra
    const capsule = (await page.getByTestId('model-switcher-trigger').boundingBox())!;
    expect(capsule.x + capsule.width).toBeLessThanOrEqual(vp.width);
  });

  test(`Punto 6c (${vp.width}x${vp.height}): nessuna scrollbar orizzontale nella riga Recenti di Harness`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    const recentFolders = [
      'C:\\Users\\utente\\progetti\\prova\\lavoro-collaudo',
      'C:\\Users\\utente\\progetti\\prova\\seconda-cartella-lunga',
      'C:\\Users\\utente\\progetti\\esempio\\cartella-lavoro-molto-lunga-per-verifica-overflow',
    ];
    const settings = {
      closeToTray: true,
      startWithWindows: false,
      motion: 'system',
      tempAlertC: 83,
      recentFolders,
      modelFolders: [],
      theme: { preset: 'banco-di-prova', custom: null },
    };
    const session = {
      id: 't-1',
      harnessId: 'claude-code',
      modelId: null,
      cwd: recentFolders[0],
      startedAt: '2026-12-29T15:00:00Z',
      alive: true,
    };

    // Stato senza terminali aperti
    await installFakeCore(page, { responses: { get_settings: settings, list_terminals: [] } });
    await page.goto('/?view=harnesses');
    const recent = page.locator('.li', { has: page.locator('#cwd') });
    await expect(recent).toBeVisible();
    const emptyStateCheck = await recent.evaluate((el) => ({
      scrollOverflow: el.scrollWidth > el.clientWidth + 1,
      overflowX: getComputedStyle(el).overflowX,
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    expect(emptyStateCheck.scrollOverflow).toBe(false);
    expect(['auto', 'scroll']).not.toContain(emptyStateCheck.overflowX);
    expect(emptyStateCheck.pageOverflow).toBe(false);

    // Stato compatto con terminale aperto
    await emitEvent(page, 'run://state', { state: 'idle' });
    await page.evaluate(
      (s) => {
        (window as unknown as { __FAKE__: { setResponse: (c: string, v: unknown) => void } }).__FAKE__.setResponse(
          'open_harness',
          s,
        );
      },
      session,
    );
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    await page.getByRole('button', { name: 'Nuova sessione' }).click();
    const compactCheck = await recent.evaluate((el) => ({
      scrollOverflow: el.scrollWidth > el.clientWidth + 1,
      overflowX: getComputedStyle(el).overflowX,
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    expect(compactCheck.scrollOverflow).toBe(false);
    expect(['auto', 'scroll']).not.toContain(compactCheck.overflowX);
    expect(compactCheck.pageOverflow).toBe(false);
  });

  test(`Punto 6d (${vp.width}x${vp.height}): nomi e righe non tagliati nel pannello temi`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    await installFakeCore(page, {
      responses: {
        get_settings: {
          closeToTray: true,
          startWithWindows: false,
          motion: 'system',
          tempAlertC: 83,
          recentFolders: ['D:\\Progetti\\Prova'],
          modelFolders: [],
          theme: {
            preset: 'custom',
            custom: { from: '#000000', to: '#FFFFFF', angleDeg: 145 },
          },
        },
      },
    });
    await page.goto('/?view=settings');
    await page.getByTestId('settings-view').getByRole('button', { name: 'Personalizza' }).click();
    const modal = page.getByTestId('theme-picker-modal');
    await expect(modal).toBeVisible();

    const cards = modal.locator('.themes button');
    await expect(cards).toHaveCount(8);
    const cut = await modal.locator('.themes b, .themes .sub, .gh .sub').evaluateAll((els) =>
      els
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent?.trim()),
    );
    expect(cut).toEqual([]);
    const custom = modal.locator('.gh .sub').last();
    await expect(custom).toContainText('contrasto minimo');
    await expect(custom).toContainText('per la leggibilità');
  });
}

test('Punto 7: conferma chiusura terminale accessibile (ARIA/focus trap/Esc) e testo vuoto Harness con Antigravity', async ({
  page,
}) => {
  const session = {
    id: 't-1',
    harnessId: 'claude-code',
    modelId: null,
    cwd: 'D:\\Progetti\\Prova',
    startedAt: '2026-12-29T15:00:00Z',
    alive: true,
  };

  await installFakeCore(page, {
    responses: {
      list_terminals: [],
      open_harness: session,
      list_harnesses: (['claude-code', 'antigravity'] as const).map((id) => ({
        id,
        name: id === 'antigravity' ? 'Antigravity' : 'Claude Code',
        installed: true,
        version: null,
        exePath: null,
        mode: id === 'antigravity' ? 'window' : 'embedded',
        localModels: 'supported',
        link: 'session',
        configuredForModelId: null,
        note: null,
      })),
    },
  });
  await page.goto('/?view=harnesses');

  // Senza terminali si vede la scheda dell'harness, con la sua azione
  await expect(page.getByTestId('open-harness-claude-code')).toHaveText('Apri terminale');
  await page.getByTestId('harness-card-antigravity').click();
  await expect(page.getByTestId('open-harness-antigravity')).toHaveText('Apri finestra');
  await page.getByTestId('harness-card-claude-code').click();

  // Apri terminale attivo e clicca il trigger di chiusura
  await page.getByTestId('open-harness-claude-code').click();
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Chiudi terminale Claude Code' });
  await trigger.focus();
  await trigger.click();

  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');

  const ariaMeta = await dialog.evaluate((el) => {
    const labelledBy = el.getAttribute('aria-labelledby');
    const describedBy = el.getAttribute('aria-describedby');
    const titleEl = labelledBy ? document.getElementById(labelledBy) : null;
    const descParts = (describedBy ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? null);
    return {
      labelledBy,
      titleText: titleEl?.textContent?.trim() ?? null,
      describedBy,
      descParts,
    };
  });
  expect(ariaMeta.labelledBy).toBeTruthy();
  expect(ariaMeta.titleText).toBe('Chiudere il terminale attivo?');
  expect(ariaMeta.describedBy).toBeTruthy();
  expect(ariaMeta.descParts.length).toBeGreaterThanOrEqual(2);
  expect(ariaMeta.descParts.every((p) => Boolean(p))).toBe(true);
  expect(ariaMeta.descParts.join(' ')).toContain('Claude Code');
  expect(ariaMeta.descParts.join(' ')).toContain('processo si interrompe');

  // Focus iniziale dentro il dialogo (sul pulsante Annulla)
  const cancelBtn = dialog.getByRole('button', { name: 'Annulla' });
  const confirmBtn = dialog.getByRole('button', { name: 'Chiudi terminale' });
  await expect(cancelBtn).toBeFocused();

  // Focus trap Tab / Shift+Tab
  await page.keyboard.press('Tab');
  await expect(confirmBtn).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancelBtn).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirmBtn).toBeFocused();

  // Escape chiude senza terminare e ripristina il focus sul trigger
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await fakeCalls(page, 'terminal_close')).toHaveLength(0);
  await expect(trigger).toBeFocused();
});
