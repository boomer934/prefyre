//! I comandi del contratto, usati allo stesso modo da app e CLI.
use crate::brand::NAME;
use crate::catalog::{Catalog, Dirs, Probe, Saved};
use crate::chat::Chat;
use crate::external;
use crate::memory::Free;
use crate::runner::{Listener, Runner, RunnerOptions};
use crate::telemetry::adapters;
use crate::terminal::Terminals;
use crate::types::*;
use crate::{gpu, win};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub struct Core {
    pub catalog: Catalog,
    pub runner: Runner,
    /** motore agganciato: PID, ora di avvio, stato mostrato, motore */
    attached: Mutex<Option<(u32, u64, RunState, ExternalEngine)>>,
    /** ultima mappa degli esperti letta: PID, istante, risposta */
    map: Mutex<Option<(u32, Instant, Option<ExpertMap>)>>,
    pub terminals: Terminals,
    chats: Mutex<HashMap<String, Chat>>,
    pub(crate) missing_folder: Mutex<Option<String>>,
    pub(crate) closing: AtomicBool,
}

/// Il motore da osservare.
#[derive(Debug, Clone)]
pub struct Target {
    pub model_id: Option<String>,
    pub engine: EngineKind,
    pub port: u16,
    pub pid: u32,
    pub ready: bool,
    pub owned: bool,
    /** avviato da questo processo: le righe di registro arrivano già come eventi */
    pub own_thread: bool,
    /** tutti i processi del motore */
    pub processes: Vec<u32>,
    /** registro su disco, solo per i motori avviati da Prefyre */
    pub log: Option<PathBuf>,
}

fn options(ctrl_helper: Option<PathBuf>) -> RunnerOptions {
    RunnerOptions {
        ctrl_helper,
        vram_used: Arc::new(|| gpu::vram().map(|v| v.0)),
        ..Default::default()
    }
}

/** GET su un servizio locale, con risposta JSON. */
fn get_json(port: u16, path: &str) -> Option<serde_json::Value> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(800)))
        .build()
        .into();
    let mut response = agent
        .get(&format!("http://127.0.0.1:{port}{path}"))
        .call()
        .ok()?;
    serde_json::from_str(&response.body_mut().read_to_string().ok()?).ok()
}

impl Core {
    pub fn new(dirs: Dirs, ctrl_helper: Option<PathBuf>, listener: Listener) -> Core {
        crate::harness::clean_sessions(&dirs.data.join("sessions"));
        let mut terminals = Terminals::default();
        terminals.log = Some(dirs.data.join(format!("{}.log", crate::brand::CLI)));
        Core {
            catalog: Catalog::new(dirs.clone()),
            runner: Runner::new(dirs, options(ctrl_helper), listener),
            attached: Mutex::new(None),
            map: Mutex::new(None),
            terminals,
            chats: Mutex::default(),
            missing_folder: Mutex::default(),
            closing: AtomicBool::new(false),
        }
    }

