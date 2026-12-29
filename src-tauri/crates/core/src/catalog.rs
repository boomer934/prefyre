//! Catalogo dei manifesti in `%USERPROFILE%\.prefyre` e problemi rilevati.
use crate::brand::{self, CLI, NAME};
use crate::importers::{self, Roots};
use crate::manifest::{self, read_text, to_json, valid_id, validate, write_atomic};
use crate::store::{self, now};
use crate::types::*;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Dirs {
    pub home: PathBuf,
    pub data: PathBuf,
}

impl Dirs {
    /** `brand::ENV_USER_HOME` e `brand::ENV_HOME` servono alle prove. */
    pub fn from_env() -> Dirs {
        let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
        let home = var(brand::ENV_USER_HOME)
            .or_else(|| var("USERPROFILE"))
            .unwrap_or_else(|| PathBuf::from("."));
        let data = var(brand::ENV_HOME).unwrap_or_else(|| home.join(brand::DATA_DIR));
        Dirs { home, data }
    }
    pub fn models(&self) -> PathBuf {
        self.data.join("models")
    }
}

/// Stato della macchina usato per segnalare i problemi.
#[derive(Debug, Default, Clone)]
pub struct Probe {
    pub busy_ports: Vec<u16>,
    pub vram_bytes: Option<u64>,
    pub ram_bytes: Option<u64>,
    /** memoria libera adesso, per l'avviso prima dell'avvio */
    pub free: crate::memory::Free,
    /** modello già in uso: la sua memoria è già occupata, non si avvisa */
    pub running: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Saved {
    Created,
    Updated,
    Unchanged,
}

#[derive(Debug, Default, serde::Serialize)]
pub struct SyncSummary {
    pub added: Vec<String>,
    pub updated: Vec<String>,
    pub errors: Vec<String>,
}

pub struct Catalog {
    pub dirs: Dirs,
}

fn not_found(id: &str) -> AppError {
    AppError::new("not-found", format!("Modello \"{id}\" non trovato"))
}

fn fingerprint(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/** Byte di un file o di una cartella (i pacchetti Strata sono cartelle). */
fn size_of(path: &Path) -> Option<u64> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_dir() {
        return Some(meta.len());
    }
    let entries = std::fs::read_dir(path).ok()?;
    Some(entries.flatten().filter_map(|e| size_of(&e.path())).sum())
}

fn split_part(name: &str) -> Option<u32> {
    let stem = name.strip_suffix(".gguf")?;
    let (head, _) = stem.rsplit_once("-of-")?;
    head.rsplit_once('-')?.1.parse().ok()
}

impl Catalog {
    pub fn new(dirs: Dirs) -> Catalog {
        Catalog { dirs }
    }

    fn path(&self, id: &str) -> Result<PathBuf> {
        // l'id diventa un nome di file: mai accettare percorsi
        if !valid_id(id) {
            return Err(AppError::new(
                "config-invalid",
                format!("id non valido: \"{id}\""),
            ));
        }
        Ok(self.dirs.models().join(format!("{id}.json")))
    }

    fn backup_path(&self, id: &str) -> PathBuf {
        self.dirs.data.join("backups").join(format!("{id}.json"))
    }

    /** Leggere, cambiare e riscrivere un manifesto avviene un processo alla volta. */
    fn lock(&self) -> Result<std::fs::File> {
        store::lock(&self.dirs.data.join("catalog.lock"))
    }

    /** Il contesto che il modello di Ollama si fissa da solo: non è modificabile. */
    fn pinned_context(&self, m: &ModelManifest) -> Option<u32> {
        (m.engine == EngineKind::Ollama).then(|| {
            let models = m.launch.env.get("OLLAMA_MODELS").map(String::as_str);
            importers::ollama::num_ctx(&self.dirs.home, models, &m.endpoint.served_model)
        })?
    }

