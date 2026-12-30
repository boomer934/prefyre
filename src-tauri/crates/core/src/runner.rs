//! Avvio e arresto di un solo motore alla volta, condiviso fra app e CLI.
//! Chi avvia tiene il blocco `run.lock` e il Job Object; gli altri leggono
//! `run.json` e chiedono l'arresto con `stop.request`.
use crate::brand::NAME;
use crate::catalog::{Catalog, Dirs};
use crate::external::same_process;
use crate::manifest::write_atomic;
use crate::store::{now, try_lock};
use crate::types::*;
use crate::win::{self, Job};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub enum Event {
    State(RunState),
    Log(String),
}

pub type Listener = Arc<dyn Fn(Event) + Send + Sync>;
pub type VramProbe = Arc<dyn Fn() -> Option<u64> + Send + Sync>;

#[derive(Clone)]
pub struct RunnerOptions {
    /** None = in base al motore */
    pub start_timeout: Option<Duration>,
    pub poll: Duration,
    /** attesa dopo Ctrl+C prima di forzare */
    pub stop_grace: Duration,
    pub vram_wait: Duration,
    /** eseguibile di Prefyre che manda Ctrl+C; None = arresto subito forzato */
    pub ctrl_helper: Option<PathBuf>,
    /** VRAM usata in byte, per attendere il rilascio */
    pub vram_used: VramProbe,
}

impl Default for RunnerOptions {
    fn default() -> Self {
        RunnerOptions {
            start_timeout: None,
            poll: Duration::from_millis(500),
            stop_grace: Duration::from_secs(10),
            vram_wait: Duration::from_secs(30),
            ctrl_helper: None,
            vram_used: Arc::new(|| None),
        }
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

const PROMPT_ENV: [&str; 4] = [
    "OLLAMA_DEBUG",
    "OLLAMA_DEBUG_LOG_REQUESTS",
    "LLAMA_ARG_LOG_VERBOSITY",
    "LLAMA_LOG_VERBOSITY",
];
/** Il livello predefinito di llama.cpp: fino a qui i prompt non si scrivono. */
const LLAMA_VERBOSITY: i32 = 3;

/**
 * Argomenti davvero usati: a llama.cpp si tolgono le opzioni che scriverebbero
 * i prompt nel registro e a `llama-server` si chiede `/metrics`.
 */
pub fn effective_args(engine: EngineKind, exe: &str, args: &[String]) -> Vec<String> {
    if engine != EngineKind::Llamacpp {
        return args.to_vec();
    }
    let mut out = Vec::new();
    let mut args = args.iter().peekable();
    while let Some(a) = args.next() {
        match a.as_str() {
            "-v" | "--verbose" | "--log-verbose" => {}
            "--log-prompts-dir" => {
                args.next();
            }
            a if a.starts_with("--log-prompts-dir=") => {}
            "-lv" | "--verbosity" | "--log-verbosity" => {
                let value = args.next();
                if let Some(value) =
                    value.filter(|v| v.parse::<i32>().is_ok_and(|level| level <= LLAMA_VERBOSITY))
                {
                    out.extend([a.clone(), value.clone()]);
                }
            }
            _ => out.push(a.clone()),
        }
    }
    let llama = Path::new(exe)
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("llama-server.exe"));
    if llama && !out.iter().any(|a| a == "--metrics") {
        out.push("--metrics".into());
    }
    out
}

fn default_timeout(engine: EngineKind) -> Duration {
    Duration::from_secs(match engine {
        // caricamenti in streaming dal disco: molto più lenti
        EngineKind::Basalt | EngineKind::Strata | EngineKind::Fermion => 900,
        _ => 300,
    })
}

/// Il motore avviato: ciò che serve agli altri processi per riconoscerlo.
#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub pid: u32,
    pub created_at: u64,
    /** porta usata all'avvio: il manifesto può cambiare dopo */
    pub port: u16,
    /** nome del Job Object che contiene il motore; 0 = sconosciuto */
    #[serde(default)]
    pub job: u64,
}

fn job_id() -> u64 {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    (u64::from(std::process::id()) << 32) | u64::from(NEXT.fetch_add(1, Ordering::SeqCst))
}

