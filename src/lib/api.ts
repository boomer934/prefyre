import type {
  AppSettings,
  BenchResult,
  BuildInfo,
  Commands,
  DiscoveredModel,
  Events,
  ExternalEngine,
  HarnessId,
  HarnessInfo,
  HarnessSetupPreview,
  ModelEntry,
  ModelManifest,
  ModelSettings,
  RequestRecord,
  RunState,
  TelemetryTick,
  TerminalSession,
} from './contract';
import {
  buildInfoForModel,
  createInitialHistory,
  createMockExpertMap,
  createDemoModels,
  INITIAL_BENCH,
  INITIAL_DISCOVERED,
  INITIAL_ENGINE_RECORDS,
  INITIAL_EXTERNAL,
  INITIAL_HARNESSES,
  INITIAL_REQUESTS,
  INITIAL_SETTINGS,
} from './mockData';
import { encodeBytesToBase64 } from './utils/terminal';

/** Registro esaustivo di tutti i comandi del contratto (verificato a compile-time e test). */
export const ALL_CONTRACT_COMMANDS: readonly (keyof Commands)[] = [
  'list_models',
  'discover_models',
  'save_manifest',
  'remove_manifest',
  'update_settings',
  'restore_settings',
  'set_favorite',
  'get_run_state',
  'start_model',
  'stop_model',
  'list_external_engines',
  'attach_external',
  'detach_external',
  'stop_external',
  'get_build_info',
  'get_history',
  'get_requests',
  'get_logs',
  'get_engine_records',
  'get_expert_map',
  'run_bench',
  'list_bench',
  'list_harnesses',
  'preview_harness_setup',
  'apply_harness_setup',
  'restore_harness',
  'open_harness',
  'list_terminals',
  'terminal_write',
  'terminal_resize',
  'terminal_close',
  'chat_send',
  'chat_cancel',
  'get_settings',
  'save_settings',
  'pick_folder',
  'set_visible',
] as const;

/** Registro esaustivo di tutti gli eventi del contratto (verificato a compile-time e test). */
export const ALL_CONTRACT_EVENTS: readonly (keyof Events)[] = [
  'run://state',
  'models://changed',
  'telemetry://tick',
  'log://line',
  'request://update',
  'bench://progress',
  'terminal://data',
  'terminal://exit',
  'chat://delta',
] as const;

export type MockScenarioId =
  | 'decode-basalt'
  | 'prefill'
  | 'prefill-to-decode'
  | 'loading-to-decode'
  | 'starting'
  | 'starting-indeterminate'
  | 'ready-idle'
  | 'stopping'
  | 'idle'
  | 'decode-llamacpp'
  | 'fermion-ready'
  | 'external-null'
  | 'external-conflict'
  | 'failed'
  | 'null-data'
  | 'first-open'
  | 'section-error';

export interface MockScenarioDescriptor {
  id: MockScenarioId;
  label: string;
  description: string;
}

declare const __APP_BUILD__: boolean;

export const MOCK_SCENARIOS: readonly MockScenarioDescriptor[] = __APP_BUILD__ ? [] : [
  { id: 'decode-basalt', label: 'Decode Basalt (MoE + MTP)', description: 'Aurora 32B Turbo a ~127 tok/s con esperti VRAM/RAM/SSD e bozza MTP.' },
  { id: 'prefill', label: 'Prefill 38.420 token', description: 'Lettura del prompt a 968 tok/s.' },
  { id: 'prefill-to-decode', label: 'Prefill → Innesco → Decode', description: 'Sequenza completa con transizione di fase.' },
  { id: 'loading-to-decode', label: 'Caricamento → Prefill → Innesco → Decode', description: 'Ciclo completo dal caricamento al decode continuo.' },
  { id: 'starting', label: 'Caricamento (progress reale)', description: 'Avvio modello nella camera con progress numerico e VRAM/RAM/SSD reali.' },
  { id: 'starting-indeterminate', label: 'Caricamento (progress null)', description: 'Avvio senza percentuale dal motore: nessun valore inventato.' },
  { id: 'ready-idle', label: 'Pronto in attesa (ready + idle)', description: 'Modello caricato in VRAM, pronto a ricevere richieste.' },
  { id: 'stopping', label: 'Arresto in corso (stopping)', description: 'Chiusura ordinata del modello e rilascio memoria.' },
  { id: 'idle', label: 'Fermo (idle)', description: 'Nessun motore in esecuzione, 0% GPU, rAF spento.' },
  { id: 'decode-llamacpp', label: 'Decode llama.cpp (Pico)', description: 'Esperti MoE e bozza MTP = null (non disponibili).' },
  { id: 'fermion-ready', label: 'Fermion pronto (inference null)', description: 'Fermion non espone flusso live: mostra solo richieste finite, log e build.' },
  { id: 'external-null', label: 'Motore esterno (sola lettura)', description: 'RunState ready con modelId: null, readyAt: null, scollegabile.' },
  { id: 'external-conflict', label: 'Motore esterno attivo su porta 8080', description: 'Rileva motore esterno all’avvio e apre la finestra di scelta.' },
  { id: 'failed', label: 'Errore avvio (OOM RAM)', description: 'Fallimento con codice uscita e log ispezionabili.' },
  { id: 'null-data', label: 'Dati null (GPU/inferenza assenti)', description: 'Verifica onestà sui dati mancanti senza zeri finti.' },
  { id: 'first-open', label: 'Prima apertura (stato iniziale)', description: 'Mostra la guida iniziale e stato pronto al primo avvio.' },
  { id: 'section-error', label: 'Sezione non aggiornata (Libreria)', description: 'Fermo, con la Libreria che dichiara una lettura fallita.' },
];

export type UnlistenFn = () => void;

