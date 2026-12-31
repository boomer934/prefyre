import type { Page } from '@playwright/test';

/**
 * Finto core Tauri riutilizzabile (`window.__TAURI_INTERNALS__`).
 *
 * - `responses`: risposta statica per comando (sostituisce quella predefinita).
 * - `deferred`: comandi la cui risposta resta in sospeso finché il test non la risolve
 *   con `window.__FAKE__.resolve(cmd, valore)` (serve a provare l'ordine fra letture ed eventi).
 * - `errors`: comandi che falliscono con un errore di qualsiasi forma (anche una semplice stringa,
 *   come fa Tauri quando il comando Rust restituisce `Result<_, String>`).
 */
export interface FakeCoreOptions {
  responses?: Record<string, unknown>;
  deferred?: string[];
  errors?: Record<string, unknown>;
}

export interface FakeApi {
  calls: { cmd: string; args: Record<string, unknown> }[];
  emit(event: string, payload: unknown): void;
  resolve(cmd: string, value: unknown, index?: number): void;
  reject(cmd: string, error: unknown, index?: number): void;
  pendingCount(cmd: string): number;
  setResponse(cmd: string, value: unknown): void;
  setError(cmd: string, error: unknown): void;
}

export async function installFakeCore(page: Page, options: FakeCoreOptions = {}): Promise<void> {
  await page.addInitScript((opts: FakeCoreOptions) => {
    interface Pending {
      res: (v: unknown) => void;
      rej: (e: unknown) => void;
    }
    const listeners = new Map<string, Array<(ev: { event: string; payload: unknown }) => void>>();
    const callbacks = new Map<number, (payload: unknown) => void>();
    const pending = new Map<string, Pending[]>();
    const calls: { cmd: string; args: Record<string, unknown> }[] = [];
    let nextCbId = 1;

    const mkModel = (id: string, name: string, port: number, startable: boolean, best: number | null) => ({
      manifest: {
        schemaVersion: 1,
        id,
        name,
        description: null,
        engine: 'llamacpp',
        modelFiles: [`C:\\llm\\${id}.gguf`],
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
      issues: [],
      startable,
      favorite: false,
      editableSettings: ['port', 'contextTokens'],
      sizeBytes: 3_000_000_000,
      lastUsedAt: null,
      lastTestedAt: null,
      bestDecodeTps: best,
    });

    const harness = (id: string, name: string) => ({
      id,
      name,
      installed: true,
      version: '1.0.0',
      exePath: `${id}.cmd`,
      mode: 'embedded',
      localModels: 'supported',
      link: 'session',
      configuredForModelId: null,
      note: null,
    });

    const defaults: Record<string, unknown> = {
      list_models: [mkModel('alfa', 'Alfa 4B', 9101, true, 100), mkModel('beta', 'Beta 8B', 9102, true, null)],
      discover_models: [],
      get_run_state: { state: 'idle' },
      list_external_engines: [],
      get_history: [],
      get_requests: [],
      get_build_info: null,
      get_logs: [],
      get_engine_records: null,
      get_expert_map: null,
      list_bench: [],
      list_harnesses: [harness('claude-code', 'Claude Code'), harness('opencode', 'OpenCode')],
      list_terminals: [],
      get_settings: {
        closeToTray: true,
        startWithWindows: false,
        motion: 'system',
        tempAlertC: 83,
        recentFolders: ['D:\\Progetti\\Prova'],
        modelFolders: [],
        theme: { preset: 'banco-di-prova', custom: null },
      },
      set_visible: null,
    };
    const responses: Record<string, unknown> = { ...defaults, ...(opts.responses ?? {}) };
    const errors: Record<string, unknown> = { ...(opts.errors ?? {}) };
    const deferred = new Set(opts.deferred ?? []);

    const win = window as unknown as {
      __FAKE__: unknown;
      __TAURI_INTERNALS__: Record<string, unknown>;
      __TAURI_EVENT_PLUGIN_INTERNALS__: Record<string, unknown>;
    };

    const clone = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

    win.__FAKE__ = {
      calls,
      emit(event: string, payload: unknown) {
        for (const fn of listeners.get(event) ?? []) fn({ event, payload });
      },
      resolve(cmd: string, value: unknown, index = 0) {
        const list = pending.get(cmd) ?? [];
        const item = list.splice(index, 1)[0];
        item?.res(clone(value));
      },
      reject(cmd: string, error: unknown, index = 0) {
        const list = pending.get(cmd) ?? [];
        const item = list.splice(index, 1)[0];
        item?.rej(error);
      },
      pendingCount(cmd: string) {
        return (pending.get(cmd) ?? []).length;
      },
      setResponse(cmd: string, value: unknown) {
        responses[cmd] = value;
      },
      setError(cmd: string, error: unknown) {
        errors[cmd] = error;
      },
    };

    win.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    win.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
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

        calls.push({ cmd, args });
        if (cmd in errors) throw errors[cmd];
        if (deferred.has(cmd)) {
          return new Promise((res, rej) => {
            const list = pending.get(cmd) ?? [];
            list.push({ res, rej });
            pending.set(cmd, list);
          });
        }
        return clone(responses[cmd]);
      },
    };
  }, options);
}

