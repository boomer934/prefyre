import { expect, test } from '@playwright/test';

/**
 * Test espliciti con finto core Tauri (`window.__TAURI_INTERNALS__`) che esercitano
 * direttamente `createTauriApi()` e verificano TUTTI i 5 bloccanti della revisione PR 3.
 */
test.describe('Finto core Tauri (__TAURI_INTERNALS__) — copertura bloccanti 1–5', () => {
  test('Bloccanti 1 e 2: listen prima delle letture, core parziale resiliente, guardia save_settings e gestione AppError', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const callLog: string[] = [];
      const listeners = new Map<string, Array<(ev: { event: string; payload: unknown }) => void>>();
      const callbacks = new Map<number, (payload: unknown) => void>();
      let nextCbId = 1;

      const win = window as unknown as {
        __TAURI_CALL_LOG__: string[];
        __TAURI_EMIT__: (event: string, payload: unknown) => void;
        __TAURI_INTERNALS__: Record<string, unknown>;
        __TAURI_EVENT_PLUGIN_INTERNALS__: Record<string, unknown>;
      };

      win.__TAURI_CALL_LOG__ = callLog;
      win.__TAURI_EMIT__ = (event: string, payload: unknown) => {
        const list = listeners.get(event) ?? [];
        for (const fn of list) fn({ event, payload });
      };

      win.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener(_event: string, _id: number) {
          callLog.push(`unlisten:${_event}`);
        },
      };

      win.__TAURI_INTERNALS__ = {
        transformCallback(fn: (payload: unknown) => void) {
          const id = nextCbId++;
          callbacks.set(id, fn);
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        async invoke(cmd: string, args: Record<string, unknown> = {}) {
          if (cmd === 'plugin:event|listen') {
            const event = String(args.event);
            const handlerId = Number(args.handler);
            callLog.push(`listen:${event}`);
            const fn = callbacks.get(handlerId);
            if (fn) {
              const arr = listeners.get(event) ?? [];
              arr.push(fn as (ev: { event: string; payload: unknown }) => void);
              listeners.set(event, arr);
            }
            return handlerId;
          }
          if (cmd === 'plugin:event|unlisten') {
            callLog.push(`unlisten:${String(args.event)}`);
            return null;
          }

          callLog.push(`invoke:${cmd}`);

          // Core parziale (B1): B2/B3 e get_settings falliscono!
          if (cmd === 'get_settings') {
            throw { code: 'settings-io', message: 'Impossibile leggere settings.json', detail: 'Accesso negato' };
          }
          if (cmd === 'list_harnesses' || cmd === 'list_bench' || cmd === 'get_history' || cmd === 'list_terminals') {
            throw { code: 'not-implemented', message: `Comando ${cmd} non ancora implementato nel core`, detail: 'B2/B3 pendente' };
          }
          if (cmd === 'save_settings') {
            throw { code: 'forbidden', message: 'save_settings NON doveva essere chiamato!', detail: null };
          }
          if (cmd === 'start_model') {
            throw {
              code: 'engine-missing',
              message: 'Eseguibile basalt-serve.exe non trovato',
              detail: 'Percorso mancante: C:\\basalt\\basalt-serve.exe',
            };
          }
          if (cmd === 'list_models') {
            return [
              {
                manifest: {
                  schemaVersion: 1,
                  id: 'pico',
                  name: 'Pico 2.0 4B',
                  description: 'Test Tauri',
                  engine: 'llamacpp',
                  modelFiles: ['C:\\llm\\pico.gguf'],
                  engineConfigPath: null,
                  launch: { exe: 'llama-server.exe', args: [], cwd: null, env: {} },
                  endpoint: { host: '127.0.0.1', port: 9123, healthPath: '/health', servedModel: 'pico', openai: true, anthropic: false },
                  settings: {
                    port: 9123,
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
                  tags: ['test'],
                },
                issues: [],
                startable: true,
                favorite: false,
                editableSettings: ['port', 'contextTokens'],
                sizeBytes: 3_500_000_000,
                lastUsedAt: null,
                lastTestedAt: null,
                bestDecodeTps: null,
              },
            ];
          }
          if (cmd === 'discover_models' || cmd === 'list_external_engines' || cmd === 'get_requests' || cmd === 'get_logs') {
            return [];
          }
          if (cmd === 'get_run_state') {
            return { state: 'idle' };
          }
          if (cmd === 'get_build_info') {
            return null;
          }
          return null;
        },
      };
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Modalità Tauri reale -> nessun badge "Dati simulati"
    await expect(page.getByTestId('mock-scenario-trigger')).toHaveCount(0);
    // Il resto dell'app è pienamente usabile nonostante i comandi B2/B3 falliti!
    await page.getByTestId('nav-library').click();
    await expect(page.getByTestId('library-search-input')).toHaveAttribute('placeholder', 'Cerca fra 1 profili');
    await expect(page.getByTestId('library-full-list').getByRole('heading', { name: /Pronti all’avvio/ })).toContainText('1');

    // Blocker 1: TUTTE le listen sono state chiamate PRIMA di qualsiasi invoke dati
    const readLog = () =>
      page.evaluate(() => (window as unknown as { __TAURI_CALL_LOG__: string[] }).__TAURI_CALL_LOG__);
    const log = await readLog();
    const lastListenIdx = log.map((x) => x.startsWith('listen:')).lastIndexOf(true);
    const firstInvokeIdx = log.findIndex((x) => x.startsWith('invoke:'));
    expect(lastListenIdx).toBeGreaterThanOrEqual(0);
    expect(firstInvokeIdx).toBeGreaterThan(lastListenIdx);

    // Blocker 1: save_settings bloccato perché get_settings è fallito
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-load-guard')).toBeVisible();
    await expect(page.getByTestId('toggle-close-to-tray')).toBeDisabled();
    // Il registro va riletto qui, dopo aver aperto Impostazioni
    expect(await readLog()).not.toContain('invoke:save_settings');

    // Blocker 1: sezione Harness mostra chiaramente l'errore del core parziale senza rompere la UI
    await page.getByTestId('nav-harnesses').click();
    await expect(page.getByTestId('harnesses-view')).toContainText('non ancora implementato');

    // Blocker 2: AppError con message + detail + azione Riprova su start_model
    await page.getByTestId('nav-monitor').click();
    await page.getByRole('button', { name: 'Avvia' }).click();
    const errBanner = page.getByTestId('toast-stack');
    await expect(errBanner).toBeVisible();
    await expect(errBanner).toContainText('Eseguibile basalt-serve.exe non trovato');
    await expect(errBanner).toContainText('C:\\basalt\\basalt-serve.exe');
    await expect(errBanner.getByRole('button', { name: 'Riprova' })).toBeVisible();
  });

  test('Bloccanti 3, 4 e 5: stati distinti RunState, motore esterno owned:false con modelId non-null, GPU/porta reali, null senza 0%, Calcolato e pick_folder', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const listeners = new Map<string, Array<(ev: { event: string; payload: unknown }) => void>>();
      const callbacks = new Map<number, (payload: unknown) => void>();
      let nextCbId = 1;
      let pickFolderCount = 0;
      let lastOpenedCwd: string | null = null;
      let expertMapCalls = 0;

      const win = window as unknown as {
        __TAURI_EMIT__: (event: string, payload: unknown) => void;
        __GET_TAURI_STATS__: () => { pickFolderCount: number; lastOpenedCwd: string | null; expertMapCalls: number };
        __TAURI_INTERNALS__: Record<string, unknown>;
        __TAURI_EVENT_PLUGIN_INTERNALS__: Record<string, unknown>;
      };

      win.__TAURI_EMIT__ = (event: string, payload: unknown) => {
        const list = listeners.get(event) ?? [];
        for (const fn of list) fn({ event, payload });
      };
      win.__GET_TAURI_STATS__ = () => ({ pickFolderCount, lastOpenedCwd, expertMapCalls });
      win.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener() {},
      };

      win.__TAURI_INTERNALS__ = {
        transformCallback(fn: (payload: unknown) => void) {
          const id = nextCbId++;
          callbacks.set(id, fn);
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        async invoke(cmd: string, args: Record<string, unknown> = {}) {
          if (cmd === 'plugin:event|listen') {
            const event = String(args.event);
            const handlerId = Number(args.handler);
            const fn = callbacks.get(handlerId);
            if (fn) {
              const arr = listeners.get(event) ?? [];
              arr.push(fn as (ev: { event: string; payload: unknown }) => void);
              listeners.set(event, arr);
            }
            return handlerId;
          }
          if (cmd === 'plugin:event|unlisten') return null;
          if (cmd === 'get_settings') {
            return {
              closeToTray: true,
              startWithWindows: false,
              motion: 'system',
              tempAlertC: 83,
              recentFolders: [], // Vuoto per testare Blocker 5 -> pick_folder!
              modelFolders: [],
              theme: { preset: 'banco-di-prova', custom: null },
            };
          }
          if (cmd === 'pick_folder') {
            pickFolderCount++;
            return 'D:\\Progetti\\CustomDir';
          }
          if (cmd === 'open_harness') {
            lastOpenedCwd = String(args.cwd);
            return {
              id: 't-1',
              harnessId: args.harnessId,
              modelId: 'pico',
              cwd: String(args.cwd),
              startedAt: new Date().toISOString(),
              alive: true,
            };
          }
          if (cmd === 'list_harnesses') {
            return [
              {
                id: 'claude-code',
                name: 'Claude Code',
                installed: true,
                version: '1.0.34',
                exePath: 'claude.cmd',
                mode: 'embedded',
                localModels: 'supported',
                link: 'session',
                configuredForModelId: null,
                note: null,
              },
            ];
          }
          if (cmd === 'list_models') {
            return [
              {
                manifest: {
                  schemaVersion: 1,
                  id: 'pico',
                  name: 'Pico 2.0 4B',
                  description: null,
                  engine: 'llamacpp',
                  modelFiles: ['C:\\llm\\pico.gguf'],
                  engineConfigPath: null,
                  launch: { exe: 'llama-server.exe', args: [], cwd: null, env: {} },
                  endpoint: { host: '127.0.0.1', port: 11499, healthPath: '/health', servedModel: 'pico', openai: true, anthropic: false },
                  settings: {
                    port: 11499,
                    contextTokens: 32768,
                    kvType: 'q8_0',
                    temperature: 0.5,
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
                issues: [],
                startable: true,
                favorite: true,
                editableSettings: ['port'],
                sizeBytes: 3_300_000_000,
                lastUsedAt: null,
                lastTestedAt: null,
                bestDecodeTps: null,
              },
            ];
          }
          if (cmd === 'list_external_engines') {
            return [
              {
                pid: 44210,
                engine: 'llamacpp',
                port: 11499,
                servedModel: 'pico',
                matchedModelId: 'pico',
              },
            ];
          }
          if (cmd === 'get_run_state') {
            // Blocker 4: owned: false MA modelId: 'pico' (NON null!)
            return {
              state: 'ready',
              modelId: 'pico',
              startedAt: '2026-12-29T15:00:00Z',
              readyAt: null,
              pid: 44210,
              owned: false,
              port: 11499,
            };
          }
          if (cmd === 'get_history') {
            return [
              {
                at: '2026-12-29T15:01:00Z',
                gpu: {
                  name: 'NVIDIA GeForce RTX 4070 Ti',
                  driver: '570.10',
                  cuda: '12.8',
                  tempC: 54,
                  utilPct: 60,
                  powerW: 95,
                  powerLimitW: 285,
                  vramUsedBytes: null, // Blocker 5: null non diventa "0% allocata"!
                  vramTotalBytes: null,
                  coreMhz: 2400,
                  memMhz: 10500,
                  fanPct: 40,
                  throttle: null,
                },
                system: {
                  cpuPct: 14.2,
                  ramUsedBytes: 8_000_000_000,
                  ramTotalBytes: 16_000_000_000,
                  diskReadBytesPerSec: null,
                },
                inference: {
                  activity: 'decode',
                  decodeTps: 112.5,
                  prefillTps: 801,
                  prefillProgress: 1,
                  ttftMs: 420,
                  contextUsed: 1200,
                  contextTotal: 32768,
                  requestsRunning: 1,
                  requestsWaiting: null, // Blocker 5: null non diventa "0 in coda"!
                  draftAcceptance: 0.82,
                  derived: ['decodeTps', 'ttftMs', 'draftAcceptance'],
                },
                experts: null,
              },
            ];
          }
          if (cmd === 'get_expert_map') {
            expertMapCalls++;
            return { total: 16, tier: [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 0, 1, 2, 2], routed: Array(16).fill(120) };
          }
          if (cmd === 'get_engine_records') {
            return { decode: { tps: 115.2, tokens: 512, at: '2026-12-29T15:01:00Z' }, prefill: null, totals: null };
          }
          if (cmd === 'discover_models' || cmd === 'get_requests' || cmd === 'get_logs' || cmd === 'list_terminals' || cmd === 'list_bench') {
            return [];
          }
          return null;
        },
      };
    });

    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto('/');

    // Blocker 4: riconosciuto come motore esterno anche con modelId: 'pico' (!owned)
    await expect(page.getByTestId('external-note')).toContainText('sola lettura');
    await expect(page.getByRole('button', { name: 'Scollega il motore esterno senza chiuderlo' })).toBeVisible();
    await expect(page.locator('.tb .stop')).toHaveCount(0);
    // Nessun pulsante "Ferma" diretto né in header né in libreria
    await expect(page.getByRole('button', { name: 'Ferma', exact: true })).toHaveCount(0);

    // Blocker 5: nome GPU reale (RTX 4070 Ti, MAI RTX 5060!), porta 11499 (MAI 8080!), niente "0% allocata", niente "0 in coda", badge Calcolato su tutti i derived
    // Integrazione B2: gpu.throttle === null con GPU presente -> "Nessun rallentamento"
    await expect(page.getByTestId('gpu-throttle-status')).toContainText('Nessun rallentamento');

    // Integrazione B2: get_expert_map chiamato 0 volte finché la vista Motore è chiusa,
    // chiamato 1 sola volta all'apertura e mai più spesso di ogni 5 secondi!
    const beforeOpen = await page.evaluate(
      () => (window as unknown as { __GET_TAURI_STATS__: () => { expertMapCalls: number } }).__GET_TAURI_STATS__().expertMapCalls,
    );
    expect(beforeOpen).toBe(0);

    await page.keyboard.press('Control+i');
    await page.getByTestId('dock-tab-engine').click();
    await expect(page.getByTestId('expert-map-section')).toBeVisible();
    const afterOpen = await page.evaluate(
      () => (window as unknown as { __GET_TAURI_STATS__: () => { expertMapCalls: number } }).__GET_TAURI_STATS__().expertMapCalls,
    );
    expect(afterOpen).toBe(1);

    // Chiudi e riapri subito la vista Motore entro < 5s -> NON richiama get_expert_map!
    await page.getByRole('tab', { name: 'Richieste' }).click();
    await page.getByTestId('dock-tab-engine').click();
    await expect(page.getByTestId('expert-map-section')).toBeVisible();
    const afterQuickReopen = await page.evaluate(
      () => (window as unknown as { __GET_TAURI_STATS__: () => { expertMapCalls: number } }).__GET_TAURI_STATS__().expertMapCalls,
    );
    expect(afterQuickReopen).toBe(1);

    const fullText = await page.locator('body').innerText();
    expect(fullText).toContain('RTX 4070 Ti');
    expect(fullText).not.toContain('RTX 5060');
    expect(fullText).toContain('127.0.0.1:11499');
    expect(fullText).not.toContain('127.0.0.1:8080');
    expect(fullText).not.toContain('0% allocata');
    expect(fullText).not.toContain('0 in coda');
    const stage = page.locator('section.stage');
    const facts = page.getByRole('region', { name: 'Metriche di inferenza dal vivo' }).locator('dl > div');
    await expect(stage.getByText('calcolato').first()).toBeVisible();
    await expect(facts.filter({ hasText: 'Primo token' }).getByText('calcolato')).toBeVisible();
    await expect(page.locator('main').locator('dl > div').filter({ hasText: /accettazione|bozza|draft/i }).getByText('calcolato')).toBeVisible();

    // Blocker 3: stati distinti tramite eventi Tauri live
    // 3a: ready + activity: 'idle' -> "Pronto in attesa" (NON "Nessun motore in esecuzione")
    await page.evaluate(() => {
      const emit = (window as unknown as { __TAURI_EMIT__: (e: string, p: unknown) => void }).__TAURI_EMIT__;
      emit('telemetry://tick', {
        at: '2026-12-29T15:02:00Z',
        gpu: null,
        system: { cpuPct: 4, ramUsedBytes: 7_000_000_000, ramTotalBytes: 16_000_000_000, diskReadBytesPerSec: null },
        inference: {
          activity: 'idle',
          decodeTps: null,
          prefillTps: null,
          prefillProgress: null,
          ttftMs: null,
          contextUsed: 0,
          contextTotal: 32768,
          requestsRunning: 0,
          requestsWaiting: 0,
          draftAcceptance: null,
          derived: [],
        },
        experts: null,
      });
    });
    await expect(page.getByTestId('run-state-pill')).toContainText('Pronto in attesa');
    await expect(page.locator('main')).not.toContainText('Nessun motore in esecuzione');

    // 3b: ready + inference: null -> "Attività non disponibile"
    await page.evaluate(() => {
      const emit = (window as unknown as { __TAURI_EMIT__: (e: string, p: unknown) => void }).__TAURI_EMIT__;
      emit('telemetry://tick', {
        at: '2026-12-29T15:02:05Z',
        gpu: null,
        system: { cpuPct: 4, ramUsedBytes: 7_000_000_000, ramTotalBytes: 16_000_000_000, diskReadBytesPerSec: null },
        inference: null,
        experts: null,
      });
    });
    await expect(page.getByTestId('run-state-pill')).toContainText('Attività non disponibile');

    // 3c: stopping -> "Arresto in corso"
    await page.evaluate(() => {
      const emit = (window as unknown as { __TAURI_EMIT__: (e: string, p: unknown) => void }).__TAURI_EMIT__;
      emit('run://state', { state: 'stopping', modelId: 'pico' });
    });
    await expect(page.getByTestId('run-state-pill')).toContainText('Arresto in corso');

    // 3d: idle -> "Fermo"
    await page.evaluate(() => {
      const emit = (window as unknown as { __TAURI_EMIT__: (e: string, p: unknown) => void }).__TAURI_EMIT__;
      emit('run://state', { state: 'idle' });
    });
    await expect(page.getByTestId('run-state-pill')).toContainText('Fermo');

    // Blocker 5: apertura harness senza recentFolders chiama pick_folder (mai percorso hardcoded!)
    await page.getByTestId('nav-harnesses').click();
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    const stats = await page.evaluate(
      () => (window as unknown as { __GET_TAURI_STATS__: () => { pickFolderCount: number; lastOpenedCwd: string | null } }).__GET_TAURI_STATS__(),
    );
    expect(stats.pickFolderCount).toBe(1);
    expect(stats.lastOpenedCwd).toBe('D:\\Progetti\\CustomDir');
  });
});
