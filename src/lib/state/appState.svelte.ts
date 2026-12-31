import {
  createApi,
  type MockScenarioId,
  type PrefyreApi,
} from '../api';
import { SvelteSet } from 'svelte/reactivity';
import { parseInitialParams, TerminalDataHub } from './helpers';
import type {
  AppError,
  AppSettings,
  BenchResult,
  BuildInfo,
  DiscoveredModel,
  EngineRecords,
  ExpertMap,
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
} from '../contract';
import {
  applyThemeToDocument,
  DEFAULT_THEME_PRESET,
  resolveAppTheme,
  THEME_PRESETS,
  type ResolvedTheme,
} from '../themes';
import {
  applyChatDelta,
  buildApiChatHistory,
  createAssistantPlaceholder,
  createUserChatMessage,
  type ChatMessageItem,
} from '../utils/chat';
import { requestWindowClose } from '../utils/windowControls';
import { decodeBase64ToBytes, TERMINAL_COLS, TERMINAL_ROWS } from '../utils/terminal';

export type NavView = 'monitor' | 'library' | 'harnesses' | 'bench' | 'chat' | 'settings';
export type DetailsDockTab = 'requests' | 'engine' | 'build' | 'settings' | 'logs';

export type PopoverId = 'now' | 'sort' | 'more' | 'rec' | 'hin' | 'sim';

export type SectionKey =
  | 'models'
  | 'discovered'
  | 'runState'
  | 'history'
  | 'requests'
  | 'buildInfo'
  | 'logs'
  | 'engineRecords'
  | 'expertMap'
  | 'harnesses'
  | 'terminals'
  | 'bench'
  | 'externalEngines'
  | 'settings';

/** ogni quanto si rilegge l'elenco dei motori esterni */
const EXTERNAL_POLL_MS = 5000;

/** Il motivo detto dal core, con la maiuscola; senza motivo resta il codice. */
function errorCause(err: AppError): string {
  const message = err.message === 'Operazione non riuscita.' ? '' : err.message;
  const parts = [message.charAt(0).toUpperCase() + message.slice(1), err.detail].filter(Boolean);
  return parts.join(' · ') || `Codice errore: ${err.code}`;
}

export interface ToastItem {
  id: string;
  tone: 'info' | 'ok' | 'warn' | 'err';
  title: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  /** errore di un'azione: se l'azione poi riesce, l'avviso si toglie */
  key?: string;
}

export interface GlobalErrorBanner {
  title: string;
  cause: string;
  suggestion: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface BenchProgressState {
  modelId: string;
  phase: string;
  /** null = avanzamento non ancora comunicato dal core: mai un valore inventato */
  progress: number | null;
}

export type TerminalDataListener = (bytes: Uint8Array) => void;

/**
 * Normalizza qualsiasi errore in AppError. Tauri rigetta con la stringa del comando Rust quando
 * questo restituisce `Result<_, String>`: la stringa è la causa e va mostrata così com'è.
 */
export function asAppError(err: unknown): AppError {
  if (typeof err === 'string') {
    const text = err.trim();
    if (text.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object') return asAppError(parsed);
      } catch {
        // non è JSON: resta il testo grezzo
      }
    }
    return { code: 'core-error', message: text || 'Operazione non riuscita.', detail: null };
  }
  if (err && typeof err === 'object') {
    const e = err as Partial<AppError> & { error?: unknown };
    const message =
      typeof e.message === 'string' && e.message.length > 0
        ? e.message
        : typeof e.error === 'string' && e.error.length > 0
          ? e.error
          : null;
    if (message !== null) {
      return {
        code: typeof e.code === 'string' ? e.code : 'error',
        message,
        detail: e.detail ? String(e.detail) : null,
      };
    }
  }
  return { code: 'unexpected', message: 'Operazione non riuscita.', detail: null };
}