type Wf = { __FAKE__: FakeApi };

export async function emitEvent(page: Page, event: string, payload: unknown): Promise<void> {
  await page.evaluate(([e, p]) => (window as unknown as Wf).__FAKE__.emit(e as string, p), [event, payload] as const);
}

export async function resolveCall(page: Page, cmd: string, value: unknown, index = 0): Promise<void> {
  await page.evaluate(([c, v, i]) => (window as unknown as Wf).__FAKE__.resolve(c as string, v, i as number), [cmd, value, index] as const);
}

export async function rejectCall(page: Page, cmd: string, error: unknown, index = 0): Promise<void> {
  await page.evaluate(([c, v, i]) => (window as unknown as Wf).__FAKE__.reject(c as string, v, i as number), [cmd, error, index] as const);
}

export async function pendingCount(page: Page, cmd: string): Promise<number> {
  return page.evaluate((c) => (window as unknown as Wf).__FAKE__.pendingCount(c), cmd);
}

export async function setResponse(page: Page, cmd: string, value: unknown): Promise<void> {
  await page.evaluate(([c, v]) => (window as unknown as Wf).__FAKE__.setResponse(c as string, v), [cmd, value] as const);
}

export async function fakeCalls(page: Page, cmd?: string): Promise<{ cmd: string; args: Record<string, unknown> }[]> {
  const all = await page.evaluate(() => (window as unknown as Wf).__FAKE__.calls);
  return cmd ? all.filter((c) => c.cmd === cmd) : all;
}

/** Payload completo di un tick di telemetria con valori sovrascrivibili. */
export function tick(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    at: '2026-12-29T15:00:00Z',
    gpu: null,
    system: { cpuPct: 4, ramUsedBytes: 7_000_000_000, ramTotalBytes: 16_000_000_000, diskReadBytesPerSec: null },
    inference: null,
    experts: null,
    slots: null,
    conversationCache: null,
    ...over,
  };
}

export function inference(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    activity: 'decode',
    decodeTps: 80,
    prefillTps: null,
    prefillProgress: null,
    ttftMs: null,
    contextUsed: 100,
    contextTotal: 32768,
    requestsRunning: 1,
    requestsWaiting: 0,
    draftAcceptance: null,
    derived: [],
    ...over,
  };
}

export function readyState(modelId: string | null, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    state: 'ready',
    modelId,
    startedAt: '2026-12-29T15:00:00Z',
    readyAt: '2026-12-29T15:00:20Z',
    pid: 4242,
    owned: true,
    port: 9101,
    ...over,
  };
}
