//! Modelli installati in Ollama, letti dai manifesti su disco (senza avviare Ollama).
use super::*;

pub fn scan(roots: &Roots, report: &mut ScanReport) {
    let models = roots.home.join(r".ollama\models");
    for store in ["manifests", "manifests-v2"] {
        for host in subdirs(&models.join(store)) {
            for namespace in subdirs(&host) {
                for model in subdirs(&namespace) {
                    for tag in files(&model) {
                        // lo stesso modello nelle due cartelle ha lo stesso id: ne resta uno
                        report.add(
                            &tag,
                            from_manifest(roots, &models, &namespace, &model, &tag),
                        );
                    }
                }
            }
        }
    }
}

fn from_manifest(
    roots: &Roots,
    models: &Path,
    namespace: &Path,
    model: &Path,
    tag: &Path,
) -> Result<ModelManifest> {
    let namespace = file_name(namespace);
    let name = format!("{}:{}", file_name(model), file_name(tag));
    let name = if namespace == "library" {
        name
    } else {
        format!("{namespace}/{name}")
    };
    let json = read_json(tag)?;
    let blob = |digest: &str| models.join("blobs").join(digest.replace(':', "-"));
    let layers = |kind: &str| -> Vec<PathBuf> {
        json["layers"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|l| l["mediaType"].as_str().is_some_and(|t| t.ends_with(kind)))
            .filter_map(|l| l["digest"].as_str())
            .map(blob)
            .collect()
    };
    let mut m = manifest(
        id_from(&format!("ollama-{name}")),
        name,
        EngineKind::Ollama,
        11434,
    );
    m.endpoint.health_path = "/api/version".into();
    m.launch.exe = path_string(&roots.local_appdata().join(r"Programs\Ollama\ollama.exe"));
    m.launch.args = vec!["serve".into()];
    m.launch
        .env
        .insert("OLLAMA_HOST".into(), "127.0.0.1:11434".into());
    // i pesi per primi: da lì si leggono nome e forma, non dal proiettore visivo
    let weights = layers(".model");
    let max_context = weights
        .first()
        .and_then(|w| crate::memory::gguf_info(w))
        .and_then(|i| i.context_length);
    m.model_files = weights
        .iter()
        .chain(&layers(".projector"))
        .map(|p| path_string(p))
        .collect();
    // quantizzazione e parametri sono nei piccoli file JSON accanto ai pesi
    let json_blob = |digest: Option<&str>| digest.and_then(|d| read_json(&blob(d)).ok());
    m.quantization = json_blob(json["config"]["digest"].as_str())
        .and_then(|c| c["file_type"].as_str().map(str::to_string))
        .filter(|q| !q.is_empty() && q != "unknown");
    // il contesto è solo quello impostato: il massimo del modello non è quello in uso
    m.settings.context_tokens = tag_num_ctx(models, &json);
    m.description = max_context.map(|max| format!("Contesto massimo del modello: {max}"));
    m.capabilities.tools = true;
    Ok(m)
}

/** `num_ctx` scritto nel livello dei parametri di un manifesto di Ollama. */
fn tag_num_ctx(models: &Path, json: &serde_json::Value) -> Option<u32> {
    let params = json["layers"].as_array()?.iter().find(|l| {
        l["mediaType"]
            .as_str()
            .is_some_and(|t| t.ends_with(".params"))
    })?["digest"]
        .as_str()?;
    let params = read_json(&models.join("blobs").join(params.replace(':', "-"))).ok()?;
    u32::try_from(params["num_ctx"].as_u64()?)
        .ok()
        .filter(|n| *n > 0)
}

/**
 * Il contesto che il modello installato si fissa da solo (`PARAMETER num_ctx`):
 * Ollama lo usa al posto di `OLLAMA_CONTEXT_LENGTH`. `None` se non ne ha.
 */
pub fn num_ctx(home: &Path, models: Option<&str>, served_model: &str) -> Option<u32> {
    // la cartella che questo avvio dice a Ollama di usare, altrimenti quella di sempre
    let models = models
        .filter(|m| !m.is_empty())
        .map_or_else(|| home.join(r".ollama\models"), PathBuf::from);
    let (path, tag) = match served_model.rsplit_once(':') {
        Some(parts) => parts,
        None => (served_model, "latest"),
    };
    let (namespace, model) = path.rsplit_once('/').unwrap_or(("library", path));
    // lo stesso ordine dell'importazione: vale il primo che c'è
    let file = ["manifests", "manifests-v2"]
        .iter()
        .flat_map(|store| subdirs(&models.join(store)))
        .map(|host| host.join(namespace).join(model).join(tag))
        .find(|p| p.is_file())?;
    tag_num_ctx(&models, &read_json(&file).ok()?)
}
