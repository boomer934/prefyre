import { expect, test } from '@playwright/test';
import {
  emitEvent,
  fakeCalls,
  inference,
  installFakeCore,
  pendingCount,
  readyState,
  resolveCall,
  tick,
} from './helpers/fakeTauri';

/**
 * Test dedicati ai 6 bloccanti della revisione PR 5 (commit 98ded5e).
 */
test.describe('Controprove 6 Bloccanti PR 5', () => {
  test('Bloccante 1: contenuto terminale preservato al cambio scheda e al cambio schermata', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?view=harnesses&scenario=decode-basalt');

    // Apri primo terminale (Claude Code) e digita un comando verificabile
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    await expect(page.locator('.xterm-rows')).toContainText('Prefyre PTY');

    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('marker-bloccante-1');
    await page.keyboard.press('Enter');
    await expect(page.locator('.xterm-rows')).toContainText('marker-bloccante-1');

    // Apri una seconda scheda terminale (OpenCode), poi torna alla prima scheda
    await page.getByTestId('harness-card-opencode').click();
    await page.getByTestId('open-harness-opencode').click();
    await expect(page.locator('.xterm-rows')).toContainText('OpenCode');
    await page.getByRole('navigation', { name: 'Schede terminale' }).getByRole('button', { name: /^Claude Code ·/ }).click();
    await expect(page.locator('.xterm-rows')).toContainText('marker-bloccante-1');

    // Cambia schermata (Monitoraggio -> Harness): il contenuto del terminale deve restare intatto!
    await page.getByTestId('nav-monitor').click();
    await expect(page.getByTestId('chamber-webgl-canvas')).toBeVisible();
    await page.getByTestId('nav-harnesses').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    await expect(page.locator('.xterm-rows')).toContainText('marker-bloccante-1');
  });

  test('Bloccante 1: l\'output arrivato mentre si guarda un\'altra schermata compare al ritorno', async ({
    page,
  }) => {
    await installFakeCore(page, {
      responses: {
        open_harness: {
          id: 't-1',
          harnessId: 'claude-code',
          modelId: null,
          cwd: 'D:\\Progetti\\Prova',
          startedAt: '2026-12-29T15:00:00Z',
          alive: true,
        },
      },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?view=harnesses');
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    await emitEvent(page, 'terminal://data', { id: 't-1', dataBase64: btoa('prima-riga\r\n') });
    await expect(page.locator('.xterm-rows')).toContainText('prima-riga');

    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-view')).toBeVisible();
    await emitEvent(page, 'terminal://data', { id: 't-1', dataBase64: btoa('mentre-ero-altrove\r\n') });

    await page.getByTestId('nav-harnesses').click();
    await expect(page.locator('.xterm-rows')).toContainText('prima-riga');
    await expect(page.locator('.xterm-rows')).toContainText('mentre-ero-altrove');
  });

  test('Bloccante 2: Incolla e Ctrl+Maiusc+V usano l\'incolla protetto e non mandano testo grezzo', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          readText: async () => 'riga1\nriga2',
          writeText: async () => {},
        },
      });
    });
    await installFakeCore(page, {
      responses: {
        open_harness: {
          id: 't-1',
          harnessId: 'claude-code',
          modelId: null,
          cwd: 'D:\\Progetti\\Prova',
          startedAt: '2026-12-29T15:00:00Z',
          alive: true,
        },
      },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?view=harnesses');
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();

    const lastWrite = async (): Promise<string | undefined> => {
      const writes = await fakeCalls(page, 'terminal_write');
      return writes.length > 0 ? (writes[writes.length - 1].args.data as string) : undefined;
    };

    // Il processo attiva l'incolla protetto (ESC[?2004h): il testo va racchiuso fra ESC[200~ e ESC[201~
    await emitEvent(page, 'terminal://data', { id: 't-1', dataBase64: btoa('\x1b[?2004h') });
    await page.getByRole('button', { name: 'Incolla' }).click();
    await expect.poll(lastWrite).toBe('\x1b[200~riga1\rriga2\x1b[201~');

    // Stessa cosa con la scorciatoia da tastiera
    const before = (await fakeCalls(page, 'terminal_write')).length;
    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Control+Shift+V');
    await expect.poll(async () => (await fakeCalls(page, 'terminal_write')).length).toBe(before + 1);
    expect(await lastWrite()).toBe('\x1b[200~riga1\rriga2\x1b[201~');

    // Senza incolla protetto: nessun involucro, ma gli a capo sono normalizzati e non grezzi
    await emitEvent(page, 'terminal://data', { id: 't-1', dataBase64: btoa('\x1b[?2004l') });
    await page.waitForTimeout(150);
    await page.getByRole('button', { name: 'Incolla' }).click();
    await expect.poll(lastWrite).toBe('riga1\rriga2');
  });
});

