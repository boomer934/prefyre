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
  await expect(page.getByTestId('active-model-title')).toHaveText('lanterna-2');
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
  await expect(page.getByTestId('active-model-title')).toHaveText('Motore esterno (sola lettura)');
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
  await expect(note).toContainText('vuoto');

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
  await page.getByRole('button', { name: /claude-code/ }).first().click();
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

  const metaLine = page.getByTestId('header-meta-line');
  await expect(metaLine).not.toContainText('ctx');
  await expect(metaLine).not.toContainText('Non disponibile ctx');

  // Tick con inference = null: ancora nessun "ctx"
  await emitEvent(page, 'telemetry://tick', tick({ inference: null }));
  await expect(metaLine).not.toContainText('ctx');

  // Tick con contextTotal dal vivo (64512 -> 63K in Contesto attivo)
  await emitEvent(
    page,
    'telemetry://tick',
    tick({ inference: inference({ contextUsed: 763, contextTotal: 64512, decodeTps: 35.6 }) }),
  );
  await expect(metaLine).toContainText('64.512 ctx');
  await expect(metaLine).not.toContainText('Non disponibile ctx');

  // Con contesto nel manifesto diverso dal live, prevale il valore dal vivo
  await emitEvent(page, 'run://state', readyState('ollama-sassolino', { port: 11435, pid: 7777 }));
  await expect(metaLine).toContainText('16.384 ctx');
  await emitEvent(
    page,
    'telemetry://tick',
    tick({ inference: inference({ contextUsed: 500, contextTotal: 32768, decodeTps: 28.1 }) }),
  );
  await expect(metaLine).toContainText('32.768 ctx');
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
  await page.getByTestId('dock-tab-engine').click();

  const convCache = page.getByTestId('engine-conv-cache');
  await expect(convCache).toBeVisible();
  await expect(page.getByTestId('conv-cache-ram')).toHaveText('Non disp.');
  await expect(page.getByTestId('conv-cache-disk')).toHaveText('Non disp.');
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
  await expect(page.getByTestId('conv-cache-ram')).toHaveText('1,7 GB / 2,5 GB');
  await expect(page.getByTestId('conv-cache-disk')).toHaveText('5 conv · 3,1 GB / 8,0 GB');
});