    /** Mostra il `num_ctx` in uso e toglie la variabile che Ollama ignorerebbe. */
    fn pin(&self, m: &mut ModelManifest) {
        if let Some(n) = self.pinned_context(m) {
            m.settings.context_tokens = Some(n);
            m.launch.env.remove("OLLAMA_CONTEXT_LENGTH");
        }
    }

    /** Rifiuta un contesto diverso da quello che il modello si fissa da solo. */
    fn check_context(&self, m: &ModelManifest) -> Result<()> {
        let Some(n) = self.pinned_context(m) else {
            return Ok(());
        };
        if m.settings.context_tokens.is_some_and(|c| c != n)
            || m.launch.env.contains_key("OLLAMA_CONTEXT_LENGTH")
        {
            return Err(pinned_error(n));
        }
        Ok(())
    }

    fn read(&self, path: &Path) -> Result<ModelManifest> {
        let mut manifest = manifest::parse(&read_text(path)?)?;
        if path
            .file_stem()
            .is_some_and(|s| s.to_string_lossy() == manifest.id)
        {
            self.pin(&mut manifest);
            Ok(manifest)
        } else {
            Err(AppError::new(
                "config-invalid",
                format!("L'id \"{}\" non corrisponde al nome del file", manifest.id),
            ))
        }
    }

    pub fn get(&self, id: &str) -> Result<ModelManifest> {
        let path = self.path(id)?;
        if !path.is_file() {
            return Err(not_found(id));
        }
        self.read(&path)
    }

    pub fn ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = std::fs::read_dir(self.dirs.models())
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
            .filter_map(|p| Some(p.file_stem()?.to_string_lossy().into_owned()))
            .collect();
        ids.sort();
        ids
    }

    pub fn entries(&self, probe: &Probe) -> Vec<ModelEntry> {
        let state = store::load(&self.dirs.data);
        let mut entries: Vec<ModelEntry> = self
            .ids()
            .into_iter()
            .map(|id| {
                let path = self.dirs.models().join(format!("{id}.json"));
                let history = state.models.get(&id).cloned().unwrap_or_default();
                let (manifest, issues, size_bytes) = match self.read(&path) {
                    Ok(m) => {
                        let size = m
                            .model_files
                            .iter()
                            .map(|f| size_of(Path::new(f)))
                            .sum::<Option<u64>>()
                            .filter(|_| !m.model_files.is_empty());
                        let issues = issues(&m, probe, size, &history);
                        (m, issues, size)
                    }
                    Err(e) => (
                        broken(&id),
                        vec![Issue::blocking(
                            IssueCode::ConfigInvalid,
                            e.to_string(),
                            &format!("Correggi o elimina {}", path.display()),
                        )],
                        None,
                    ),
                };
                let mut editable_settings = crate::settings::editable(&manifest);
                if self.pinned_context(&manifest).is_some() {
                    editable_settings.retain(|f| f != "contextTokens");
                }
                let mut manifest = manifest;
                // la porta mostrata è quella vera, anche se il file non la ripete
                if editable_settings.iter().any(|f| f == "port") {
                    manifest.settings.port = Some(manifest.endpoint.port);
                }
                ModelEntry {
                    startable: issues.iter().all(|i| i.severity != Severity::Blocking),
                    favorite: state.favorites.contains(&id),
                    editable_settings,
                    manifest,
                    issues,
                    size_bytes,
                    last_used_at: history.last_used_at,
                    last_tested_at: history.last_tested_at,
                    // un record misurato con un altro testo non si mostra e non ordina
                    best_decode_tps: history
                        .best_decode_tps
                        .filter(|_| history.best_prompt == crate::bench::PROMPT),
                }
            })
            .collect();
        readable_names(&mut entries);
        entries
    }

    pub fn entry(&self, id: &str, probe: &Probe) -> Result<ModelEntry> {
        self.path(id)?;
        self.entries(probe)
            .into_iter()
            .find(|e| e.manifest.id == id)
            .ok_or_else(|| not_found(id))
    }