struct Active {
    model_id: String,
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

struct Shared {
    dirs: Dirs,
    options: RunnerOptions,
    listener: Listener,
    state: Mutex<RunState>,
    engine: Mutex<Option<Engine>>,
    /** l'app si sta chiudendo: attese brevi e nessun nuovo avvio */
    closing: AtomicBool,
}

/** Alla chiusura dell'app, quanto si aspetta un motore prima di forzarlo. */
const CLOSE_GRACE: Duration = Duration::from_secs(4);
const CLOSE_VRAM: Duration = Duration::from_secs(2);

pub struct Runner {
    shared: Arc<Shared>,
    active: Mutex<Option<Active>>,
    /** millisecondi Unix: i fallimenti più vecchi non si mostrano */
    born: u64,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl Shared {
    fn run_file(&self) -> PathBuf {
        self.dirs.data.join("run.json")
    }
    fn lock_file(&self) -> PathBuf {
        self.dirs.data.join("run.lock")
    }
    fn failure_file(&self) -> PathBuf {
        self.dirs.data.join("last-failure.json")
    }
    /** Fallimento di un motore di un altro processo, avvenuto mentre questo era aperto. */
    fn failure(&self, since: u64) -> Option<RunState> {
        let text = std::fs::read_to_string(self.failure_file()).ok()?;
        let record: serde_json::Value = serde_json::from_str(&text).ok()?;
        if record["at"].as_u64()? < since {
            return None;
        }
        serde_json::from_value(record["state"].clone()).ok()
    }
    fn stop_file(&self) -> PathBuf {
        self.dirs.data.join("stop.request")
    }
    pub fn log_file(&self, id: &str) -> PathBuf {
        self.dirs.data.join("logs").join(format!("{id}.log"))
    }
    fn set(&self, state: RunState) {
        {
            let mut current = lock(&self.state);
            if *current == state {
                return;
            }
            *current = state.clone();
        }
        match &state {
            RunState::Failed { .. } => {
                let record = serde_json::json!({ "at": now_ms(), "state": state });
                let _ = write_atomic(&self.failure_file(), record.to_string().as_bytes());
            }
            RunState::Starting { .. } => {
                let _ = std::fs::remove_file(self.failure_file());
            }
            _ => {}
        }
        let _ = match &state {
            RunState::Starting { .. } | RunState::Ready { .. } | RunState::Stopping { .. } => {
                let mut record = serde_json::to_value(&state).expect("stato serializzabile");
                record["engine"] = serde_json::json!(*lock(&self.engine));
                write_atomic(&self.run_file(), record.to_string().as_bytes()).ok()
            }
            _ => std::fs::remove_file(self.run_file()).ok(),
        };
        (self.listener)(Event::State(state));
    }
    /** Stato pubblicato da un altro processo di Prefyre, se è ancora vivo. */
    fn other(&self) -> Option<(RunState, Option<Engine>)> {
        if try_lock(&self.lock_file()).is_some() {
            return None;
        }
        let text = std::fs::read_to_string(self.run_file()).ok()?;
        let record: serde_json::Value = serde_json::from_str(&text).ok()?;
        let engine: Option<Engine> = serde_json::from_value(record["engine"].clone()).ok();
        let state: RunState = serde_json::from_value(record).ok()?;
        // il blocco può essere tenuto per un istante da un'altra lettura:
        // «pronto» vale solo se il motore è davvero vivo
        let alive = engine.is_some_and(|e| same_process(e.pid, e.created_at));
        match state {
            RunState::Starting { .. } | RunState::Ready { .. } if !alive => None,
            state => Some((state, engine)),
        }
    }
    /** Chi avvia o ferma lo fa uno alla volta, fra tutti i processi. */
    fn gate(&self) -> Result<File> {
        let end = Instant::now() + Duration::from_secs(120);
        loop {
            if let Some(file) = try_lock(&self.dirs.data.join("start.lock")) {
                return Ok(file);
            }
            if Instant::now() > end {
                return Err(AppError::new(
                    "busy",
                    format!("Un altro avvio di {NAME} non si è concluso"),
                ));
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    }
}

/** Sostituisce `%NOME%` con la variabile ereditata. */
fn expand(value: &str) -> String {
    let mut out = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        let Some(len) = rest[start + 1..].find('%') else {
            break;
        };
        out.push_str(&rest[..start]);
        match std::env::var(&rest[start + 1..start + 1 + len]) {
            Ok(v) => out.push_str(&v),
            Err(_) => out.push_str(&rest[start..start + len + 2]),
        }
        rest = &rest[start + len + 2..];
    }
    out.push_str(rest);
    out
}

/** Ultime righe di un registro, letto al massimo per 64 KiB. */
pub fn log_tail(path: &Path, lines: usize) -> Vec<String> {
    let Ok(mut file) = File::open(path) else {
        return Vec::new();
    };
    let length = file.metadata().map_or(0, |m| m.len());
    let _ = file.seek(SeekFrom::Start(length.saturating_sub(64 * 1024)));
    let mut bytes = Vec::new();
    let _ = file.read_to_end(&mut bytes);
    let text = String::from_utf8_lossy(&bytes);
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..]
        .iter()
        .map(|l| l.to_string())
        .collect()
}

/** Legge le righe nuove del registro (le barre di avanzamento usano `\r`). */
pub(crate) struct Follow {
    path: PathBuf,
    at: u64,
    pending: Vec<u8>,
}

impl Follow {
    pub(crate) fn new(path: PathBuf) -> Follow {
        Follow {
            path,
            at: 0,
            pending: Vec::new(),
        }
    }