const benchRun = (over: Record<string, unknown> = {}) => ({
  id: 'b-1',
  modelId: 'alfa',
  at: '2026-12-29T15:00:00Z',
  engineVersion: '1.0',
  promptTokens: 512,
  outputTokens: 128,
  prefillTps: 900,
  decodeTps: 90,
  ttftMs: 300,
  peakTempC: 60,
  peakVramBytes: 4_000_000_000,
  derived: [],
  promptVersion: 2,
  ...over,
});

test.describe('Controprove bloccanti 3–6 e porta vera', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Bloccante 3: activity null non è "Pronto" e senza tok/s non c\'è animazione di decode', async ({
    page,
  }) => {
    await installFakeCore(page, {
      responses: {
        get_run_state: readyState('alfa'),
        get_history: [tick({ inference: inference({ activity: null, decodeTps: null }) })],
      },
    });
    await page.goto('/');
    await expect(page.getByTestId('run-state-pill')).toContainText('Attività non disponibile');
    await expect(page.getByTestId('run-state-pill')).not.toContainText('Pronto');

    await page.getByTestId('nav-settings').click();
    const capsule = page.getByTestId('model-switcher-trigger');
    await expect(capsule).toContainText('Attività non disponibile');
    await expect(capsule).not.toContainText('Pronto');
    await expect(capsule.locator('.v')).toHaveCount(0);

    await emitEvent(page, 'telemetry://tick', tick({ inference: inference({ decodeTps: null }) }));
    await expect(capsule).toContainText('Decode attivo');
    await expect(capsule.locator('.v')).toHaveCount(0);
    await emitEvent(page, 'telemetry://tick', tick({ inference: inference({ decodeTps: 80 }) }));
    await expect(capsule.locator('.v')).toContainText('80');
  });

  test('Bloccante 4: le letture iniziali lente non cancellano gli eventi più recenti', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await installFakeCore(page, {
      deferred: ['get_run_state', 'get_history', 'get_requests', 'get_logs'],
    });
    await page.goto('/?details=requests');
    for (const cmd of ['get_run_state', 'get_history', 'get_requests', 'get_logs']) {
      await expect.poll(() => pendingCount(page, cmd)).toBe(1);
    }

    const request = {
      id: 'r-1',
      at: '2026-12-29T15:00:10Z',
      promptTokens: 43210,
      outputTokens: 10,
      prefillTps: null,
      decodeTps: null,
      ttftMs: null,
      durationMs: null,
      status: 'done',
      cachedTokens: null,
      draftAcceptance: null,
      finishReason: null,
      hitRate: null,
      path: null,
      derived: [],
      promptVersion: 2,
    };
    await emitEvent(page, 'run://state', readyState('alfa'));
    await emitEvent(page, 'telemetry://tick', tick({ inference: inference({ decodeTps: 80 }) }));
    await emitEvent(page, 'request://update', request);
    await emitEvent(page, 'log://line', 'riga-dal-vivo');

    await resolveCall(page, 'get_run_state', { state: 'idle' });
    await resolveCall(page, 'get_history', [
      tick({ at: '2026-12-29T14:00:00Z', inference: inference({ decodeTps: 5 }) }),
    ]);
    await resolveCall(page, 'get_requests', []);
    await resolveCall(page, 'get_logs', ['riga-storica']);

    await expect(page.getByTestId('run-state-pill')).toContainText('Decode attivo');
    await expect(page.getByTestId('model-switcher-trigger')).toContainText('Alfa 4B');
    await expect(page.getByTestId('hero-primary-value')).toContainText('80,0');
    await expect(page.locator('main')).toContainText('43.210');
    await page.getByRole('tab', { name: 'Log' }).click();
    await expect(page.locator('main')).toContainText('riga-storica');
    await expect(page.locator('main')).toContainText('riga-dal-vivo');
  });

  test('Bloccante 4: anche la lista modelli scarta la lettura vecchia', async ({ page }) => {
    await installFakeCore(page, { deferred: ['list_models'] });
    await page.goto('/?view=library');
    await expect.poll(() => pendingCount(page, 'list_models')).toBe(1);
    await emitEvent(page, 'models://changed', null);
    await expect.poll(() => pendingCount(page, 'list_models')).toBe(2);

    const entry = (name: string) => ({
      manifest: {
        schemaVersion: 1,
        id: 'alfa',
        name,
        description: null,
        engine: 'llamacpp',
        modelFiles: [],
        engineConfigPath: null,
        launch: { exe: 'x.exe', args: [], cwd: null, env: {} },
        endpoint: { host: '127.0.0.1', port: 9101, healthPath: '/health', servedModel: 'alfa', openai: true, anthropic: false },
        settings: { port: 9101, contextTokens: 4096, kvType: null, temperature: null, topP: null, topK: null, minP: null, reasoningEffort: null, maxOutputTokens: null },
        capabilities: { tools: false, vision: false, reasoning: false },
        quantization: null,
        tags: [],
      },
      issues: [],
      startable: true,
      favorite: false,
      editableSettings: [],
      sizeBytes: null,
      lastUsedAt: null,
      lastTestedAt: null,
      bestDecodeTps: null,
    });
    await resolveCall(page, 'list_models', [entry('Nome nuovo')], 1);
    await expect(page.getByTestId('library-full-list')).toContainText('Nome nuovo');
    await resolveCall(page, 'list_models', [entry('Nome vecchio')], 0);
    await page.waitForTimeout(150);
    await expect(page.getByTestId('library-full-list')).toContainText('Nome nuovo');
    await expect(page.getByTestId('library-full-list')).not.toContainText('Nome vecchio');
  });

  test('Bloccante 5: un avanzamento arrivato dopo il risultato non riapre la prova', async ({ page }) => {
    await installFakeCore(page, {
      responses: { get_run_state: readyState('alfa') },
      deferred: ['run_bench'],
    });
    await page.goto('/?view=bench');
    await page.getByTestId('run-bench-btn').click();
    const value = page.getByTestId('bench-progress-value');
    await expect(value).toHaveText('In corso');

    await emitEvent(page, 'bench://progress', { modelId: 'alfa', phase: 'Decode', progress: 0.5 });
    await expect(value).toHaveText('50%');
    await resolveCall(page, 'run_bench', benchRun());
    await expect(page.getByTestId('bench-progress-bar')).toHaveCount(0);

    await emitEvent(page, 'bench://progress', { modelId: 'alfa', phase: 'Decode', progress: 0.9 });
    await page.waitForTimeout(150);
    await expect(page.getByTestId('bench-progress-bar')).toHaveCount(0);
    await expect(page.getByTestId('run-bench-btn')).toBeEnabled();
  });

  test('Bloccante 6: senza un modello scelto o attivo nessun comando parte', async ({ page }) => {
    await installFakeCore(page, {
      responses: {
        list_harnesses: [
          {
            id: 'opencode',
            name: 'OpenCode',
            installed: true,
            version: null,
            exePath: null,
            mode: 'embedded',
            localModels: 'supported',
            link: 'config',
            configuredForModelId: null,
            note: null,
          },
        ],
        preview_harness_setup: { harnessId: 'opencode', modelId: 'beta', files: [], token: 't' },
        list_bench: [
          benchRun({ id: 'b-1', modelId: 'beta' }),
          benchRun({ id: 'b-2', modelId: 'beta', at: '2026-12-28T10:00:00Z' }),
        ],
      },
    });
    await page.goto('/?view=harnesses');
    await expect(page.getByTestId('harness-model-select')).toHaveValue('');
    await expect(page.getByTestId('preview-setup-opencode')).toHaveAttribute('title', 'Scegli prima un modello');
    await expect(page.getByTestId('preview-setup-opencode')).toBeDisabled();
    await page.getByTestId('harness-model-select').selectOption('beta');
    await page.getByTestId('preview-setup-opencode').click();
    await expect.poll(async () => (await fakeCalls(page, 'preview_harness_setup')).map((c) => c.args.modelId)).toEqual(['beta']);

    await page.keyboard.press('Escape');
    await page.getByTestId('nav-bench').click();
    await expect(page.getByTestId('run-bench-btn')).toBeDisabled();
    await expect(page.getByTestId('bench-model-select')).toHaveValue('');
    await expect(page.getByTestId('bench-same-model').locator('h2')).toHaveText('Beta 8B');

    await page.keyboard.press('Control+K');
    await expect(page.getByTestId('command-palette')).toBeVisible();
    await expect(page.getByTestId('command-palette')).not.toContainText('Esegui prova di velocità');
    expect(await fakeCalls(page, 'run_bench')).toHaveLength(0);
    expect(JSON.stringify(await fakeCalls(page))).not.toContain('basalt-');
  });

  test('Punto 20: la porta vera di RunState vince su quella del manifesto, e i campi calcolati sono marcati', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (t: string) => {
            (window as unknown as { __COPIED__: string }).__COPIED__ = t;
          },
        },
      });
    });
    await installFakeCore(page, {
      responses: {
        get_run_state: readyState('alfa', { port: 11999 }),
        list_bench: [benchRun({ derived: ['ttftMs'] })],
      },
    });
    await page.goto('/');
    const header = page.locator('section.stage');
    await expect(header).toContainText('127.0.0.1:11999');
    await expect(header).not.toContainText('9101');
    await page.locator('button[title="Copia endpoint: http://127.0.0.1:11999/v1"]').click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __COPIED__?: string }).__COPIED__))
      .toBe('http://127.0.0.1:11999/v1');

    await page.getByTestId('nav-library').click();
    await expect(page.getByTestId('library-detail-pane')).toContainText('127.0.0.1:11999');
    await page.getByTestId('nav-chat').click();
    await page.getByTestId('chat-input').fill('ciao');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-view')).toContainText('http://127.0.0.1:11999/v1');
    await page.getByTestId('nav-bench').click();
    const cells = page.getByTestId('bench-view').getByRole('table').filter({ hasText: 'Primo token' }).locator('tbody tr').first().locator('td');
    await expect(cells.filter({ hasText: /calcolato/i })).toHaveCount(1);
    await expect(cells.filter({ hasText: /calcolato/i })).toContainText('300');
  });
});