    fn write(&self, manifest: &ModelManifest) -> Result<Saved> {
        validate(manifest)?;
        let path = self.path(&manifest.id)?;
        let text = to_json(manifest);
        let saved = match read_text(&path) {
            Ok(old) if old == text => return Ok(Saved::Unchanged),
            Ok(_) => Saved::Updated,
            Err(_) => Saved::Created,
        };
        write_atomic(&path, text.as_bytes())?;
        Ok(saved)
    }

    /** Salva un modello nuovo: un profilo con lo stesso id non si sostituisce mai. */
    pub fn add(&self, manifest: &ModelManifest) -> Result<Saved> {
        let _lock = self.lock()?;
        if self.path(&manifest.id)?.exists() {
            return Err(AppError::new(
                "config-invalid",
                format!(
                    "Esiste già un modello con id \"{}\": non è stato sostituito. Scansiona di nuovo le cartelle per avere un id libero",
                    manifest.id
                ),
            ));
        }
        self.check_context(manifest)?;
        self.store(manifest)
    }

    pub fn save(&self, manifest: &ModelManifest) -> Result<Saved> {
        let _lock = self.lock()?;
        self.check_context(manifest)?;
        self.store(manifest)
    }

    /** Scrive il manifesto e lo toglie dai rimossi; chi chiama ha già il blocco. */
    fn store(&self, manifest: &ModelManifest) -> Result<Saved> {
        let saved = self.write(manifest)?;
        store::update(&self.dirs.data, |s| {
            s.removed.remove(&manifest.id);
        })?;
        Ok(saved)
    }

    /** Toglie solo il manifesto: i pesi non si toccano. */
    pub fn remove(&self, id: &str) -> Result<()> {
        let _lock = self.lock()?;
        let path = self.path(id)?;
        if !path.is_file() {
            return Err(not_found(id));
        }
        std::fs::remove_file(&path).map_err(|e| AppError::io("Manifesto non rimosso", e))?;
        let _ = std::fs::remove_file(self.backup_path(id));
        store::update(&self.dirs.data, |s| {
            s.removed.insert(id.into());
            s.imported.remove(id);
            s.favorites.remove(id);
        })
    }

    pub fn set_favorite(&self, id: &str, favorite: bool) -> Result<()> {
        self.get(id)?;
        store::update(&self.dirs.data, |s| {
            if favorite {
                s.favorites.insert(id.into());
            } else {
                s.favorites.remove(id);
            }
        })
    }

    /** `error` None = avvio riuscito: conta anche come prova. */
    pub fn record_start(&self, id: &str, error: Option<&str>) -> Result<()> {
        store::update(&self.dirs.data, |s| {
            let model = s.models.entry(id.into()).or_default();
            model.last_used_at = Some(now());
            model.last_start_error = error.map(str::to_string);
            if error.is_none() {
                model.last_tested_at = model.last_used_at.clone();
            }
        })
    }

    pub fn update_settings(&self, id: &str, settings: &ModelSettings) -> Result<ModelManifest> {
        let _lock = self.lock()?;
        let current = self.get(id)?;
        if let Some(n) = self.pinned_context(&current) {
            if settings.context_tokens != Some(n) {
                return Err(pinned_error(n));
            }
        }
        let new = crate::settings::apply(&current, settings)?;
        let backup = self.backup_path(id);
        if new != current && !backup.exists() {
            write_atomic(&backup, to_json(&current).as_bytes())?;
        }
        self.write(&new)?;
        Ok(new)
    }

    /** Riporta solo le impostazioni e i loro argomenti: il resto resta com'è ora. */
    pub fn restore_settings(&self, id: &str) -> Result<ModelManifest> {
        let _lock = self.lock()?;
        let current = self.get(id)?;
        let backup = self.backup_path(id);
        if !backup.is_file() {
            return Err(AppError::new("not-found", "Nessuna copia da ripristinare"));
        }
        let old = manifest::parse(&read_text(&backup)?)?;
        let mut restored = crate::settings::restore(&current, &old)?;
        // la copia può avere un contesto che il modello oggi si fissa da solo
        self.pin(&mut restored);
        self.write(&restored)?;
        std::fs::remove_file(&backup).map_err(|e| AppError::io("Copia non rimossa", e))?;
        Ok(restored)
    }

