//! Gli harness: dove sono, come si collegano al modello attivo per la sola
//! sessione (variabili d'ambiente, argomenti o file temporanei) e come si
//! aprono. Le fonti di ogni collegamento sono in `docs/HARNESS.md`.
pub mod setup;

use crate::brand::{CLI, NAME};
use crate::catalog::Dirs;
use crate::service::Core;
use crate::terminal::{Launch, TerminalListener};
use crate::types::*;
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

pub const ALL: [HarnessId; 5] = [
    HarnessId::ClaudeCode,
    HarnessId::Opencode,
    HarnessId::DeepseekHarness,
    HarnessId::Antigravity,
    HarnessId::Hermes,
];

/** Chiave finta per i server locali, che non la controllano. */
pub const LOCAL_KEY: &str = "chiave-locale";
/** Hermes rifiuta finestre più piccole. */
const HERMES_MIN_CONTEXT: u64 = 64_000;

pub fn slug(id: HarnessId) -> &'static str {
    match id {
        HarnessId::ClaudeCode => "claude-code",
        HarnessId::Opencode => "opencode",
        HarnessId::DeepseekHarness => "deepseek-harness",
        HarnessId::Antigravity => "antigravity",
        HarnessId::Hermes => "hermes",
    }
}

pub fn parse_id(text: &str) -> Result<HarnessId> {
    ALL.into_iter()
        .find(|id| slug(*id) == text)
        .ok_or_else(|| AppError::new("not-found", format!("Harness \"{text}\" sconosciuto")))
}

fn name(id: HarnessId) -> &'static str {
    match id {
        HarnessId::ClaudeCode => "Claude Code",
        HarnessId::Opencode => "OpenCode",
        HarnessId::DeepseekHarness => "DeepSeek Harness",
        HarnessId::Antigravity => "Antigravity",
        HarnessId::Hermes => "Hermes",
    }
}

/** Il modello a cui collegare la sessione. */
#[derive(Debug, Clone)]
pub struct SessionModel {
    pub id: String,
    pub name: String,
    pub served: String,
    pub port: u16,
    pub context: Option<u64>,
    pub max_output: Option<u64>,
    pub tools: bool,
    pub vision: bool,
    pub openai: bool,
    pub anthropic: bool,
}

impl SessionModel {
    pub fn from_manifest(m: &ModelManifest, context: Option<u64>) -> SessionModel {
        let context = context.or(m.settings.context_tokens.map(u64::from));
        // senza un valore del modello: un quarto del contesto, al massimo 16K
        let max_output = m
            .settings
            .max_output_tokens
            .map(u64::from)
            .or(context.map(|c| (c / 4).min(16_384)));
        SessionModel {
            id: m.id.clone(),
            name: m.name.clone(),
            served: m.endpoint.served_model.clone(),
            port: m.endpoint.port as u16,
            context,
            max_output,
            tools: m.capabilities.tools,
            vision: m.capabilities.vision,
            openai: m.endpoint.openai,
            anthropic: m.endpoint.anthropic,
        }
    }

    pub fn root_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    pub fn v1_url(&self) -> String {
        format!("{}/v1", self.root_url())
    }
}

/**
 * Toglie i file di sessione (`<pid>-<n>.json|yml`) di chi non c'è più: un
 * programma chiuso di colpo non fa pulizia. Quelli di un processo vivo, app o
 * CLI, restano.
 */
pub fn clean_sessions(folder: &Path) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let pid = name
            .strip_suffix(".json")
            .or_else(|| name.strip_suffix(".yml"))
            .and_then(|stem| stem.split_once('-'))
            .filter(|(_, n)| n.parse::<u32>().is_ok())
            .and_then(|(pid, _)| pid.parse::<u32>().ok());
        if pid.is_some_and(|pid| !crate::win::process_alive(pid)) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn on_path(file: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(file))
        .find(|p| p.symlink_metadata().is_ok())
}

/** Posto noto d'installazione, poi `PATH`. */
pub fn exe(dirs: &Dirs, id: HarnessId) -> Option<PathBuf> {
    let local = dirs.home.join(r"AppData\Local");
    let (known, file): (PathBuf, &str) = match id {
        HarnessId::ClaudeCode => (dirs.home.join(r".local\bin\claude.exe"), "claude.exe"),
        HarnessId::Opencode => (
            local.join(r"Programs\@opencode-aidesktop\opencode-cli.exe"),
            "opencode.exe",
        ),
        HarnessId::DeepseekHarness => (
            local.join(r"Programs\DeepSeek Harness\DeepSeek Harness.exe"),
            "DeepSeek Harness.exe",
        ),
        HarnessId::Antigravity => (local.join(r"agy\bin\agy.exe"), "agy.exe"),
        HarnessId::Hermes => (
            local.join(r"Microsoft\WindowsApps\hermes.exe"),
            "hermes.exe",
        ),
    };
    // gli alias delle app di Windows non si leggono con `is_file`
    known
        .symlink_metadata()
        .is_ok()
        .then_some(known)
        .or_else(|| on_path(file))
}

