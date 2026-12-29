//! Script PowerShell in `llm\`: `start-*.ps1`, `*\avvia-*.ps1` e `llm-server.ps1`.
use super::*;
use crate::psscript::{logical_lines, Script};

pub fn scan(roots: &Roots, report: &mut ScanReport) {
    let llm = roots.home.join("llm");
    let mut scripts: Vec<PathBuf> = files(&llm)
        .into_iter()
        .filter(|f| matches_script(f, "start-"))
        .collect();
    for dir in subdirs(&llm) {
        scripts.extend(
            files(&dir)
                .into_iter()
                .filter(|f| matches_script(f, "avvia-")),
        );
    }
    for script in scripts {
        report.add(&script, from_script(&script));
    }
    let server = llm.join("llm-server.ps1");
    if server.is_file() {
        match llm_server(&llm, &server) {
            Ok(list) => report.manifests.extend(list),
            Err(e) => report.errors.push(format!("{}: {e}", server.display())),
        }
    }
}

fn matches_script(path: &Path, prefix: &str) -> bool {
    let name = file_name(path).to_ascii_lowercase();
    name.starts_with(prefix) && name.ends_with(".ps1")
}

fn from_script(path: &Path) -> Result<ModelManifest> {
    let dir = path.parent().unwrap_or(Path::new("."));
    let text = crate::manifest::read_text(path)?;
    let call = Script::parse(&text, dir)
        .server_invocation()
        .ok_or_else(|| AppError::new("config-invalid", "Comando del server non riconosciuto"))?;
    let stem = file_name(path).trim_end_matches(".ps1").to_string();
    let id = match stem.strip_prefix("avvia-") {
        Some(rest) => id_from(rest),
        None => id_from(&stem.replacen("start-", "llama-", 1)),
    };
    let id = id.trim_end_matches("-server").to_string();
    let mut m = from_args(id, call.exe, call.args)?;
    if !call.path_dirs.is_empty() {
        m.launch.env.insert(
            "PATH".into(),
            format!("{};%PATH%", call.path_dirs.join(";")),
        );
    }
    m.launch.cwd = Some(path_string(dir));
    m.engine_config_path = Some(path_string(path));
    Ok(m)
}

/** Manifesto di un llama-server (o fork) a partire dai suoi argomenti. */
pub(crate) fn from_args(id: String, exe: String, args: Vec<String>) -> Result<ModelManifest> {
    let model = arg(&args, &["-m", "--model"])
        .ok_or_else(|| AppError::new("config-invalid", "Argomento -m mancante"))?
        .to_string();
    let port = arg(&args, &["--port"])
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let file = file_name(Path::new(&model));
    let served = arg(&args, &["--alias", "-a"])
        .map(str::to_string)
        .unwrap_or_else(|| file.trim_end_matches(".gguf").to_string());
    let number = |names: &[&str]| arg(&args, names).and_then(|v| v.parse::<f64>().ok());
    let mut m = manifest(id, served, EngineKind::Llamacpp, port);
    m.model_files = gguf_parts(&model);
    for flag in ["--ple", "-md", "--model-draft", "--mmproj"] {
        if let Some(extra) = arg(&args, &[flag]) {
            if !m.model_files.iter().any(|f| f == extra) {
                m.model_files.push(extra.to_string());
            }
        }
    }
    m.settings = ModelSettings {
        port: None,
        context_tokens: number(&["-c", "--ctx-size"]).map(|v| v as u32),
        kv_type: arg(&args, &["-ctk", "--cache-type-k"]).map(str::to_string),
        temperature: number(&["--temp"]),
        top_p: number(&["--top-p"]),
        top_k: number(&["--top-k"]).map(|v| v as u32),
        min_p: number(&["--min-p"]),
        reasoning_effort: None,
        max_output_tokens: number(&["-n", "--predict"])
            .filter(|v| *v >= 1.0)
            .map(|v| v as u32),
    };
    m.capabilities = Capabilities {
        tools: args.iter().any(|a| a == "--jinja"),
        vision: args.iter().any(|a| a == "--mmproj"),
        reasoning: arg(&args, &["--reasoning"]) != Some("off"),
    };
    m.quantization = quantization_of(&file);
    m.launch.exe = exe;
    m.launch.args = args;
    Ok(m)
}

