//! Telemetria dal vivo del motore attivo: GPU, computer, inferenza, richieste.
//! Ogni motore si legge dalle fonti che ha: flusso di stato (Basalt), registro
//! (llama.cpp, Ollama, Fermion) e letture leggere dei suoi endpoint.
pub mod adapters;
pub mod build;
pub mod llama;
pub mod logs;

use crate::gpu;
use crate::runner::Follow;
use crate::service::{Core, Target};
use crate::system::SystemReader;
use crate::types::*;
use adapters::Reading;
use serde_json::Value;
use std::collections::{HashSet, VecDeque};
use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub const HISTORY: Duration = Duration::from_secs(30 * 60);
const HISTORY_MAX: usize = 4000;
const REQUESTS: usize = 200;
/** Durata massima di un flusso di Basalt: un server muto non trattiene il thread. */
const STREAM_LIFE: Duration = Duration::from_secs(30);

pub fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(800)))
        .build()
        .into()
}

pub fn get_text(agent: &ureq::Agent, port: u16, path: &str) -> Option<String> {
    agent
        .get(&format!("http://127.0.0.1:{port}{path}"))
        .call()
        .ok()?
        .body_mut()
        .read_to_string()
        .ok()
}

pub fn get_value(agent: &ureq::Agent, port: u16, path: &str) -> Option<Value> {
    serde_json::from_str(&get_text(agent, port, path)?).ok()
}

/** Ultimo evento di `/api/state/stream` di Basalt, letto in un thread a parte. */
struct Stream {
    latest: Arc<Mutex<Option<(Instant, Value)>>>,
    stop: Arc<AtomicBool>,
    alive: Arc<AtomicBool>,
}

impl Stream {
    fn open(port: u16, life: Duration) -> Stream {
        let out = Stream {
            latest: Arc::default(),
            stop: Arc::default(),
            alive: Arc::new(AtomicBool::new(true)),
        };
        let (latest, stop, alive) = (out.latest.clone(), out.stop.clone(), out.alive.clone());
        std::thread::spawn(move || {
            // il flusso si riapre a ogni scadenza, anche se il server tace
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .timeout_connect(Some(Duration::from_millis(800)))
                .timeout_global(Some(life))
                .build()
                .into();
            let url = format!("http://127.0.0.1:{port}/api/state/stream");
            if let Ok(mut response) = agent.get(&url).call() {
                let reader = BufReader::new(response.body_mut().as_reader());
                for line in reader.lines() {
                    let Ok(line) = line else { break };
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    let Some(data) = line.strip_prefix("data:") else {
                        continue;
                    };
                    if let Ok(value) = serde_json::from_str(data.trim()) {
                        *latest.lock().unwrap_or_else(|p| p.into_inner()) =
                            Some((Instant::now(), value));
                    }
                }
            }
            alive.store(false, Ordering::SeqCst);
        });
        out
    }