for (const vp of [
  { width: 1280, height: 800 },
  { width: 2560, height: 1440 },
]) {
  test(`Punto 5 (${vp.width}x${vp.height}): avviso non copre testo o comandi e non sposta né ridimensiona il terminale`, async ({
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

    const lane = page.getByTestId('toast-lane');
    for (const view of ['monitor', 'library', 'harnesses', 'bench', 'chat', 'settings'] as const) {
      await page.getByTestId(`nav-${view}`).click();
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
      );
      const stageBoxBefore = (await page.locator('.stage').boundingBox())!;
      const h1Before = (await page.locator('h1').first().boundingBox())!;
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

      const toast = page.locator('.toast-item').first();
      await expect(toast).toBeVisible();
      if (view === 'bench') {
        await expect(toast).toContainText('Prova di velocità completata');
      }

      const stageBoxAfter = (await page.locator('.stage').boundingBox())!;
      const h1After = (await page.locator('h1').first().boundingBox())!;
      expect(stageBoxAfter.y, view).toBeCloseTo(stageBoxBefore.y, 1);
      expect(stageBoxAfter.height, view).toBeCloseTo(stageBoxBefore.height, 1);
      expect(h1After.y, view).toBeCloseTo(h1Before.y, 1);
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

      const overlaps = await toast.evaluate((el) => {
        const t = el.getBoundingClientRect();
        const hits: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          if (!node.textContent?.trim()) continue;
          if (el.contains(node)) continue;
          const parent = node.parentElement;
          if (!parent) continue;
          const st = getComputedStyle(parent);
          if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) {
            if (r.width > 0 && r.height > 0 && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top) {
              hits.push(`text:${node.textContent.trim().slice(0, 40)}`);
            }
          }
        }
        for (const c of document.querySelectorAll('button, select, input, textarea, a[href], [role="tab"], [role="listbox"]')) {
          if (el.contains(c)) continue;
          const r = c.getBoundingClientRect();
          if (r.width > 0 && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top) {
            hits.push(`ctrl:${c.textContent?.trim() || c.tagName}`);
          }
        }
        return hits;
      });
      expect(overlaps, `${view} @ ${vp.width}x${vp.height}`).toEqual([]);

      await toast.getByRole('button', { name: 'Chiudi notifica' }).click();
      await expect(page.locator('.toast-item')).toHaveCount(0);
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
    await page.goto('/');

    const specs = page.getByTestId('sidebar-model-specs');
    await expect(specs).toHaveCount(3);
    const check = await specs.evaluateAll((els) =>
      els.map((el) => {
        const st = getComputedStyle(el);
        const items = [...el.querySelectorAll('.meta-spec-item')].map((item) => ({
          text: item.textContent?.trim(),
          overflow: item.scrollWidth > item.clientWidth + 1,
          ellipsis: getComputedStyle(item).textOverflow === 'ellipsis',
        }));
        return {
          text: el.textContent?.trim(),
          overflow: el.scrollWidth > el.clientWidth + 1,
          ellipsis: st.textOverflow === 'ellipsis',
          items,
        };
      }),
    );
    for (const row of check) {
      expect(row.overflow, row.text).toBe(false);
      expect(row.ellipsis, row.text).toBe(false);
      for (const item of row.items) {
        expect(item.overflow, `${row.text} -> ${item.text}`).toBe(false);
        expect(item.ellipsis, `${row.text} -> ${item.text}`).toBe(false);
      }
    }
    const allText = await page.getByTestId('startable-models-list').innerText();
    expect(allText).toContain('Q4_K_M');
    expect(allText).toContain('4,4 GB');
    expect(allText).toContain('Q6_K');
    expect(allText).toContain('3,2 GB');
    expect(allText).toContain('STQ');
    expect(allText).toContain('23,7 GB');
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

    const wrapped = await page.locator('.full-table .val-nowrap').evaluateAll((els) =>
      els
        .filter((el) => el.getClientRects().length !== 1)
        .map((el) => ({ text: el.textContent?.trim(), lines: el.getClientRects().length })),
    );
    expect(wrapped).toEqual([]);

    const tableOverflow = await page
      .locator('.table-wrap')
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(tableOverflow).toBe(false);

    if (vp.width > 1320) {
      const railBox = (await page.locator('nav.rail').boundingBox())!;
      const badgeBox = (await page.getByTestId('sidebar-mini-flow').boundingBox())!;
      expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(railBox.x + railBox.width + 1);
    }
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
    const recent = page.locator('.recent-folders');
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
    await page.goto('/');
    await page.getByTestId('open-theme-picker').click();
    const modal = page.getByTestId('theme-picker-modal');
    await expect(modal).toBeVisible();

    const cards = await modal.locator('.preset-card').evaluateAll((els) =>
      els.map((card) => {
        const name = card.querySelector('.preset-name')!;
        const char = card.querySelector('.preset-char')!;
        return {
          nameText: name.textContent?.trim(),
          nameOverflow: name.scrollWidth > name.clientWidth + 1,
          charText: char.textContent?.trim(),
          charOverflow: char.scrollWidth > char.clientWidth + 1,
          charEllipsis: getComputedStyle(char).textOverflow === 'ellipsis',
        };
      }),
    );
    expect(cards).toHaveLength(8);
    for (const c of cards) {
      expect(c.nameOverflow, c.nameText).toBe(false);
      expect(c.charOverflow, c.charText).toBe(false);
      expect(c.charEllipsis, c.charText).toBe(false);
    }

    const crLine = modal.locator('.custom-cr-line');
    await expect(crLine).toContainText('Contrasto minimo:');
    await expect(crLine).toContainText('Velo di contrasto attivo');
    const crSpans = await crLine.locator('span').evaluateAll((els) =>
      els.map((el) => ({
        text: el.textContent?.trim(),
        lines: el.getClientRects().length,
        overflow: el.scrollWidth > el.clientWidth + 1,
      })),
    );
    expect(crSpans.length).toBeGreaterThanOrEqual(2);
    for (const sp of crSpans) {
      expect(sp.lines, sp.text).toBe(1);
      expect(sp.overflow, sp.text).toBe(false);
    }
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
    },
  });
  await page.goto('/?view=harnesses');

  // Testo vuoto di Harness cita anche Antigravity con la sua azione corretta
  const emptyHint = page.getByTestId('terminals-empty-hint');
  await expect(emptyHint).toBeVisible();
  await expect(emptyHint).toContainText('Antigravity');
  await expect(emptyHint).toContainText('“Apri finestra” su Antigravity');
  await expect(emptyHint).toContainText('Claude Code');
  await expect(emptyHint).toContainText('OpenCode');
  await expect(emptyHint).toContainText('DeepSeek Harness');
  await expect(emptyHint).toContainText('Hermes');

  // Apri terminale attivo e clicca il trigger di chiusura
  await page.getByTestId('open-harness-claude-code').click();
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Chiudi terminale claude-code' });
  await trigger.focus();
  await trigger.click();

  const dialog = page.getByRole('dialog');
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
  expect(ariaMeta.descParts.join(' ')).toContain('claude-code');
  expect(ariaMeta.descParts.join(' ')).toContain('processo viene interrotto');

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
