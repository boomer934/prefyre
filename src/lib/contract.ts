// Contratto fra interfaccia (src/) e core Rust (src-tauri/). Unica fonte dei nomi.
// Rust replica questi tipi con serde rename_all = "camelCase".
// Si cambia solo con accordo esplicito. `null` = il motore non fornisce il dato.

export type EngineKind = 'basalt' | 'llamacpp' | 'fermion' | 'strata' | 'ollama' | 'custom';

export type IssueCode =
  | 'model-file-missing'
  | 'model-part-missing'
  | 'engine-missing'
  | 'config-invalid'
  | 'port-conflict'
  | 'memory-risk'
  | 'never-tested'
  | 'last-start-failed';

export interface Issue {
  code: IssueCode;
  /** blocking = non avviabile; warning = avviabile */
  severity: 'blocking' | 'warning';
  message: string;
  fix: string | null;
}

export interface LaunchSpec {
  exe: string;
  args: string[];
  cwd: string | null;
  env: Record<string, string>;
}

export interface ModelSettings {
  port: number | null;
  contextTokens: number | null;
  kvType: string | null;
  temperature: number | null;
  topP: number | null;
  topK: number | null;
  minP: number | null;
  reasoningEffort: string | null;
  maxOutputTokens: number | null;
}

/** Contenuto di %USERPROFILE%\.prefyre\models\<id>.json */
export interface ModelManifest {
  schemaVersion: 1;
  /** [a-z0-9][a-z0-9.-]{0,79} */
  id: string;
  name: string;
  description: string | null;
  engine: EngineKind;
  modelFiles: string[];
  engineConfigPath: string | null;
  launch: LaunchSpec;
  endpoint: {
    host: '127.0.0.1';
    port: number;
    healthPath: string;
    /** nome da usare nelle richieste API */
    servedModel: string;
    openai: boolean;
    anthropic: boolean;
  };
  settings: ModelSettings;
  capabilities: { tools: boolean; vision: boolean; reasoning: boolean };
  quantization: string | null;
  tags: string[];
}

export interface ModelEntry {
  manifest: ModelManifest;
  issues: Issue[];
  startable: boolean;
  favorite: boolean;
  editableSettings: (keyof ModelSettings)[];
  sizeBytes: number | null;
  lastUsedAt: string | null;
  lastTestedAt: string | null;
  bestDecodeTps: number | null;
}

export interface DiscoveredModel {
  path: string;
  engineGuess: EngineKind;
  sizeBytes: number;
  suggestedManifest: ModelManifest | null;
  /** perché nessun motore installato può avviarlo; null se c'è un manifesto suggerito */
  unavailableReason: string | null;
}

export type RunState =
  | { state: 'idle' }
  | { state: 'starting'; modelId: string; startedAt: string; phase: string; progress: number | null }
  | {
      state: 'ready';
      modelId: string | null;
      startedAt: string;
      readyAt: string | null;
      pid: number;
      owned: boolean;
      /** porta su cui il motore ascolta davvero (può differire da quella del manifesto) */
      port: number;
    }
  | { state: 'stopping'; modelId: string }
  | { state: 'failed'; modelId: string; message: string; exitCode: number | null; logTail: string[] };

/** Motore in esecuzione non avviato da Plancia. */
export interface ExternalEngine {
  pid: number;
  engine: EngineKind;
  port: number;
  servedModel: string | null;
  matchedModelId: string | null;
}

export interface GpuVramParts {
  experts: number | null;
  kv: number | null;
  other: number | null;
}

export interface GpuSample {
  name: string;
  driver: string;
  cuda: string | null;
  tempC: number | null;
  utilPct: number | null;
  powerW: number | null;
  powerLimitW: number | null;
  vramUsedBytes: number | null;
  vramTotalBytes: number | null;
  coreMhz: number | null;
  memMhz: number | null;
  fanPct: number | null;
  /** null con GPU presente significa nessun rallentamento */
  throttle: string | null;
  pcieRxBytesPerSec: number | null;
  pcieTxBytesPerSec: number | null;
  vramParts: GpuVramParts | null;
}

export interface SystemSample {
  cpuPct: number;
  ramUsedBytes: number;
  ramTotalBytes: number;
  diskReadBytesPerSec: number | null;
}

export type Activity = 'idle' | 'prefill' | 'decode';