    fn fresh(&self) -> Option<(Instant, Value)> {
        let latest = self.latest.lock().unwrap_or_else(|p| p.into_inner());
        latest
            .as_ref()
            .filter(|(at, _)| at.elapsed() < Duration::from_secs(3))
            .cloned()
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

/** Ciò che si ricorda di un motore fra una lettura e l'altra. */
struct Engine {
    target: Target,
    tracker: logs::Tracker,
    follow: Option<Follow>,
    stream: Option<Stream>,
    stream_tried: Option<Instant>,
    llama: llama::Llama,
    /** non si è ancora letto il registro */
    unread: bool,
}

#[derive(Default)]
pub struct Output {
    pub tick: Option<TelemetryTick>,
    /** richieste nuove o cambiate */
    pub requests: Vec<RequestRecord>,
    /** righe di registro di un motore avviato da un altro processo */
    pub log_lines: Vec<String>,
}

/** Ciò che l'interfaccia legge: il blocco non copre mai le letture dal motore. */
#[derive(Debug, Default)]
pub struct Store {
    history: VecDeque<(Instant, TelemetryTick)>,
    requests: VecDeque<RequestRecord>,
    last_model: Option<String>,
    /** id usciti dall'elenco: se la fonte li ridà non sono richieste nuove */
    dropped: VecDeque<String>,
}

pub type Shared = Arc<Mutex<Store>>;

impl Store {
    pub fn history(&self, seconds: u64) -> Vec<TelemetryTick> {
        let limit = Duration::from_secs(seconds).min(HISTORY);
        self.history
            .iter()
            .filter(|(at, _)| at.elapsed() <= limit)
            .map(|(_, tick)| tick.clone())
            .collect()
    }

    /** Le più recenti per prime. */
    pub fn requests(&self, limit: usize) -> Vec<RequestRecord> {
        self.requests.iter().rev().take(limit).cloned().collect()
    }

    /** Il modello osservato per ultimo, anche se ora è fermo. */
    pub fn last_model(&self) -> Option<String> {
        self.last_model.clone()
    }

    fn merge(&mut self, new: Vec<RequestRecord>, changed: &mut Vec<RequestRecord>) {
        for record in new {
            if self.dropped.contains(&record.id) {
                continue;
            }
            match self.requests.iter_mut().rev().find(|r| r.id == record.id) {
                Some(old) if *old == record => continue,
                Some(old) => old.clone_from(&record),
                None => self.requests.push_back(record.clone()),
            }
            changed.push(record);
        }
        // una richiesta in corso non si scarta
        while self.requests.len() > REQUESTS {
            let oldest = self
                .requests
                .iter()
                .position(|r| r.status != RequestStatus::Running)
                .unwrap_or(0);
            if let Some(old) = self.requests.remove(oldest) {
                self.dropped.push_back(old.id);
            }
        }
        while self.dropped.len() > REQUESTS {
            self.dropped.pop_front();
        }
    }

    /**
     * Chiude le richieste in corso che la fonte non elenca da due letture: una
     * sola può cadere fra la fine e la comparsa fra le completate.
     */
    fn close_missing(
        &mut self,
        present: &[RequestRecord],
        missing: &mut HashSet<String>,
        changed: &mut Vec<RequestRecord>,
    ) {
        let before = std::mem::take(missing);
        for r in &mut self.requests {
            if r.status != RequestStatus::Running || present.iter().any(|p| p.id == r.id) {
                continue;
            }
            if before.contains(&r.id) {
                r.status = RequestStatus::Cancelled;
                changed.push(r.clone());
            } else {
                missing.insert(r.id.clone());
            }
        }
    }

    fn push(&mut self, tick: TelemetryTick) {
        self.history.push_back((Instant::now(), tick));
        while self.history.len() > HISTORY_MAX
            || self
                .history
                .front()
                .is_some_and(|(at, _)| at.elapsed() > HISTORY)
        {
            self.history.pop_front();
        }
    }
}

pub struct Monitor {
    system: SystemReader,
    agent: ureq::Agent,
    engine: Option<Engine>,
    store: Shared,
    /** richieste in corso assenti all'ultima lettura completa */
    missing: HashSet<String>,
    /** ultimo evento del flusso contato per le assenze */
    counted: Option<Instant>,
    /** con finestra nascosta si chiude il flusso di Basalt */
    pub visible: bool,
}

impl Default for Monitor {
    fn default() -> Self {
        Self::new()
    }
}

fn lock(store: &Shared) -> MutexGuard<'_, Store> {
    store.lock().unwrap_or_else(|p| p.into_inner())
}

impl Monitor {
    pub fn new() -> Monitor {
        Monitor::with(Shared::default())
    }

    pub fn with(store: Shared) -> Monitor {
        Monitor {
            system: SystemReader::new(),
            agent: agent(),
            engine: None,
            store,
            missing: HashSet::new(),
            counted: None,
            visible: true,
        }
    }

    pub fn history(&self, seconds: u64) -> Vec<TelemetryTick> {
        lock(&self.store).history(seconds)
    }

    /** Le più recenti per prime. */
    pub fn requests(&self, limit: usize) -> Vec<RequestRecord> {
        lock(&self.store).requests(limit)
    }