/** Confronta due istanti ISO; un valore non valido vale 0. */
function tickTime(t: TelemetryTick): number {
  const ms = Date.parse(t.at);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Unisce la storia letta all'avvio con i campioni già arrivati come evento: i campioni dal vivo sono
 * più recenti e non vengono mai sovrascritti da una lettura.
 */
export function mergeHistory(read: TelemetryTick[], live: TelemetryTick[]): TelemetryTick[] {
  if (live.length === 0) return read.slice(-180);
  const firstLive = tickTime(live[0]);
  const liveTimes = new SvelteSet(live.map((t) => t.at));
  const older = read.filter((t) => !liveTimes.has(t.at) && tickTime(t) < firstLive);
  return [...older, ...live].slice(-180);
}

/**
 * Unisce il log letto con le righe arrivate come evento durante la lettura, senza ripetere quelle
 * che compaiono in entrambi (coda della lettura = inizio delle righe dal vivo).
 */
export function mergeLogs(read: string[], live: string[]): string[] {
  let overlap = Math.min(read.length, live.length);
  while (overlap > 0 && !live.slice(0, overlap).every((l, i) => l === read[read.length - overlap + i])) {
    overlap--;
  }
  return [...read, ...live.slice(overlap)].slice(-200);
}

interface LoadOptions<T> {
  /** scarta il risultato se nel frattempo è cambiato il modello o la sessione */
  sessionBound?: boolean;

  /** se è arrivato un evento durante la lettura, unisce invece di scartare */
  mergeOnEvent?: (value: T) => void;
}

function sessionKeyForRunState(rs: RunState): string {
  switch (rs.state) {
    case 'ready':
      return `ready:${rs.owned ? 'own' : 'ext'}:${rs.pid}:${rs.modelId ?? 'unknown'}:${rs.startedAt}`;
    case 'starting':
      return `starting:${rs.modelId}:${rs.startedAt}`;
    case 'stopping':
      return `stopping:${rs.modelId}`;
    case 'failed':
      return `failed:${rs.modelId}`;
    default:
      return 'idle';
  }
}

export function createAppState(injectedApi?: PrefyreApi) {
  const initialParams = parseInitialParams();
  const api: PrefyreApi = injectedApi ?? createApi(initialParams.scenario);

  let activeView = $state<NavView>(initialParams.view ?? 'monitor');
  let models = $state<ModelEntry[]>([]);
  let discoveredModels = $state<DiscoveredModel[]>([]);
  let runState = $state<RunState>({ state: 'idle' });
  /** false finché il core non ha detto se gira qualcosa: l'"idle" iniziale è solo un segnaposto */
  let runStateKnown = $state(false);
  let latestTick = $state<TelemetryTick | null>(null);
  let history = $state<TelemetryTick[]>([]);
  let requests = $state<RequestRecord[]>([]);
  let buildInfo = $state<BuildInfo | null>(null);
  let logs = $state<string[]>([]);
  let engineRecords = $state<EngineRecords | null>(null);
  let expertMap = $state<ExpertMap | null>(null);
  let activeDockTab = $state<DetailsDockTab>(initialParams.details ?? 'requests');
  let lastExpertMapFetchMs = 0;
  let harnesses = $state<HarnessInfo[]>([]);
  let terminals = $state<TerminalSession[]>([]);
  let activeTerminalId = $state<string | null>(null);
  let benchResults = $state<BenchResult[]>([]);
  let benchProgress = $state<BenchProgressState | null>(null);
  let externalEngines = $state<ExternalEngine[]>([]);
  let externalModalOpen = $state(false);
  let externalPendingModelId = $state<string | null>(null);

  // Blocker 1: traccia se get_settings è riuscito prima di permettere qualsiasi save_settings!
  let settingsLoaded = $state(false);
  let sectionErrors = $state<Partial<Record<SectionKey, AppError>>>({});

  // Fix: movimento predefinito 'system' (non 'full')
  let settings = $state<AppSettings>({
    closeToTray: false,
    startWithWindows: false,
    motion: 'system',
    tempAlertC: 83,
    recentFolders: [],
    modelFolders: [],
    theme: { preset: DEFAULT_THEME_PRESET, custom: null },
  });

  // L'ispettore parte chiuso; `?details=` lo apre sulla scheda chiesta
  let detailsOpen = $state(initialParams.details !== null);
  let sidebarCollapsed = $state(typeof window !== 'undefined' && window.innerWidth < 1180);
  let sidebarForced = false;
  let activePopover = $state<PopoverId | null>(null);
  let quitConfirmOpen = $state(false);
  let harnessesSelectedId = $state<HarnessId>('claude-code');
  let harnessesModelId = $state<string | null>(null);
  let themeModalOpen = $state(false);
  let cmdOpen = $state(false);
  let currentScenario = $state<MockScenarioId>(initialParams.scenario);
  let firstOpenDismissed = $state(initialParams.scenario !== 'first-open');
  let systemReducedMotion = $state(false);
  let pageHidden = $state(false);
  let inspectedModelId = $state<string | null>(null);
  /** Cresce a ogni richiesta esplicita di dettaglio, anche se il modello è già quello scelto. */
  let inspectRequest = $state(0);

  function inspectModel(id: string): void {
    inspectedModelId = id;
    inspectRequest++;
  }

  let toasts = $state<ToastItem[]>([]);
  let errorBanner = $state<GlobalErrorBanner | null>(null);

  let chatMessages = $state<ChatMessageItem[]>([]);
  let activeChatId = $state<string | null>(null);

  const terminalHub = new TerminalDataHub();

  /** Chi ha modifiche non salvate può trattenere il cambio di schermata (restituisce true). */
  /** `then`: ciò che resta da fare se l'utente accetta di lasciare la schermata */
  type ViewGuard = (to: NavView, then?: () => void) => boolean;
  let viewGuard: ViewGuard | null = null;

  /** Unico passaggio per cambiare schermata: barra laterale, Ctrl+K, azioni e avvisi. */
  function navigate(to: NavView): void {
    if (to === activeView || viewGuard?.(to)) return;
    activeView = to;
  }

  function guardViewChange(guard: ViewGuard): () => void {
    viewGuard = guard;
    return () => {
      if (viewGuard === guard) viewGuard = null;
    };
  }

  let lastTempAlertAt = 0;
  let lastSessionKey = 'idle';

  // Ordine fra letture ed eventi: un evento arrivato mentre una lettura è in corso è più recente
  // di quella lettura e non va mai sovrascritto.
  const eventVersion: Partial<Record<SectionKey, number>> = {};
  const readSeq: Partial<Record<SectionKey, number>> = {};
  const exitedTerminalIds = new SvelteSet<string>();
  const closedTerminalIds = new SvelteSet<string>();
  const discardedChatIds = new SvelteSet<string>();
  let benchRunningModelId: string | null = null;

  function touch(key: SectionKey): void {
    eventVersion[key] = (eventVersion[key] ?? 0) + 1;
  }

  /** Scarta le letture in corso: il modello o la sessione a cui si riferivano non ci sono più. */
  function invalidateReads(...keys: SectionKey[]): void {
    for (const key of keys) readSeq[key] = (readSeq[key] ?? 0) + 1;
  }

  const activeTheme = $derived<ResolvedTheme>(resolveAppTheme(settings.theme));
  const reducedMotion = $derived(
    settings.motion === 'reduced' || (settings.motion === 'system' && systemReducedMotion),
  );

  const activeModel = $derived.by<ModelEntry | null>(() => {
    const id =
      runState.state === 'ready' ||
      runState.state === 'starting' ||
      runState.state === 'stopping' ||
      runState.state === 'failed'
        ? runState.modelId
        : null;
    if (!id) return null;
    return models.find((m) => m.manifest.id === id) ?? null;
  });

  const inspectedModel = $derived.by<ModelEntry | null>(() => {
    if (inspectedModelId) {
      const found = models.find((m) => m.manifest.id === inspectedModelId);
      if (found) return found;
    }
    return activeModel ?? models[0] ?? null;
  });

  // Blocker 4: un motore esterno si riconosce SEMPRE da runState.state === 'ready' && !runState.owned
  // (MAI da modelId === null!)
  const isExternalEngine = $derived(
    runState.state === 'ready' && !runState.owned,
  );

  // Blocker 5: porta reale del motore esterno letta da list_external_engines per PID (mai 8080 hardcoded)
  const activeExternalEngine = $derived.by<ExternalEngine | null>(() => {
    const rs = runState;
    if (rs.state !== 'ready' || rs.owned) return null;
    const pid = rs.pid;
    return externalEngines.find((e) => e.pid === pid) ?? null;
  });

  // Con il modello pronto fa fede la porta vera di RunState: il core può averla spostata
  const activeEndpointUrl = $derived(
    runState.state === 'ready' ? `http://127.0.0.1:${runState.port}/v1` : null,
  );

  const showFirstRunGuide = $derived(
    !firstOpenDismissed && runState.state === 'idle' && activeView === 'monitor',
  );

  function setSectionError(key: SectionKey, err: AppError | null): void {
    if (err === null) {
      const next = { ...sectionErrors };
      delete next[key];
      sectionErrors = next;
    } else {
      sectionErrors = { ...sectionErrors, [key]: err };
    }
  }

  const toastDurations: Record<string, number> = {};
  const toastTimers: Record<string, ReturnType<typeof setTimeout>> = {};

  /** Gli avvisi stanno in pila, tutti visibili: ognuno scade per conto suo dal proprio arrivo. */
  function scheduleExpiry(): void {
    for (const [id, timer] of Object.entries(toastTimers)) {
      if (!toasts.some((t) => t.id === id)) {
        clearTimeout(timer);
        delete toastTimers[id];
      }
    }
    for (const t of toasts) {
      const duration = toastDurations[t.id];
      if (duration === undefined || t.id in toastTimers) continue;
      toastTimers[t.id] = setTimeout(() => dismissToast(t.id), duration);
    }
  }

  /** Gli errori restano finché non si chiudono (durata 0); gli altri avvisi spariscono. */
  function pushToast(toast: Omit<ToastItem, 'id'>, durationMs = toast.tone === 'err' ? 0 : 4200): string {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    // lo stesso avviso ripetuto non si accumula
    let next = [...toasts.filter((t) => t.title !== toast.title || t.detail !== toast.detail), { ...toast, id }];
    // coda piena: cade il meno importante e, a parità, il più vecchio; mai un errore
    while (next.length > 4) {
      const drop = ['ok', 'info', 'warn'].map((tone) => next.findIndex((t) => t.tone === tone)).find((i) => i >= 0);
      if (drop === undefined) break;
      next = next.filter((_, i) => i !== drop);
    }
    toasts = next;
    if (durationMs > 0 && toast.tone !== 'err') toastDurations[id] = durationMs;
    scheduleExpiry();
    return id;
  }

  function dismissToast(id: string): void {
    toasts = toasts.filter((t) => t.id !== id);
    scheduleExpiry();
  }

  /** Il banner e il suo avviso dicono la stessa cosa: si chiudono insieme. */
  let bannerToastId: string | null = null;
  let bannerKey: string | null = null;

  /** L'azione è riuscita: il suo errore non descrive più nulla. */
  function resolveError(key: string): void {
    if (bannerKey === key) clearErrorBanner();
    // si chiama anche a ogni tasto nel terminale: senza avvisi suoi non si tocca nulla
    if (!toasts.some((t) => t.key === key)) return;
    toasts = toasts.filter((t) => t.key !== key);
    scheduleExpiry();
  }

  function clearErrorBanner(): void {
    errorBanner = null;
    if (bannerToastId) dismissToast(bannerToastId);
    bannerToastId = null;
    bannerKey = null;
  }

  function reportError(
    err: unknown,
    /** che cosa non è riuscito, detto per quell'azione */
    title: string,
    suggestion: string,
    action?: { label: string; run: () => void },
    key?: string,
  ): void {
    bannerKey = key ?? null;
    const appErr = asAppError(err);
    const cause = errorCause(appErr);
    errorBanner = {
      title,
      cause,
      suggestion,
      actionLabel: action?.label,
      onAction: action?.run,
    };
    bannerToastId = pushToast({
      tone: 'err',
      title,
      detail: `${cause} · ${suggestion}`,
      actionLabel: action?.label,
      onAction: action?.run,
      key,
    });
  }

  function attachTerminal(sessionId: string, sink: TerminalDataListener): () => void {
    return terminalHub.attach(sessionId, sink);
  }

  /** Modello del catalogo che occupa la porta di un motore esterno (mai un id scritto a mano). */
  function modelIdForExternalEngine(engine: ExternalEngine): string | null {
    if (engine.matchedModelId) return engine.matchedModelId;
    return models.find((m) => m.manifest.endpoint.port === engine.port)?.manifest.id ?? null;
  }

  /** Separa la storia e le statistiche (picco/media) quando cambia modello o sessione. */
  function handleRunStateUpdate(nextState: RunState): void {
    const nextKey = sessionKeyForRunState(nextState);
    const modelChanged =
      nextKey !== lastSessionKey &&
      !(lastSessionKey.startsWith('starting:') && nextKey.startsWith('ready:') &&
        'modelId' in runState && 'modelId' in nextState && runState.modelId === nextState.modelId);

    runState = nextState;
    runStateKnown = true;
    lastSessionKey = nextKey;
    touch('runState');

    if (modelChanged) {
      invalidateReads('history', 'engineRecords', 'expertMap', 'buildInfo');
      history = [];
      engineRecords = null;
      expertMap = null;
      buildInfo = null;
      lastExpertMapFetchMs = 0;
      // I numeri del modello precedente non devono restare visibili fino al tick successivo:
      // GPU e sistema sono dell'hardware, tutto il resto appartiene al motore che è cambiato.
      if (latestTick) {
        latestTick = { ...latestTick, inference: null, experts: null, slots: null, conversationCache: null };
      }
    }
  }

  /**
   * Integrazione Basalt: get_expert_map va letto SOLO quando la vista Motore è aperta
   * e AL MASSIMO ogni 5 secondi (5000 ms).
   */
  async function loadExpertMapIfAllowed(force = false): Promise<void> {
    if (runState.state !== 'ready') return;
    if (!detailsOpen || activeDockTab !== 'engine' || activeView !== 'monitor' || pageHidden) {
      return;
    }
    const now = Date.now();
    if (!force && now - lastExpertMapFetchMs < 5000) {
      return;
    }
    lastExpertMapFetchMs = now;
    await loadSection('expertMap', () => api.invoke('get_expert_map'), (map) => {
      expertMap = map;
    }, { sessionBound: true });
  }

  async function loadEngineRecords(): Promise<void> {
    if (runState.state !== 'ready') {
      engineRecords = null;
      return;
    }
    await loadSection('engineRecords', () => api.invoke('get_engine_records'), (rec) => {
      engineRecords = rec;
    }, { sessionBound: true });
  }

  /**
   * Caricamento isolato per ogni singola risorsa (mai un solo Promise.all che abbatte l'intera app).
   * Una lettura più vecchia di un'altra lettura dello stesso dato, o di un evento arrivato nel
   * frattempo, non sovrascrive mai il dato più recente.
   */
  async function loadSection<T>(
    key: SectionKey,
    loader: () => Promise<T>,
    onSuccess: (val: T) => void,
    opts: LoadOptions<T> = {},
  ): Promise<void> {
    const seq = (readSeq[key] ?? 0) + 1;
    readSeq[key] = seq;
    const mark = eventVersion[key] ?? 0;
    const sessionAtStart = lastSessionKey;
    let value: T;
    try {
      value = await loader();
    } catch (err) {
      if (readSeq[key] !== seq) return;
      if ((eventVersion[key] ?? 0) !== mark) return;
      setSectionError(key, asAppError(err));
      return;
    }
    if (readSeq[key] !== seq) return;
    if (opts.sessionBound && sessionAtStart !== lastSessionKey) return;
    if ((eventVersion[key] ?? 0) !== mark) {
      if (!opts.mergeOnEvent) return;
      setSectionError(key, null);
      opts.mergeOnEvent(value);
      return;
    }
    setSectionError(key, null);
    onSuccess(value);
  }

  const sectionLoaders: Record<Exclude<SectionKey, 'engineRecords' | 'expertMap'>, () => Promise<void>> = {
    models: () =>
      loadSection('models', () => api.invoke('list_models'), (m) => {
        models = m;
      }),
    discovered: () =>
      loadSection('discovered', () => api.invoke('discover_models'), (d) => {
        discoveredModels = d;
      }),
    runState: () =>
      loadSection('runState', () => api.invoke('get_run_state'), (rs) => {
        lastSessionKey = sessionKeyForRunState(rs);
        runState = rs;
        runStateKnown = true;
      }),
    externalEngines: () =>
      loadSection('externalEngines', () => api.invoke('list_external_engines'), (ext) => {
        externalEngines = ext;
      }),
    history: () =>
      loadSection(
        'history',
        () => api.invoke('get_history', { seconds: 120 }),
        (hist) => {
          history = hist;
          latestTick = hist.length > 0 ? hist[hist.length - 1] : null;
        },
        {
          // Un campione arrivato come evento è più recente di qualsiasi lettura: resta l'ultimo valore
          mergeOnEvent: (hist) => {
            history = mergeHistory(hist, history);
          },
        },
      ),
    requests: () =>
      loadSection(
        'requests',
        () => api.invoke('get_requests', { limit: 20 }),
        (reqs) => {
          requests = reqs;
        },
        {
          mergeOnEvent: (reqs) => {
            const liveIds = new SvelteSet(requests.map((r) => r.id));
            requests = [...requests, ...reqs.filter((r) => !liveIds.has(r.id))].slice(0, 20);
          },
        },
      ),
    buildInfo: () =>
      loadSection('buildInfo', () => api.invoke('get_build_info'), (bInfo) => {
        buildInfo = bInfo;
      }),
    logs: () => {
      const logMark = eventVersion.logs ?? 0;
      return loadSection(
        'logs',
        () => api.invoke('get_logs', { limit: 120 }),
        (lg) => {
          logs = lg;
        },
        {
          mergeOnEvent: (lg) => {
            // Si uniscono solo le righe arrivate durante questa lettura: quelle di prima
            // (per esempio su "Riprova") sono già dentro la lettura e verrebbero ripetute
            const arrived = (eventVersion.logs ?? 0) - logMark;
            logs = mergeLogs(lg, logs.slice(-arrived));
          },
        },
      );
    },
    harnesses: () =>
      loadSection('harnesses', () => api.invoke('list_harnesses'), (harn) => {
        harnesses = harn;
      }),
    terminals: () =>
      loadSection('terminals', () => api.invoke('list_terminals'), (terms) => {
        const incoming = terms
          .filter((t) => !closedTerminalIds.has(t.id))
          .map((t) => (exitedTerminalIds.has(t.id) ? { ...t, alive: false } : t));
        const ids = new SvelteSet(incoming.map((t) => t.id));
        terminals = [...incoming, ...terminals.filter((t) => !ids.has(t.id))];
        if (terminals.length > 0 && !activeTerminalId) {
          activeTerminalId = terminals[0].id;
        }
      }),
    bench: () =>
      loadSection(
        'bench',
        () => api.invoke('list_bench'),
        (bRes) => {
          benchResults = bRes;
        },
        {
          mergeOnEvent: (bRes) => {
            const liveIds = new SvelteSet(benchResults.map((r) => r.id));
            benchResults = [...benchResults, ...bRes.filter((r) => !liveIds.has(r.id))];
          },
        },
      ),
    settings: () =>
      loadSection('settings', () => api.invoke('get_settings'), (set) => {
        settingsLoaded = true;
        resolveError('settings-load');
        if (api.isMock && initialParams.theme && THEME_PRESETS.some((p) => p.id === initialParams.theme)) {
          settings = {
            ...set,
            theme: { ...set.theme, preset: initialParams.theme },
          };
        } else {
          settings = set;
        }
      }),
  };

  async function refreshAllSections(): Promise<void> {
    await Promise.allSettled(Object.values(sectionLoaders).map((load) => load()));
  }

  /** "Riprova" degli avvisi di sezione: rilegge solo quella; l'errore si toglie se riesce. */
  async function retrySection(section: SectionKey): Promise<void> {
    if (section === 'engineRecords' || section === 'expertMap') {
      // fuori da un modello pronto il dato non esiste: non resta un errore da mostrare
      if (runState.state !== 'ready') setSectionError(section, null);
      else if (section === 'engineRecords') await loadEngineRecords();
      else await loadExpertMapIfAllowed(true);
      return;
    }
    await sectionLoaders[section]();
  }

  /** Scenario simulato "sezione non aggiornata": l'elenco resta quello letto, con l'avviso. */
  function showMockSectionError(): void {
    navigate('library');
    setSectionError('models', {
      code: 'io',
      message: 'Impossibile leggere i modelli: accesso negato alla cartella dei profili.',
      detail: null,
    });
  }

  function openExternalModal(): void {
    activePopover = null;
    externalModalOpen = true;
  }

  function hasOpenModal(): boolean {
    return (
      themeModalOpen ||
      externalModalOpen ||
      cmdOpen ||
      quitConfirmOpen ||
      (typeof document !== 'undefined' &&
        document.querySelector('[aria-modal="true"]') !== null)
    );
  }

  function toggleSidebar(): void {
    sidebarForced = true;
    sidebarCollapsed = !sidebarCollapsed;
  }

  function toggleDetails(): void {
    if (activeView === 'monitor') detailsOpen = !detailsOpen;
  }

  function togglePopover(id: PopoverId): void {
    activePopover = activePopover === id ? null : id;
  }

  function closePopover(): void {
    activePopover = null;
  }

  async function requestAppClose(): Promise<void> {
    activePopover = null;
    try {
      if ((await requestWindowClose()) === 'tauri') return;
    } catch (err) {
      reportError(err, 'Chiusura non riuscita', 'Riprova dal menu nell’area di notifica.', undefined, 'app-close');
      return;
    }
    if (terminals.some((t) => t.alive) || activeChatId !== null || benchProgress !== null) {
      quitConfirmOpen = true;
    } else {
      pushToast({ tone: 'info', title: 'Nel browser la finestra non si chiude da qui' });
    }
  }

  function openHarnessView(harnessId: HarnessId, modelId?: string | null): void {
    harnessesSelectedId = harnessId;
    if (modelId !== undefined) harnessesModelId = modelId;
    activeTerminalId = null;
    activePopover = null;
    navigate('harnesses');
  }

  function init(): () => void {
    let disposed = false;
    const unsubs: Array<() => void> = [];

    const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    systemReducedMotion = mq?.matches ?? false;
    const onMqChange = (e: MediaQueryListEvent) => {
      systemReducedMotion = e.matches;
    };
    mq?.addEventListener('change', onMqChange);

    pageHidden = typeof document !== 'undefined' ? document.hidden : false;
    const onVisChange = () => {
      pageHidden = document.hidden;
      void api.invoke('set_visible', { visible: !document.hidden }).catch(() => {
        // set_visible opzionale su core parziali B1
      });
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisChange);
    }

    // I motori esterni partono e spariscono senza eventi del core: si rilegge
    // l'elenco, solo a finestra visibile.
    const externalPoll = setInterval(() => {
      if (disposed || document.hidden) return;
      void api
        .invoke('list_external_engines')
        .then((found) => {
          if (!disposed && JSON.stringify(found) !== JSON.stringify(externalEngines)) {
            externalEngines = found;
          }
        })
        .catch(() => {
          // lettura mancata: resta l'ultimo elenco, si riprova
        });
    }, EXTERNAL_POLL_MS);

    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        const otherModalOpen =
          themeModalOpen ||
          externalModalOpen ||
          (typeof document !== 'undefined' &&
            document.querySelector(
              '[aria-modal="true"]:not([data-testid="command-palette"])',
            ) !== null);
        if (otherModalOpen) {
          ev.preventDefault();
          return;
        }
        ev.preventDefault();
        activePopover = null;
        cmdOpen = !cmdOpen;
        return;
      }
      if (ev.key === 'Escape' && activePopover !== null) {
        ev.preventDefault();
        activePopover = null;
        return;
      }
      if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey) return;
      const key = ev.key.toLowerCase();
      if (key !== 'b' && key !== 'i') return;
      // Nel terminale Ctrl+B e Ctrl+I (Tab) appartengono al programma che ci gira
      const target = ev.target as Element | null;
      if (target?.closest?.('.xterm') || hasOpenModal()) return;
      if (key === 'b') {
        ev.preventDefault();
        toggleSidebar();
      } else if (activeView === 'monitor') {
        ev.preventDefault();
        toggleDetails();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onKeyDown);
    }

    const onResize = () => {
      if (!sidebarForced) sidebarCollapsed = window.innerWidth < 1180;
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onResize);
    }

    async function safeListen<K extends keyof import('../contract').Events>(
      event: K,
      handler: (payload: import('../contract').Events[K]) => void,
    ): Promise<void> {
      try {
        const unlisten = await api.listen(event, (payload) => {
          if (disposed) return;
          handler(payload);
        });
        if (disposed) {
          // Blocker 1: se lo smontaggio è avvenuto prima che la promise si risolvesse, chiudi subito!
          unlisten();
        } else {
          unsubs.push(unlisten);
        }
      } catch {
        // Evento non ancora esposto dal core Rust parziale: non blocca il bootstrap
      }
    }

    // Blocker 1: PRIMA tutte le iscrizioni agli eventi, POI le letture iniziali isolate!
    void (async () => {
      await Promise.all([
        safeListen('run://state', (nextState) => {
          const prev = runState.state;
          handleRunStateUpdate(nextState);
          void loadSection('buildInfo', () => api.invoke('get_build_info'), (b) => {
            buildInfo = b;
          });
          if (nextState.state === 'ready' && !nextState.owned) {
            void loadSection('externalEngines', () => api.invoke('list_external_engines'), (ext) => {
              externalEngines = ext;
            });
          }
          if (nextState.state === 'starting' || nextState.state === 'ready') {
            resolveError('run');
            if (nextState.modelId !== null) resolveError(`start:${nextState.modelId}`);
          }
          if (prev === 'starting' && nextState.state === 'ready') {
            pushToast({ tone: 'ok', title: 'Modello pronto all’uso' });
          } else if (nextState.state === 'failed') {
            pushToast(
              {
                tone: 'err',
                title: 'Avvio modello interrotto',
                detail: nextState.message,
                key: 'run',
              },
              5200,
            );
          }
        }),
        safeListen('telemetry://tick', (tick) => {
          touch('history');
          latestTick = tick;
          if (runState.state === 'ready' && tick.inference?.decodeTps !== null && tick.inference?.decodeTps !== undefined) {
            history = [...history.slice(-179), tick];
          }
          if (
            tick.gpu?.tempC !== null &&
            tick.gpu?.tempC !== undefined &&
            tick.gpu.tempC >= settings.tempAlertC &&
            Date.now() - lastTempAlertAt > 30_000
          ) {
            lastTempAlertAt = Date.now();
            pushToast(
              {
                tone: 'warn',
                title: `Temperatura GPU elevata (${tick.gpu.tempC} °C)`,
                detail: `Superata la soglia impostata di ${settings.tempAlertC} °C.`,
              },
              5200,
            );
          }
        }),
        safeListen('models://changed', () => {
          void loadSection('models', () => api.invoke('list_models'), (m) => {
            models = m;
          });
          void loadSection('discovered', () => api.invoke('discover_models'), (d) => {
            discoveredModels = d;
          });
        }),
        safeListen('log://line', (line) => {
          touch('logs');
          logs = [...logs.slice(-199), line];
        }),
        safeListen('request://update', (req) => {
          touch('requests');
          const idx = requests.findIndex((r) => r.id === req.id);
          if (idx >= 0) {
            requests = requests.map((r) => (r.id === req.id ? req : r));
          } else {
            requests = [req, ...requests.slice(0, 19)];
          }
        }),
        safeListen('bench://progress', (prog) => {
          // Un avanzamento arrivato dopo il risultato (o di un'altra prova) non deve riaprire la prova
          if (benchRunningModelId === null || prog.modelId !== benchRunningModelId) return;
          benchProgress = { modelId: prog.modelId, phase: prog.phase, progress: prog.progress };
        }),
        safeListen('terminal://data', ({ id, dataBase64 }) => {
          if (!closedTerminalIds.has(id)) terminalHub.emit(id, decodeBase64ToBytes(dataBase64));
        }),
        safeListen('terminal://exit', ({ id }) => {
          // Può arrivare prima che open_harness risponda: ricordiamo l'uscita per non mostrare "Attivo"
          exitedTerminalIds.add(id);
          terminals = terminals.map((t) => (t.id === id ? { ...t, alive: false } : t));
        }),
        safeListen('chat://delta', (delta) => {
          if (discardedChatIds.has(delta.chatId)) {
            if (delta.done) discardedChatIds.delete(delta.chatId);
            return;
          }
          chatMessages = applyChatDelta(chatMessages, delta, { createIfMissing: false });
          if (delta.done && activeChatId === delta.chatId) {
            activeChatId = null;
          }
        }),
      ]);

      if (disposed) return;

      await refreshAllSections();

      if (!disposed && api.isMock && initialParams.scenario === 'section-error') showMockSectionError();

      if (!disposed && initialParams.scenario === 'external-conflict' && externalEngines.length > 0) {
        externalPendingModelId = modelIdForExternalEngine(externalEngines[0]);
        openExternalModal();
      }
    })();

    return () => {
      disposed = true;
      clearInterval(externalPoll);
      mq?.removeEventListener('change', onMqChange);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('resize', onResize);
      }
      for (const u of unsubs) {
        try {
          u();
        } catch {
          // ignore
        }
      }
      unsubs.length = 0;
      api.dispose?.();
    };
  }

  // Azioni principali — Blocker 1 & 2: ogni chiamata gestisce AppError con causa e azione utile
  async function retrySettingsLoad(): Promise<void> {
    await loadSection('settings', () => api.invoke('get_settings'), (set) => {
      settingsLoaded = true;
        resolveError('settings-load');
      settings = set;
    });
  }

  async function saveSettings(next: AppSettings): Promise<boolean> {
    if (!settingsLoaded) {
      reportError(
        {
          code: 'settings-not-loaded',
          message: 'Impossibile salvare le impostazioni prima del caricamento iniziale.',
          detail: 'Protezione attiva per non sovrascrivere la configurazione reale con valori predefiniti.',
        },
        'Salvataggio delle impostazioni non riuscito',
        'Riprova a caricare le impostazioni dal core prima di modificarle.',
        { label: 'Ricarica impostazioni', run: () => void retrySettingsLoad() },
        'settings-load',
      );
      return false;
    }
    try {
      const snap = $state.snapshot(next);
      touch('settings');
      settings = await api.invoke('save_settings', { settings: snap });
      touch('settings');
      setSectionError('settings', null);
      resolveError('settings');
      return true;
    } catch (err) {
      reportError(err, 'Salvataggio delle impostazioni non riuscito', 'Controlla i valori inseriti o riprova il salvataggio.', {
        label: 'Apri Impostazioni',
        run: () => (navigate('settings')),
      }, 'settings');
      return false;
    }
  }

  async function selectPresetTheme(presetId: string): Promise<void> {
    const snap = $state.snapshot(settings);
    await saveSettings({
      ...snap,
      theme: { preset: presetId, custom: snap.theme.custom },
    });
  }

  async function applyCustomTheme(custom: { from: string; to: string; angleDeg: number }): Promise<void> {
    const snap = $state.snapshot(settings);
    await saveSettings({
      ...snap,
      theme: { preset: 'custom', custom: { ...custom } },
    });
  }

  async function startModel(id: string): Promise<void> {
    // l'avvio porta al Monitoraggio: con una bozza non salvata si chiede prima di avviare
    if (activeView !== 'monitor' && viewGuard?.('monitor', () => void startModel(id))) return;
    clearErrorBanner();
    inspectedModelId = id;
    firstOpenDismissed = true;
    const target = models.find((m) => m.manifest.id === id);

    try {
      const exts = await api.invoke('list_external_engines');
      externalEngines = exts;
      const conflict = target ? exts.find((e) => e.port === target.manifest.endpoint.port) : exts[0];
      if (conflict) {
        externalPendingModelId = id;
        openExternalModal();
        return;
      }
    } catch {
      // Se list_external_engines fallisce, lascia gestire al backend start_model
    }

    try {
      navigate('monitor');
      await api.invoke('start_model', { id });
      resolveError(`start:${id}`);
    } catch (err) {
      const appErr = asAppError(err);
      if (appErr.code === 'port-conflict') {
        try {
          externalEngines = await api.invoke('list_external_engines');
        } catch {
          // keep last known
        }
        externalPendingModelId = id;
        openExternalModal();
        return;
      }
      reportError(
        appErr,
        'Avvio del modello non riuscito',
        'Verifica i problemi nella Libreria o riprova l’avvio del modello.',
        { label: 'Riprova', run: () => void startModel(id) },
        `start:${id}`,
      );
    }
  }

  async function stopModel(): Promise<void> {
    // Blocker 4: mai chiamare stop_model su un motore esterno!
    if (runState.state === 'ready' && !runState.owned) {
      reportError(
        {
          code: 'external-engine',
          message: 'Questo motore non è stato avviato da Prefyre.',
          detail: 'Usa Scollega per smettere di osservarlo senza chiuderlo.',
        },
        'Arresto del modello non riuscito',
        'Scollega la vista oppure apri la gestione motori esterni per confermare la chiusura.',
        { label: 'Scollega', run: () => void detachExternal() },
      );
      return;
    }
    try {
      await api.invoke('stop_model');
      resolveError('stop');
      pushToast({ tone: 'info', title: 'Modello arrestato' });
    } catch (err) {
      reportError(err, 'Arresto del modello non riuscito', 'Controlla i log del processo o riprova l’arresto.', {
        label: 'Riprova',
        run: () => void stopModel(),
      }, 'stop');
    }
  }

  async function openExternalEngineDialog(): Promise<void> {
    try {
      externalEngines = await api.invoke('list_external_engines');
      externalPendingModelId = null;
      openExternalModal();
      resolveError('external-list');
    } catch (err) {
      reportError(err, 'Lettura dei motori esterni non riuscita', 'Impossibile interrogare i processi esterni attivi.', {
        label: 'Riprova',
        run: () => void openExternalEngineDialog(),
      }, 'external-list');
    }
  }

  async function attachExternal(pid: number): Promise<void> {
    try {
      await api.invoke('attach_external', { pid });
      resolveError(`attach:${pid}`);
      externalModalOpen = false;
      navigate('monitor');
      pushToast({
        tone: 'info',
        title: `Agganciato al motore esterno (PID ${pid})`,
        detail: 'Monitoraggio in sola lettura: puoi scollegarti senza chiuderlo.',
      });
    } catch (err) {
      reportError(err, 'Aggancio del motore non riuscito', 'Verifica che il processo esterno sia ancora attivo.', {
        label: 'Riprova',
        run: () => void attachExternal(pid),
      }, `attach:${pid}`);
    }
  }

  async function detachExternal(): Promise<void> {
    try {
      await api.invoke('detach_external');
      resolveError('detach');
      pushToast({
        tone: 'info',
        title: 'Scollegato dal motore esterno',
        detail: 'Il processo esterno continua a girare indisturbato.',
      });
    } catch (err) {
      reportError(err, 'Scollegamento dal motore non riuscito', 'Riprova a scollegare la vista dal motore esterno.', {
        label: 'Riprova',
        run: () => void detachExternal(),
      }, 'detach');
    }
  }

  async function stopExternal(pid: number, thenStartModelId: string | null): Promise<void> {
    try {
      await api.invoke('stop_external', { pid });
      resolveError(`stop-external:${pid}`);
      externalEngines = await api.invoke('list_external_engines').catch(() => []);
      externalModalOpen = false;
      pushToast({ tone: 'warn', title: `Motore esterno PID ${pid} chiuso su tua conferma` });
      if (thenStartModelId) {
        await startModel(thenStartModelId);
      }
    } catch (err) {
      reportError(err, 'Chiusura del motore non riuscita', 'Verifica i permessi del processo esterno o chiudilo dal suo terminale.', {
        label: 'Riprova',
        run: () => void stopExternal(pid, thenStartModelId),
      }, `stop-external:${pid}`);
    }
  }

  async function toggleFavorite(id: string, favorite: boolean): Promise<void> {
    try {
      await api.invoke('set_favorite', { id, favorite });
      resolveError(`favorite:${id}`);
    } catch (err) {
      reportError(err, 'Modifica dei preferiti non riuscita', 'Impossibile aggiornare lo stato preferito del modello.', {
        label: 'Riprova',
        run: () => void toggleFavorite(id, favorite),
      }, `favorite:${id}`);
    }
  }

  async function saveModelSettings(id: string, next: ModelSettings): Promise<boolean> {
    try {
      await api.invoke('update_settings', { id, settings: next });
      resolveError(`model-settings:${id}`);
      pushToast({ tone: 'ok', title: 'Impostazioni modello salvate' });
      return true;
    } catch (err) {
      reportError(err, 'Salvataggio delle impostazioni del modello non riuscito', 'Controlla porta (1024–65535) e parametri modificabili del modello.', {
        label: 'Apri Libreria',
        run: () => (navigate('library')),
      }, `model-settings:${id}`);
      return false;
    }
  }

  async function restoreModelSettings(id: string): Promise<boolean> {
    try {
      await api.invoke('restore_settings', { id });
      resolveError(`restore-settings:${id}`);
      pushToast({ tone: 'info', title: 'Impostazioni predefinite ripristinate' });
      return true;
    } catch (err) {
      reportError(err, 'Ripristino delle impostazioni non riuscito', 'Impossibile ripristinare i valori predefiniti per questo profilo.', {
        label: 'Riprova',
        run: () => void restoreModelSettings(id),
      }, `restore-settings:${id}`);
      return false;
    }
  }

  async function saveManifest(manifest: ModelManifest): Promise<ModelEntry | null> {
    try {
      const saved = await api.invoke('save_manifest', { manifest });
      resolveError(`manifest:${manifest.id}`);
      inspectedModelId = saved.manifest.id;
      pushToast({ tone: 'ok', title: `Modello configurato: ${saved.manifest.name}` });
      return saved;
    } catch (err) {
      reportError(err, 'Salvataggio del modello non riuscito', 'Verifica ID, percorso file e porta del manifesto prima di salvare.', {
        label: 'Riprova',
        run: () => void saveManifest(manifest),
      }, `manifest:${manifest.id}`);
      return null;
    }
  }

  async function removeManifest(id: string): Promise<boolean> {
    const m = models.find((x) => x.manifest.id === id);
    try {
      await api.invoke('remove_manifest', { id });
      resolveError(`remove:${id}`);
      if (inspectedModelId === id) {
        inspectedModelId = models.find((x) => x.manifest.id !== id)?.manifest.id ?? null;
      }
      pushToast({
        tone: 'info',
        title: `Profilo rimosso: ${m?.manifest.name ?? id}`,
        detail: 'I file dei pesi sul disco sono rimasti intatti.',
      });
      return true;
    } catch (err) {
      reportError(err, 'Rimozione del profilo non riuscita', 'Impossibile rimuovere il file manifesto; verifica i permessi nella cartella dati.', {
        label: 'Riprova',
        run: () => void removeManifest(id),
      }, `remove:${id}`);
      return false;
    }
  }

  async function refreshDiscovered(): Promise<void> {
    try {
      discoveredModels = await api.invoke('discover_models');
      setSectionError('discovered', null);
      resolveError('discover');
      pushToast({
        tone: 'info',
        title: `Scansione completata: ${discoveredModels.length} modelli nuovi trovati`,
      });
    } catch (err) {
      setSectionError('discovered', asAppError(err));
      reportError(err, 'Scansione dei modelli non riuscita', 'Controlla le cartelle dei modelli nelle Impostazioni.', {
        label: 'Apri Impostazioni',
        run: () => (navigate('settings')),
      }, 'discover');
    }
  }

  async function previewHarnessSetup(
    harnessId: HarnessId,
    modelId: string,
  ): Promise<HarnessSetupPreview | null> {
    try {
      const preview = await api.invoke('preview_harness_setup', { harnessId, modelId });
      resolveError(`preview:${harnessId}`);
      return preview;
    } catch (err) {
      reportError(err, 'Anteprima della configurazione non riuscita', 'Questa funzione richiede il supporto harness del core o un file leggibile.', {
        label: 'Riprova',
        run: () => void previewHarnessSetup(harnessId, modelId),
      }, `preview:${harnessId}`);
      return null;
    }
  }

  async function applyHarnessSetup(
    harnessId: HarnessId,
    modelId: string,
    token: string,
  ): Promise<HarnessInfo | null> {
    try {
      const updated = await api.invoke('apply_harness_setup', { harnessId, modelId, token });
      resolveError(`setup:${harnessId}`);
      touch('harnesses');
      harnesses = harnesses.map((h) => (h.id === updated.id ? updated : h));
      pushToast({
        tone: 'ok',
        title: `${updated.name} configurato`,
        detail: `Backup creato automaticamente e collegato a ${modelId}.`,
      });
      return updated;
    } catch (err) {
      reportError(err, 'Configurazione dell’harness non riuscita', 'Se il file è cambiato nel frattempo, rigenera l’anteprima prima di applicare.', {
        label: 'Apri Harness',
        run: () => (navigate('harnesses')),
      }, `setup:${harnessId}`);
      return null;
    }
  }

  async function restoreHarness(harnessId: HarnessId): Promise<void> {
    try {
      const updated = await api.invoke('restore_harness', { harnessId });
      resolveError(`restore-harness:${harnessId}`);
      touch('harnesses');
      harnesses = harnesses.map((h) => (h.id === updated.id ? updated : h));
      pushToast({ tone: 'info', title: `Configurazione di ${updated.name} ripristinata` });
    } catch (err) {
      reportError(err, 'Ripristino della configurazione non riuscito', 'Verifica che esista un backup valido nella cartella dell’harness.', {
        label: 'Riprova',
        run: () => void restoreHarness(harnessId),
      }, `restore-harness:${harnessId}`);
    }
  }

  async function refreshSettings(): Promise<void> {
    await loadSection('settings', () => api.invoke('get_settings'), (s) => {
      settingsLoaded = true;
      resolveError('settings-load');
      settings = s;
    });
  }

  // Blocker 5: MAI hardcodare C:\Users\utente\progetti\esempio! Se mancano cartelle recenti, chiama pick_folder!
  async function openHarness(
    harness: HarnessInfo,
    cwd?: string,
    fullAccess = false,
  ): Promise<TerminalSession | null> {
    let folder = cwd?.trim() || settings.recentFolders[0] || null;
    if (!folder) {
      try {
        folder = await api.invoke('pick_folder');
        resolveError('pick-folder');
      } catch (err) {
        reportError(err, 'Scelta della cartella non riuscita', 'Scegli manualmente una cartella nella schermata Harness.', {
          label: 'Apri Harness',
          run: () => (navigate('harnesses')),
        }, 'pick-folder');
        return null;
      }
      if (!folder) {
        pushToast({
          tone: 'info',
          title: 'Nessuna cartella selezionata',
          detail: `Scegli una cartella di lavoro per aprire ${harness.name}.`,
        });
        return null;
      }
    }

    try {
      let session: TerminalSession | null;
      // cartella sparita nel frattempo: si sceglie e si riprova con lo stesso harness
      for (;;) {
        try {
          session = await api.invoke('open_harness', {
            harnessId: harness.id,
            cwd: folder,
            fullAccess,
            cols: TERMINAL_COLS,
            rows: TERMINAL_ROWS,
          });
          break;
        } catch (err) {
          const failure = asAppError(err);
          if (failure.code !== 'not-found' || !failure.message.startsWith('La cartella non esiste')) throw err;
          resolveError(`open:${harness.id}`);
          const notice = pushToast(
            {
              tone: 'warn',
              title: 'La cartella non esiste più',
              detail: `${folder}. Scegline un’altra per aprire ${harness.name}.`,
            },
            15000,
          );
          folder = await pickFolder();
          dismissToast(notice);
          await refreshSettings();
          if (!folder) return null;
        }
      }
      resolveError(`open:${harness.id}`);
      if (session === null) {
        pushToast({
          tone: 'info',
          title: `${harness.name} aperto in finestra propria`,
          detail: harness.note ?? 'Modalità finestra esterna.',
        });
        return null;
      }
      terminals = [...terminals, { ...session, alive: session.alive && !exitedTerminalIds.has(session.id) }];
      activeTerminalId = session.id;
      navigate('harnesses');
      await refreshSettings();
      pushToast({
        tone: fullAccess ? 'warn' : 'ok',
        title: `Terminale ${harness.name} avviato`,
        detail: fullAccess ? 'Attenzione: accesso completo attivo per questa sessione.' : folder,
      });
      return session;
    } catch (err) {
      const hint =
        asAppError(err).code === 'engine-missing'
          ? 'Verifica che l’harness sia installato.'
          : 'Controlla il messaggio e riprova.';
      reportError(err, 'Apertura del terminale non riuscita', hint, {
        label: 'Apri Harness',
        run: () => {
          navigate('harnesses');
        },
      }, `open:${harness.id}`);
      return null;
    }
  }

  async function writeTerminal(id: string, data: string): Promise<void> {
    try {
      await api.invoke('terminal_write', { id, data });
      resolveError(`write:${id}`);
    } catch (err) {
      reportError(err, 'Invio al terminale non riuscito', 'La sessione del terminale potrebbe essersi chiusa.', undefined, `write:${id}`);
    }
  }

  async function resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
    try {
      await api.invoke('terminal_resize', { id, cols, rows });
    } catch {
      // Resize best-effort se sessione già terminata
    }
  }

  async function closeTerminal(id: string): Promise<void> {
    try {
      try {
        await api.invoke('terminal_close', { id });
      } catch (err) {
        // Un terminale terminato che il core non conosce più: la scheda va tolta lo stesso
        const ended = terminals.some((t) => t.id === id && !t.alive);
        if (!ended || (err as { code?: string } | null)?.code !== 'not-found') throw err;
      }
      closedTerminalIds.add(id);
      terminals = terminals.filter((t) => t.id !== id);
      terminalHub.clearSession(id);
      resolveError(`terminal:${id}`);
      resolveError(`write:${id}`);
      if (activeTerminalId === id) {
        activeTerminalId = terminals[terminals.length - 1]?.id ?? null;
      }
    } catch (err) {
      reportError(err, 'Chiusura del terminale non riuscita', 'Impossibile chiudere la sessione del terminale.', {
        label: 'Riprova',
        run: () => void closeTerminal(id),
      }, `terminal:${id}`);
    }
  }

  async function pickFolder(): Promise<string | null> {
    try {
      const folder = await api.invoke('pick_folder');
      resolveError('pick-folder');
      return folder;
    } catch (err) {
      reportError(err, 'Scelta della cartella non riuscita', 'Impossibile aprire il selettore cartelle di sistema.', undefined, 'pick-folder');
      return null;
    }
  }

  async function runBench(modelId: string): Promise<BenchResult | null> {
    if (benchRunningModelId !== null) return null;
    benchRunningModelId = modelId;
    try {
      // Nessuna percentuale inventata: l'avanzamento resta null finché non lo comunica il core
      benchProgress = { modelId, phase: 'Preparazione prova...', progress: null };
      const res = await api.invoke('run_bench', { id: modelId });
      touch('bench');
      benchResults = [res, ...benchResults.filter((r) => r.id !== res.id)];
      benchRunningModelId = null;
      benchProgress = null;
      setSectionError('bench', null);
      resolveError(`bench:${modelId}`);
      pushToast({
        tone: 'ok',
        title: 'Prova di velocità completata',
        detail: `${res.decodeTps !== null ? res.decodeTps.toFixed(1).replace('.', ',') : '—'} tok/s in decode`,
      });
      return res;
    } catch (err) {
      benchRunningModelId = null;
      benchProgress = null;
      reportError(err, 'Prova di velocità non riuscita', 'Avvia prima un modello funzionante o controlla la disponibilità del comando benchmark.', {
        label: 'Riprova',
        run: () => void runBench(modelId),
      }, `bench:${modelId}`);
      return null;
    }
  }

  async function sendChatPrompt(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || activeChatId !== null) return;
    const userMsg = createUserChatMessage(`u-${Date.now()}`, trimmed);
    const chatId = `chat-${Date.now()}`;
    // Il nome del modello resta legato alla risposta anche se poi cambia il modello attivo
    const writerName = activeModel?.manifest.name ?? (isExternalEngine ? 'Motore esterno' : null);
    const assistantMsg = createAssistantPlaceholder(chatId, undefined, writerName);
    const historyForApi = buildApiChatHistory([...chatMessages, userMsg]);
    chatMessages = [...chatMessages, userMsg, assistantMsg];
    activeChatId = chatId;

    try {
      await api.invoke('chat_send', { chatId, messages: historyForApi });
      resolveError('chat-send');
    } catch (err) {
      if (activeChatId === chatId) activeChatId = null;
      const appErr = asAppError(err);
      if (!discardedChatIds.has(chatId)) {
        chatMessages = applyChatDelta(
          chatMessages,
          {
            chatId,
            text: '',
            reasoning: false,
            done: true,
            error: appErr.message,
          },
          { createIfMissing: false },
        );
      }
      reportError(appErr, 'Invio del messaggio non riuscito', 'Assicurati che un modello sia attivo e che il core supporti la chat rapida.', {
        label: 'Vai a Monitoraggio',
        run: () => (navigate('monitor')),
      }, 'chat-send');
    }
  }

  /** "Riprova" sotto una risposta in errore: toglie domanda e risposta e reinvia la domanda. */
  async function retryLastChat(): Promise<void> {
    const failed = chatMessages.at(-1);
    if (activeChatId !== null || failed?.role !== 'assistant' || !failed.error) return;
    const at = chatMessages.map((m) => m.role).lastIndexOf('user');
    if (at < 0) return;
    const prompt = chatMessages[at].content;
    chatMessages = chatMessages.slice(0, at);
    await sendChatPrompt(prompt);
  }

  async function cancelChat(): Promise<void> {
    if (!activeChatId) return;
    const id = activeChatId;
    activeChatId = null;
    try {
      await api.invoke('chat_cancel', { chatId: id });
      resolveError('chat-cancel');
      pushToast({ tone: 'info', title: 'Generazione interrotta' });
    } catch (err) {
      reportError(err, 'Interruzione della generazione non riuscita', 'Impossibile confermare l’arresto della generazione sul motore.', undefined, 'chat-cancel');
    }
  }

  function toggleChatReasoning(msgId: string): void {
    chatMessages = chatMessages.map((m) =>
      m.id === msgId ? { ...m, reasoningOpen: !m.reasoningOpen } : m,
    );
  }

  function clearChat(): void {
    // L'ultimo delta della risposta in corso arriva dopo la pulizia: va ignorato, non deve
    // far ricomparire un messaggio.
    for (const m of chatMessages) {
      if (m.role === 'assistant' && m.streaming) discardedChatIds.add(m.id);
    }
    if (activeChatId) {
      discardedChatIds.add(activeChatId);
      void cancelChat();
    }
    chatMessages = [];
  }

  // Blocker 5: MAI inventare porta 8080! Usa activeEndpointUrl reale o dichiara indisponibilità
  async function copyEndpoint(): Promise<void> {
    const url = activeEndpointUrl;
    if (!url) {
      pushToast({
        tone: 'warn',
        title: 'Endpoint non disponibile',
        detail: 'La porta del motore attivo non è stata comunicata.',
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      pushToast({ tone: 'ok', title: 'Endpoint copiato negli appunti', detail: url });
    } catch {
      pushToast({ tone: 'info', title: 'Endpoint locale', detail: url });
    }
  }

  function selectScenario(id: MockScenarioId): void {
    currentScenario = id;
    history = [];
    api.setMockScenario?.(id);
    if (id === 'section-error') {
      externalModalOpen = false;
      showMockSectionError();
    } else if (id === 'first-open') {
      firstOpenDismissed = false;
      navigate('monitor');
    } else if (id === 'external-conflict') {
      void (async () => {
        externalEngines = await api.invoke('list_external_engines').catch(() => []);
        externalPendingModelId = externalEngines[0] ? modelIdForExternalEngine(externalEngines[0]) : null;
        openExternalModal();
      })();
    } else {
      externalModalOpen = false;
    }
  }

  return {
    api,
    init,
    refreshAllSections,
    retrySettingsLoad,
    applyThemeEffect() {
      applyThemeToDocument(activeTheme, document, { reducedMotion });
    },

    get activeView() {
      return activeView;
    },
    set activeView(v: NavView) {
      navigate(v);
    },
    guardViewChange,
    get models() {
      return models;
    },
    get discoveredModels() {
      return discoveredModels;
    },
    get runState() {
      return runState;
    },
    get latestTick() {
      return latestTick;
    },
    get history() {
      return history;
    },
    get requests() {
      return requests;
    },
    get buildInfo() {
      return buildInfo;
    },
    get logs() {
      return logs;
    },
    get engineRecords() {
      return engineRecords;
    },
    get expertMap() {
      return expertMap;
    },
    get activeDockTab() {
      return activeDockTab;
    },
    set activeDockTab(v: DetailsDockTab) {
      activeDockTab = v;
    },
    loadExpertMapIfAllowed,
    loadEngineRecords,
    get harnesses() {
      return harnesses;
    },
    get runStateKnown() {
      return runStateKnown;
    },
    get terminals() {
      return terminals;
    },
    get activeTerminalId() {
      return activeTerminalId;
    },
    set activeTerminalId(v: string | null) {
      activeTerminalId = v;
    },
    get benchResults() {
      return benchResults;
    },
    get benchProgress() {
      return benchProgress;
    },
    get externalEngines() {
      return externalEngines;
    },
    get externalModalOpen() {
      return externalModalOpen;
    },
    set externalModalOpen(v: boolean) {
      if (v) activePopover = null;
      externalModalOpen = v;
    },
    get externalPendingModelId() {
      return externalPendingModelId;
    },
    get settings() {
      return settings;
    },
    get settingsLoaded() {
      return settingsLoaded;
    },
    get sectionErrors() {
      return sectionErrors;
    },
    get activeTheme() {
      return activeTheme;
    },
    get reducedMotion() {
      return reducedMotion;
    },
    get pageHidden() {
      return pageHidden;
    },
    get detailsOpen() {
      return detailsOpen;
    },
    set detailsOpen(v: boolean) {
      detailsOpen = v;
    },
    get themeModalOpen() {
      return themeModalOpen;
    },
    set themeModalOpen(v: boolean) {
      if (v) activePopover = null;
      themeModalOpen = v;
    },
    get cmdOpen() {
      return cmdOpen;
    },
    set cmdOpen(v: boolean) {
      if (v) activePopover = null;
      cmdOpen = v;
    },
    get currentScenario() {
      return currentScenario;
    },
    get activeModel() {
      return activeModel;
    },
    get inspectedModel() {
      return inspectedModel;
    },
    inspectModel,
    get inspectRequest() {
      return inspectRequest;
    },
    get inspectedModelId() {
      return inspectedModelId;
    },
    set inspectedModelId(v: string | null) {
      inspectedModelId = v;
    },
    get isExternalEngine() {
      return isExternalEngine;
    },
    get activeExternalEngine() {
      return activeExternalEngine;
    },
    get activeEndpointUrl() {
      return activeEndpointUrl;
    },
    get showFirstRunGuide() {
      return showFirstRunGuide;
    },
    dismissFirstRunGuide() {
      firstOpenDismissed = true;
    },
    get toasts() {
      return toasts;
    },
    get errorBanner() {
      return errorBanner;
    },
    get chatMessages() {
      return chatMessages;
    },
    get activeChatId() {
      return activeChatId;
    },

    get sidebarCollapsed() {
      return sidebarCollapsed;
    },
    set sidebarCollapsed(v: boolean) {
      sidebarForced = true;
      sidebarCollapsed = v;
    },
    toggleSidebar,
    toggleDetails,
    get activePopover() {
      return activePopover;
    },
    set activePopover(v: PopoverId | null) {
      activePopover = v;
    },
    togglePopover,
    closePopover,
    get quitConfirmOpen() {
      return quitConfirmOpen;
    },
    set quitConfirmOpen(v: boolean) {
      if (v) activePopover = null;
      quitConfirmOpen = v;
    },
    requestAppClose,
    retrySection,
    retryLastChat,
    get harnessesSelectedId() {
      return harnessesSelectedId;
    },
    set harnessesSelectedId(v: HarnessId) {
      harnessesSelectedId = v;
    },
    get harnessesModelId() {
      return harnessesModelId;
    },
    set harnessesModelId(v: string | null) {
      harnessesModelId = v;
    },
    openHarnessView,

    pushToast,
    dismissToast,
    clearErrorBanner,
    attachTerminal,
    saveSettings,
    selectPresetTheme,
    applyCustomTheme,
    startModel,
    stopModel,
    openExternalEngineDialog,
    attachExternal,
    detachExternal,
    stopExternal,
    toggleFavorite,
    saveModelSettings,
    restoreModelSettings,
    saveManifest,
    removeManifest,
    refreshDiscovered,
    previewHarnessSetup,
    applyHarnessSetup,
    restoreHarness,
    openHarness,
    refreshSettings,
    writeTerminal,
    resizeTerminal,
    closeTerminal,
    pickFolder,
    runBench,
    sendChatPrompt,
    cancelChat,
    toggleChatReasoning,
    clearChat,
    copyEndpoint,
    selectScenario,
  };
}

export type AppStateStore = ReturnType<typeof createAppState>;