export interface InferenceSample {
  activity: Activity | null;
  decodeTps: number | null;
  prefillTps: number | null;
  /** 0..1 */
  prefillProgress: number | null;
  ttftMs: number | null;
  contextUsed: number | null;
  contextTotal: number | null;
  requestsRunning: number | null;
  requestsWaiting: number | null;
  /** 0..1 */
  draftAcceptance: number | null;
  /** campi calcolati da Plancia e non letti dal motore */
  derived: string[];
}

export interface SlotSample {
  id: number;
  state: 'idle' | 'prefill' | 'decode' | 'preempted';
  promptTokens: number | null;
  prefillDone: number | null;
  cachedTokens: number | null;
  generated: number | null;
  maxTokens: number | null;
  tps: number | null;
  contextUsed: number | null;
  contextTotal: number | null;
  draftLength: number | null;
  vramHitRate: number | null;
}

export interface ConversationCacheSample {
  parked: number | null;
  bytes: number | null;
  budgetBytes: number | null;
  evictions: number | null;
  restores: number | null;
  restoredTokens: number | null;
  diskConversations: number | null;
  diskBytes: number | null;
  diskBudgetBytes: number | null;
}

export interface ExpertSample {
  vramBytes: number | null;
  ramBytes: number | null;
  diskBytes: number | null;
  /** 0..1 */
  hitRate: number | null;
  total: number | null;
  onDisk: number | null;
  cpuHitRate: number | null;
  peerHitRate: number | null;
  pcieShare: number | null;
  ssdShare: number | null;
  lookupsPerSec: number | null;
}

export interface TelemetryTick {
  at: string;
  gpu: GpuSample | null;
  system: SystemSample;
  inference: InferenceSample | null;
  experts: ExpertSample | null;
  slots: SlotSample[] | null;
  conversationCache: ConversationCacheSample | null;
}

export interface BuildInfo {
  engine: EngineKind;
  version: string | null;
  commit: string | null;
  exePath: string;
  configPath: string | null;
  effectiveArgs: string[];
  /** coppie ordinate, solo valori letti davvero */
  details: [label: string, value: string][];
}

export interface RequestRecord {
  id: string;
  at: string;
  promptTokens: number | null;
  outputTokens: number | null;
  prefillTps: number | null;
  decodeTps: number | null;
  ttftMs: number | null;
  durationMs: number | null;
  status: 'running' | 'done' | 'error' | 'cancelled';
  cachedTokens: number | null;
  draftAcceptance: number | null;
  finishReason: string | null;
  hitRate: number | null;
  path: string | null;
  /** Campi di questa richiesta calcolati dall'app, non detti dal motore. */
  derived: string[];
}

export interface BenchResult {
  id: string;
  modelId: string;
  at: string;
  engineVersion: string | null;
  promptTokens: number;
  outputTokens: number;
  prefillTps: number | null;
  decodeTps: number | null;
  ttftMs: number | null;
  peakTempC: number | null;
  peakVramBytes: number | null;
  /** Campi di questo risultato calcolati dall'app, non detti dal motore. */
  derived: string[];
  /** Versione del testo di prova; null per le prove salvate prima di questo campo. */
  promptVersion: number | null;
}

export interface EngineRecordEntry {
  tps: number;
  tokens: number;
  at: string;
}

export interface EngineRecords {
  decode: EngineRecordEntry | null;
  prefill: EngineRecordEntry | null;
  totals: {
    since: string | null;
    requests: number;
    promptTokens: number;
    reusedTokens: number | null;
    outputTokens: number;
    promptMs: number | null;
    decodeMs: number | null;
  } | null;
}

export interface ExpertMap {
  total: number;
  /** 0=VRAM, 1=RAM, 2=SSD */
  tier: number[];
  routed: number[];
}

export type HarnessId = 'claude-code' | 'opencode' | 'deepseek-harness' | 'antigravity' | 'hermes';

export interface HarnessInfo {
  id: HarnessId;
  name: string;
  installed: boolean;
  version: string | null;
  exePath: string | null;
  /** embedded = nel terminale dell'app; window = finestra propria */
  mode: 'embedded' | 'window';
  localModels: 'supported' | 'unsupported' | 'unknown';
  /** session = nessun file globale toccato; config = serve la configurazione */
  link: 'session' | 'config' | 'none';
  configuredForModelId: string | null;
  note: string | null;
}

export interface HarnessSetupPreview {
  harnessId: HarnessId;
  modelId: string;
  files: { path: string; diff: string }[];
  /** da rimandare ad apply: rifiutato se i file sono cambiati nel frattempo */
  token: string;
}