    pub fn sample(&mut self, core: &Core) -> Output {
        let mut out = Output::default();
        let target = core.target();
        let fresh = target.clone();
        let same = self.engine.as_ref().map(|e| e.target.pid) == target.as_ref().map(|t| t.pid);
        if !same {
            // ultima lettura del registro, poi le richieste ancora aperte sono interrotte
            if let Some(mut old) = self.engine.take() {
                let mut lines = Vec::new();
                Self::read_log(&mut old, &mut lines);
                if !old.target.own_thread {
                    out.log_lines.append(&mut lines);
                }
                let done: Vec<RequestRecord> = old.tracker.requests().collect();
                lock(&self.store).merge(done, &mut out.requests);
            }
            for r in &mut lock(&self.store).requests {
                if r.status == RequestStatus::Running {
                    r.status = RequestStatus::Cancelled;
                    out.requests.push(r.clone());
                }
            }
            self.engine = target.map(|target| {
                let started = crate::win::process_started(target.pid);
                Engine {
                    tracker: logs::Tracker::new(
                        started.map_or(u64::from(target.pid), |s| s as u64),
                        started,
                    ),
                    follow: target.log.clone().map(Follow::new),
                    stream: None,
                    stream_tried: None,
                    llama: Default::default(),
                    unread: true,
                    target,
                }
            });
        }
        let mut reading = Reading::default();
        if let (Some(engine), Some(now)) = (&mut self.engine, fresh) {
            engine.target = now;
        }
        if let Some(engine) = &mut self.engine {
            if let Some(model) = &engine.target.model_id {
                lock(&self.store).last_model = Some(model.clone());
            }
            let mut lines = Vec::new();
            Self::read_log(engine, &mut lines);
            // le righe del proprio motore arrivano già dal runner
            if !engine.target.own_thread {
                out.log_lines.append(&mut lines);
            }
            if engine.target.ready {
                reading = Self::read(&self.agent, engine, self.visible);
            }
        }
        let mut gpu = gpu::sample();
        if let Some(gpu) = &mut gpu {
            gpu.vram_parts = reading.vram_parts;
        }
        let tick = TelemetryTick {
            at: crate::store::now(),
            gpu,
            system: self.system.sample(),
            inference: reading.inference,
            experts: reading.experts,
            slots: reading.slots,
            conversation_cache: reading.conversation_cache,
        };
        {
            let mut store = lock(&self.store);
            // lo stesso evento del flusso letto due volte è una lettura sola
            if reading.complete && (reading.event.is_none() || reading.event != self.counted) {
                self.counted = reading.event;
                store.close_missing(&reading.requests, &mut self.missing, &mut out.requests);
            }
            store.merge(std::mem::take(&mut reading.requests), &mut out.requests);
            store.push(tick.clone());
        }
        out.tick = Some(tick);
        out
    }

    fn read_log(engine: &mut Engine, lines: &mut Vec<String>) {
        // la prima lettura di un motore già acceso è tutta arretrato
        let backlog = std::mem::take(&mut engine.unread) && !engine.target.own_thread;
        let Some(follow) = &mut engine.follow else {
            return;
        };
        engine.tracker.backlog = backlog;
        loop {
            let mut read = false;
            follow.read(&mut |line| {
                read = true;
                engine.tracker.line(&line);
                // l'arretrato non si emette: le ultime righe le dà get_logs
                if !backlog {
                    lines.push(line);
                }
            });
            if !backlog || !read {
                break;
            }
        }
        engine.tracker.backlog = false;
    }

    fn read(agent: &ureq::Agent, engine: &mut Engine, visible: bool) -> Reading {
        let port = engine.target.port;
        match engine.target.engine {
            EngineKind::Basalt => Self::basalt(agent, engine, visible),
            // Fermion non dice se sta lavorando: solo le richieste finite
            EngineKind::Fermion => Reading {
                requests: engine.tracker.requests().collect(),
                ..Default::default()
            },
            EngineKind::Ollama => {
                // il vero motore è il llama-server figlio, su una porta sua
                let runner = &engine.target.processes;
                let inner = crate::win::listeners()
                    .into_iter()
                    .find(|l| l.port != port && runner.contains(&l.pid))
                    .map(|l| l.port);
                if inner.is_some() {
                    return Self::llama(agent, engine, inner);
                }
                engine
                    .llama
                    .server_gone(&mut engine.tracker, Instant::now());
                Reading {
                    complete: true,
                    ..Self::llama(agent, engine, None)
                }
            }
            _ => Self::llama(agent, engine, Some(port)),
        }
    }