    /** Importa i profili esistenti senza sovrascrivere ciò che l'utente ha cambiato. */
    pub fn sync(&self) -> Result<SyncSummary> {
        let report = importers::scan(&Roots::from_home(&self.dirs.home));
        let mut summary = SyncSummary {
            errors: report.errors,
            ..Default::default()
        };
        let _lock = self.lock()?;
        let state = store::load(&self.dirs.data);
        let mut written = Vec::new();
        for m in report.manifests {
            if state.removed.contains(&m.id) {
                continue;
            }
            let text = to_json(&m);
            let current = read_text(&self.path(&m.id)?).ok();
            let untouched = current
                .as_ref()
                .is_some_and(|c| state.imported.get(&m.id) == Some(&fingerprint(c)));
            if current.is_some() && (!untouched || current.as_deref() == Some(&text)) {
                continue;
            }
            match self.write(&m) {
                Ok(saved) => {
                    let list = if saved == Saved::Created {
                        &mut summary.added
                    } else {
                        &mut summary.updated
                    };
                    list.push(m.id.clone());
                    written.push((m.id, fingerprint(&text)));
                }
                Err(e) => summary.errors.push(format!("{}: {e}", m.id)),
            }
        }
        // anche i manifesti cambiati a mano: un contesto che Ollama ignora non resta
        for id in self.ids() {
            let Ok(text) = self.path(&id).and_then(|p| read_text(&p)) else {
                continue;
            };
            let Ok(saved) = manifest::parse(&text) else {
                continue;
            };
            let mut fixed = saved.clone();
            self.pin(&mut fixed);
            if fixed == saved || fixed.id != id {
                continue;
            }
            match self.write(&fixed) {
                Ok(_) => {
                    // chi era ancora come importato lo resta
                    if state.imported.get(&id) == Some(&fingerprint(&text)) {
                        written.push((id.clone(), fingerprint(&to_json(&fixed))));
                    }
                    if !summary.updated.contains(&id) {
                        summary.updated.push(id);
                    }
                }
                Err(e) => summary.errors.push(format!("{id}: {e}")),
            }
        }
        if !written.is_empty() {
            store::update(&self.dirs.data, |s| s.imported.extend(written))?;
        }
        Ok(summary)
    }

    pub fn discover(
        &self,
        extra_folders: &[PathBuf],
        vram_total: Option<u64>,
    ) -> Vec<DiscoveredModel> {
        crate::discovery::discover(self, extra_folders, vram_total)
    }
}

/**
 * A chi ha come nome un identificativo grezzo dà quello scritto nel GGUF, solo
 * per l'elenco: file e id non cambiano. Se più profili avrebbero lo stesso nome
 * si aggiunge l'id, per distinguerli.
 */
fn readable_names(entries: &mut [ModelEntry]) {
    let found: Vec<Option<String>> = entries
        .iter()
        .map(|e| {
            let m = &e.manifest;
            let raw = m.name == m.id || m.name == m.endpoint.served_model;
            raw.then(|| crate::memory::gguf_name(Path::new(m.model_files.first()?)))
                .flatten()
        })
        .collect();
    let names: Vec<String> = entries
        .iter()
        .zip(&found)
        .map(|(e, name)| name.clone().unwrap_or_else(|| e.manifest.name.clone()))
        .collect();
    for (entry, name) in entries.iter_mut().zip(found) {
        let Some(name) = name else { continue };
        entry.manifest.name = if names.iter().filter(|n| **n == name).count() > 1 {
            format!("{name} ({})", entry.manifest.id)
        } else {
            name
        };
    }
}