fn dsh_cli(exe: &Path) -> Option<PathBuf> {
    let asar = exe.parent()?.join(r"resources\app.asar");
    asar.is_file()
        .then(|| asar.join(r"dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"))
}

/** `--version` con scadenza: la prima riga che contiene un numero di versione. */
fn version(dirs: &Dirs, id: HarnessId, exe: &Path) -> Option<String> {
    let mut command = Command::new(exe);
    if id == HarnessId::DeepseekHarness {
        command
            .env("ELECTRON_RUN_AS_NODE", "1")
            .env("DSH_HOME", dirs.data.join("dsh-versione"))
            .arg("--expose-internals")
            .arg(dsh_cli(exe)?);
    }
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // in un Job: nulla resta se l'app si chiude mentre si chiede la versione
    let job = crate::win::Job::new(0).ok()?;
    let mut child = job
        .spawn(&mut command)
        .or_else(|_| {
            crate::win::no_window(&mut command);
            command.spawn()
        })
        .ok()?;
    let mut out = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = out.read_to_string(&mut text);
        text
    });
    let end = Instant::now() + Duration::from_secs(20);
    while child.try_wait().ok()?.is_none() {
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    parse_version(&reader.join().ok()?)
}

fn parse_version(text: &str) -> Option<String> {
    text.split_whitespace()
        .map(|w| w.trim_start_matches('v'))
        .find(|w| {
            let mut parts = w.split('.');
            parts.clone().count() >= 2 && parts.all(|p| p.starts_with(|c: char| c.is_ascii_digit()))
        })
        .map(str::to_string)
}

fn info(dirs: &Dirs, id: HarnessId) -> HarnessInfo {
    let exe = exe(dirs, id);
    let unsupported = id == HarnessId::Antigravity;
    let note = match id {
        HarnessId::ClaudeCode => Some(
            "Sessione con variabili d'ambiente e impostazioni temporanee: il tuo accesso a \
             Claude non viene toccato né usato. Serve un modello con API Anthropic."
                .to_string(),
        ),
        HarnessId::Opencode => Some(
            "Sessione con un server privato (--standalone) e il modello locale aggiunto.".into(),
        ),
        HarnessId::DeepseekHarness => Some(
            "Il terminale tiene acceso il server; l'interfaccia si apre nel browser. \
             L'accesso completo si sceglie lì."
                .into(),
        ),
        HarnessId::Antigravity => Some(
            "Antigravity accetta solo modelli Gemini: si apre con i suoi, non con il modello \
             locale."
                .into(),
        ),
        HarnessId::Hermes => Some("Serve un contesto di almeno 64.000 token.".into()),
    };
    HarnessInfo {
        id,
        name: name(id).into(),
        installed: exe.is_some(),
        version: exe.as_deref().and_then(|e| version(dirs, id, e)),
        exe_path: exe.map(|e| e.to_string_lossy().into_owned()),
        mode: HarnessMode::Embedded,
        local_models: if unsupported {
            LocalModels::Unsupported
        } else {
            LocalModels::Supported
        },
        link: if unsupported {
            HarnessLink::None
        } else {
            HarnessLink::Session
        },
        configured_for_model_id: setup::configured_for(dirs, id),
        note,
    }
}

