//! Lettura, validazione e scrittura atomica dei manifesti.
use crate::types::{AppError, ModelManifest, Result};
use std::io::Write;
use std::path::Path;

/// Legge un testo togliendo il BOM; i file non UTF-8 sono letti byte per byte (Latin-1).
pub fn read_text(path: &Path) -> Result<String> {
    let bytes = std::fs::read(path)
        .map_err(|e| AppError::io(format!("Impossibile leggere {}", path.display()), e))?;
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    Ok(match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    })
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new("config-invalid", message)
}

pub fn parse(text: &str) -> Result<ModelManifest> {
    let manifest: ModelManifest = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| invalid("Manifesto non leggibile").detail(e))?;
    validate(&manifest)?;
    Ok(manifest)
}

pub fn valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (1..=80).contains(&bytes.len())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'))
        && !matches!(bytes[0], b'.' | b'-')
}

fn absolute(path: &str) -> bool {
    let b = path.as_bytes();
    b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/')
}

fn network(path: &str) -> bool {
    path.starts_with(r"\\") || path.starts_with("//")
}

/** Oltre questo numero di voci una cartella non è un pacchetto di modello. */
const MAX_DIR_ENTRIES: usize = 512;

fn too_large(dir: &Path) -> bool {
    let mut pending = vec![dir.to_path_buf()];
    let mut seen = 0;
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            seen += 1;
            if seen > MAX_DIR_ENTRIES {
                return true;
            }
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                pending.push(entry.path());
            }
        }
    }
    false
}

/** Porte scritte negli argomenti o nelle variabili del motore. */
fn launch_ports(m: &ModelManifest) -> Vec<&str> {
    let args = &m.launch.args;
    let mut out: Vec<&str> = args
        .iter()
        .enumerate()
        .filter_map(|(i, a)| match a.strip_prefix("--port=") {
            Some(value) => Some(value),
            None if a == "--port" => args.get(i + 1).map(String::as_str),
            None => None,
        })
        .collect();
    if let Some(host) = m.launch.env.get("OLLAMA_HOST") {
        out.extend(host.rsplit_once(':').map(|(_, port)| port));
    }
    out
}

pub fn validate(m: &ModelManifest) -> Result<()> {
    let mut errors = Vec::new();
    let mut check = |ok: bool, what: String| {
        if !ok {
            errors.push(what);
        }
    };
    check(m.schema_version == 1, "schemaVersion deve essere 1".into());
    check(
        valid_id(&m.id),
        format!(
            "id non valido: \"{}\" (attesi a-z, 0-9, punto e trattino)",
            m.id
        ),
    );
    check(!m.name.is_empty(), "name è vuoto".into());
    let paths = std::iter::once(("launch.exe", &m.launch.exe))
        .chain(m.launch.cwd.iter().map(|p| ("launch.cwd", p)))
        .chain(m.engine_config_path.iter().map(|p| ("engineConfigPath", p)))
        .chain(m.model_files.iter().map(|p| ("modelFiles", p)));
    for (field, path) in paths {
        check(
            !network(path),
            format!("{field} è un percorso di rete, non ammesso: \"{path}\""),
        );
        check(
            absolute(path) || network(path),
            format!("{field} deve essere un percorso assoluto: \"{path}\""),
        );
    }
    for arg in m.launch.args.iter().filter(|a| a.starts_with(r"\\")) {
        check(
            false,
            format!("un argomento è un percorso di rete, non ammesso: \"{arg}\""),
        );
    }
    // .bat e .cmd passerebbero da cmd.exe, che interpreta gli argomenti
    let exe = m
        .launch
        .exe
        .trim_end_matches(['.', ' '])
        .to_ascii_lowercase();
    check(
        exe.ends_with(".exe"),
        format!(
            "launch.exe deve essere un file .exe (mai .bat o .cmd): \"{}\"",
            m.launch.exe
        ),
    );
    for folder in m.model_files.iter().filter(|f| !network(f)) {
        check(
            !too_large(Path::new(folder)),
            format!("modelFiles indica una cartella con troppi file (oltre {MAX_DIR_ENTRIES}): \"{folder}\""),
        );
    }
    let e = &m.endpoint;
    check(
        m.settings.port.is_none_or(|p| p == e.port),
        "settings.port è diversa da endpoint.port".to_string(),
    );
    for port in launch_ports(m) {
        check(
            port.parse() == Ok(e.port),
            format!(
                "la porta negli argomenti ({port}) è diversa da endpoint.port ({})",
                e.port
            ),
        );
    }
    check(
        e.host == "127.0.0.1",
        "endpoint.host deve essere 127.0.0.1".into(),
    );
    check(
        (1..=65535).contains(&e.port),
        format!("endpoint.port fuori intervallo: {}", e.port),
    );
    check(
        e.health_path.starts_with('/'),
        "endpoint.healthPath deve iniziare con /".into(),
    );
    let s = &m.settings;
    let unit = |v: Option<f64>, max: f64| v.is_none_or(|v| (0.0..=max).contains(&v));
    let word = |v: &Option<String>, digits: bool| {
        v.as_deref().is_none_or(|v| {
            (1..=16).contains(&v.len())
                && v.bytes().all(|b| {
                    b.is_ascii_lowercase() || (digits && (b.is_ascii_digit() || b == b'_'))
                })
        })
    };
    check(
        s.context_tokens
            .is_none_or(|v| (512..=2_097_152).contains(&v)),
        "contextTokens fuori intervallo".into(),
    );
    check(word(&s.kv_type, true), "kvType non valido".into());
    check(
        unit(s.temperature, 5.0),
        "temperature fuori intervallo (0-5)".into(),
    );
    check(unit(s.top_p, 1.0), "topP fuori intervallo (0-1)".into());
    check(unit(s.min_p, 1.0), "minP fuori intervallo (0-1)".into());
    check(
        s.top_k.is_none_or(|v| v <= 100_000),
        "topK fuori intervallo".into(),
    );
    check(
        word(&s.reasoning_effort, false),
        "reasoningEffort non valido".into(),
    );
    check(
        s.max_output_tokens
            .is_none_or(|v| (1..=1_048_576).contains(&v)),
        "maxOutputTokens fuori intervallo".into(),
    );
    if errors.is_empty() {
        Ok(())
    } else {
        Err(invalid(errors.join("; ")))
    }
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let fail =
        |e: std::io::Error| AppError::io(format!("Impossibile scrivere {}", path.display()), e);
    let dir = path
        .parent()
        .ok_or_else(|| AppError::new("io", "Percorso senza cartella"))?;
    std::fs::create_dir_all(dir).map_err(fail)?;
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".{}.tmp", std::process::id()));
    let tmp = dir.join(name);
    let result = std::fs::File::create(&tmp)
        .and_then(|mut f| {
            f.write_all(bytes)?;
            f.sync_all()
        })
        .and_then(|()| std::fs::rename(&tmp, path));
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result.map_err(fail)
}