export interface PrefyreApi {
  readonly isMock: boolean;
  invoke<K extends keyof Commands>(
    cmd: K,
    ...args: Commands[K]['args'] extends Record<string, never> ? [] : [Commands[K]['args']]
  ): Promise<Commands[K]['result']>;
  listen<K extends keyof Events>(
    event: K,
    handler: (payload: Events[K]) => void,
  ): Promise<UnlistenFn>;
  /** Disponibile solo in modalità simulata per cambiare scenario da UI dev/test */
  setMockScenario?(scenario: MockScenarioId): void;
  getMockScenario?(): MockScenarioId;
  dispose?(): void;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function createTauriApi(): PrefyreApi {
  return {
    isMock: false,
    async invoke(cmd, ...args) {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke(cmd as string, (args[0] ?? {}) as Record<string, unknown>);
    },
    async listen(event, handler) {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen(event as string, (ev) => {
        handler(ev.payload as Events[typeof event]);
      });
      return unlisten;
    },
  };
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createMockApi(initialScenario: MockScenarioId = 'decode-basalt'): PrefyreApi {
  let models: ModelEntry[] = createDemoModels();
  let discovered: DiscoveredModel[] = deepClone(INITIAL_DISCOVERED);
  let settings: AppSettings = deepClone(INITIAL_SETTINGS);
  let harnesses: HarnessInfo[] = deepClone(INITIAL_HARNESSES);
  const requests: RequestRecord[] = deepClone(INITIAL_REQUESTS);
  const benchResults: BenchResult[] = deepClone(INITIAL_BENCH);
  let externalEngines: ExternalEngine[] =
    initialScenario === 'external-conflict' || initialScenario === 'external-null'
      ? deepClone(INITIAL_EXTERNAL)
      : [];
  let terminals: TerminalSession[] = [];
  const terminalInputBuffers = new Map<string, string>();
  const harnessPreviewTokens = new Map<string, string>();
  const activeChatTimers = new Map<string, ReturnType<typeof setInterval>>();

  /** porta finta su cui "ascolta" il motore simulato */
  function portOf(modelId: string | null): number {
    return models.find((m) => m.manifest.id === modelId)?.manifest.endpoint.port ?? 8080;
  }

  let history: TelemetryTick[] = createInitialHistory(40);
  let logs: string[] = [
    '[15:05:12] basalt-serve 0.11.0-turbo avvio su 127.0.0.1:8080',
    '[15:05:18] RTX 5060 (Driver 621.47 · CUDA 13.5) — 4,9 GB esperti in VRAM',
    '[15:05:29] Cache esperti RAM 5,8 GB · mappatura SSD NVMe 10,7 GB',
    '[15:05:38] /health -> {"loaded":true,"loading":false} (pronto)',
    '[15:06:58] Richiesta #4: prompt 38.420 tok (prefill 968 tok/s, TTFT 39,7 s)',
    '[15:07:31] Decode attivo: 126,8 tok/s · accettazione bozza MTP 78%',
  ];

  let scenario: MockScenarioId = initialScenario;
  let visible = true;
  let runState: RunState = {
    state: 'ready',
    modelId: 'basalt-aurora-turbo',
    port: portOf('basalt-aurora-turbo'),
    startedAt: '2026-12-29T15:05:12Z',
    readyAt: '2026-12-29T15:05:38Z',
    pid: 14820,
    owned: true,
  };

  let tickIndex = 0;
  let scenarioStep = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let activeModelId: string | null = 'basalt-aurora-turbo';

  const listeners = new Map<keyof Events, Set<(payload: unknown) => void>>();

  function emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = listeners.get(event);
    if (!set) return;
    for (const cb of set) {
      cb(payload);
    }
  }

  function appendLog(line: string): void {
    logs = [...logs.slice(-199), line];
    emit('log://line', line);
  }

  function getActiveModel(): ModelEntry | null {
    if (!activeModelId) return null;
    return models.find((m) => m.manifest.id === activeModelId) ?? null;
  }

  function setRunState(next: RunState): void {
    runState = next;
    if (next.state === 'ready') {
      activeModelId = next.modelId;
    } else if (next.state === 'starting' || next.state === 'stopping' || next.state === 'failed') {
      activeModelId = next.modelId;
    } else {
      activeModelId = null;
    }
    emit('run://state', runState);
  }

  function emitTerminalText(id: string, text: string): void {
    emit('terminal://data', { id, dataBase64: encodeBytesToBase64(text) });
  }

  const baseGpuExtras = {
    pcieRxBytesPerSec: null as number | null,
    pcieTxBytesPerSec: null as number | null,
    vramParts: null as { experts: number | null; kv: number | null; other: number | null } | null,
  };
  const baseExpertExtras = {
    total: 256 as number | null,
    onDisk: 104 as number | null,
    cpuHitRate: 0.028 as number | null,
    peerHitRate: 0.004 as number | null,
    pcieShare: 0.031 as number | null,
    ssdShare: 0.004 as number | null,
    lookupsPerSec: 18420 as number | null,
  };

  function buildTelemetryTick(): TelemetryTick {
    tickIndex += 1;
    scenarioStep += 1;
    const nowIso = new Date().toISOString();

    if (scenario === 'null-data') {
      return {
        at: nowIso,
        gpu: null,
        system: {
          cpuPct: 4.2,
          ramUsedBytes: Math.round(7.4 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: null,
        },
        inference: {
          activity: 'idle',
          decodeTps: null,
          prefillTps: null,
          prefillProgress: null,
          ttftMs: null,
          contextUsed: null,
          contextTotal: null,
          requestsRunning: null,
          requestsWaiting: null,
          draftAcceptance: null,
          derived: [],
        },
        experts: null,
        slots: null,
        conversationCache: null,
      };
    }

    if (scenario === 'fermion-ready') {
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: 52,
          utilPct: 38,
          powerW: 74,
          powerLimitW: 145,
          vramUsedBytes: Math.round(6.4 * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 2210,
          memMhz: 14001,
          fanPct: 36,
          throttle: null,
          ...baseGpuExtras,
        },
        system: {
          cpuPct: 11.4,
          ramUsedBytes: Math.round(10.2 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: 0,
        },
        inference: null,
        experts: null,
        slots: null,
        conversationCache: null,
      };
    }

    if (scenario === 'ready-idle') {
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: 44,
          utilPct: 2,
          powerW: 22,
          powerLimitW: 145,
          vramUsedBytes: Math.round(7.1 * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 420,
          memMhz: 14001,
          fanPct: 0,
          throttle: null,
          ...baseGpuExtras,
        },
        system: {
          cpuPct: 4.5,
          ramUsedBytes: Math.round(11.1 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: 0,
        },
        inference: {
          activity: 'idle',
          decodeTps: null,
          prefillTps: null,
          prefillProgress: null,
          ttftMs: null,
          contextUsed: 0,
          contextTotal: 262144,
          requestsRunning: 0,
          requestsWaiting: 0,
          draftAcceptance: null,
          derived: [],
        },
        experts: {
          vramBytes: Math.round(4.9 * GB),
          ramBytes: Math.round(5.8 * GB),
          diskBytes: Math.round(10.7 * GB),
          hitRate: null,
          ...baseExpertExtras,
          lookupsPerSec: 0,
        },
        slots: null,
        conversationCache: null,
      };
    }

    if (scenario === 'stopping') {
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: 46,
          utilPct: 5,
          powerW: 26,
          powerLimitW: 145,
          vramUsedBytes: Math.round(3.2 * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 420,
          memMhz: 810,
          fanPct: 25,
          throttle: null,
          ...baseGpuExtras,
        },
        system: {
          cpuPct: 9.2,
          ramUsedBytes: Math.round(8.1 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: 0,
        },
        inference: null,
        experts: null,
        slots: null,
        conversationCache: null,
      };
    }

    if (
      scenario === 'idle' ||
      scenario === 'first-open' ||
      scenario === 'section-error' ||
      scenario === 'external-conflict' ||
      runState.state === 'idle' ||
      runState.state === 'failed'
    ) {
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: 37,
          utilPct: 0,
          powerW: 14,
          powerLimitW: 145,
          vramUsedBytes: Math.round(0.72 * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 210,
          memMhz: 810,
          fanPct: 0,
          throttle: null,
          ...baseGpuExtras,
        },
        system: {
          cpuPct: 3.1,
          ramUsedBytes: Math.round(6.2 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: 0,
        },
        inference: null,
        experts: null,
        slots: null,
        conversationCache: null,
      };
    }

    // Sequenza completa: caricamento -> prefill -> innesco -> decode
    if (scenario === 'loading-to-decode') {
      if (scenarioStep <= 8) {
        const frac = scenarioStep / 8;
        const phase =
          scenarioStep <= 2
            ? 'Inizializzazione processo motore (attesa stato)'
            : scenarioStep <= 5
              ? 'Caricamento pesi in VRAM e cache RAM'
              : 'Mappatura esperti SSD e verifica /health';
        const progress = scenarioStep <= 2 ? null : Number(Math.min(0.96, frac).toFixed(2));
        setRunState({
          state: 'starting',
          modelId: activeModelId ?? 'basalt-aurora-turbo',
          startedAt: runState.state === 'starting' ? runState.startedAt : nowIso,
          phase,
          progress,
        });
        return {
          at: nowIso,
          gpu: {
            name: 'NVIDIA GeForce RTX 5060',
            driver: '621.47',
            cuda: '13.5',
            tempC: Math.round(42 + frac * 14),
            utilPct: Math.round(25 + frac * 42),
            powerW: Math.round(36 + frac * 48),
            powerLimitW: 145,
            vramUsedBytes: Math.round((1.4 + frac * 5.7) * GB),
            vramTotalBytes: Math.round(8.0 * GB),
            coreMhz: 1920,
            memMhz: 14001,
            fanPct: Math.round(32 + frac * 16),
            throttle: null,
            ...baseGpuExtras,
          },
          system: {
            cpuPct: Number((44 - frac * 12).toFixed(1)),
            ramUsedBytes: Math.round((7.4 + frac * 4.0) * GB),
            ramTotalBytes: Math.round(16.0 * GB),
            diskReadBytesPerSec: Math.round((2450 - frac * 900) * MB),
          },
          inference: null,
          experts: {
            vramBytes: Math.round((0.8 + frac * 4.1) * GB),
            ramBytes: Math.round((1.1 + frac * 4.7) * GB),
            diskBytes: Math.round((2.4 + frac * 8.3) * GB),
            hitRate: null,
            ...baseExpertExtras,
            lookupsPerSec: null,
          },
          slots: null,
          conversationCache: null,
        };
      }
      if (scenarioStep <= 16) {
        if (runState.state !== 'ready') {
          setRunState({
            state: 'ready',
            modelId: activeModelId ?? 'basalt-aurora-turbo',
            port: portOf(activeModelId ?? 'basalt-aurora-turbo'),
            startedAt: '2026-12-29T15:05:12Z',
            readyAt: nowIso,
            pid: 14820,
            owned: true,
          });
        }
        const p = Math.min(0.99, (scenarioStep - 8) / 8);
        return {
          at: nowIso,
          gpu: {
            name: 'NVIDIA GeForce RTX 5060',
            driver: '621.47',
            cuda: '13.5',
            tempC: Math.round(62 + p * 6),
            utilPct: 98,
            powerW: Math.round(132 + p * 9),
            powerLimitW: 145,
            vramUsedBytes: Math.round(7.35 * GB),
            vramTotalBytes: Math.round(8.0 * GB),
            coreMhz: 2740,
            memMhz: 14001,
            fanPct: 62,
            throttle: null,
            ...baseGpuExtras,
          },
          system: {
            cpuPct: 31.2,
            ramUsedBytes: Math.round(12.1 * GB),
            ramTotalBytes: Math.round(16.0 * GB),
            diskReadBytesPerSec: Math.round(610 * MB),
          },
          inference: {
            activity: 'prefill',
            decodeTps: null,
            prefillTps: Math.round(955 + Math.sin(tickIndex) * 28),
            prefillProgress: Number(p.toFixed(3)),
            ttftMs: null,
            contextUsed: Math.round(38420 * p),
            contextTotal: 262144,
            requestsRunning: 1,
            requestsWaiting: 1,
            draftAcceptance: null,
            derived: [],
          },
          experts: {
            vramBytes: Math.round(4.9 * GB),
            ramBytes: Math.round(6.1 * GB),
            diskBytes: Math.round(10.4 * GB),
            hitRate: 0.942,
            ...baseExpertExtras,
          },
          slots: null,
          conversationCache: null,
        };
      }
    }

    if (scenario === 'starting' || scenario === 'starting-indeterminate') {
      const cycle = ((scenarioStep - 1) % 16) / 15;
      const isIndet = scenario === 'starting-indeterminate';
      const phase = isIndet
        ? 'Caricamento modello in corso (il motore non espone avanzamento)'
        : cycle < 0.35
          ? 'Allocazione strati GPU in VRAM'
          : cycle < 0.72
            ? 'Caricamento cache esperti in RAM di sistema'
            : 'Mappatura pesi SSD NVMe e attesa /health';
      setRunState({
        state: 'starting',
        modelId: activeModelId ?? 'basalt-aurora-turbo',
        startedAt: runState.state === 'starting' ? runState.startedAt : nowIso,
        phase,
        progress: isIndet ? null : Number(Math.min(0.95, 0.08 + cycle * 0.87).toFixed(2)),
      });
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: Math.round(45 + cycle * 10),
          utilPct: Math.round(34 + cycle * 24),
          powerW: Math.round(48 + cycle * 28),
          powerLimitW: 145,
          vramUsedBytes: Math.round((2.2 + cycle * 4.6) * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 1920,
          memMhz: 14001,
          fanPct: 38,
          throttle: null,
          ...baseGpuExtras,
        },
        system: {
          cpuPct: Number((42 + Math.sin(tickIndex) * 4).toFixed(1)),
          ramUsedBytes: Math.round((8.1 + cycle * 3.1) * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: Math.round((1980 + Math.cos(tickIndex) * 420) * MB),
        },
        inference: null,
        experts: {
          vramBytes: Math.round((1.5 + cycle * 3.4) * GB),
          ramBytes: Math.round((1.8 + cycle * 4.0) * GB),
          diskBytes: Math.round((3.2 + cycle * 7.5) * GB),
          hitRate: null,
          ...baseExpertExtras,
          lookupsPerSec: null,
        },
        slots: null,
        conversationCache: null,
      };
    }

    if (scenario === 'prefill' || (scenario === 'prefill-to-decode' && scenarioStep <= 7)) {
      const p =
        scenario === 'prefill'
          ? 0.24 + (((scenarioStep - 1) % 14) / 14) * 0.72
          : Math.min(0.99, 0.42 + (scenarioStep / 7) * 0.57);
      const prefillTps = Math.round(968 + Math.sin(tickIndex * 0.6) * 26);
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: 67,
          utilPct: 98,
          powerW: 139,
          powerLimitW: 145,
          vramUsedBytes: Math.round(7.4 * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 2740,
          memMhz: 14001,
          fanPct: 62,
          throttle: null,
          pcieRxBytesPerSec: Math.round(2480 * MB),
          pcieTxBytesPerSec: Math.round(190 * MB),
          vramParts: {
            experts: Math.round(4.9 * GB),
            kv: Math.round(1.6 * GB),
            other: Math.round(0.9 * GB),
          },
        },
        system: {
          cpuPct: 31.2,
          ramUsedBytes: Math.round(12.1 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: Math.round(620 * MB),
        },
        inference: {
          activity: 'prefill',
          decodeTps: null,
          prefillTps,
          prefillProgress: Number(p.toFixed(3)),
          ttftMs: null,
          contextUsed: Math.round(38420 * p),
          contextTotal: 262144,
          requestsRunning: 1,
          requestsWaiting: 1,
          draftAcceptance: null,
          derived: [],
        },
        experts: {
          vramBytes: Math.round(4.9 * GB),
          ramBytes: Math.round(6.1 * GB),
          diskBytes: Math.round(10.4 * GB),
          hitRate: 0.941,
          ...baseExpertExtras,
        },
        slots: [
          {
            id: 0,
            state: 'prefill',
            promptTokens: 38420,
            prefillDone: Math.round(38420 * p),
            cachedTokens: 12400,
            generated: 0,
            maxTokens: 8192,
            tps: prefillTps,
            contextUsed: Math.round(38420 * p),
            contextTotal: 262144,
            draftLength: null,
            vramHitRate: 0.941,
          },
        ],
        conversationCache: null,
      };
    }

    if (scenario === 'decode-llamacpp' || scenario === 'external-null') {
      const isExt = scenario === 'external-null';
      const baseTps = isExt ? 71.4 : 172.3;
      const decodeTps = Number((baseTps + Math.sin(tickIndex * 0.45) * 4.2).toFixed(1));
      return {
        at: nowIso,
        gpu: {
          name: 'NVIDIA GeForce RTX 5060',
          driver: '621.47',
          cuda: '13.5',
          tempC: isExt ? 57 : 59,
          utilPct: isExt ? 86 : 92,
          powerW: isExt ? 104 : 112,
          powerLimitW: 145,
          vramUsedBytes: Math.round((isExt ? 5.9 : 7.08) * GB),
          vramTotalBytes: Math.round(8.0 * GB),
          coreMhz: 2640,
          memMhz: 14001,
          fanPct: 48,
          throttle: null,
          ...baseGpuExtras,
        },
        system: {
          cpuPct: 12.6,
          ramUsedBytes: Math.round(8.6 * GB),
          ramTotalBytes: Math.round(16.0 * GB),
          diskReadBytesPerSec: 0,
        },
        inference: {
          activity: 'decode',
          decodeTps,
          prefillTps: isExt ? null : 1505,
          prefillProgress: 1,
          ttftMs: isExt ? null : 1113,
          contextUsed: isExt ? null : 6420 + (tickIndex % 30) * 14,
          contextTotal: isExt ? null : 131072,
          requestsRunning: 1,
          requestsWaiting: 0,
          draftAcceptance: null,
          derived: isExt ? ['decodeTps'] : [],
        },
        experts: null,
        slots: null,
        conversationCache: null,
      };
    }

    const wave = Math.sin(tickIndex * 0.42) * 5.8 + Math.cos(tickIndex * 0.19) * 3.1;
    const decodeTps = Number((126.8 + wave).toFixed(1));
    const draftAcceptance = Number((0.78 + Math.sin(tickIndex * 0.31) * 0.045).toFixed(3));
    const hitRate = Number((0.964 + Math.cos(tickIndex * 0.23) * 0.008).toFixed(3));
    const ctxUsed = 41820 + (tickIndex % 60) * 32;

    return {
      at: nowIso,
      gpu: {
        name: 'NVIDIA GeForce RTX 5060',
        driver: '621.47',
        cuda: '13.5',
        tempC: Math.round(61 + Math.sin(tickIndex * 0.12) * 1.5),
        utilPct: Math.round(94 + Math.sin(tickIndex * 0.3) * 2),
        powerW: Math.round(118 + Math.sin(tickIndex * 0.27) * 5),
        powerLimitW: 145,
        vramUsedBytes: Math.round(7.1 * GB),
        vramTotalBytes: Math.round(8.0 * GB),
        coreMhz: 2685,
        memMhz: 14001,
        fanPct: 54,
        throttle: null,
        pcieRxBytesPerSec: Math.round((1120 + Math.sin(tickIndex * 0.4) * 140) * MB),
        pcieTxBytesPerSec: Math.round((145 + Math.cos(tickIndex * 0.3) * 22) * MB),
        vramParts: {
          experts: Math.round(4.9 * GB),
          kv: Math.round(1.4 * GB),
          other: Math.round(0.8 * GB),
        },
      },
      system: {
        cpuPct: Number((18.4 + Math.sin(tickIndex * 0.35) * 1.8).toFixed(1)),
        ramUsedBytes: Math.round(11.4 * GB),
        ramTotalBytes: Math.round(16.0 * GB),
        diskReadBytesPerSec: Math.round((184 + Math.sin(tickIndex * 0.5) * 26) * MB),
      },
      inference: {
        activity: 'decode',
        decodeTps,
        prefillTps: 968,
        prefillProgress: 1,
        ttftMs: 39690,
        contextUsed: ctxUsed,
        contextTotal: 262144,
        requestsRunning: 1,
        requestsWaiting: 0,
        draftAcceptance,
        derived: ['ttftMs'],
      },
      experts: {
        vramBytes: Math.round(4.9 * GB),
        ramBytes: Math.round(5.8 * GB),
        diskBytes: Math.round(10.7 * GB),
        hitRate,
        ...baseExpertExtras,
        lookupsPerSec: Math.round(18200 + Math.sin(tickIndex * 0.5) * 650),
      },
      slots: [
        {
          id: 0,
          state: 'decode',
          promptTokens: 38420,
          prefillDone: 38420,
          cachedTokens: 12400,
          generated: 3400 + (tickIndex % 60) * 32,
          maxTokens: 8192,
          tps: decodeTps,
          contextUsed: ctxUsed,
          contextTotal: 262144,
          draftLength: 4,
          vramHitRate: hitRate,
        },
        {
          id: 1,
          state: 'idle',
          promptTokens: null,
          prefillDone: null,
          cachedTokens: null,
          generated: null,
          maxTokens: null,
          tps: null,
          contextUsed: 0,
          contextTotal: 262144,
          draftLength: null,
          vramHitRate: null,
        },
      ],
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
    };
  }

  function pushTick(): void {
    const tick = buildTelemetryTick();
    history = [...history.slice(-179), tick];
    emit('telemetry://tick', tick);
  }

  function restartTimer(): void {
    if (timer) clearInterval(timer);
    const intervalMs = visible ? 500 : 5000;
    timer = setInterval(pushTick, intervalMs);
  }

  function applyScenario(next: MockScenarioId): void {
    scenario = next;
    scenarioStep = 0;
    const nowIso = new Date().toISOString();

    if (next === 'external-conflict' || next === 'external-null') {
      externalEngines = deepClone(INITIAL_EXTERNAL);
    } else {
      externalEngines = [];
    }

    switch (next) {
      case 'decode-basalt':
      case 'prefill':
      case 'prefill-to-decode':
        setRunState({
          state: 'ready',
          modelId: 'basalt-aurora-turbo',
          port: portOf('basalt-aurora-turbo'),
          startedAt: '2026-12-29T15:05:12Z',
          readyAt: '2026-12-29T15:05:38Z',
          pid: 14820,
          owned: true,
        });
        break;
      case 'loading-to-decode':
      case 'starting':
      case 'starting-indeterminate':
        setRunState({
          state: 'starting',
          modelId: 'basalt-aurora-turbo',
          startedAt: nowIso,
          phase:
            next === 'starting-indeterminate'
              ? 'Caricamento modello in corso (il motore non espone avanzamento)'
              : 'Inizializzazione processo motore',
          progress: next === 'starting-indeterminate' ? null : 0.12,
        });
        break;
      case 'ready-idle':
        setRunState({
          state: 'ready',
          modelId: 'basalt-aurora-turbo',
          port: portOf('basalt-aurora-turbo'),
          startedAt: '2026-12-29T15:05:12Z',
          readyAt: '2026-12-29T15:05:38Z',
          pid: 14820,
          owned: true,
        });
        break;
      case 'stopping':
        setRunState({
          state: 'stopping',
          modelId: 'basalt-aurora-turbo',
        });
        break;
      case 'idle':
      case 'first-open':
      case 'section-error':
      case 'external-conflict':
        setRunState({ state: 'idle' });
        break;
      case 'decode-llamacpp':
        setRunState({
          state: 'ready',
          modelId: 'pico',
          port: portOf('pico'),
          startedAt: '2026-12-29T15:08:00Z',
          readyAt: '2026-12-29T15:08:03Z',
          pid: 13140,
          owned: true,
        });
        break;
      case 'fermion-ready':
        setRunState({
          state: 'ready',
          modelId: 'fermion-lanterna-esempio',
          port: portOf('fermion-lanterna-esempio'),
          startedAt: '2026-12-29T15:09:00Z',
          readyAt: '2026-12-29T15:09:14Z',
          pid: 16204,
          owned: true,
        });
        break;
      case 'external-null':
        setRunState({
          state: 'ready',
          modelId: null,
          port: portOf(null),
          startedAt: '2026-12-29T14:12:00Z',
          readyAt: null,
          pid: 19428,
          owned: false,
        });
        break;
      case 'failed':
        setRunState({
          state: 'failed',
          modelId: 'basalt-brezza-128k',
          message:
            'RAM esaurita durante il caricamento (979 MiB liberi su 16 GB). Chiudi altre applicazioni o scegli un modello più compatto.',
          exitCode: 1,
          logTail: [
            '[15:11:02] basalt-serve 0.11.0 avvio profilo basalt-brezza-128k',
            '[15:11:09] Allocazione VRAM RTX 5060: 7.210 MiB / 8.151 MiB',
            '[15:11:18] ERRORE: RAM ran out loading (979 MiB free)',
            '[15:11:18] Processo terminato con codice di uscita 1',
          ],
        });
        break;
      case 'null-data':
        setRunState({
          state: 'ready',
          modelId: 'ollama-scriba-7b',
          port: portOf('ollama-scriba-7b'),
          startedAt: '2026-12-29T15:10:00Z',
          readyAt: '2026-12-29T15:10:09Z',
          pid: 17112,
          owned: true,
        });
        break;
    }

    pushTick();
  }

  if (initialScenario !== 'decode-basalt') {
    applyScenario(initialScenario);
  }
  restartTimer();

  const api: PrefyreApi = {
    isMock: true,

    setMockScenario(next) {
      applyScenario(next);
    },

    getMockScenario() {
      return scenario;
    },

    dispose() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      for (const t of activeChatTimers.values()) {
        clearInterval(t);
      }
      activeChatTimers.clear();
      listeners.clear();
    },

    async listen(event, handler) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      const wrapped = handler as (payload: unknown) => void;
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },

    async invoke(cmd, ...rest) {
      const arg = rest[0] as Record<string, unknown> | undefined;

      switch (cmd) {
        case 'list_models':
          return deepClone(models) as Commands[typeof cmd]['result'];

        case 'discover_models':
          return deepClone(discovered) as Commands[typeof cmd]['result'];

        case 'save_manifest': {
          const manifest = arg?.manifest as ModelManifest;
          const idx = models.findIndex((m) => m.manifest.id === manifest.id);
          const matchedDiscovered = discovered.find((d) =>
            manifest.modelFiles.includes(d.path),
          );
          const entry: ModelEntry = {
            manifest,
            issues: [
              {
                code: 'never-tested',
                severity: 'warning',
                message: 'Modello mai avviato da Prefyre.',
                fix: 'Avvia una prova rapida per verificare VRAM e velocità.',
              },
            ],
            startable: true,
            favorite: idx >= 0 ? models[idx].favorite : false,
            editableSettings:
              idx >= 0
                ? models[idx].editableSettings
                : ['port', 'contextTokens', 'kvType', 'temperature', 'topP', 'maxOutputTokens'],
            sizeBytes: idx >= 0 ? models[idx].sizeBytes : (matchedDiscovered?.sizeBytes ?? null),
            lastUsedAt: idx >= 0 ? models[idx].lastUsedAt : null,
            lastTestedAt: idx >= 0 ? models[idx].lastTestedAt : null,
            bestDecodeTps: idx >= 0 ? models[idx].bestDecodeTps : null,
          };
          if (idx >= 0) models[idx] = entry;
          else models.push(entry);
          if (matchedDiscovered) {
            discovered = discovered.filter((d) => d.path !== matchedDiscovered.path);
          }
          emit('models://changed', null);
          return deepClone(entry) as Commands[typeof cmd]['result'];
        }

        case 'remove_manifest': {
          const id = arg?.id as string;
          models = models.filter((m) => m.manifest.id !== id);
          if (activeModelId === id) {
            scenario = 'idle';
            setRunState({ state: 'idle' });
          }
          emit('models://changed', null);
          return null as Commands[typeof cmd]['result'];
        }

        case 'update_settings': {
          const id = arg?.id as string;
          const nextSettings = arg?.settings as ModelSettings;
          const idx = models.findIndex((m) => m.manifest.id === id);
          if (idx < 0) throw { code: 'not-found', message: 'Modello non trovato.', detail: id };
          if (nextSettings.port !== null && (nextSettings.port < 1024 || nextSettings.port > 65535)) {
            throw {
              code: 'config-invalid',
              message: 'La porta deve essere compresa tra 1024 e 65535.',
              detail: String(nextSettings.port),
            };
          }
          const current = models[idx];
          const updated: ModelEntry = {
            ...current,
            manifest: {
              ...current.manifest,
              settings: { ...nextSettings },
              endpoint: {
                ...current.manifest.endpoint,
                port: nextSettings.port ?? current.manifest.endpoint.port,
              },
            },
          };
          models[idx] = updated;
          emit('models://changed', null);
          return deepClone(updated) as Commands[typeof cmd]['result'];
        }

        case 'restore_settings': {
          const id = arg?.id as string;
          const fresh = createDemoModels().find((m) => m.manifest.id === id);
          const idx = models.findIndex((m) => m.manifest.id === id);
          if (idx < 0 || !fresh) {
            throw { code: 'not-found', message: 'Modello non trovato.', detail: id };
          }
          models[idx] = { ...models[idx], manifest: fresh.manifest };
          emit('models://changed', null);
          return deepClone(models[idx]) as Commands[typeof cmd]['result'];
        }

        case 'set_favorite': {
          const id = arg?.id as string;
          const favorite = Boolean(arg?.favorite);
          models = models.map((m) => (m.manifest.id === id ? { ...m, favorite } : m));
          emit('models://changed', null);
          return null as Commands[typeof cmd]['result'];
        }

        case 'get_run_state':
          return deepClone(runState) as Commands[typeof cmd]['result'];

        case 'start_model': {
          const id = arg?.id as string;
          const target = models.find((m) => m.manifest.id === id);
          if (!target || !target.startable) {
            throw {
              code: 'not-startable',
              message: 'Il modello presenta blocchi e non può essere avviato.',
              detail: id,
            };
          }
          const conflict = externalEngines.find((e) => e.port === target.manifest.endpoint.port);
          if (conflict) {
            throw {
              code: 'port-conflict',
              message: `La porta ${conflict.port} è già occupata da un motore esterno (PID ${conflict.pid}).`,
              detail: `PID ${conflict.pid} (${conflict.engine})`,
            };
          }
          activeModelId = id;
          appendLog(`[${new Date().toTimeString().slice(0, 8)}] Avvio richiesto per ${target.manifest.name}`);
          if (target.manifest.engine === 'basalt') {
            scenario = 'loading-to-decode';
            scenarioStep = 0;
            setRunState({
              state: 'starting',
              modelId: id,
              startedAt: new Date().toISOString(),
              phase: 'Avvio processo Basalt e preparazione VRAM',
              progress: null,
            });
          } else {
            scenario = 'decode-llamacpp';
            scenarioStep = 0;
            setRunState({
              state: 'ready',
              modelId: id,
              port: portOf(id),
              startedAt: new Date().toISOString(),
              readyAt: new Date().toISOString(),
              pid: 15000 + Math.floor(Math.random() * 4000),
              owned: true,
            });
          }
          pushTick();
          return null as Commands[typeof cmd]['result'];
        }

        case 'stop_model': {
          appendLog(`[${new Date().toTimeString().slice(0, 8)}] Arresto modello richiesto dall’utente`);
          scenario = 'idle';
          setRunState({ state: 'idle' });
          pushTick();
          return null as Commands[typeof cmd]['result'];
        }

        case 'list_external_engines':
          return deepClone(externalEngines) as Commands[typeof cmd]['result'];

        case 'attach_external': {
          const pid = arg?.pid as number;
          const ext = externalEngines.find((e) => e.pid === pid) ?? INITIAL_EXTERNAL[0];
          scenario = 'external-null';
          setRunState({
            state: 'ready',
            modelId: ext?.matchedModelId ?? null,
            port: ext?.port ?? portOf(null),
            startedAt: new Date().toISOString(),
            readyAt: null,
            pid: ext?.pid ?? pid,
            owned: false,
          });
          pushTick();
          return null as Commands[typeof cmd]['result'];
        }

        case 'detach_external': {
          appendLog(`[${new Date().toTimeString().slice(0, 8)}] Scollegato dal motore esterno (il processo resta attivo)`);
          scenario = 'idle';
          setRunState({ state: 'idle' });
          pushTick();
          return null as Commands[typeof cmd]['result'];
        }

        case 'stop_external': {
          const pid = arg?.pid as number;
          externalEngines = externalEngines.filter((e) => e.pid !== pid);
          appendLog(`[${new Date().toTimeString().slice(0, 8)}] Motore esterno PID ${pid} chiuso su conferma esplicita dell’utente`);
          scenario = 'idle';
          setRunState({ state: 'idle' });
          pushTick();
          return null as Commands[typeof cmd]['result'];
        }

        case 'get_build_info':
          return buildInfoForModel(getActiveModel()) as BuildInfo | null as Commands[typeof cmd]['result'];

        case 'get_history':
          return deepClone(history) as Commands[typeof cmd]['result'];

        case 'get_requests': {
          const limit = (arg?.limit as number) ?? 20;
          return deepClone(requests.slice(0, limit)) as Commands[typeof cmd]['result'];
        }

        case 'get_logs': {
          const limit = (arg?.limit as number) ?? 100;
          return [...logs.slice(-limit)] as Commands[typeof cmd]['result'];
        }

        case 'get_engine_records': {
          const m = getActiveModel();
          if (!m || m.manifest.engine !== 'basalt') {
            return null as Commands[typeof cmd]['result'];
          }
          return deepClone(INITIAL_ENGINE_RECORDS) as Commands[typeof cmd]['result'];
        }

        case 'get_expert_map': {
          const m = getActiveModel();
          if (!m || m.manifest.engine !== 'basalt') {
            return null as Commands[typeof cmd]['result'];
          }
          return createMockExpertMap(256) as Commands[typeof cmd]['result'];
        }

        case 'run_bench': {
          const id = arg?.id as string;
          const target = models.find((m) => m.manifest.id === id);
          const steps: Array<{ phase: string; progress: number }> = [
            { phase: 'Riscaldamento modello e verifica endpoint', progress: 0.2 },
            { phase: 'Misura lettura del prompt (2.048 token)', progress: 0.55 },
            { phase: 'Misura generazione continua (256 token)', progress: 0.88 },
            { phase: 'Salvataggio storico e picchi GPU', progress: 1.0 },
          ];
          for (const st of steps) {
            emit('bench://progress', { modelId: id, phase: st.phase, progress: st.progress });
            await new Promise((r) => setTimeout(r, 90));
          }
          const baseDecode = target?.bestDecodeTps ?? 124.5;
          const jitter = Number(((Math.random() - 0.35) * 6).toFixed(1));
          const decodeTps = Number(Math.max(25, baseDecode + jitter).toFixed(1));
          const prefillTps = target?.manifest.engine === 'llamacpp' ? 1865 : 1208;
          const result: BenchResult = {
            id: `bench-${Date.now()}`,
            modelId: id,
            at: new Date().toISOString(),
            engineVersion:
              target?.manifest.engine === 'llamacpp'
                ? 'llama.cpp b4812'
                : target?.manifest.engine === 'ollama'
                  ? 'Ollama 0.6.4'
                  : 'Basalt 0.11.0-turbo',
            promptTokens: 2048,
            outputTokens: 256,
            prefillTps,
            decodeTps,
            ttftMs: Math.round((2048 / prefillTps) * 1000),
            peakTempC: 62,
            peakVramBytes: Math.round(7.12 * GB),
            derived: target?.manifest.engine === 'basalt' ? [] : ['ttftMs'],
            promptVersion: 2,
          };
          benchResults.unshift(result);
          return deepClone(result) as Commands[typeof cmd]['result'];
        }

        case 'list_bench':
          return deepClone(benchResults) as Commands[typeof cmd]['result'];

        case 'list_harnesses':
          return deepClone(harnesses) as Commands[typeof cmd]['result'];

        case 'preview_harness_setup': {
          const harnessId = arg?.harnessId as HarnessId;
          const modelId = arg?.modelId as string;
          const targetModel = models.find((m) => m.manifest.id === modelId);
          const port = targetModel?.manifest.endpoint.port ?? 8080;
          const served = targetModel?.manifest.endpoint.servedModel ?? modelId;
          const token = `tok-${harnessId}-${modelId}-${Date.now()}`;
          harnessPreviewTokens.set(harnessId, token);

          const filePath =
            harnessId === 'opencode'
              ? 'C:\\Users\\utente\\.config\\opencode\\opencode.jsonc'
              : harnessId === 'hermes'
                ? 'C:\\Users\\utente\\.hermes\\config.yaml'
                : `C:\\Users\\utente\\.config\\${harnessId}\\session.env`;

          const diff =
            harnessId === 'hermes'
              ? [
                  `--- a/config.yaml`,
                  `+++ b/config.yaml`,
                  `@@ -4,4 +4,6 @@`,
                  ` # Configurazione locale conservata`,
                  `-endpoint: "http://127.0.0.1:11434/v1"`,
                  `+endpoint: "http://127.0.0.1:${port}/v1"`,
                  `+model: "${served}"`,
                  `+backup: "config.yaml.2026-12-29.bak"`,
                ].join('\n')
              : [
                  `--- a/opencode.jsonc`,
                  `+++ b/opencode.jsonc`,
                  `@@ -8,5 +8,7 @@`,
                  `   // Provider locale gestito da Prefyre`,
                  `-  "baseURL": "http://127.0.0.1:8080/v1",`,
                  `-  "model": "default"`,
                  `+  "baseURL": "http://127.0.0.1:${port}/v1",`,
                  `+  "model": "${served}",`,
                  `+  "provider": "prefyre-local"`,
                ].join('\n');

          const preview: HarnessSetupPreview = {
            harnessId,
            modelId,
            files: [{ path: filePath, diff }],
            token,
          };
          return preview as Commands[typeof cmd]['result'];
        }

        case 'apply_harness_setup': {
          const harnessId = arg?.harnessId as HarnessId;
          const modelId = arg?.modelId as string;
          const token = arg?.token as string;
          const expected = harnessPreviewTokens.get(harnessId);
          if (expected && token !== expected) {
            throw {
              code: 'config-changed',
              message: 'Il file di configurazione è cambiato dopo l’anteprima.',
              detail: 'Rigenera l’anteprima prima di applicare.',
            };
          }
          harnessPreviewTokens.delete(harnessId);
          harnesses = harnesses.map((h) =>
            h.id === harnessId ? { ...h, configuredForModelId: modelId } : h,
          );
          const found = harnesses.find((h) => h.id === harnessId)!;
          return deepClone(found) as Commands[typeof cmd]['result'];
        }

        case 'restore_harness': {
          const harnessId = arg?.harnessId as HarnessId;
          harnesses = harnesses.map((h) =>
            h.id === harnessId ? { ...h, configuredForModelId: null } : h,
          );
          const found = harnesses.find((h) => h.id === harnessId)!;
          return deepClone(found) as Commands[typeof cmd]['result'];
        }

        case 'open_harness': {
          const harnessId = arg?.harnessId as HarnessId;
          const cwd = (arg?.cwd as string) || 'C:\\Users\\utente\\progetti\\esempio';
          const fullAccess = Boolean(arg?.fullAccess);
          const h = harnesses.find((x) => x.id === harnessId);
          if (h?.mode === 'window') {
            return null as Commands[typeof cmd]['result'];
          }
          const session: TerminalSession = {
            id: `term-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            harnessId,
            modelId: activeModelId,
            cwd,
            startedAt: new Date().toISOString(),
            alive: true,
          };
          terminals = [...terminals, session];
          terminalInputBuffers.set(session.id, '');

          if (!settings.recentFolders.includes(cwd)) {
            settings = {
              ...settings,
              recentFolders: [cwd, ...settings.recentFolders].slice(0, 8),
            };
          }

          const modelLabel = getActiveModel()?.manifest.name ?? 'nessun modello attivo';
          const port = getActiveModel()?.manifest.endpoint.port ?? 8080;
          const accessLabel = fullAccess
            ? '\x1b[33mAccesso completo attivo per questa sessione\x1b[0m'
            : '\x1b[32mPermessi standard (sicuri)\x1b[0m';

          setTimeout(() => {
            emitTerminalText(
              session.id,
              [
                `\x1b[1;36mPrefyre PTY\x1b[0m · ${h?.name ?? harnessId} (${h?.version ?? 'locale'})`,
                `Cartella: \x1b[1m${cwd}\x1b[0m`,
                `Modello:  ${modelLabel} (http://127.0.0.1:${port}/v1)`,
                `Modalità: ${accessLabel}`,
                `Suggerimento: digita \x1b[1mstatus\x1b[0m, \x1b[1mhelp\x1b[0m o \x1b[1mexit\x1b[0m · Ctrl+F per cercare`,
                '',
                `${h?.id ?? 'cli'}> `,
              ].join('\r\n'),
            );
          }, 40);

          return deepClone(session) as Commands[typeof cmd]['result'];
        }

        case 'list_terminals':
          return deepClone(terminals) as Commands[typeof cmd]['result'];

        case 'terminal_write': {
          const id = arg?.id as string;
          const data = (arg?.data as string) ?? '';
          const session = terminals.find((t) => t.id === id);
          if (!session || !session.alive) return null as Commands[typeof cmd]['result'];

          let buf = terminalInputBuffers.get(id) ?? '';
          if (data === '\r' || data === '\n') {
            const command = buf.trim();
            terminalInputBuffers.set(id, '');
            emitTerminalText(id, '\r\n');
            if (command === 'exit') {
              terminals = terminals.map((t) => (t.id === id ? { ...t, alive: false } : t));
              emitTerminalText(id, 'Sessione terminata.\r\n');
              emit('terminal://exit', { id, exitCode: 0 });
            } else if (command === 'status') {
              const m = getActiveModel();
              emitTerminalText(
                id,
                `Endpoint attivo: http://127.0.0.1:${m?.manifest.endpoint.port ?? 8080}/v1 (${m?.manifest.name ?? 'fermo'})\r\n${session.harnessId}> `,
              );
            } else if (command === 'help') {
              emitTerminalText(
                id,
                `Comandi simulati: status, help, exit — oppure scrivi una richiesta per l'harness.\r\n${session.harnessId}> `,
              );
            } else if (command.length > 0) {
              emitTerminalText(
                id,
                `[${session.harnessId}] Eseguito "${command}" in ${session.cwd}\r\n${session.harnessId}> `,
              );
            } else {
              emitTerminalText(id, `${session.harnessId}> `);
            }
          } else if (data === '\x7f' || data === '\b') {
            if (buf.length > 0) {
              buf = buf.slice(0, -1);
              terminalInputBuffers.set(id, buf);
              emitTerminalText(id, '\b \b');
            }
          } else {
            buf += data;
            terminalInputBuffers.set(id, buf);
            emitTerminalText(id, data);
          }
          return null as Commands[typeof cmd]['result'];
        }

        case 'terminal_resize':
          return null as Commands[typeof cmd]['result'];

        case 'terminal_close': {
          const id = arg?.id as string;
          terminals = terminals.filter((t) => t.id !== id);
          terminalInputBuffers.delete(id);
          emit('terminal://exit', { id, exitCode: 0 });
          return null as Commands[typeof cmd]['result'];
        }

        case 'chat_send': {
          const chatId = arg?.chatId as string;
          const messages = (arg?.messages as { role: 'user' | 'assistant'; content: string }[]) ?? [];
          const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
          if (runState.state !== 'ready') {
            emit('chat://delta', {
              chatId,
              text: '',
              reasoning: false,
              done: true,
              error: 'Nessun modello attivo. Avvia prima un modello dalla Libreria o dal Monitoraggio.',
            });
            return null as Commands[typeof cmd]['result'];
          }

          const modelName = getActiveModel()?.manifest.name ?? 'Motore esterno';
          const chunks: Array<{ text: string; reasoning: boolean }> = [
            { text: `Analizzo la richiesta dell'utente: "${lastUser.slice(0, 72)}".\n`, reasoning: true },
            { text: `Verifico il contesto attivo su ${modelName} (127.0.0.1:${getActiveModel()?.manifest.endpoint.port ?? 8080}) e preparo una risposta concisa in italiano.`, reasoning: true },
            { text: `Risposta rapida da ${modelName}: `, reasoning: false },
            { text: `ho ricevuto "${lastUser || 'messaggio di prova'}". `, reasoning: false },
            { text: `Il modello risponde localmente a bassa latenza con ragionamento separato e arresto immediato della generazione.`, reasoning: false },
          ];

          let idx = 0;
          const handle = setInterval(() => {
            if (idx < chunks.length) {
              const c = chunks[idx++];
              emit('chat://delta', {
                chatId,
                text: c.text,
                reasoning: c.reasoning,
                done: false,
                error: null,
              });
            } else {
              clearInterval(handle);
              activeChatTimers.delete(chatId);
              emit('chat://delta', {
                chatId,
                text: '',
                reasoning: false,
                done: true,
                error: null,
              });
            }
          }, 85);
          activeChatTimers.set(chatId, handle);
          return null as Commands[typeof cmd]['result'];
        }

        case 'chat_cancel': {
          const chatId = arg?.chatId as string;
          const handle = activeChatTimers.get(chatId);
          if (handle) {
            clearInterval(handle);
            activeChatTimers.delete(chatId);
          }
          emit('chat://delta', {
            chatId,
            text: '',
            reasoning: false,
            done: true,
            error: null,
          });
          return null as Commands[typeof cmd]['result'];
        }

        case 'get_settings':
          return deepClone(settings) as Commands[typeof cmd]['result'];

        case 'save_settings': {
          const next = arg?.settings as AppSettings;
          settings = deepClone(next);
          return deepClone(settings) as Commands[typeof cmd]['result'];
        }

        case 'pick_folder': {
          const choices = [
            'C:\\Users\\utente\\progetti\\esempio',
            'C:\\Users\\utente\\basalt\\app-0.11.0',
            'C:\\Users\\utente\\llm\\models',
            'C:\\Users\\utente\\progetti\\agenti',
          ];
          const next = choices.find((c) => !settings.recentFolders.includes(c)) ?? choices[0];
          return next as Commands[typeof cmd]['result'];
        }

        case 'set_visible': {
          visible = Boolean(arg?.visible);
          restartTimer();
          return null as Commands[typeof cmd]['result'];
        }
      }
    },
  };

  return api;
}

export function createApi(initialMockScenario?: MockScenarioId): PrefyreApi {
  if (__APP_BUILD__ || isTauriRuntime()) {
    return createTauriApi();
  }
  return createMockApi(initialMockScenario);
}