fn claude_session(launch: &mut Launch, model: &SessionModel, file: PathBuf) -> Result<()> {
    if !model.anthropic {
        return Err(AppError::new(
            "unsupported",
            "Questo motore non offre l'API Anthropic, che Claude Code richiede",
        ));
    }
    // niente di ereditato: né chiavi, né accessi, né impostazioni di un'altra sessione
    launch.env_remove = vec!["ANTHROPIC_", "CLAUDE_CODE_", "CLAUDECODE"];
    let mut env: Vec<(&str, String)> = vec![
        ("ANTHROPIC_BASE_URL", model.root_url()),
        // il token di sessione sostituisce l'accesso claude.ai
        ("ANTHROPIC_AUTH_TOKEN", LOCAL_KEY.into()),
        ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1".into()),
        // cambia a ogni richiesta e impedirebbe di riusare il prompt già letto
        ("CLAUDE_CODE_ATTRIBUTION_HEADER", "0".into()),
    ];
    for name in [
        "ANTHROPIC_MODEL",
        "ANTHROPIC_DEFAULT_OPUS_MODEL",
        "ANTHROPIC_DEFAULT_SONNET_MODEL",
        "ANTHROPIC_DEFAULT_HAIKU_MODEL",
        "ANTHROPIC_DEFAULT_FABLE_MODEL",
        "ANTHROPIC_SMALL_FAST_MODEL",
        "CLAUDE_CODE_SUBAGENT_MODEL",
    ] {
        env.push((name, model.served.clone()));
    }
    if let Some(context) = model.context {
        env.push(("CLAUDE_CODE_MAX_CONTEXT_TOKENS", context.to_string()));
    }
    if let Some(output) = model.max_output {
        env.push(("CLAUDE_CODE_MAX_OUTPUT_TOKENS", output.to_string()));
    }
    launch.env = env.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    // le `env` di settings.json vincono sull'ambiente: `--settings` vince su quelle
    let mut settings = launch.env.clone();
    for name in [
        "ANTHROPIC_API_KEY",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
    ] {
        settings.insert(name.into(), String::new());
    }
    crate::manifest::write_atomic(&file, json!({ "env": settings }).to_string().as_bytes())?;
    // dice solo dov'è Git Bash: senza, Claude Code su Windows può non partire
    if let Ok(bash) = std::env::var("CLAUDE_CODE_GIT_BASH_PATH") {
        launch.env.insert("CLAUDE_CODE_GIT_BASH_PATH".into(), bash);
    }
    launch.args = vec![
        "--settings".into(),
        file.to_string_lossy().into_owned(),
        "--model".into(),
        model.served.clone(),
    ];
    launch.temp_files.push(file);
    Ok(())
}

/** Il provider nel formato di OpenCode 2. */
pub(crate) fn opencode_provider(model: &SessionModel) -> Value {
    let input: &[&str] = if model.vision {
        &["text", "image"]
    } else {
        &["text"]
    };
    let mut entry = json!({
        "name": model.name,
        "capabilities": { "tools": model.tools, "input": input, "output": ["text"] },
    });
    if let Some(context) = model.context {
        entry["limit"] = json!({
            "context": context,
            "output": model.max_output.unwrap_or(context / 4),
        });
    }
    let mut models = serde_json::Map::new();
    models.insert(model.served.clone(), entry);
    json!({
        "name": NAME,
        "package": "@opencode/ai/providers/openai-compatible",
        "settings": { "baseURL": model.v1_url(), "apiKey": LOCAL_KEY },
        "models": models,
    })
}

fn need_openai(model: &SessionModel) -> Result<()> {
    if model.openai {
        Ok(())
    } else {
        Err(AppError::new(
            "unsupported",
            "Questo motore non offre l'API OpenAI, richiesta da questo harness",
        ))
    }
}

/** La pagina riconosce questo errore dall'inizio del messaggio e fa scegliere un'altra cartella. */
fn check_folder(cwd: &Path) -> Result<()> {
    if cwd.is_absolute() && cwd.is_dir() {
        return Ok(());
    }
    Err(AppError::new(
        "not-found",
        format!("La cartella non esiste: {}", cwd.display()),
    ))
}

/**
 * Come aprire l'harness. `model` è `None` solo per Antigravity, che usa i
 * suoi. I file temporanei vanno in `temp`.
 */