    fn basalt(agent: &ureq::Agent, engine: &mut Engine, visible: bool) -> Reading {
        let port = engine.target.port;
        let dead = engine
            .stream
            .as_ref()
            .is_some_and(|s| !s.alive.load(Ordering::SeqCst));
        if dead || !visible {
            engine.stream = None;
        }
        let waited = engine
            .stream_tried
            .is_none_or(|at| at.elapsed() > Duration::from_secs(10));
        if visible && engine.stream.is_none() && waited {
            engine.stream = Some(Stream::open(port, STREAM_LIFE));
            engine.stream_tried = Some(Instant::now());
        }
        if let Some((at, frame)) = engine.stream.as_ref().and_then(Stream::fresh) {
            return Reading {
                event: Some(at),
                ..adapters::basalt(&frame, None)
            };
        }
        let Some(metrics) = get_value(agent, port, "/metrics") else {
            return Reading::default();
        };
        let slots = get_value(agent, port, "/slots");
        adapters::basalt(&metrics, slots.as_ref())
    }

    fn llama(agent: &ureq::Agent, engine: &mut Engine, port: Option<u16>) -> Reading {
        let slots = port
            .and_then(|p| get_value(agent, p, "/slots"))
            .and_then(|v| adapters::llama_slots(&v));
        let metrics = port.and_then(|p| get_text(agent, p, "/metrics"));
        engine.llama.reading(
            &mut engine.tracker,
            engine.follow.is_some(),
            slots,
            metrics.as_deref(),
            Instant::now(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oltre_il_limite_l_elenco_non_si_rimescola() {
        let mut tracker = logs::Tracker::new(1, None);
        let mut store = Store::default();
        let mut read = |tracker: &logs::Tracker| {
            let mut changed = Vec::new();
            store.merge(tracker.requests().collect(), &mut changed);
            let ids: Vec<String> = store.requests(1000).into_iter().map(|r| r.id).collect();
            (changed, ids)
        };
        tracker.line("id  0 | task 0 | processing task");
        read(&tracker);
        for task in 1..=REQUESTS + 50 {
            tracker.line(&format!("id  1 | task {task} | processing task"));
            tracker.line(&format!("release: id  1 | task {task} | stop processing"));
            let (changed, ids) = read(&tracker);
            assert_eq!(changed.len(), 1, "richiesta {task}: {changed:?}");
            assert_eq!(changed[0].id, ids[0], "la nuova è la più recente");
        }
        let (changed, ids) = read(&tracker);
        assert!(changed.is_empty());
        let newest_first: Vec<String> = (0..REQUESTS)
            .map(|i| format!("1-{}", REQUESTS + 51 - i))
            .collect();
        assert_eq!(ids[..REQUESTS - 1], newest_first[..REQUESTS - 1]);
        assert_eq!(ids.last().unwrap(), "1-1", "quella in corso resta");
        // finisce dopo tutte le altre: esce una volta sola
        tracker.line("release: id  0 | task 0 | stop processing");
        assert_eq!(read(&tracker).0.len(), 1);
        for _ in 0..3 {
            assert!(read(&tracker).0.is_empty());
        }
    }

    #[test]
    fn il_flusso_di_un_server_muto_scade() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0u8; 1024]);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n");
            std::thread::sleep(Duration::from_secs(5));
        });
        let stream = Stream::open(port, Duration::from_millis(500));
        std::thread::sleep(Duration::from_secs(2));
        assert!(!stream.alive.load(Ordering::SeqCst));
        server.join().unwrap();
    }
}
