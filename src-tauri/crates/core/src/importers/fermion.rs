//! `fermion\*\profilo.json`, con gli stessi argomenti e variabili di `Avvia.ps1`.
use super::*;

pub fn scan(roots: &Roots, report: &mut ScanReport) {
    for dir in subdirs(&roots.home.join("fermion")) {
        let file = dir.join("profilo.json");
        if file.is_file() {
            report.add(&file, profile(roots, &dir, &file));
        }
    }
}

fn profile(roots: &Roots, dir: &Path, file: &Path) -> Result<ModelManifest> {
    let c = read_json(file)?;
    let text = |key: &str, default: &str| c[key].as_str().unwrap_or(default).to_string();
    let number = |key: &str| {
        c[key]
            .as_number()
            .map(|n| n.to_string())
            .ok_or_else(|| AppError::new("config-invalid", format!("Campo mancante: {key}")))
    };
    let model = text("model", "neutrino-2");
    let served = text("served_model_name", &model);
    let port = c["port"].as_u64().unwrap_or(8000) as u32;
    let mut m = manifest(
        id_from(&format!("fermion-{}", file_name(dir))),
        served.clone(),
        EngineKind::Fermion,
        port,
    );
    m.endpoint.anthropic = false;
    m.launch.exe = path_string(&roots.home.join(r".local\bin\fermion.exe"));
    m.launch.args = [
        "serve",
        &model,
        "--served-model-name",
        &served,
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--ctx",
        &number("ctx")?,
        "--kv",
        &text("kv", "auto").to_lowercase(),
        "--effort",
        &text("effort", "high").to_lowercase(),
        "--max-new",
        &number("max_new")?,
        "--temperature",
        &number("temperature")?,
        "--top-p",
        &number("top_p")?,
        "--parallel",
        &number("parallel")?,
        "--backend",
        &text("backend", "auto").to_lowercase(),
    ]
    .map(str::to_string)
    .to_vec();
    if c["speculative"].as_bool() == Some(false) {
        m.launch.args.push("--no-spec".into());
    }
    let ctx = c["ctx"].as_u64().map(|v| v as u32);
    let moe = c["moe_host_ctx"].as_u64().map(|v| v as u32).or(ctx);
    m.launch.env.insert("PYTHONUTF8".into(), "1".into());
    if let Some(moe) = moe {
        m.launch
            .env
            .insert("N2_MOE_HOST_CTX".into(), moe.to_string());
    }
    if c["gpu_force"].as_bool() == Some(true) {
        m.launch.env.insert("FERMION_GPU_FORCE".into(), "1".into());
    }
    m.launch.cwd = Some(path_string(dir));
    m.engine_config_path = Some(path_string(file));
    // i pesi di `fermion serve <modello>` stanno nella cache utente
    let weights = roots.home.join(r".fermion\models");
    m.model_files = vec![path_string(
        &weights.join(format!("{model}-server.weights")),
    )];
    if c["speculative"].as_bool() != Some(false) {
        m.model_files.push(path_string(
            &weights.join(format!("{model}-draft-server.weights")),
        ));
    }
    m.settings = ModelSettings {
        port: None,
        context_tokens: ctx,
        kv_type: c["kv"].as_str().map(str::to_lowercase),
        temperature: c["temperature"].as_f64(),
        top_p: c["top_p"].as_f64(),
        top_k: None,
        min_p: None,
        reasoning_effort: c["effort"].as_str().map(str::to_lowercase),
        max_output_tokens: c["max_new"].as_u64().map(|v| v as u32),
    };
    m.capabilities = Capabilities {
        tools: true,
        vision: false,
        reasoning: m.settings.reasoning_effort.as_deref() != Some("none"),
    };
    Ok(m)
}