pub fn session(
    exe: PathBuf,
    id: HarnessId,
    model: Option<&SessionModel>,
    cwd: &Path,
    full_access: bool,
    temp: &Path,
) -> Result<Launch> {
    check_folder(cwd)?;
    let mut launch = Launch {
        exe,
        cwd: cwd.to_path_buf(),
        ..Default::default()
    };
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let file = |extension: &str| {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        temp.join(format!("{}-{n}.{extension}", std::process::id()))
    };
    let model = || {
        model.ok_or_else(|| {
            AppError::new(
                "not-found",
                format!("Avvia prima un modello: {NAME} collega l'harness a quello attivo"),
            )
        })
    };
    let full: &str = match id {
        HarnessId::ClaudeCode => {
            claude_session(&mut launch, model()?, file("json"))?;
            "--dangerously-skip-permissions"
        }
        HarnessId::Opencode => {
            let model = model()?;
            need_openai(model)?;
            let config = json!({
                "model": format!("{CLI}/{}", model.served),
                "providers": { CLI: opencode_provider(model) },
            });
            launch
                .env
                .insert("OPENCODE_CONFIG_CONTENT".into(), config.to_string());
            launch.args = vec!["--standalone".into()];
            "--auto"
        }
        HarnessId::Hermes => {
            let model = model()?;
            need_openai(model)?;
            if model.context.is_some_and(|c| c < HERMES_MIN_CONTEXT) {
                return Err(AppError::new(
                    "unsupported",
                    format!("Hermes richiede almeno {HERMES_MIN_CONTEXT} token di contesto"),
                ));
            }
            let url = model.v1_url();
            launch.args = [
                "chat",
                "--provider",
                "custom",
                "--base-url",
                &url,
                "--api-key",
                LOCAL_KEY,
                "-m",
                &model.served,
            ]
            .map(String::from)
            .to_vec();
            "--yolo"
        }
        HarnessId::DeepseekHarness => {
            let model = model()?;
            need_openai(model)?;
            if full_access {
                return Err(AppError::new(
                    "unsupported",
                    "DeepSeek Harness non ha l'accesso completo all'avvio: sceglilo nella sua \
                     interfaccia",
                ));
            }
            let cli = dsh_cli(&launch.exe).ok_or_else(|| {
                AppError::new(
                    "engine-missing",
                    "Installazione di DeepSeek Harness incompleta",
                )
            })?;
            let patch = file("yml");
            crate::manifest::write_atomic(&patch, dsh_patch(model).to_string().as_bytes())?;
            launch.env.insert("ELECTRON_RUN_AS_NODE".into(), "1".into());
            launch.env.insert(key_variable(), LOCAL_KEY.into());
            launch.args = vec![
                "--expose-internals".into(),
                cli.to_string_lossy().into_owned(),
                "--profile".into(),
                "web".into(),
                "--patch".into(),
                patch.to_string_lossy().into_owned(),
                "--port".into(),
                "0".into(),
            ];
            launch.temp_files.push(patch);
            ""
        }
        HarnessId::Antigravity => "--dangerously-skip-permissions",
    };
    if full_access {
        launch.args.push(full.into());
    }
    Ok(launch)
}

fn key_variable() -> String {
    format!("{}_API_KEY", CLI.to_uppercase())
}

/** Strato di configurazione per la sola sessione (il JSON è anche YAML). */
fn dsh_patch(model: &SessionModel) -> Value {
    let mut entry = json!({
        "id": model.served,
        "name": model.name,
        "input": if model.vision { vec!["text", "image"] } else { vec!["text"] },
    });
    if let Some(context) = model.context {
        entry["contextWindow"] = context.into();
    }
    if let Some(output) = model.max_output {
        entry["maxTokens"] = output.into();
    }
    json!([
        { "id": "llm-pi-ai", "config": { "providers": { CLI: {
            "displayName": NAME,
            "apiKeyEnv": key_variable(),
            "api": "openai-completions",
            "baseURL": model.v1_url(),
            "models": [entry],
        } } } },
        { "id": "agent-default-model", "config": { "provider": CLI, "model": model.served } },
    ])
}

/** Il contesto con cui il motore è davvero partito, se lo dice. */
fn live_context(engine: EngineKind, port: u16, served: &str) -> Option<u64> {
    let agent = crate::telemetry::agent();
    let get = |path: &str| crate::telemetry::get_value(&agent, port, path);
    let value = match engine {
        EngineKind::Llamacpp | EngineKind::Strata | EngineKind::Custom => get("/props")
            .and_then(|v| v["default_generation_settings"]["n_ctx"].as_u64())
            .or_else(|| get("/v1/models")?["data"][0]["context_length"].as_u64()),
        EngineKind::Basalt => get("/v1/models")?["data"][0]["context_length"].as_u64(),
        EngineKind::Fermion => get("/health")?["max_seq"].as_u64(),
        EngineKind::Ollama => get("/api/ps")?["models"]
            .as_array()?
            .iter()
            .find(|m| m["name"] == served)?["context_length"]
            .as_u64(),
    };
    value.filter(|c| *c > 0)
}

