//! `AppData\Local\Strata\install\run-*.bat` e la configurazione JSON citata.
use super::*;

pub fn scan(roots: &Roots, report: &mut ScanReport) {
    let install = roots.local_appdata().join(r"Strata\install");
    for bat in files(&install) {
        let name = file_name(&bat);
        if name.starts_with("run-") && name.ends_with(".bat") {
            report.add(&bat, from_bat(&bat));
        }
    }
}

fn from_bat(bat: &Path) -> Result<ModelManifest> {
    let unknown = || AppError::new("config-invalid", "Comando di avvio non riconosciuto");
    let text = crate::manifest::read_text(bat)?;
    let quoted = |line: &str| -> Vec<String> {
        line.split('"')
            .skip(1)
            .step_by(2)
            .map(str::to_string)
            .collect()
    };
    let command = text
        .lines()
        .find(|l| l.starts_with('"') && l.contains("server.py"))
        .ok_or_else(unknown)?;
    let cwd = text
        .lines()
        .find(|l| l.starts_with("cd /d "))
        .and_then(|l| quoted(l).into_iter().next());
    // il browser lo apre `--open`: qui non serve
    let mut tokens = quoted(command);
    tokens.retain(|t| t != "--open");
    if tokens.len() < 2 {
        return Err(unknown());
    }
    let exe = tokens.remove(0);
    let config = arg(&tokens, &["--config"]).ok_or_else(unknown)?.to_string();
    let port: u32 = arg(&tokens, &["--port"])
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    tokens.extend(["--host".to_string(), "127.0.0.1".to_string()]);

    let json = read_json(Path::new(&config))?;
    let engine_args: Vec<String> = json["args"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
    let served = json["model_name"].as_str().ok_or_else(unknown)?.to_string();
    let mut m = manifest(
        id_from(&format!("strata-{served}")),
        served,
        EngineKind::Strata,
        port,
    );
    m.launch.exe = exe;
    m.launch.args = tokens;
    m.launch.cwd = cwd;
    m.engine_config_path = Some(config);
    for flag in [
        "--model",
        "--pack",
        "--native",
        "--native-dense-gguf",
        "--ple-gguf",
    ] {
        if let Some(file) = arg(&engine_args, &[flag]) {
            if !m.model_files.iter().any(|f| f == file) {
                m.model_files.push(file.to_string());
            }
        }
    }
    let number = |flag: &str| arg(&engine_args, &[flag]).and_then(|v| v.parse::<u32>().ok());
    m.settings.context_tokens = number("--max-context").or_else(|| number("--max-ctx"));
    m.settings.kv_type = arg(&engine_args, &["--kv"]).map(str::to_string);
    m.settings.reasoning_effort = json["effort"].as_str().map(str::to_string);
    m.capabilities = Capabilities {
        tools: true,
        vision: json["vision"].is_object(),
        reasoning: json["thinking"].as_str() != Some("off"),
    };
    m.quantization = m
        .model_files
        .iter()
        .find_map(|f| quantization_of(&file_name(Path::new(f))));
    Ok(m)
}