    pub(crate) fn read(&mut self, on_line: &mut dyn FnMut(String)) {
        let Ok(mut file) = File::open(&self.path) else {
            return;
        };
        if file.seek(SeekFrom::Start(self.at)).is_err() {
            return;
        }
        let mut bytes = Vec::new();
        self.at += file.take(1 << 20).read_to_end(&mut bytes).unwrap_or(0) as u64;
        for b in bytes {
            if b == b'\n' || b == b'\r' || self.pending.len() > 8192 {
                if !self.pending.is_empty() {
                    let line = String::from_utf8_lossy(&self.pending).into_owned();
                    on_line(line);
                    self.pending.clear();
                }
            } else {
                self.pending.push(b);
            }
        }
    }
}

enum Health {
    Ready,
    Loading(Option<f64>),
    Silent,
}

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        .build()
        .into()
}

fn health(url: &str) -> Health {
    let Ok(mut response) = agent(Duration::from_secs(2)).get(url).call() else {
        return Health::Silent;
    };
    let ok = response.status().is_success();
    let body: serde_json::Value = response
        .body_mut()
        .read_to_string()
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let loading =
        body["loading"] == true || matches!(body["status"].as_str(), Some("loading" | "starting"));
    if ok && !loading && body["loaded"] != false {
        return Health::Ready;
    }
    let progress = body["progress"]
        .as_f64()
        .or_else(|| body["percent"].as_f64().map(|p| p / 100.0));
    Health::Loading(progress.filter(|p| (0.0..=1.0).contains(p)))
}

/** Ollama carica il modello alla prima richiesta: la facciamo subito. */
fn preload_ollama(manifest: &ModelManifest, timeout: Duration) -> std::result::Result<(), String> {
    let url = format!("http://127.0.0.1:{}/api/generate", manifest.endpoint.port);
    let body = serde_json::json!({ "model": manifest.endpoint.served_model, "stream": false });
    let response = agent(timeout)
        .post(&url)
        .header("content-type", "application/json")
        .send(body.to_string())
        .map_err(|e| e.to_string())?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(format!("Ollama ha risposto {}", response.status()))
    }
}

impl Runner {
    pub fn new(dirs: Dirs, options: RunnerOptions, listener: Listener) -> Runner {
        Runner {
            shared: Arc::new(Shared {
                dirs,
                options,
                listener,
                state: Mutex::new(RunState::Idle),
                engine: Mutex::new(None),
                closing: AtomicBool::new(false),
            }),
            active: Mutex::new(None),
            born: now_ms(),
        }
    }

    pub fn log_file(&self, id: &str) -> PathBuf {
        self.shared.log_file(id)
    }

    pub fn state(&self) -> RunState {
        let own = lock(&self.shared.state).clone();
        match own {
            RunState::Idle => self.shared.other().map_or_else(
                || self.shared.failure(self.born).unwrap_or(own),
                |(state, _)| state,
            ),
            RunState::Failed { .. } => self.shared.other().map_or(own, |(state, _)| state),
            busy => busy,
        }
    }

