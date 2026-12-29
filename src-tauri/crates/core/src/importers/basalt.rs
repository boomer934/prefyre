//! Profili Basalt v2: cartelle `basalt\*\profilo.json` e configurazioni nella radice.
use super::*;
use crate::psscript::logical_lines;
use serde_json::Value;

pub fn scan(roots: &Roots, report: &mut ScanReport) {
    let root = roots.home.join("basalt");
    for dir in subdirs(&root) {
        for file in files(&dir) {
            let name = file_name(&file);
            if !(name.starts_with("profilo") && name.ends_with(".json")) {
                continue;
            }
            report.add(&file, folder_profile(&root, &dir, &file));
        }
    }
    let launchers = root_launchers(&root);
    for file in files(&root) {
        let name = file_name(&file);
        if name.starts_with("basalt_config") && name.ends_with(".json") {
            report.add(&file, root_config(&root, &file, &launchers));
        }
    }
}

fn folder_profile(root: &Path, dir: &Path, config: &Path) -> Result<ModelManifest> {
    let folder = file_name(dir);
    let stem = file_name(config).trim_end_matches(".json").to_string();
    let variant = stem.trim_start_matches("profilo").trim_matches('-');
    let app = match crate::manifest::read_text(&dir.join("app-folder.txt")) {
        Ok(text) => text.trim().to_string(),
        Err(_) => "app".into(),
    };
    let script = crate::manifest::read_text(&dir.join("Avvia.ps1")).unwrap_or_default();
    let venv_name = joined_path(&script, "$venv").unwrap_or_else(|| ".venv".into());
    let venv = root.join(&venv_name);
    // `$cuda` è relativo alla radice oppure al venv
    let cuda = match cuda_line(&script) {
        Some((true, rel)) => venv.join(rel),
        Some((false, rel)) => root.join(rel),
        None => venv.join(r"Lib\site-packages\nvidia\cu13\bin\x86_64"),
    };
    let id = id_from(&format!("basalt-{folder}-{variant}"));
    build(
        root, config, dir, id, &app, &venv, &cuda, /* python */ true,
    )
}

/** `$nome = Join-Path $root 'x'` → `x` */
fn joined_path(script: &str, variable: &str) -> Option<String> {
    logical_lines(script).iter().find_map(|line| {
        let value = line
            .strip_prefix(variable)?
            .trim_start()
            .strip_prefix('=')?;
        value.split('\'').nth(1).map(str::to_string)
    })
}

fn cuda_line(script: &str) -> Option<(bool, String)> {
    let line = logical_lines(script)
        .into_iter()
        .find(|l| l.starts_with("$cuda") && l.contains("Join-Path"))?;
    let relative = line.split('\'').nth(1)?.to_string();
    Some((line.contains("Join-Path $venv"), relative))
}

/** `-Config <file>` dei .bat nella radice → script che li avvia. */
fn root_launchers(root: &Path) -> Vec<(String, String)> {
    files(root)
        .iter()
        .filter(|f| file_name(f).ends_with(".bat"))
        .filter_map(|bat| {
            let text = crate::manifest::read_text(bat).ok()?;
            let script = text.split("%~dp0").nth(1)?.split('"').next()?.to_string();
            let config = text
                .split("-Config ")
                .nth(1)?
                .split_whitespace()
                .next()?
                .to_string();
            Some((config, script))
        })
        .collect()
}

