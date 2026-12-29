//! Pesi presenti nelle cartelle note ma senza manifesto.
use crate::catalog::Catalog;
use crate::importers::{self, id_from, path_string, quantization_of};
use crate::memory::{gguf_info, suggested_context};
use crate::types::*;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub fn discover(
    catalog: &Catalog,
    extra_folders: &[PathBuf],
    vram_total: Option<u64>,
) -> Vec<DiscoveredModel> {
    let home = &catalog.dirs.home;
    let mut folders: Vec<PathBuf> = [r"llm\models", r"basalt\models", r".fermion\models"]
        .iter()
        .map(|f| home.join(f))
        .collect();
    // ogni cartella di `llm\` può avere i suoi pesi in `models`
    let nested = importers::subdirs(&home.join("llm"));
    folders.splice(1..1, nested.iter().map(|d| d.join("models")));
    folders.extend_from_slice(extra_folders);
    // la stessa cartella scritta in due modi si legge una volta sola
    let mut viste = HashSet::new();
    folders.retain(|f| {
        let chiave: PathBuf = f.components().collect();
        viste.insert(chiave.to_string_lossy().to_lowercase())
    });

    let known: HashSet<String> = catalog
        .ids()
        .iter()
        .filter_map(|id| catalog.get(id).ok())
        .flat_map(|m| m.model_files)
        .map(|f| f.to_lowercase())
        .collect();

    let mut engines = Engines::new(catalog);
    // id già presi, dai profili o da una proposta precedente di questo giro
    let mut taken: HashSet<String> = catalog.ids().iter().map(|i| i.to_lowercase()).collect();
    let mut out = Vec::new();
    for folder in folders {
        for file in importers::files(&folder) {
            let path = path_string(&file);
            let name = importers::file_name(&file);
            let lower = name.to_lowercase();
            let engine = if lower.ends_with(".gguf") {
                EngineKind::Llamacpp
            } else if lower.ends_with(".basalt") {
                EngineKind::Basalt
            } else if lower.ends_with(".weights") {
                EngineKind::Fermion
            } else {
                continue;
            };
            // proiettori, VAE, bozze e i soli vocabolari di llama.cpp non si avviano da soli
            let auxiliary = ["mmproj", "vae", "dflash", "draft", "mtp-", "ggml-vocab-"]
                .iter()
                .any(|k| lower.contains(k));
            let later_part = lower.contains("-of-") && !lower.contains("-00001-of-");
            if auxiliary || later_part || known.contains(&path.to_lowercase()) {
                continue;
            }
            let size_bytes = std::fs::metadata(&file).map_or(0, |m| m.len());
            let (suggested_manifest, unavailable_reason) =
                match engines.suggest(&path, engine, vram_total) {
                    Ok(mut manifest) => {
                        manifest.id = free_id(&manifest.id, &mut taken);
                        (Some(manifest), None)
                    }
                    Err(reason) => (None, Some(reason)),
                };
            out.push(DiscoveredModel {
                suggested_manifest,
                unavailable_reason,
                path,
                engine_guess: engine,
                size_bytes,
            });
        }
    }
    out
}

/** L'id proposto se è libero, altrimenti con `-2`, `-3`… */
fn free_id(wanted: &str, taken: &mut HashSet<String>) -> String {
    let mut id = wanted.to_string();
    let mut n = 1;
    while !taken.insert(id.clone()) {
        n += 1;
        let suffix = format!("-{n}");
        // l'id è ASCII e al massimo di 80 caratteri
        let base = &wanted[..wanted.len().min(80 - suffix.len())];
        id = format!("{}{suffix}", base.trim_end_matches(['-', '.']));
    }
    id
}

/** I `llama-server` installati, nell'ordine in cui si preferiscono. */
struct Engines {
    servers: Vec<PathBuf>,
    /** contenuto delle librerie di ciascuno, letto una volta sola */
    code: Vec<Option<Vec<u8>>>,
}

impl Engines {
    fn new(catalog: &Catalog) -> Engines {
        let mut servers = vec![catalog.dirs.home.join(r"llm\bin\llama-server.exe")];
        for id in catalog.ids() {
            let Ok(m) = catalog.get(&id) else { continue };
            let exe = PathBuf::from(&m.launch.exe);
            if m.engine == EngineKind::Llamacpp && !servers.contains(&exe) {
                servers.push(exe);
            }
        }
        servers.retain(|s| s.is_file());
        let code = servers.iter().map(|_| None).collect();
        Engines { servers, code }
    }

    /**
     * llama.cpp porta scritti i nomi delle architetture che sa caricare: si
     * cercano in `llama*.dll` e nell'eseguibile, senza avviarlo.
     */
    fn server_for(&mut self, architecture: &str) -> Option<&Path> {
        let wanted: Vec<u8> = [&[0], architecture.as_bytes(), &[0]].concat();
        for (server, code) in self.servers.iter().zip(&mut self.code) {
            let code = code.get_or_insert_with(|| {
                let libraries = server
                    .parent()
                    .map(importers::files)
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|f| {
                        let name = importers::file_name(f).to_ascii_lowercase();
                        name.starts_with("llama") && name.ends_with(".dll")
                    });
                std::iter::once(server.clone())
                    .chain(libraries)
                    .filter_map(|f| std::fs::read(f).ok())
                    .flatten()
                    .collect()
            });
            if code.windows(wanted.len()).any(|w| w == wanted) {
                return Some(server);
            }
        }
        None
    }

    /** Il manifesto proposto, o perché non se ne può proporre uno. */
    fn suggest(
        &mut self,
        path: &str,
        engine: EngineKind,
        vram_total: Option<u64>,
    ) -> std::result::Result<ModelManifest, String> {
        if engine != EngineKind::Llamacpp {
            return Err(
                "Questo formato richiede il profilo del suo motore, non solo il file".into(),
            );
        }
        let info = gguf_info(Path::new(path)).ok_or("Il file non è un GGUF leggibile")?;
        if self.servers.is_empty() {
            return Err("llama.cpp non è installato: manca llama-server.exe".into());
        }
        let server = path_string(self.server_for(&info.architecture).ok_or_else(|| {
            format!(
                "Nessun llama-server installato conosce l'architettura \"{}\"",
                info.architecture
            )
        })?);
        let name = importers::file_name(Path::new(path));
        let stem = name.trim_end_matches(".gguf");
        let mut args = [
            "-m",
            path,
            "--alias",
            stem,
            "--host",
            "127.0.0.1",
            "--port",
            "8090",
            "-fa",
            "on",
            "--jinja",
        ]
        .map(str::to_string)
        .to_vec();
        let parts = importers::llamacpp::gguf_parts(path);
        let size = parts
            .iter()
            .map(|p| std::fs::metadata(p).ok().map(|m| m.len()))
            .sum::<Option<u64>>();
        let max = info.context_length;
        if let Some(context) = suggested_context(Path::new(path), size, max, vram_total) {
            args.extend(["-c".to_string(), context.to_string()]);
        }
        let mut m =
            importers::llamacpp::from_args(id_from(stem), server, args).map_err(|e| e.message)?;
        m.quantization = quantization_of(&name);
        if let Some(readable) = crate::memory::gguf_name(Path::new(path)) {
            m.name = readable;
        }
        let mut description = format!("Architettura {}", info.architecture);
        if let Some(max) = max {
            description.push_str(&format!(" · contesto massimo del modello: {max}"));
        }
        m.description = Some(description);
        Ok(m)
    }
}