    /** Il motore acceso da Prefyre, qui o in un altro processo. */
    pub fn engine(&self) -> Option<Engine> {
        let own = *lock(&self.shared.engine);
        own.filter(|e| same_process(e.pid, e.created_at))
            .or_else(|| self.shared.other()?.1)
    }

    pub fn wait_settled(&self, limit: Duration) -> RunState {
        let end = Instant::now() + limit;
        loop {
            let state = self.state();
            let moving = matches!(state, RunState::Starting { .. } | RunState::Stopping { .. });
            if !moving || Instant::now() > end {
                return state;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /** Alla chiusura: ferma solo il motore avviato da questo processo. */
    pub fn shutdown(&self) {
        self.stop_own(&mut lock(&self.active));
    }

    /**
     * Alla chiusura dell'app: ferma il motore acceso da Prefyre, anche se
     * l'ha avviato la riga di comando, con attese brevi.
     */
    pub fn close(&self) {
        self.shared.closing.store(true, Ordering::SeqCst);
        let mut active = lock(&self.active);
        self.stop_own(&mut active);
        if self.shared.other().is_none() {
            return;
        }
        // se qui si scade, chi possiede il motore finisce di fermarlo da sé
        if write_atomic(&self.shared.stop_file(), b"stop").is_ok() {
            let end = Instant::now() + CLOSE_GRACE + CLOSE_VRAM;
            while try_lock(&self.shared.lock_file()).is_none() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }

    /** Ferma ciò che Prefyre ha avviato, qui o in un altro processo. */
    pub fn stop(&self) -> Result<()> {
        let mut active = lock(&self.active);
        let _gate = self.shared.gate()?;
        self.stop_own(&mut active);
        if self.shared.other().is_some() {
            drop(self.take_over()?);
        }
        lock(&self.shared.state).clone_from(&RunState::Idle);
        let _ = std::fs::remove_file(self.shared.failure_file());
        Ok(())
    }

    /** Il fallimento già mostrato non deve ricomparire. */
    pub fn forget_failure(&self) {
        let mut state = lock(&self.shared.state);
        if matches!(*state, RunState::Failed { .. }) {
            *state = RunState::Idle;
        }
        let _ = std::fs::remove_file(self.shared.failure_file());
    }

    fn stop_own(&self, active: &mut Option<Active>) {
        if let Some(a) = active.take() {
            a.stop.store(true, Ordering::SeqCst);
            let _ = a.thread.join();
        }
    }

    /** Ottiene il blocco, chiedendo al proprietario attuale di fermarsi. */
    fn take_over(&self) -> Result<File> {
        let shared = &self.shared;
        if let Some(file) = try_lock(&shared.lock_file()) {
            return Ok(file);
        }
        write_atomic(&shared.stop_file(), b"stop")?;
        let end = Instant::now()
            + shared.options.stop_grace
            + shared.options.vram_wait
            + Duration::from_secs(10);
        while Instant::now() < end {
            std::thread::sleep(Duration::from_millis(50));
            if let Some(file) = try_lock(&shared.lock_file()) {
                let _ = std::fs::remove_file(shared.stop_file());
                return Ok(file);
            }
        }
        Err(AppError::new(
            "busy",
            format!("Un altro processo di {NAME} non ha fermato il suo motore"),
        ))
    }

    /**
     * L'Ollama del proprietario tiene la sua porta: il nostro ne usa una libera,
     * detta con `OLLAMA_HOST`. Il suo non si tocca.
     */
    fn relocate(manifest: &ModelManifest) -> Result<ModelManifest> {
        let mut moved = manifest.clone();
        if manifest.engine != EngineKind::Ollama {
            return Ok(moved);
        }
        // `ollama serve` all'avvio cancella blob orfani e scaricamenti lasciati a
        // metà: la cartella dei modelli è quella del proprietario, anche sulla
        // porta normale
        moved.launch.env.insert("OLLAMA_NOPRUNE".into(), "1".into());
        let busy = |port: u32| win::listeners().iter().any(|l| u32::from(l.port) == port);
        if !busy(manifest.endpoint.port) {
            return Ok(moved);
        }
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map_err(|e| AppError::io("Nessuna porta libera per Ollama", e))?
            .port();
        moved.endpoint.port = port.into();
        moved
            .launch
            .env
            .insert("OLLAMA_HOST".into(), format!("127.0.0.1:{port}"));
        Ok(moved)
    }

    pub fn start(&self, manifest: &ModelManifest) -> Result<()> {
        crate::manifest::validate(manifest)?;
        let shared = &self.shared;
        let mut active = lock(&self.active);
        if shared.closing.load(Ordering::SeqCst) {
            return Err(AppError::new("busy", "L'applicazione si sta chiudendo"));
        }
        // tenuto fino a quando lo stato «in avvio» è pubblicato
        let _gate = shared.gate()?;
        let current = self.state();
        let same = match &current {
            RunState::Starting { model_id, .. } => *model_id == manifest.id,
            RunState::Ready { model_id, .. } => model_id.as_deref() == Some(manifest.id.as_str()),
            _ => false,
        };
        if same {
            return Ok(());
        }
        if !Path::new(&manifest.launch.exe).is_file() {
            return Err(AppError::new(
                "engine-missing",
                format!("Motore non trovato: {}", manifest.launch.exe),
            ));
        }
        self.stop_own(&mut active);
        let guard = self.take_over()?;
        let _ = std::fs::remove_file(shared.stop_file());

        let manifest = &Self::relocate(manifest)?;
        let port = manifest.endpoint.port as u16;
        if let Some(l) = win::listeners().into_iter().find(|l| l.port == port) {
            lock(&shared.state).clone_from(&RunState::Idle);
            return Err(AppError::new(
                "port-conflict",
                format!(
                    "La porta {port} è già occupata dal processo {}, non avviato da {NAME}. \
                     Chiudilo tu e riprova: {NAME} non lo chiude",
                    l.pid
                ),
            ));
        }

        let log = shared.log_file(&manifest.id);
        let open = |e| AppError::io("Registro del motore non scrivibile", e);
        std::fs::create_dir_all(log.parent().unwrap_or(&shared.dirs.data)).map_err(open)?;
        let out = File::create(&log).map_err(open)?;
        let err = out.try_clone().map_err(open)?;

        let mut command = Command::new(&manifest.launch.exe);
        command
            .args(effective_args(
                manifest.engine,
                &manifest.launch.exe,
                &manifest.launch.args,
            ))
            .stdin(Stdio::null())
            .stdout(out)
            .stderr(err)
            // senza buffer le righe arrivano subito nel registro
            .env("PYTHONUNBUFFERED", "1");
        for (name, value) in &manifest.launch.env {
            command.env(name, expand(value));
        }
        // dopo il manifesto: queste variabili farebbero scrivere i prompt su disco
        for name in PROMPT_ENV {
            command.env_remove(name);
        }
        if let Some(cwd) = &manifest.launch.cwd {
            command.current_dir(cwd);
        }
        let baseline = (shared.options.vram_used)();
        let spawn = |e| AppError::io("Il motore non parte", e);
        let id = job_id();
        let job = Job::new(id).map_err(spawn)?;
        let child = job.spawn(&mut command).map_err(spawn)?;

        let pid = child.id();
        *lock(&shared.engine) = Some(Engine {
            pid,
            created_at: win::process_created(pid).unwrap_or_default(),
            port,
            job: id,
        });

        let started_at = now();
        shared.set(RunState::Starting {
            model_id: manifest.id.clone(),
            started_at: started_at.clone(),
            phase: "avvio del motore".into(),
            progress: None,
        });
        let stop = Arc::new(AtomicBool::new(false));
        let watch = Watch {
            shared: shared.clone(),
            manifest: manifest.clone(),
            started_at,
            log: Follow::new(log),
            child,
            job,
            baseline,
            stop: stop.clone(),
            _guard: guard,
        };
        *active = Some(Active {
            model_id: manifest.id.clone(),
            stop,
            thread: std::thread::spawn(move || watch.run()),
        });
        Ok(())
    }

    /** Ferma solo il motore che questo processo sta ancora tenendo acceso per `id`. */
    pub fn stop_mine(&self, id: &str) -> Result<()> {
        let mut active = lock(&self.active);
        if active
            .as_ref()
            .is_none_or(|a| a.model_id != id || a.thread.is_finished())
        {
            return Ok(());
        }
        let _gate = self.shared.gate()?;
        self.stop_own(&mut active);
        lock(&self.shared.state).clone_from(&RunState::Idle);
        Ok(())
    }

    pub fn active_model(&self) -> Option<String> {
        lock(&self.active)
            .as_ref()
            .filter(|a| !a.thread.is_finished())
            .map(|a| a.model_id.clone())
    }
}

impl Drop for Runner {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/** Il thread che possiede il motore: processo, job e blocco muoiono con lui. */
struct Watch {
    shared: Arc<Shared>,
    manifest: ModelManifest,
    started_at: String,
    log: Follow,
    child: Child,
    job: Job,
    baseline: Option<u64>,
    stop: Arc<AtomicBool>,
    _guard: File,
}

enum End {
    Stopped,
    Exited(Option<i32>),
    Failed(String),
}

impl Watch {
    fn run(mut self) {
        let end = self.watch();
        let was_ready = matches!(*lock(&self.shared.state), RunState::Ready { .. });
        let id = self.manifest.id.clone();
        match end {
            End::Stopped => {
                self.shared.set(RunState::Stopping {
                    model_id: id.clone(),
                });
                self.shutdown();
                self.forward_log();
                let _ = std::fs::remove_file(self.shared.stop_file());
                self.shared.set(RunState::Idle);
            }
            End::Exited(code) => {
                let what = if was_ready {
                    "Il motore si è chiuso da solo"
                } else {
                    "Il motore si è chiuso durante il caricamento"
                };
                let shown = code.map_or("sconosciuto".into(), |c| c.to_string());
                self.fail(format!("{what} (codice {shown})"), code, was_ready);
            }
            End::Failed(message) => self.fail(message, None, was_ready),
        }
    }

    fn fail(&mut self, message: String, exit_code: Option<i32>, was_ready: bool) {
        self.job.terminate();
        let _ = self.child.wait();
        self.forward_log();
        let catalog = Catalog::new(self.shared.dirs.clone());
        if !was_ready {
            let _ = catalog.record_start(&self.manifest.id, Some(&message));
        }
        self.shared.set(RunState::Failed {
            model_id: self.manifest.id.clone(),
            message,
            exit_code,
            log_tail: log_tail(&self.log.path, 40),
        });
    }

    fn watch(&mut self) -> End {
        let options = self.shared.options.clone();
        let limit = options
            .start_timeout
            .unwrap_or_else(|| default_timeout(self.manifest.engine));
        let since = Instant::now();
        let url = format!(
            "http://127.0.0.1:{}{}",
            self.manifest.endpoint.port, self.manifest.endpoint.health_path
        );
        let mut ready = false;
        let mut preload: Option<Receiver<std::result::Result<(), String>>> = None;
        loop {
            self.forward_log();
            if self.stop.load(Ordering::SeqCst) || self.shared.stop_file().exists() {
                return End::Stopped;
            }
            match self.child.try_wait() {
                Ok(Some(status)) => return End::Exited(status.code()),
                Ok(None) => {}
                Err(e) => return End::Failed(format!("Motore non controllabile: {e}")),
            }
            if !ready {
                // il precarico può durare minuti: gira a parte, qui si resta reattivi
                if let Some(done) = &preload {
                    match done.try_recv() {
                        Ok(Ok(())) => {
                            ready = true;
                            self.ready();
                        }
                        Ok(Err(e)) => return End::Failed(format!("Modello non caricato: {e}")),
                        Err(TryRecvError::Empty) => {}
                        Err(TryRecvError::Disconnected) => {
                            return End::Failed("Modello non caricato".into())
                        }
                    }
                } else {
                    match health(&url) {
                        Health::Ready if self.manifest.engine == EngineKind::Ollama => {
                            self.starting("caricamento del modello", None);
                            let (send, receive) = std::sync::mpsc::channel();
                            let manifest = self.manifest.clone();
                            std::thread::spawn(move || {
                                let _ = send.send(preload_ollama(&manifest, limit));
                            });
                            preload = Some(receive);
                        }
                        Health::Ready => {
                            ready = true;
                            self.ready();
                        }
                        Health::Loading(progress) => {
                            self.starting("caricamento del modello", progress)
                        }
                        Health::Silent => {}
                    }
                }
                if !ready && since.elapsed() > limit {
                    return End::Failed(format!(
                        "Il motore non è pronto dopo {} secondi: avvio annullato",
                        limit.as_secs()
                    ));
                }
            }
            std::thread::sleep(options.poll);
        }
    }

    fn forward_log(&mut self) {
        let listener = self.shared.listener.clone();
        self.log.read(&mut |line| listener(Event::Log(line)));
    }

    fn starting(&self, phase: &str, progress: Option<f64>) {
        self.shared.set(RunState::Starting {
            model_id: self.manifest.id.clone(),
            started_at: self.started_at.clone(),
            phase: phase.into(),
            progress,
        });
    }

    fn ready(&self) {
        let _ = Catalog::new(self.shared.dirs.clone()).record_start(&self.manifest.id, None);
        self.shared.set(RunState::Ready {
            model_id: Some(self.manifest.id.clone()),
            started_at: self.started_at.clone(),
            ready_at: Some(now()),
            port: self.manifest.endpoint.port as u16,
            pid: self.child.id(),
            owned: true,
        });
    }

    fn limit(&self, normal: Duration, closing: Duration) -> Duration {
        if self.shared.closing.load(Ordering::SeqCst) {
            normal.min(closing)
        } else {
            normal
        }
    }

    /** Ctrl+C, attesa, poi chiusura forzata dell'albero; infine VRAM libera. */
    fn shutdown(&mut self) {
        let options = self.shared.options.clone();
        if let Some(helper) = &options.ctrl_helper {
            let asked = win::send_ctrl_c(helper, self.child.id());
            let since = Instant::now();
            // la chiusura può arrivare mentre si sta già aspettando
            let grace = || self.limit(options.stop_grace, CLOSE_GRACE);
            while asked && self.job.active() > 0 && since.elapsed() < grace() {
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        self.job.terminate();
        let _ = self.child.wait();
        let end = Instant::now() + self.limit(options.vram_wait, CLOSE_VRAM);
        while self.job.active() > 0 && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(50));
        }
        let Some(baseline) = self.baseline else {
            return;
        };
        while (options.vram_used)().is_some_and(|used| used > baseline + 300 * 1024 * 1024)
            && Instant::now() < end
        {
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn niente_prompt_nel_registro() {
        let args: Vec<String> = ["-m", "x", "-v", "-lv", "5", "-c", "10"]
            .map(String::from)
            .to_vec();
        assert_eq!(
            effective_args(EngineKind::Llamacpp, "x.exe", &args),
            ["-m", "x", "-c", "10"]
        );
        assert_eq!(
            effective_args(EngineKind::Llamacpp, r"C:\b\llama-server.exe", &args)[4],
            "--metrics"
        );
    }

    #[test]
    fn ollama_si_sposta_se_la_porta_e_del_proprietario() {
        let owner = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let taken = u32::from(owner.local_addr().unwrap().port());
        let mut m = crate::importers::manifest("o".into(), "o".into(), EngineKind::Ollama, 1);
        m.endpoint.port = taken;
        let moved = Runner::relocate(&m).unwrap();
        assert_ne!(moved.endpoint.port, taken);
        assert_eq!(
            moved.launch.env["OLLAMA_HOST"],
            format!("127.0.0.1:{}", moved.endpoint.port)
        );
        assert_eq!(moved.launch.env["OLLAMA_NOPRUNE"], "1");
        // anche sulla porta normale: la cartella dei modelli è la stessa
        let mut home = m.clone();
        home.endpoint.port = 1;
        let kept = Runner::relocate(&home).unwrap();
        assert_eq!(kept.endpoint.port, 1);
        assert_eq!(kept.launch.env["OLLAMA_NOPRUNE"], "1");
        // gli altri motori restano dove sono: la porta occupata è un errore
        m.engine = EngineKind::Llamacpp;
        assert_eq!(Runner::relocate(&m).unwrap(), m);
        drop(owner);
    }

    #[test]
    fn variabili_espanse() {
        std::env::set_var("PROVA_ESPANSIONE_X", "valore");
        assert_eq!(expand("a;%PROVA_ESPANSIONE_X%;b"), "a;valore;b");
        assert_eq!(expand("100% e %NON_ESISTE_QUI%"), "100% e %NON_ESISTE_QUI%");
    }
}