fn root_config(
    root: &Path,
    config: &Path,
    launchers: &[(String, String)],
) -> Result<ModelManifest> {
    let name = file_name(config);
    let script_name = launchers
        .iter()
        .find(|(c, _)| *c == name)
        .map(|(_, s)| s.clone())
        .unwrap_or_else(|| {
            if name.contains("0.8.0") {
                "Avvia-Max-0.8.0.ps1".into()
            } else {
                "avvia.ps1".into()
            }
        });
    let script = crate::manifest::read_text(&root.join(&script_name))?;
    // `$exe = Join-Path $root "app\bin\basalt.exe"`
    let exe = logical_lines(&script)
        .iter()
        .find(|l| l.starts_with("$exe") && l.contains("basalt.exe"))
        .and_then(|l| l.split(['"', '\'']).nth(1))
        .map(str::to_string)
        .ok_or_else(|| {
            AppError::new(
                "config-invalid",
                format!("{script_name}: motore non riconosciuto"),
            )
        })?;
    let app = exe.split('\\').next().unwrap_or("app").to_string();
    let venv = root.join(".venv");
    let cuda = venv.join(r"Lib\site-packages\nvidia\cu13\bin\x86_64");
    let stem = name.trim_end_matches(".json");
    let suffix = stem.trim_start_matches("basalt_config").trim_matches('_');
    let id = id_from(&format!("basalt-radice-{}", suffix.replace('_', "-")));
    let python = script.contains("'--python'");
    build(root, config, root, id, &app, &venv, &cuda, python)
}

#[allow(clippy::too_many_arguments)]
fn build(
    root: &Path,
    config: &Path,
    config_dir: &Path,
    id: String,
    app: &str,
    venv: &Path,
    cuda: &Path,
    python: bool,
) -> Result<ModelManifest> {
    let json = read_json(config)?;
    let entry = json["models"]
        .as_array()
        .filter(|m| m.len() == 1)
        .map(|m| &m[0])
        .ok_or_else(|| {
            AppError::new("config-invalid", "Serve un profilo v2 con un solo modello")
        })?;
    // il valore del modello vince su quello del blocco `engine`
    let field = |key: &str| -> &Value {
        match &entry[key] {
            Value::Null => &json["engine"][key],
            v => v,
        }
    };
    let text = |key: &str| field(key).as_str().map(str::to_string);
    let model = text("model")
        .ok_or_else(|| AppError::new("config-invalid", "Percorso modello mancante"))?;
    let model = resolve(config_dir, &model);
    let alias = text("alias").unwrap_or_else(|| id.clone());
    let port = json["server"]["port"].as_u64().unwrap_or(8080) as u32;

    let mut m = manifest(id, alias, EngineKind::Basalt, port);
    let engine_dir = root.join(app);
    m.launch.exe = path_string(&engine_dir.join("bin").join("basalt.exe"));
    m.launch.args.push("serve".into());
    if python {
        m.launch.args.push("--python".into());
        m.launch
            .args
            .push(path_string(&venv.join("Scripts").join("python.exe")));
    }
    for a in [
        "--config",
        &path_string(config),
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
    ] {
        m.launch.args.push(a.to_string());
    }
    m.launch.cwd = Some(path_string(root));
    m.launch.env = [
        (
            "PATH",
            format!(
                "{};{};%PATH%",
                path_string(cuda),
                path_string(&venv.join("Scripts"))
            ),
        ),
        ("VIRTUAL_ENV", path_string(venv)),
        ("HF_HUB_DISABLE_TELEMETRY", "1".into()),
        ("PYTHONUTF8", "1".into()),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect();
    m.engine_config_path = Some(path_string(config));
    m.quantization = quantization_of(&file_name(Path::new(&model)));
    m.model_files = vec![model];
    m.settings = ModelSettings {
        port: None,
        context_tokens: field("max-context").as_u64().map(|v| v as u32),
        kv_type: text("kv"),
        temperature: field("temperature").as_f64(),
        top_p: field("top-p").as_f64(),
        top_k: field("top-k").as_u64().map(|v| v as u32),
        min_p: field("min-p").as_f64(),
        reasoning_effort: text("reasoning-effort"),
        max_output_tokens: None,
    };
    m.capabilities = Capabilities {
        tools: true,
        vision: text("vision").is_some_and(|v| v != "off"),
        reasoning: m.settings.reasoning_effort.as_deref() != Some("off"),
    };
    if app.ends_with("turbo") {
        m.tags.push("turbo".into());
    }
    Ok(m)
}