pub fn to_json(manifest: &ModelManifest) -> String {
    let mut text = serde_json::to_string_pretty(manifest).expect("manifesto serializzabile");
    text.push('\n');
    text
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::types::*;

    pub(crate) fn sample() -> ModelManifest {
        ModelManifest {
            schema_version: 1,
            id: "prova".into(),
            name: "Prova".into(),
            description: None,
            engine: EngineKind::Llamacpp,
            model_files: vec![r"C:\modelli è\a b.gguf".into()],
            engine_config_path: None,
            launch: LaunchSpec {
                exe: r"C:\Program Files\m\llama-server.exe".into(),
                args: vec!["--port".into(), "8099".into()],
                cwd: None,
                env: Default::default(),
            },
            endpoint: Endpoint {
                host: "127.0.0.1".into(),
                port: 8099,
                health_path: "/health".into(),
                served_model: "prova".into(),
                openai: true,
                anthropic: true,
            },
            settings: Default::default(),
            capabilities: Default::default(),
            quantization: None,
            tags: vec![],
        }
    }

    fn rejected(change: impl FnOnce(&mut ModelManifest)) {
        let mut m = sample();
        change(&mut m);
        assert_eq!(validate(&m).unwrap_err().code, "config-invalid");
        let schema: serde_json::Value = serde_json::from_str(crate::SCHEMA).unwrap();
        let value = serde_json::to_value(&m).unwrap();
        assert!(
            !jsonschema::is_valid(&schema, &value),
            "lo schema accetta {value}"
        );
    }

    #[test]
    fn manifesto_valido_accettato_anche_dallo_schema() {
        let m = sample();
        validate(&m).unwrap();
        let schema: serde_json::Value = serde_json::from_str(crate::SCHEMA).unwrap();
        assert!(jsonschema::is_valid(
            &schema,
            &serde_json::to_value(&m).unwrap()
        ));
        assert_eq!(parse(&to_json(&m)).unwrap(), m);
    }

    #[test]
    fn id_non_valido() {
        for id in [
            "",
            "Maiuscole",
            "-inizio",
            "con spazio",
            "../su",
            &"a".repeat(81),
        ] {
            rejected(|m| m.id = id.into());
        }
    }

    #[test]
    fn percorsi_relativi_rifiutati() {
        rejected(|m| m.launch.exe = "llama-server.exe".into());
        rejected(|m| m.model_files = vec![r"models\a.gguf".into()]);
        rejected(|m| m.launch.cwd = Some("qui".into()));
        rejected(|m| m.engine_config_path = Some("profilo.json".into()));
    }

    #[test]
    fn porta_host_e_versione() {
        rejected(|m| m.endpoint.port = 0);
        rejected(|m| m.endpoint.port = 70000);
        rejected(|m| m.endpoint.host = "0.0.0.0".into());
        rejected(|m| m.schema_version = 2);
    }

    #[test]
    fn json_rotto_o_con_campi_ignoti() {
        assert_eq!(parse("{").unwrap_err().code, "config-invalid");
        let mut v = serde_json::to_value(sample()).unwrap();
        v["sorpresa"] = 1.into();
        assert_eq!(parse(&v.to_string()).unwrap_err().code, "config-invalid");
    }

    #[test]
    fn legge_bom_accenti_e_spazi() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cartella è lunga").join("m.json");
        write_atomic(&path, format!("\u{feff}{}", to_json(&sample())).as_bytes()).unwrap();
        assert_eq!(parse(&read_text(&path).unwrap()).unwrap(), sample());
        // nessun file temporaneo rimasto
        assert_eq!(
            std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
            1
        );
    }
}