/** `x-00001-of-00002.gguf` → tutte le parti attese. */
pub(crate) fn gguf_parts(model: &str) -> Vec<String> {
    let split = model.strip_suffix(".gguf").and_then(|stem| {
        let (head, total) = stem.rsplit_once("-of-")?;
        let (base, first) = head.rsplit_once('-')?;
        (first.len() == 5 && total.len() == 5).then_some((base, total.parse::<u32>().ok()?))
    });
    match split {
        Some((base, total)) if (1..=99).contains(&total) => (1..=total)
            .map(|i| format!("{base}-{i:05}-of-{total:05}.gguf"))
            .collect(),
        _ => vec![model.to_string()],
    }
}

/** `llm-server.ps1`: un manifesto per ogni voce di `$profiles`. */
fn llm_server(llm: &Path, path: &Path) -> Result<Vec<ModelManifest>> {
    let text = crate::manifest::read_text(path)?;
    let lines = logical_lines(&text);
    let unknown = || {
        AppError::new(
            "config-invalid",
            "Formato di llm-server.ps1 non riconosciuto",
        )
    };
    let base = lines
        .iter()
        .find(|l| l.starts_with("$args = @("))
        .ok_or_else(unknown)?;
    let start = text.find("$profiles = @{").ok_or_else(unknown)?;
    let block = &text[start..];
    let end = block.find("\n}").ok_or_else(unknown)?;
    let mut lines_in_block = block[..end].lines().skip(1);
    let mut out = Vec::new();
    while let Some(line) = lines_in_block.next() {
        let Some((name, rest)) = line.trim().split_once(" = @{") else {
            continue;
        };
        let extra_line = lines_in_block.next().ok_or_else(unknown)?;
        let quoted = |s: &str| s.split('\'').nth(1).map(str::to_string);
        let file = rest
            .split_once("file =")
            .and_then(|(_, s)| quoted(s))
            .ok_or_else(unknown)?;
        let ctx: u32 = rest
            .split_once("ctx =")
            .and_then(|(_, s)| s.trim().trim_end_matches('}').trim().parse().ok())
            .ok_or_else(unknown)?;
        let extra: Vec<String> = extra_line
            .split('\'')
            .skip(1)
            .step_by(2)
            .map(str::to_string)
            .collect();

        let dir = path_string(llm);
        let mut script = Script::parse(&text, llm);
        script.vars.insert("root".into(), dir.clone());
        script.vars.insert("want".into(), ctx.to_string());
        script.vars.insert("alias".into(), format!("local-{name}"));
        script.vars.insert(
            "Port".into(),
            script.vars.get("Port").cloned().unwrap_or("8090".into()),
        );
        // l'unica espressione non letterale dell'array base è il percorso del modello
        let model = format!("{dir}\\models\\{file}");
        let base = base
            .trim_start_matches("$args = @(")
            .trim_end_matches(')')
            .replace(
                "(Join-Path $root \"models\\$($p.file)\")",
                &format!("'{model}'"),
            );
        let mut args = script.tokens(&base);
        args.extend(["--reasoning".into(), "off".into()]);
        if name == "code" {
            if let Some(template) = lines
                .iter()
                .find(|l| l.contains("--chat-template-file"))
                .and_then(|l| l.split('\'').nth(3))
            {
                args.push("--chat-template-file".into());
                args.push(format!("{dir}\\{template}"));
            }
        }
        args.extend(extra);
        let exe = format!("{dir}\\bin\\llama-server.exe");
        let mut m = from_args(format!("llm-server-{name}"), exe, args)?;
        m.launch.cwd = Some(dir);
        m.engine_config_path = Some(path_string(path));
        out.push(m);
    }
    if out.is_empty() {
        return Err(unknown());
    }
    Ok(out)
}