fn pinned_error(n: u32) -> AppError {
    AppError::new(
        "unsupported",
        format!(
            "Il modello fissa il contesto a {n} con PARAMETER num_ctx e Ollama ignora un valore \
             diverso: per cambiarlo va modificato il modello in Ollama"
        ),
    )
}

fn broken(id: &str) -> ModelManifest {
    let mut m = importers::manifest(id.into(), id.into(), EngineKind::Custom, 0);
    m.launch.exe = String::new();
    m
}

fn issues(
    m: &ModelManifest,
    probe: &Probe,
    size: Option<u64>,
    history: &store::ModelState,
) -> Vec<Issue> {
    use IssueCode::*;
    let mut out = Vec::new();
    let exists = |p: &str| Path::new(p).exists();

    let missing: Vec<&String> = m.model_files.iter().filter(|f| !exists(f)).collect();
    if let Some(first) = missing.first() {
        let part_of_present = split_part(first).is_some()
            && m.model_files
                .iter()
                .any(|f| split_part(f).is_some() && exists(f));
        out.push(if part_of_present {
            Issue::blocking(
                ModelPartMissing,
                format!("Manca una parte del modello diviso: {first}"),
                "Scarica la parte mancante nella stessa cartella della prima",
            )
        } else {
            Issue::blocking(
                ModelFileMissing,
                format!("File del modello non trovato: {first}"),
                &format!("Scarica di nuovo il file o togli il modello da {NAME}"),
            )
        });
    }

    let mut engine: Vec<&str> = vec![&m.launch.exe];
    let args = &m.launch.args;
    for (i, a) in args.iter().enumerate() {
        let lower = a.to_ascii_lowercase();
        let script = lower.ends_with(".py") || lower.ends_with(".exe");
        if (script && Path::new(a).is_absolute()) || (i > 0 && args[i - 1] == "--python") {
            engine.push(a);
        }
    }
    if let Some(venv) = m.launch.env.get("VIRTUAL_ENV") {
        engine.push(venv);
        if let Some(path) = m.launch.env.get("PATH") {
            engine.extend(
                path.split(';')
                    .filter(|p| !p.is_empty() && !p.contains('%')),
            );
        }
    }
    engine.extend(m.launch.cwd.as_deref());
    if let Some(gone) = engine.iter().find(|p| !exists(p)) {
        out.push(Issue::blocking(
            EngineMissing,
            format!("Il motore non è installato dove previsto: manca {gone}"),
            "Reinstalla il motore o correggi il percorso nel manifesto",
        ));
    }
    if let Some(config) = m.engine_config_path.as_deref().filter(|c| !exists(c)) {
        out.push(Issue::blocking(
            ConfigInvalid,
            format!("Manca il profilo del motore: {config}"),
            &format!("Ripristina il file o rimuovi il modello da {NAME}"),
        ));
    }

    let port = m.endpoint.port as u16;
    // Ollama si sposta da solo su una porta libera
    if m.engine != EngineKind::Ollama && probe.busy_ports.contains(&port) {
        out.push(Issue::blocking(
            PortConflict,
            format!("La porta {port} è occupata da un programma non avviato da {NAME}"),
            &format!("Chiudi quel programma, poi riprova: {NAME} non lo chiude da sola"),
        ));
    }
    if probe.running.as_deref() != Some(m.id.as_str()) {
        if let Some(message) = crate::memory::warning(m, size, probe.free) {
            out.push(Issue::warning(
                MemoryRisk,
                message,
                "Chiudi qualche programma, riduci il contesto o scegli un modello più piccolo",
            ));
        }
    }
    if let Some(error) = &history.last_start_error {
        out.push(Issue::warning(
            LastStartFailed,
            format!("L'ultimo avvio è fallito: {error}"),
            "Apri il registro del motore e riprova",
        ));
    }
    if history.last_tested_at.is_none() {
        out.push(Issue::warning(
            NeverTested,
            format!("{NAME} non ha ancora avviato questo modello"),
            &format!("Avvialo una volta o usa: {CLI} test"),
        ));
    }
    out
}
