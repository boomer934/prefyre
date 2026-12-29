//! Traduce le impostazioni del modello in argomenti o variabili del motore.
//! I profili originali non si toccano: gli argomenti di Prefyre hanno la precedenza.
use crate::brand::NAME;
use crate::types::*;

enum Target {
    Flags(&'static [&'static str]),
    Env(&'static str),
}

fn target(engine: EngineKind, field: &str) -> Option<Target> {
    use EngineKind::*;
    use Target::*;
    Some(match (engine, field) {
        (Llamacpp, "contextTokens") => Flags(&["-c"]),
        (Llamacpp, "kvType") => Flags(&["-ctk", "-ctv"]),
        (Llamacpp, "temperature") => Flags(&["--temp"]),
        (Llamacpp | Basalt | Fermion, "topP") => Flags(&["--top-p"]),
        (Llamacpp | Basalt, "topK") => Flags(&["--top-k"]),
        (Llamacpp | Basalt, "minP") => Flags(&["--min-p"]),
        (Llamacpp, "maxOutputTokens") => Flags(&["-n"]),
        (Basalt, "contextTokens") => Flags(&["--max-context"]),
        (Basalt | Fermion, "kvType") => Flags(&["--kv"]),
        (Basalt | Fermion, "temperature") => Flags(&["--temperature"]),
        (Basalt, "reasoningEffort") => Flags(&["--reasoning-effort"]),
        (Fermion, "contextTokens") => Flags(&["--ctx"]),
        (Fermion, "reasoningEffort") => Flags(&["--effort"]),
        (Fermion, "maxOutputTokens") => Flags(&["--max-new"]),
        (Ollama, "contextTokens") => Env("OLLAMA_CONTEXT_LENGTH"),
        (Ollama, "kvType") => Env("OLLAMA_KV_CACHE_TYPE"),
        _ => return None,
    })
}

