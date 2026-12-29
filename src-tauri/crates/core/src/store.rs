//! Stato di Prefyre (`state.json`): preferiti, ultimo uso, manifesti importati e rimossi.
use crate::brand::NAME;
use crate::types::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    pub favorites: BTreeSet<String>,
    pub models: BTreeMap<String, ModelState>,
    /** id → impronta del manifesto scritto dall'importatore */
    pub imported: BTreeMap<String, String>,
    pub removed: BTreeSet<String>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelState {
    pub last_used_at: Option<String>,
    pub last_tested_at: Option<String>,
    pub last_start_error: Option<String>,
    pub best_decode_tps: Option<f64>,
    /** testo di prova con cui è stato misurato il record; 0 = il primo */
    pub best_prompt: u32,
}

/// File aperto in esclusiva: il blocco cade con il processo, anche se va in crash.
pub fn try_lock(path: &Path) -> Option<File> {
    use std::os::windows::fs::OpenOptionsExt;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).ok()?;
    }
    std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .share_mode(0)
        .open(path)
        .ok()
}

const LOST: &str = "preferiti e modelli rimossi azzerati";
const CORRUPTED: &str = ".corrotto";
/** I file di cui si conserva una copia quando sono illeggibili. */
const KEPT_ASIDE: [&str; 3] = ["state.json", "settings.json", "bench.json"];

/** Copie messe da parte perché illeggibili: vanno mostrate all'utente. */
pub fn corrupted_copies(data: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(data)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name().is_some_and(|n| {
                let n = n.to_string_lossy();
                KEPT_ASIDE.iter().any(|file| {
                    n.strip_prefix(file)
                        .is_some_and(|rest| rest.starts_with(CORRUPTED))
                })
            })
        })
        .collect();
    out.sort();
    out
}

enum Read {
    Ok(State),
    Corrupted,
    /** file presente ma non leggibile ora: non va sovrascritto */
    Unavailable(std::io::Error),
}

fn read(data: &Path) -> Read {
    match std::fs::read(data.join("state.json")) {
        Ok(bytes) => {
            let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
            serde_json::from_slice(bytes).map_or(Read::Corrupted, Read::Ok)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Read::Ok(State::default()),
        Err(e) => Read::Unavailable(e),
    }
}

/** Mette da parte un file rotto. Va chiamata con il blocco di quel file in mano. */
pub(crate) fn set_aside(data: &Path, file: &str, lost: &str) -> Result<()> {
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S%3f");
    let copy = data.join(format!("{file}{CORRUPTED}-{stamp}"));
    std::fs::rename(data.join(file), &copy)
        .map_err(|e| AppError::io("File illeggibile e non copiabile", e))?;
    eprintln!(
        "Attenzione: {file} era illeggibile ({lost}). Copia conservata in {}",
        copy.display()
    );
    Ok(())
}

pub fn load(data: &Path) -> State {
    match read(data) {
        Read::Ok(state) => state,
        Read::Unavailable(_) => State::default(),
        Read::Corrupted => {
            if let Some(_lock) = try_lock(&data.join("state.lock")) {
                if matches!(read(data), Read::Corrupted) {
                    let _ = set_aside(data, "state.json", LOST);
                }
            }
            State::default()
        }
    }
}

/** Blocco fra processi, atteso al massimo 5 secondi. */
pub fn lock(path: &Path) -> Result<File> {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(lock) = try_lock(path) {
            return Ok(lock);
        }
        if Instant::now() > deadline {
            return Err(AppError::new(
                "busy",
                format!("Dati di {NAME} bloccati da un altro processo"),
            ));
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Legge, modifica e riscrive lo stato senza sovrapporsi ad app o CLI.
pub fn update<T>(data: &Path, change: impl FnOnce(&mut State) -> T) -> Result<T> {
    let _lock = lock(&data.join("state.lock"))?;
    let mut state = match read(data) {
        Read::Ok(state) => state,
        Read::Unavailable(e) => return Err(AppError::io("Stato non leggibile", e)),
        Read::Corrupted => {
            set_aside(data, "state.json", LOST)?;
            State::default()
        }
    };
    let out = change(&mut state);
    let text = serde_json::to_string_pretty(&state).expect("stato serializzabile");
    crate::manifest::write_atomic(&data.join("state.json"), text.as_bytes())?;
    Ok(out)
}

pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