impl Core {
    /** Il modello pronto adesso, con porta e contesto veri. */
    pub fn session_model(&self) -> Result<Option<SessionModel>> {
        let Some(target) = self.target().filter(|t| t.ready) else {
            return Ok(None);
        };
        let Some(id) = &target.model_id else {
            return Ok(None);
        };
        let mut manifest = self.catalog.get(id)?;
        manifest.endpoint.port = target.port.into();
        let context = live_context(target.engine, target.port, &manifest.endpoint.served_model);
        Ok(Some(SessionModel::from_manifest(&manifest, context)))
    }

    pub fn list_harnesses(&self) -> Vec<HarnessInfo> {
        let dirs = &self.catalog.dirs;
        // le versioni si chiedono insieme: ognuna avvia un programma
        std::thread::scope(|scope| {
            let all: Vec<_> = ALL
                .map(|id| scope.spawn(move || info(dirs, id)))
                .into_iter()
                .collect();
            all.into_iter().filter_map(|t| t.join().ok()).collect()
        })
    }

    pub fn harness_info(&self, id: HarnessId) -> HarnessInfo {
        info(&self.catalog.dirs, id)
    }

    /** Prepara l'avvio di un harness collegato al modello attivo. */
    pub fn harness_launch(
        &self,
        id: HarnessId,
        cwd: &str,
        full_access: bool,
    ) -> Result<(Launch, Option<String>)> {
        let exe = exe(&self.catalog.dirs, id).ok_or_else(|| {
            AppError::new(
                "engine-missing",
                format!("{} non è installato. Vedi: {CLI} harness list", name(id)),
            )
        })?;
        // prima del modello: la cartella è ciò che l'utente può correggere subito
        check_folder(Path::new(cwd)).inspect_err(|_| {
            *self
                .missing_folder
                .lock()
                .unwrap_or_else(|p| p.into_inner()) = Some(cwd.into());
        })?;
        let model = if id == HarnessId::Antigravity {
            None
        } else {
            self.session_model()?
        };
        let launch = session(
            exe,
            id,
            model.as_ref(),
            Path::new(cwd),
            full_access,
            &self.catalog.dirs.data.join("sessions"),
        )?;
        self.remember_folder(cwd);
        Ok((launch, model.map(|m| m.id)))
    }

    fn remember_folder(&self, cwd: &str) {
        let mut settings = self.get_settings();
        settings
            .recent_folders
            .retain(|f| !f.eq_ignore_ascii_case(cwd));
        settings.recent_folders.insert(0, cwd.into());
        settings.recent_folders.truncate(10);
        let _ = crate::appsettings::save(&self.catalog.dirs.data, &settings);
    }

