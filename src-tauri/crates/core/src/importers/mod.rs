//! Ricava i manifesti dagli script e dai profili esistenti, senza eseguirli né modificarli.
mod basalt;
mod fermion;
pub(crate) mod llamacpp;
pub(crate) mod ollama;
mod strata;

use crate::types::*;
use std::path::{Path, PathBuf};

pub struct Roots {
    pub home: PathBuf,
}

impl Roots {
    pub fn from_home(home: &Path) -> Roots {
        Roots {
            home: home.to_path_buf(),
        }
    }
    pub fn local_appdata(&self) -> PathBuf {
        self.home.join("AppData").join("Local")
    }
}

#[derive(Default)]
pub struct ScanReport {
    pub manifests: Vec<ModelManifest>,
    /// file riconosciuti ma non importabili
    pub errors: Vec<String>,
}

impl ScanReport {
    fn add(&mut self, source: &Path, result: Result<ModelManifest>) {
        match result {
            Ok(manifest) => self.manifests.push(manifest),
            Err(e) => self.errors.push(format!("{}: {e}", source.display())),
        }
    }
}

pub fn scan(roots: &Roots) -> ScanReport {
    let mut report = ScanReport::default();
    basalt::scan(roots, &mut report);
    llamacpp::scan(roots, &mut report);
    fermion::scan(roots, &mut report);
    strata::scan(roots, &mut report);
    ollama::scan(roots, &mut report);
    report.manifests.sort_by(|a, b| a.id.cmp(&b.id));
    report.manifests.dedup_by(|a, b| a.id == b.id);
    report
}

pub(crate) fn id_from(text: &str) -> String {
    let mut id = String::new();
    for c in text.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' {
            id.push(c);
        } else if !id.ends_with('-') && !id.is_empty() {
            id.push('-');
        }
    }
    let id: String = id.trim_matches(['-', '.']).chars().take(80).collect();
    if id.is_empty() {
        "modello".into()
    } else {
        id
    }
}

pub(crate) fn path_string(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\")
}

/** Percorso scritto in un profilo: relativo alla sua cartella, `..` risolti. */
pub(crate) fn resolve(base: &Path, value: &str) -> String {
    let joined = base.join(value.replace('/', "\\"));
    let mut out = PathBuf::new();
    for part in joined.components() {
        match part {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    path_string(&out)
}

pub(crate) fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    out.sort();
    out
}

pub(crate) fn files(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file())
        .collect();
    out.sort();
    out
}

pub(crate) fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

pub(crate) fn read_json(path: &Path) -> Result<serde_json::Value> {
    serde_json::from_str(&crate::manifest::read_text(path)?)
        .map_err(|e| AppError::new("config-invalid", "JSON non valido").detail(e))
}

pub(crate) fn manifest(id: String, name: String, engine: EngineKind, port: u32) -> ModelManifest {
    ModelManifest {
        schema_version: 1,
        id,
        name: name.clone(),
        description: None,
        engine,
        model_files: Vec::new(),
        engine_config_path: None,
        launch: LaunchSpec::default(),
        endpoint: Endpoint {
            host: "127.0.0.1".into(),
            port,
            health_path: "/health".into(),
            served_model: name,
            openai: true,
            anthropic: true,
        },
        settings: ModelSettings::default(),
        capabilities: Capabilities::default(),
        quantization: None,
        tags: Vec::new(),
    }
}

/** Sigla di quantizzazione ricavata dal nome del file, se riconoscibile. */
pub(crate) fn quantization_of(name: &str) -> Option<String> {
    let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
    stem.split(['-', '.'])
        .find(|part| {
            let p = part.to_ascii_uppercase();
            ["NVFP4", "MXFP4", "STQ"].contains(&p.as_str())
                || (p.starts_with("IQ") || p.starts_with('Q'))
                    && p.trim_start_matches(['I', 'Q'])
                        .starts_with(|c: char| c.is_ascii_digit())
        })
        .map(str::to_string)
}

/** Valore dell'argomento che segue uno dei nomi indicati. */
pub(crate) fn arg<'a>(args: &'a [String], names: &[&str]) -> Option<&'a str> {
    args.iter()
        .position(|a| names.contains(&a.as_str()))
        .and_then(|i| args.get(i + 1))
        .map(String::as_str)
}