fn fields(s: &ModelSettings) -> [(&'static str, Option<String>); 8] {
    let n = |v: Option<u32>| v.map(|v| v.to_string());
    let f = |v: Option<f64>| v.map(|v| v.to_string());
    [
        ("contextTokens", n(s.context_tokens)),
        ("kvType", s.kv_type.clone()),
        ("temperature", f(s.temperature)),
        ("topP", f(s.top_p)),
        ("topK", n(s.top_k)),
        ("minP", f(s.min_p)),
        ("reasoningEffort", s.reasoning_effort.clone()),
        ("maxOutputTokens", n(s.max_output_tokens)),
    ]
}

fn set_flag(args: &mut Vec<String>, flag: &str, value: Option<&str>) {
    let at = args.iter().position(|a| a == flag);
    match (at, value) {
        (Some(i), Some(v)) if i + 1 < args.len() => args[i + 1] = v.into(),
        (Some(i), None) => {
            args.drain(i..(i + 2).min(args.len()));
        }
        (_, Some(v)) => args.extend([flag.to_string(), v.to_string()]),
        (None, None) => {}
    }
}

fn has_port(m: &ModelManifest) -> bool {
    m.launch.env.contains_key("OLLAMA_HOST")
        || m.launch
            .args
            .iter()
            .any(|a| a == "--port" || a.starts_with("--port="))
}

/** Campi che l'interfaccia può modificare per questo modello. */
pub fn editable(m: &ModelManifest) -> Vec<String> {
    let mut out: Vec<String> = fields(&m.settings)
        .iter()
        .filter(|(field, _)| target(m.engine, field).is_some())
        .map(|(field, _)| field.to_string())
        .collect();
    if has_port(m) {
        out.push("port".into());
    }
    out
}

/** Cambia insieme endpoint e argomento o variabile di avvio. */
fn set_port(m: &mut ModelManifest, port: u32) {
    m.endpoint.port = port;
    for i in 0..m.launch.args.len() {
        if m.launch.args[i].starts_with("--port=") {
            m.launch.args[i] = format!("--port={port}");
        } else if m.launch.args[i] == "--port" && i + 1 < m.launch.args.len() {
            m.launch.args[i + 1] = port.to_string();
        }
    }
    if let Some(value) = m.launch.env.get_mut("OLLAMA_HOST") {
        *value = with_port(value, port);
    }
}

/**
 * Un manifesto compilato nell'app a partire da quello suggerito: porta e
 * contesto scelti nel modulo arrivano anche agli argomenti di llama.cpp.
 */
pub fn align_launch(m: &mut ModelManifest) {
    if m.engine != EngineKind::Llamacpp {
        return;
    }
    let port = m.endpoint.port;
    set_port(m, port);
    let context = m.settings.context_tokens.map(|c| c.to_string());
    // contesto svuotato nel modulo: decide il motore, niente opzione
    if context.is_none() {
        set_flag(&mut m.launch.args, "--ctx-size", None);
    }
    set_flag(&mut m.launch.args, "-c", context.as_deref());
}

/** `[schema://]host[:porta][/percorso]` con la porta indicata, aggiunta se manca. */
fn with_port(value: &str, port: u32) -> String {
    let (scheme, rest) = value
        .find("://")
        .map_or(("", value), |i| value.split_at(i + 3));
    let (authority, path) = rest.find('/').map_or((rest, ""), |i| rest.split_at(i));
    let host = match authority.rsplit_once(':') {
        // un IPv6 senza parentesi è tutto host
        Some((host, old))
            if old.bytes().all(|b| b.is_ascii_digit())
                && (host.ends_with(']') || !host.contains(':')) =>
        {
            host.to_string()
        }
        _ if authority.contains(':') && !authority.starts_with('[') => format!("[{authority}]"),
        _ => authority.to_string(),
    };
    format!("{scheme}{host}:{port}{path}")
}

/// Riporta i campi diversi da `old`, copiando da lì il relativo argomento o variabile.
pub fn restore(current: &ModelManifest, old: &ModelManifest) -> Result<ModelManifest> {
    let mut out = current.clone();
    for ((field, now), (_, before)) in fields(&current.settings)
        .into_iter()
        .zip(fields(&old.settings))
    {
        if now == before {
            continue;
        }
        match target(current.engine, field) {
            Some(Target::Flags(flags)) => {
                for flag in flags {
                    let value = old.launch.args.iter().position(|a| a == flag);
                    let value = value.and_then(|i| old.launch.args.get(i + 1));
                    set_flag(&mut out.launch.args, flag, value.map(String::as_str));
                }
            }
            Some(Target::Env(name)) => match old.launch.env.get(name) {
                Some(v) => {
                    out.launch.env.insert(name.into(), v.clone());
                }
                None => {
                    out.launch.env.remove(name);
                }
            },
            // campo che questo motore non lascia impostare: non l'abbiamo mai cambiato
            None => continue,
        }
    }
    if current.settings.port != old.settings.port && current.settings.port.is_some() {
        // la porta si riporta solo se l'aveva cambiata un'impostazione
        if current.settings.port == Some(current.endpoint.port) {
            set_port(&mut out, old.endpoint.port);
        }
    }
    out.settings = old.settings.clone();
    if out.settings.port.is_some_and(|p| p != out.endpoint.port) {
        out.settings.port = None;
    }
    crate::manifest::validate(&out)?;
    Ok(out)
}

/// Applica solo i campi cambiati; rifiuta quelli che il motore non permette di impostare.
pub fn apply(manifest: &ModelManifest, settings: &ModelSettings) -> Result<ModelManifest> {
    let mut out = manifest.clone();
    out.settings = settings.clone();
    match settings.port.filter(|p| *p != manifest.endpoint.port) {
        Some(port) if has_port(manifest) => set_port(&mut out, port),
        Some(_) => {
            return Err(AppError::new(
                "unsupported",
                format!("Questo modello non permette di impostare la porta da {NAME}"),
            ))
        }
        // porta invariata: il file resta com'era
        None => out.settings.port = manifest.settings.port,
    }
    crate::manifest::validate(&out)?;
    for ((field, old), (_, new)) in fields(&manifest.settings).into_iter().zip(fields(settings)) {
        if old == new {
            continue;
        }
        match target(manifest.engine, field) {
            Some(Target::Flags(flags)) => {
                for flag in flags {
                    set_flag(&mut out.launch.args, flag, new.as_deref());
                }
            }
            Some(Target::Env(name)) => match &new {
                Some(v) => {
                    out.launch.env.insert(name.into(), v.clone());
                }
                None => {
                    out.launch.env.remove(name);
                }
            },
            None => {
                return Err(AppError::new(
                    "unsupported",
                    format!("Questo motore non permette di impostare {field} da {NAME}"),
                ))
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn la_porta_di_ollama_si_aggiunge_davvero() {
        for (before, after) in [
            ("127.0.0.1:11434", "127.0.0.1:9999"),
            ("127.0.0.1", "127.0.0.1:9999"),
            ("0.0.0.0", "0.0.0.0:9999"),
            ("http://127.0.0.1", "http://127.0.0.1:9999"),
            ("http://127.0.0.1:1/x", "http://127.0.0.1:9999/x"),
            ("::1", "[::1]:9999"),
            ("[::1]", "[::1]:9999"),
            ("[::1]:5", "[::1]:9999"),
        ] {
            assert_eq!(super::with_port(before, 9999), after, "{before}");
        }
    }

    #[test]
    fn porta_e_contesto_scelti_arrivano_agli_argomenti() {
        let mut m = crate::importers::manifest(
            "l".into(),
            "l".into(),
            crate::types::EngineKind::Llamacpp,
            8090,
        );
        m.launch.args = ["--port", "8090"].map(String::from).to_vec();
        m.endpoint.port = 9000;
        m.settings.context_tokens = Some(2048);
        super::align_launch(&mut m);
        assert_eq!(m.launch.args, ["--port", "9000", "-c", "2048"]);
    }

    #[test]
    fn il_contesto_svuotato_toglie_l_opzione() {
        for flag in ["-c", "--ctx-size"] {
            let mut m = crate::importers::manifest(
                "l".into(),
                "l".into(),
                crate::types::EngineKind::Llamacpp,
                8090,
            );
            m.launch.args = [flag, "4096", "--jinja"].map(String::from).to_vec();
            super::align_launch(&mut m);
            assert_eq!(m.launch.args, ["--jinja"]);
        }
    }

    #[test]
    fn mai_solo_l_endpoint() {
        let mut m = crate::importers::manifest(
            "o".into(),
            "o".into(),
            crate::types::EngineKind::Ollama,
            11434,
        );
        m.launch
            .env
            .insert("OLLAMA_HOST".into(), "127.0.0.1".into());
        super::set_port(&mut m, 9999);
        assert_eq!(m.endpoint.port, 9999);
        assert_eq!(m.launch.env["OLLAMA_HOST"], "127.0.0.1:9999");
    }
}