    pub fn open_harness(
        &self,
        id: HarnessId,
        cwd: &str,
        full_access: bool,
        size: (u16, u16),
        listener: TerminalListener,
    ) -> Result<TerminalSession> {
        let (mut launch, model) = self.harness_launch(id, cwd, full_access)?;
        // aperto da qui il browser nasce fuori dal Job del terminale
        if id == HarnessId::DeepseekHarness {
            launch.args.push("--no-open".into());
            launch.login_prefix = Some("dsh web: ");
        }
        self.terminals
            .open(launch, id, model, size.0, size.1, listener)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model() -> SessionModel {
        SessionModel {
            id: "m".into(),
            name: "Modello".into(),
            served: "modello:7b".into(),
            port: 8123,
            context: Some(131_072),
            max_output: Some(16_384),
            tools: true,
            vision: false,
            openai: true,
            anthropic: true,
        }
    }

    fn launch(id: HarnessId, m: Option<&SessionModel>, full: bool, temp: &Path) -> Result<Launch> {
        session("x.exe".into(), id, m, temp, full, temp)
    }

    #[test]
    fn claude_non_usa_il_tuo_accesso() {
        let temp = tempfile::tempdir().unwrap();
        let l = launch(HarnessId::ClaudeCode, Some(&model()), false, temp.path()).unwrap();
        assert_eq!(l.env["ANTHROPIC_BASE_URL"], "http://127.0.0.1:8123");
        assert_eq!(l.env["ANTHROPIC_AUTH_TOKEN"], LOCAL_KEY);
        assert!(!l.env.contains_key("ANTHROPIC_API_KEY"));
        assert_eq!(l.env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"], "131072");
        assert_eq!(l.env["CLAUDE_CODE_MAX_OUTPUT_TOKENS"], "16384");
        assert!(!l.args.iter().any(|a| a.contains("dangerously")));
        std::env::set_var("CLAUDE_CODE_OAUTH_TOKEN", "segreto");
        std::env::set_var("CLAUDE_CODE_GIT_BASH_PATH", r"C:\git\bash.exe");
        let again = launch(HarnessId::ClaudeCode, Some(&model()), false, temp.path()).unwrap();
        assert_eq!(
            again.environment()["CLAUDE_CODE_GIT_BASH_PATH"],
            r"C:\git\bash.exe"
        );
        again.cleanup();
        assert!(!l.environment().contains_key("CLAUDE_CODE_OAUTH_TOKEN"));
        let settings: Value =
            serde_json::from_str(&std::fs::read_to_string(&l.temp_files[0]).unwrap()).unwrap();
        assert_eq!(settings["env"]["ANTHROPIC_API_KEY"], "");
        l.cleanup();
        assert!(!l.temp_files[0].exists());

        let mut only_openai = model();
        only_openai.anthropic = false;
        assert!(launch(
            HarnessId::ClaudeCode,
            Some(&only_openai),
            false,
            temp.path()
        )
        .is_err());
    }

    #[test]
    fn accesso_completo_solo_su_richiesta() {
        let temp = tempfile::tempdir().unwrap();
        for (id, flag) in [
            (HarnessId::ClaudeCode, "--dangerously-skip-permissions"),
            (HarnessId::Opencode, "--auto"),
            (HarnessId::Hermes, "--yolo"),
            (HarnessId::Antigravity, "--dangerously-skip-permissions"),
        ] {
            let normal = launch(id, Some(&model()), false, temp.path()).unwrap();
            assert!(!normal.args.iter().any(|a| a == flag), "{id:?}");
            let full = launch(id, Some(&model()), true, temp.path()).unwrap();
            assert_eq!(full.args.last().unwrap(), flag);
        }
    }

    #[test]
    fn cartella_e_modello_obbligatori() {
        let temp = tempfile::tempdir().unwrap();
        assert!(launch(HarnessId::Opencode, None, false, temp.path()).is_err());
        // Antigravity usa i suoi modelli
        assert!(launch(HarnessId::Antigravity, None, false, temp.path()).is_ok());
        let gone = temp.path().join("manca");
        assert!(session(
            "x.exe".into(),
            HarnessId::Antigravity,
            None,
            &gone,
            false,
            temp.path()
        )
        .is_err());
        let mut small = model();
        small.context = Some(32_000);
        assert!(launch(HarnessId::Hermes, Some(&small), false, temp.path()).is_err());
    }

    #[test]
    fn opencode_riceve_il_provider_per_la_sessione() {
        let temp = tempfile::tempdir().unwrap();
        let l = launch(HarnessId::Opencode, Some(&model()), false, temp.path()).unwrap();
        let config: Value = serde_json::from_str(&l.env["OPENCODE_CONFIG_CONTENT"]).unwrap();
        assert_eq!(config["model"], format!("{CLI}/modello:7b"));
        let provider = &config["providers"][CLI];
        assert_eq!(provider["settings"]["baseURL"], "http://127.0.0.1:8123/v1");
        assert_eq!(
            provider["models"]["modello:7b"]["limit"]["context"],
            131_072
        );
        assert_eq!(l.args, ["--standalone"]);
    }

    #[test]
    fn i_file_di_chi_non_c_e_piu_si_tolgono_all_avvio() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join("sessions");
        std::fs::create_dir(&sessions).unwrap();
        let dead = {
            let mut child = Command::new(std::env::var_os("ComSpec").unwrap())
                .args(["/c", "exit"])
                .spawn()
                .unwrap();
            child.wait().unwrap();
            child.id()
        };
        let left = sessions.join(format!("{dead}-0.json"));
        let patch = sessions.join(format!("{dead}-1.yml"));
        let live = sessions.join(format!("{}-0.json", std::process::id()));
        let other = sessions.join("appunti.json");
        for file in [&left, &patch, &live, &other] {
            std::fs::write(file, "{}").unwrap();
        }
        let dirs = Dirs {
            home: dir.path().into(),
            data: dir.path().into(),
        };
        let _core = Core::new(dirs, None, std::sync::Arc::new(|_| {}));
        assert!(!left.exists() && !patch.exists());
        assert!(live.exists() && other.exists());
    }

    #[test]
    fn versioni() {
        assert_eq!(parse_version("opencode v2.6.7\n").as_deref(), Some("2.6.7"));
        assert_eq!(
            parse_version("2.1.358 (Claude Code)").as_deref(),
            Some("2.1.358")
        );
        assert_eq!(
            parse_version("Hermes Agent v1.1.1 · stable").as_deref(),
            Some("1.1.1")
        );
        assert_eq!(parse_version("nessuna"), None);
    }
}