export interface TerminalSession {
  id: string;
  harnessId: HarnessId;
  modelId: string | null;
  cwd: string;
  startedAt: string;
  alive: boolean;
}

export interface AppSettings {
  closeToTray: boolean;
  startWithWindows: boolean;
  motion: 'full' | 'reduced' | 'system';
  tempAlertC: number;
  recentFolders: string[];
  modelFolders: string[];
  /** Con tema personalizzato `preset` vale `"custom"` e `custom` non è `null`; con un preset `custom` conserva l'ultimo valore personalizzato o `null`. Predefinito: `"banco-di-prova"`. */
  theme: { preset: string; custom: { from: string; to: string; angleDeg: number } | null };
}

export interface AppError {
  code: string;
  message: string;
  detail: string | null;
}

/** Comandi Tauri: invoke(nome, args). In errore rigettano con AppError. */
export interface Commands {
  list_models: { args: Record<string, never>; result: ModelEntry[] };
  discover_models: { args: Record<string, never>; result: DiscoveredModel[] };
  save_manifest: { args: { manifest: ModelManifest }; result: ModelEntry };
  /** toglie solo il manifesto, mai i pesi */
  remove_manifest: { args: { id: string }; result: null };
  update_settings: { args: { id: string; settings: ModelSettings }; result: ModelEntry };
  restore_settings: { args: { id: string }; result: ModelEntry };
  set_favorite: { args: { id: string; favorite: boolean }; result: null };

  get_run_state: { args: Record<string, never>; result: RunState };
  /** ferma prima il modello avviato da Plancia, se diverso */
  start_model: { args: { id: string }; result: null };
  stop_model: { args: Record<string, never>; result: null };
  list_external_engines: { args: Record<string, never>; result: ExternalEngine[] };
  attach_external: { args: { pid: number }; result: null };
  /** smette di osservare il motore esterno senza chiuderlo mai */
  detach_external: { args: Record<string, never>; result: null };
  /** solo dopo conferma esplicita dell'utente */
  stop_external: { args: { pid: number }; result: null };

  get_build_info: { args: Record<string, never>; result: BuildInfo | null };
  get_history: { args: { seconds: number }; result: TelemetryTick[] };
  get_requests: { args: { limit: number }; result: RequestRecord[] };
  get_logs: { args: { limit: number }; result: string[] };
  get_engine_records: { args: Record<string, never>; result: EngineRecords | null };
  get_expert_map: { args: Record<string, never>; result: ExpertMap | null };
  run_bench: { args: { id: string }; result: BenchResult };
  list_bench: { args: Record<string, never>; result: BenchResult[] };

  list_harnesses: { args: Record<string, never>; result: HarnessInfo[] };
  preview_harness_setup: { args: { harnessId: HarnessId; modelId: string }; result: HarnessSetupPreview };
  apply_harness_setup: { args: { harnessId: HarnessId; modelId: string; token: string }; result: HarnessInfo };
  restore_harness: { args: { harnessId: HarnessId }; result: HarnessInfo };
  open_harness: {
    args: { harnessId: HarnessId; cwd: string; fullAccess: boolean; cols: number; rows: number };
    /** null se si apre in una finestra propria */
    result: TerminalSession | null;
  };
  list_terminals: { args: Record<string, never>; result: TerminalSession[] };
  terminal_write: { args: { id: string; data: string }; result: null };
  terminal_resize: { args: { id: string; cols: number; rows: number }; result: null };
  terminal_close: { args: { id: string }; result: null };

  /** risposta in streaming con gli eventi chat://delta */
  chat_send: { args: { chatId: string; messages: { role: 'user' | 'assistant'; content: string }[] }; result: null };
  chat_cancel: { args: { chatId: string }; result: null };

  get_settings: { args: Record<string, never>; result: AppSettings };
  save_settings: { args: { settings: AppSettings }; result: AppSettings };
  pick_folder: { args: Record<string, never>; result: string | null };
  /** regola la frequenza della telemetria */
  set_visible: { args: { visible: boolean }; result: null };
}

/** Eventi Tauri: listen(nome). */
export interface Events {
  'run://state': RunState;
  'models://changed': null;
  'telemetry://tick': TelemetryTick;
  'log://line': string;
  'request://update': RequestRecord;
  'bench://progress': { modelId: string; phase: string; progress: number };
  'terminal://data': { id: string; dataBase64: string };
  'terminal://exit': { id: string; exitCode: number | null };
  'chat://delta': { chatId: string; text: string; reasoning: boolean; done: boolean; error: string | null };
}