    pub(crate) fn chats(&self) -> MutexGuard<'_, HashMap<String, Chat>> {
        self.chats.lock().unwrap_or_else(|p| p.into_inner())
    }

    /**
     * Il manifesto con la porta su cui il modello risponde davvero adesso
     * (Ollama può essere stato spostato all'avvio).
     */
    pub fn live_manifest(&self, id: &str) -> Result<ModelManifest> {
        let mut manifest = self.catalog.get(id)?;
        if let Some(target) = self.target() {
            if target.model_id.as_deref() == Some(id) {
                manifest.endpoint.port = target.port.into();
            }
        }
        Ok(manifest)
    }

    /** `GET /metrics` del Basalt attivo; `None` con ogni altro motore. */
    fn basalt_metrics(&self) -> Option<(u32, serde_json::Value)> {
        let target = self.target()?;
        if target.engine != EngineKind::Basalt || !target.ready {
            return None;
        }
        Some((target.pid, get_json(target.port, "/metrics")?))
    }

    pub fn engine_records(&self) -> Option<EngineRecords> {
        adapters::basalt_records(&self.basalt_metrics()?.1)
    }

    /** La mappa è grande: si rilegge al massimo ogni 5 secondi. */
    pub fn expert_map(&self) -> Option<ExpertMap> {
        let pid = self.target()?.pid;
        let mut cache = self.map.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((cached, at, map)) = cache.as_ref() {
            if *cached == pid && at.elapsed() < Duration::from_secs(5) {
                return map.clone();
            }
        }
        let map = self
            .basalt_metrics()
            .and_then(|(_, m)| adapters::basalt_expert_map(&m));
        *cache = Some((pid, Instant::now(), map.clone()));
        map
    }

    /** Il motore di Prefyre con tutti i suoi figli: non sono «esterni». */
    fn own_processes(&self) -> Vec<u32> {
        self.runner
            .engine()
            .map_or_else(Vec::new, |e| external::engine_processes(e.pid, e.job))
    }

    /** RAM e VRAM libere, contando quelle che il motore di Prefyre renderebbe. */
    fn free_memory(&self, own: &[u32]) -> Free {
        let system = (!own.is_empty()).then(external::system);
        let held: u64 = system.as_ref().map_or(0, |s| {
            own.iter()
                .filter_map(|p| s.process(sysinfo::Pid::from_u32(*p)))
                .map(|p| p.memory())
                .sum()
        });
        Free {
            ram: win::ram().map(|(_, free)| free + held),
            vram: gpu::vram().map(|(used, total)| {
                if own.is_empty() {
                    total.saturating_sub(used)
                } else {
                    // cambiando modello si libera: resta ciò che usa il desktop
                    total.saturating_sub(crate::memory::DESKTOP_VRAM)
                }
            }),
        }
    }

    pub fn probe(&self) -> Probe {
        // prima le porte, poi i processi: un motore nostro partito nel frattempo
        // non deve sembrare di altri
        let listeners = win::listeners();
        let own = self.own_processes();
        Probe {
            busy_ports: listeners
                .iter()
                .filter(|l| !own.contains(&l.pid))
                .map(|l| l.port)
                .collect(),
            vram_bytes: gpu::vram().map(|v| v.1),
            ram_bytes: win::total_ram(),
            free: self.free_memory(&own),
            running: match self.runner.state() {
                RunState::Ready { model_id, .. } => model_id,
                RunState::Starting { model_id, .. } => Some(model_id),
                _ => None,
            },
        }
    }

    pub fn list_models(&self) -> Vec<ModelEntry> {
        self.catalog.entries(&self.probe())
    }

    pub fn entry(&self, id: &str) -> Result<ModelEntry> {
        self.catalog.entry(id, &self.probe())
    }

    pub fn discover_models(&self) -> Vec<DiscoveredModel> {
        let folders: Vec<PathBuf> = self
            .get_settings()
            .model_folders
            .iter()
            .map(PathBuf::from)
            .collect();
        self.catalog.discover(&folders, gpu::vram().map(|v| v.1))
    }

    /** Come `save_manifest`, ma solo per un id che non c'è ancora. */
    pub fn add_manifest(&self, manifest: &ModelManifest) -> Result<(Saved, ModelEntry)> {
        let saved = self.catalog.add(manifest)?;
        Ok((saved, self.entry(&manifest.id)?))
    }

    pub fn save_manifest(&self, manifest: &ModelManifest) -> Result<(Saved, ModelEntry)> {
        let saved = self.catalog.save(manifest)?;
        Ok((saved, self.entry(&manifest.id)?))
    }

    pub fn remove_manifest(&self, id: &str) -> Result<()> {
        if self.is_running(id) {
            return Err(AppError::new(
                "busy",
                "Ferma il modello prima di rimuoverlo",
            ));
        }
        self.catalog.remove(id)
    }

    fn is_running(&self, id: &str) -> bool {
        matches!(self.runner.state(),
            RunState::Starting { model_id, .. } if model_id == id)
            || matches!(self.runner.state(),
                RunState::Ready { model_id: Some(m), .. } if m == id)
    }

    pub fn update_settings(&self, id: &str, settings: &ModelSettings) -> Result<ModelEntry> {
        self.catalog.update_settings(id, settings)?;
        self.entry(id)
    }

    pub fn restore_settings(&self, id: &str) -> Result<ModelEntry> {
        self.catalog.restore_settings(id)?;
        self.entry(id)
    }

    /** Errore se il modello ha un problema che impedisce l'avvio. */
    pub fn check_startable(&self, id: &str) -> Result<ModelManifest> {
        let entry = self.entry(id)?;
        let blocking = entry
            .issues
            .iter()
            .find(|i| i.severity == Severity::Blocking);
        match blocking {
            None => Ok(entry.manifest),
            Some(issue) => {
                let code = match issue.code {
                    IssueCode::PortConflict => "port-conflict",
                    IssueCode::EngineMissing => "engine-missing",
                    IssueCode::ConfigInvalid => "config-invalid",
                    IssueCode::ModelPartMissing => "model-part-missing",
                    _ => "model-file-missing",
                };
                let mut error = AppError::new(code, issue.message.clone());
                error.detail = issue.fix.clone();
                Err(error)
            }
        }
    }

    pub fn start_model(&self, id: &str) -> Result<()> {
        if self.is_running(id) {
            return Ok(());
        }
        let manifest = self.check_startable(id)?;
        self.attached
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        self.runner.start(&manifest)
    }

    pub fn stop_model(&self) -> Result<()> {
        // un motore agganciato si lascia acceso: si stacca soltanto
        self.attached
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        self.runner.stop()
    }

    pub fn get_run_state(&self) -> RunState {
        let state = self.runner.state();
        let mut attached = self.attached.lock().unwrap_or_else(|p| p.into_inner());
        // l'aggancio vale finché Prefyre non ha un motore proprio, anche dopo un avvio fallito
        let free = matches!(state, RunState::Idle | RunState::Failed { .. });
        match attached.as_ref() {
            Some((pid, created, shown, _)) if free && external::same_process(*pid, *created) => {
                shown.clone()
            }
            _ => {
                *attached = None;
                state
            }
        }
    }

    pub fn list_external_engines(&self) -> Vec<ExternalEngine> {
        let own = self.own_processes();
        let manifests: Vec<ModelManifest> = self
            .catalog
            .ids()
            .iter()
            .filter_map(|id| self.catalog.get(id).ok())
            .collect();
        external::listening()
            .into_iter()
            .filter(|p| !own.contains(&p.pid) && p.pid != std::process::id())
            .filter_map(|p| {
                let kind = external::classify(&p.name, &p.command);
                let on_known_port = manifests.iter().any(|m| m.endpoint.port == p.port as u32);
                if kind.is_none() && !on_known_port {
                    return None;
                }
                let served = get_json(p.port, "/v1/models")
                    .and_then(|v| v["data"][0]["id"].as_str().map(str::to_string));
                // un programma sconosciuto conta solo se si comporta da motore
                if kind.is_none() && served.is_none() {
                    return None;
                }
                let engine = kind.unwrap_or(EngineKind::Custom);
                let mut matching = manifests.iter().filter(|m| {
                    m.endpoint.port == p.port as u32
                        && served.as_deref() == Some(m.endpoint.served_model.as_str())
                });
                let matched = matching.next().map(|m| m.id.clone());
                Some(ExternalEngine {
                    pid: p.pid,
                    engine,
                    port: p.port,
                    served_model: served,
                    matched_model_id: matched,
                })
            })
            .collect()
    }

    fn external(&self, pid: u32) -> Result<ExternalEngine> {
        self.list_external_engines()
            .into_iter()
            .find(|e| e.pid == pid)
            .ok_or_else(|| {
                AppError::new("not-found", format!("Nessun motore esterno con PID {pid}"))
            })
    }

    /** Aggancio in sola lettura, per il monitoraggio. */
    pub fn attach_external(&self, pid: u32) -> Result<RunState> {
        let engine = self.external(pid)?;
        if self.runner.state() != RunState::Idle
            && !matches!(self.runner.state(), RunState::Failed { .. })
        {
            return Err(AppError::new(
                "busy",
                format!("Ferma prima il modello avviato da {NAME}"),
            ));
        }
        let created = win::process_created(pid)
            .ok_or_else(|| AppError::new("not-found", "Il motore si è appena chiuso"))?;
        let state = RunState::Ready {
            model_id: engine.matched_model_id.clone(),
            // inizio dell'osservazione: da quando è pronto non lo sappiamo
            started_at: crate::store::now(),
            ready_at: None,
            port: engine.port,
            pid,
            owned: false,
        };
        self.runner.forget_failure();
        *self.attached.lock().unwrap_or_else(|p| p.into_inner()) =
            Some((pid, created, state.clone(), engine));
        Ok(state)
    }

    pub fn target(&self) -> Option<Target> {
        let state = self.get_run_state();
        let (model_id, ready) = match &state {
            RunState::Ready { model_id, .. } => (model_id.clone(), true),
            RunState::Starting { model_id, .. } => (Some(model_id.clone()), false),
            _ => return None,
        };
        if matches!(state, RunState::Ready { owned: false, .. }) {
            let attached = self.attached.lock().unwrap_or_else(|p| p.into_inner());
            let (pid, _, _, engine) = attached.as_ref()?;
            return Some(Target {
                model_id,
                engine: engine.engine,
                port: engine.port,
                pid: *pid,
                ready,
                owned: false,
                own_thread: false,
                processes: vec![*pid],
                log: None,
            });
        }
        let running = self.runner.engine()?;
        let id = model_id.clone()?;
        Some(Target {
            engine: self.catalog.get(&id).ok()?.engine,
            port: running.port,
            pid: running.pid,
            ready,
            owned: true,
            own_thread: self.runner.active_model().is_some(),
            // l'elenco di tutti i processi serve solo a trovare il server interno di Ollama
            processes: match self.catalog.get(&id).ok()?.engine {
                EngineKind::Ollama => external::engine_processes(running.pid, running.job),
                _ => vec![running.pid],
            },
            log: Some(self.runner.log_file(&id)),
            model_id,
        })
    }

    /** Ultime righe del registro del modello indicato, o dell'ultimo avviato. */
    pub fn logs(&self, model: Option<&str>, limit: usize) -> Vec<String> {
        let current = match self.get_run_state() {
            RunState::Starting { model_id, .. }
            | RunState::Stopping { model_id }
            | RunState::Failed { model_id, .. } => Some(model_id),
            RunState::Ready {
                model_id, owned, ..
            } if owned => model_id,
            RunState::Ready { .. } => return Vec::new(),
            RunState::Idle => None,
        };
        let path = match current.as_deref().or(model) {
            Some(id) => Some(self.runner.log_file(id)),
            None => std::fs::read_dir(self.catalog.dirs.data.join("logs"))
                .into_iter()
                .flatten()
                .flatten()
                .max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok())
                .map(|e| e.path()),
        };
        path.map_or_else(Vec::new, |p| crate::runner::log_tail(&p, limit.min(2000)))
    }

    pub fn get_settings(&self) -> AppSettings {
        crate::appsettings::load(&self.catalog.dirs.data)
    }

    /** Le impostazioni per l'interfaccia: senza le cartelle recenti sparite. */
    pub fn shown_settings(&self) -> AppSettings {
        let mut settings = self.get_settings();
        settings.recent_folders = crate::appsettings::reachable(settings.recent_folders);
        settings
    }

    /** Le cartelle recenti le scrive solo il core: la pagina ne vede una parte. */
    pub fn save_settings(&self, settings: &AppSettings) -> Result<AppSettings> {
        let mut settings = settings.clone();
        settings.recent_folders = self.get_settings().recent_folders;
        crate::appsettings::save(&self.catalog.dirs.data, &settings)
    }

    /** La cartella che ha fatto fallire l'ultimo avvio di un harness, una volta sola. */
    pub fn take_missing_folder(&self) -> Option<String> {
        self.missing_folder
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take()
    }

    /**
     * La chiusura dell'app: risposte in corso, terminali con tutto il loro
     * albero e motore acceso da Prefyre. Un motore esterno resta com'è.
     */
    pub fn close_everything(&self) {
        if self.closing.swap(true, Ordering::SeqCst) {
            return;
        }
        for id in self.chats().keys().cloned().collect::<Vec<_>>() {
            self.chat_cancel(&id);
        }
        self.terminals.shut();
        self.runner.close();
    }

    /** Sta arrivando una risposta (chat o prova) che uscendo andrebbe persa? */
    pub fn answering(&self) -> bool {
        let bench = self.catalog.dirs.data.join("bench.run");
        !self.chats().is_empty() || (bench.exists() && crate::store::try_lock(&bench).is_none())
    }

    /** Smette di osservare il motore esterno: non lo chiude mai. */
    pub fn detach_external(&self) {
        self.attached
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
    }

    /** Solo dopo conferma esplicita dell'utente, e solo per un motore elencato. */
    pub fn stop_external(&self, pid: u32) -> Result<()> {
        self.external(pid)?;
        external::kill_tree(pid).map_err(|e| AppError::io("Motore non chiuso", e))?;
        self.attached
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        Ok(())
    }
}
