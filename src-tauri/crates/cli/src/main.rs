//! `prefyre`: gli stessi comandi dell'app, da terminale.
//! Codici di uscita: 0 ok, 1 errore, 2 uso errato, 3 configurazione non valida,
//! 4 non trovato, 5 non avviabile, 6 porta o motore occupato, 7 avvio fallito.
use clap::{Args, Parser, Subcommand};
use plancia_core::brand::{self, CLI, NAME};
use plancia_core::catalog::{Dirs, Saved};
use plancia_core::harness;
use plancia_core::importers::{self, Roots};
use plancia_core::service::Core;
use plancia_core::telemetry::Monitor;
use plancia_core::types::*;
use plancia_core::winsetup;
use plancia_core::{external, gpu, manifest, runner, store, win};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Parser)]
#[command(
    name = CLI,
    version,
    about = "Avvia e gestisce i modelli locali",
    after_help = "Codici di uscita: 0 ok, 1 errore, 2 uso errato, 3 configurazione non valida,\n\
                  4 non trovato, 5 non avviabile, 6 porta o motore occupato, 7 avvio fallito."
)]
struct Cli {
    /// Uscita in JSON
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Importa i profili esistenti e cerca pesi nuovi
    Scan,
    /// Elenca i modelli
    List,
    /// Mostra un modello
    Show { id: String },
    /// Aggiunge o aggiorna un manifesto
    Add(AddArgs),
    /// Controlla manifesti e file
    Validate {
        id: Option<String>,
        #[arg(long, conflicts_with = "id")]
        all: bool,
    },
    /// Avvia, fa una richiesta di prova e ferma
    Test { id: String },
    /// Avvia un modello e lo lascia acceso
    Start { id: String },
    /// Ferma il modello avviato da qui o dall'app
    Stop,
    /// Stato, valori dal vivo e motori esterni
    Status,
    /// Misura la velocità di un modello e la salva nello storico
    Bench { id: String },
    /// Toglie il manifesto, mai i pesi
    Remove { id: String },
    /// Harness: elenco, configurazione, ripristino, apertura
    #[command(subcommand)]
    Harness(HarnessCmd),
    /// Controlla il programma e il PC
    Doctor,
    /// Stampa lo schema del manifesto
    Schema,
    /// Usati da installazione e disinstallazione
    #[command(name = "__path", hide = true)]
    Path {
        #[arg(value_parser = ["add", "remove"])]
        action: String,
        dir: String,
    },
    #[command(name = "__running", hide = true)]
    Running,
    #[command(name = "__remove-data", hide = true)]
    RemoveData,
    #[command(name = "__supervise", hide = true)]
    Supervise { id: String },
}

#[derive(Subcommand)]
enum HarnessCmd {
    /// Harness installati e come si collegano
    List,
    /// Configurazione permanente (facoltativa): senza --apply mostra solo l'anteprima
    Setup {
        id: String,
        #[arg(long)]
        model: String,
        #[arg(long)]
        apply: bool,
    },
    /// Rimette il file di configurazione com'era prima
    Restore { id: String },
    /// Apre l'harness in questo terminale, collegato al modello attivo
    Open {
        id: String,
        /// Cartella di lavoro
        #[arg(long)]
        cwd: PathBuf,
        /// Nessuna richiesta di permesso: vale solo per questa sessione
        #[arg(long)]
        full_access: bool,
        /// Argomenti passati all'harness, dopo --
        #[arg(last = true)]
        args: Vec<String>,
    },
}

#[derive(Args)]
#[group(required = true, multiple = false)]
struct AddArgs {
    /// Manifesto JSON
    #[arg(long)]
    file: Option<PathBuf>,
    /// File .gguf o cartella di un profilo esistente
    #[arg(long)]
    from: Option<PathBuf>,
}

/// Risultato di un comando: testo per le persone, JSON per le macchine.
struct Output {
    json: Value,
    text: String,
    code: u8,
}

fn output(json: impl serde::Serialize, text: impl Into<String>) -> Result<Output> {
    Ok(Output {
        json: serde_json::to_value(json).expect("serializzabile"),
        text: text.into(),
        code: 0,
    })
}

fn exit_code(error: &AppError) -> u8 {
    match error.code.as_str() {
        "config-invalid" | "unsupported" => 3,
        "not-found" => 4,
        "engine-missing" | "model-file-missing" | "model-part-missing" => 5,
        "port-conflict" | "busy" => 6,
        "start-failed" => 7,
        _ => 1,
    }
}

fn main() -> ExitCode {
    win::run_ctrl_c_helper();
    let cli = Cli::parse();
    match run(cli.command) {
        Ok(out) => {
            if cli.json {
                println!("{}", out.json);
            } else {
                println!("{}", out.text);
            }
            ExitCode::from(out.code)
        }
        Err(error) => {
            if cli.json {
                println!("{}", json!({ "error": error }));
            } else {
                eprintln!("Errore: {error}");
            }
            ExitCode::from(exit_code(&error))
        }
    }
}

fn core() -> Core {
    let helper = std::env::current_exe().ok();
    Core::new(Dirs::from_env(), helper, Arc::new(|_| {}))
}

/// Primo uso: nessun catalogo, si importano i profili esistenti.
fn first_import(core: &Core) -> Result<()> {
    if !core.catalog.dirs.models().exists() {
        core.catalog.sync()?;
    }
    Ok(())
}

fn line(entry: &ModelEntry) -> String {
    let mark = if entry.startable { "ok " } else { "NO " };
    let issues: Vec<&str> = entry.issues.iter().map(|i| i.message.as_str()).collect();
    format!(
        "{mark}{:<34} {:<9} {}",
        entry.manifest.id,
        format!("{:?}", entry.manifest.engine).to_lowercase(),
        issues.join(" | ")
    )
}

fn details(entry: &ModelEntry) -> String {
    let m = &entry.manifest;
    let mut out = format!(
        "{}\n{}\nAvvio: {} {}\nEndpoint: http://{}:{} ({})",
        line(entry),
        m.name,
        m.launch.exe,
        m.launch.args.join(" "),
        m.endpoint.host,
        m.endpoint.port,
        m.endpoint.served_model
    );
    for issue in &entry.issues {
        out += &format!("\n- {}", issue.message);
        if let Some(fix) = &issue.fix {
            out += &format!("\n  Rimedio: {fix}");
        }
    }
    out
}

fn run(command: Cmd) -> Result<Output> {
    match command {
        Cmd::Scan => {
            let core = core();
            let summary = core.catalog.sync()?;
            let found = core.discover_models();
            let mut text = format!(
                "Aggiunti: {}. Aggiornati: {}. Pesi senza manifesto: {}.",
                summary.added.len(),
                summary.updated.len(),
                found.len()
            );
            for d in &found {
                text += &format!("\n  {}", d.path);
            }
            for e in &summary.errors {
                text += &format!("\n  non importato: {e}");
            }
            output(
                json!({ "added": summary.added, "updated": summary.updated,
                        "errors": summary.errors, "discovered": found }),
                text,
            )
        }
        Cmd::List => {
            let core = core();
            first_import(&core)?;
            let models = core.list_models();
            let text: Vec<String> = models.iter().map(line).collect();
            output(&models, text.join("\n"))
        }
        Cmd::Show { id } => {
            let core = core();
            first_import(&core)?;
            let entry = core.entry(&id)?;
            let text = details(&entry);
            output(entry, text)
        }
        Cmd::Add(args) => add(args),
        Cmd::Validate { id, all } => validate(id, all),
        Cmd::Test { id } => test(&id),
        Cmd::Bench { id } => bench(&id),
        Cmd::Start { id } => start(&id),
        Cmd::Stop => {
            let core = core();
            core.stop_model()?;
            output(
                json!({ "state": "idle" }),
                format!("Fermato ciò che {NAME} aveva avviato."),
            )
        }
        Cmd::Status => {
            let core = core();
            let run = core.get_run_state();
            let others = core.list_external_engines();
            let mut text = match &run {
                RunState::Ready {
                    model_id,
                    pid,
                    port,
                    ..
                } => format!(
                    "Pronto: {} (PID {pid}, porta {port})",
                    model_id.as_deref().unwrap_or("motore esterno")
                ),
                RunState::Starting {
                    model_id, phase, ..
                } => format!("{model_id}: {phase}"),
                RunState::Stopping { model_id } => format!("{model_id}: arresto in corso"),
                _ => format!("Nessun modello avviato da {NAME}"),
            };
            let (telemetry, requests) = live(&core);
            text += &live_text(telemetry.as_ref());
            for e in &others {
                text += &format!(
                    "\nMotore esterno: PID {} porta {} {}",
                    e.pid,
                    e.port,
                    e.served_model.as_deref().unwrap_or("")
                );
            }
            output(
                json!({ "run": run, "external": others,
                        "telemetry": telemetry, "requests": requests }),
                text,
            )
        }
        Cmd::Remove { id } => {
            core().remove_manifest(&id)?;
            output(
                json!({ "removed": id }),
                format!("Manifesto {id} rimosso. I pesi non sono stati toccati."),
            )
        }
        Cmd::Harness(command) => harness_command(command),
        Cmd::Doctor => doctor(),
        Cmd::Schema => {
            let schema: Value = serde_json::from_str(plancia_core::SCHEMA).expect("schema valido");
            output(schema, plancia_core::SCHEMA.trim_end())
        }
        Cmd::Path { action, dir } => {
            let changed = winsetup::edit_path(winsetup::ENVIRONMENT_KEY, &dir, action == "add")
                .map_err(|e| AppError::io("PATH non modificato", e))?;
            if changed {
                winsetup::announce_environment();
            }
            output(
                json!({ "changed": changed }),
                if changed {
                    "PATH aggiornato"
                } else {
                    "PATH invariato"
                },
            )
        }
        // usato da installazione e disinstallazione: 10 = c'è un motore di Prefyre acceso
        Cmd::Running => {
            let running = core().runner.engine().is_some();
            let mut out = output(json!({ "running": running }), "")?;
            out.code = if running { 10 } else { 0 };
            Ok(out)
        }
        Cmd::RemoveData => {
            // sempre e solo la cartella predefinita: una spostata con la variabile
            // d'ambiente può contenere altro
            let data = Dirs::from_env().home.join(brand::DATA_DIR);
            winsetup::remove_data(&data).map_err(|e| AppError::io("Dati non cancellati", e))?;
            output(json!({ "removed": data }), "Dati cancellati")
        }
        Cmd::Supervise { id } => supervise(&id),
    }
}

/** Due letture a un secondo di distanza: le velocità sono medie su quel tempo. */
fn live(core: &Core) -> (Option<TelemetryTick>, Vec<RequestRecord>) {
    let mut monitor = Monitor::new();
    // una lettura sola: non serve aprire il flusso di Basalt
    monitor.visible = false;
    monitor.sample(core);
    std::thread::sleep(Duration::from_secs(1));
    let tick = monitor.sample(core).tick;
    (tick, monitor.requests(10))
}

/** La stessa unità dell'app: 1 GB = 1024³ byte. */
fn gib(bytes: u64) -> f64 {
    bytes as f64 / (1u64 << 30) as f64
}

fn live_text(tick: Option<&TelemetryTick>) -> String {
    let Some(tick) = tick else {
        return String::new();
    };
    let show = |v: Option<f64>, digits: usize| v.map_or("n.d.".into(), |v| format!("{v:.digits$}"));
    let gb = |v: Option<u64>| show(v.map(gib), 1);
    let mut out = String::new();
    if let Some(g) = &tick.gpu {
        out += &format!(
            "\nGPU: {}% · {} °C · {} W · VRAM {}/{} GB",
            show(g.util_pct, 0),
            show(g.temp_c, 0),
            show(g.power_w, 0),
            gb(g.vram_used_bytes),
            gb(g.vram_total_bytes)
        );
    }
    let s = &tick.system;
    out += &format!(
        "\nCPU: {:.0}% · RAM {}/{} GB",
        s.cpu_pct,
        gb(Some(s.ram_used_bytes)),
        gb(Some(s.ram_total_bytes))
    );
    match &tick.inference {
        Some(i) => {
            let activity = match i.activity {
                Some(Activity::Idle) => "fermo",
                Some(Activity::Prefill) => "lettura del prompt",
                Some(Activity::Decode) => "generazione",
                None => "attività non detta dal motore",
            };
            out += &format!(
                "\nModello: {activity} · prefill {} tok/s · decode {} tok/s · contesto {}/{}",
                show(i.prefill_tps, 0),
                show(i.decode_tps, 1),
                i.context_used.map_or("n.d.".into(), |v| v.to_string()),
                i.context_total.map_or("n.d.".into(), |v| v.to_string())
            );
        }
        None => out += "\nModello: valori dal vivo non disponibili da questo motore",
    }
    out
}

fn bench(id: &str) -> Result<Output> {
    let core = core();
    first_import(&core)?;
    let started_here = matches!(
        core.get_run_state(),
        RunState::Idle | RunState::Failed { .. }
    );
    let mut last = String::new();
    let result = core.run_bench(id, &mut |p| {
        if p.phase != last {
            eprintln!("{}...", p.phase);
            last = p.phase;
        }
    });
    if started_here {
        // mai un motore avviato nel frattempo da un altro (l'app)
        core.runner.stop_mine(id)?;
    }
    let r = result?;
    let show = |v: Option<f64>| v.map_or("n.d.".into(), |v| format!("{v:.1}"));
    let text = format!(
        "{id}: prefill {} tok/s ({} token), decode {} tok/s ({} token), primo token dopo {} ms",
        show(r.prefill_tps),
        r.prompt_tokens,
        show(r.decode_tps),
        r.output_tokens,
        show(r.ttft_ms)
    );
    output(r, text)
}

fn add(args: AddArgs) -> Result<Output> {
    let core = core();
    // `new`: proposta da un file di pesi, che non deve sostituire un profilo
    let (manifests, new) = match (args.file, args.from) {
        (Some(file), _) => (vec![manifest::parse(&manifest::read_text(&file)?)?], false),
        (_, Some(from)) => from_path(&core, &from)?,
        _ => unreachable!("clap richiede --file o --from"),
    };
    // anche se il primo comando è «add», i profili esistenti vanno importati
    first_import(&core)?;
    let mut results = Vec::new();
    for m in &manifests {
        let (saved, entry) = if new {
            core.add_manifest(m)?
        } else {
            core.save_manifest(m)?
        };
        let result = match saved {
            Saved::Created => "created",
            Saved::Updated => "updated",
            Saved::Unchanged => "unchanged",
        };
        results.push(json!({ "id": m.id, "result": result, "issues": entry.issues }));
    }
    let text = results
        .iter()
        .map(|r| {
            format!(
                "{}: {}",
                r["id"].as_str().unwrap_or(""),
                r["result"].as_str().unwrap_or("")
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    match results.len() {
        1 => output(results.remove(0), text),
        _ => output(results, text),
    }
}

fn from_path(core: &Core, from: &Path) -> Result<(Vec<ModelManifest>, bool)> {
    let full = std::path::absolute(from).map_err(|e| AppError::io("Percorso non valido", e))?;
    if !full.exists() {
        return Err(AppError::new(
            "not-found",
            format!("Percorso inesistente: {}", full.display()),
        ));
    }
    let wanted = full.to_string_lossy().to_lowercase();
    let under = |p: &str| {
        let p = p.to_lowercase();
        p == wanted || p.starts_with(&format!("{}\\", wanted.trim_end_matches('\\')))
    };
    let mut found: Vec<ModelManifest> = importers::scan(&Roots::from_home(&core.catalog.dirs.home))
        .manifests
        .into_iter()
        .filter(|m| {
            m.engine_config_path.as_deref().is_some_and(under)
                || m.model_files.iter().any(|f| under(f))
        })
        .collect();
    let new = found.is_empty();
    if new {
        found.extend(
            core.catalog
                .discover(
                    &[full.parent().unwrap_or(&full).to_path_buf()],
                    plancia_core::gpu::vram().map(|v| v.1),
                )
                .into_iter()
                .filter(|d| under(&d.path))
                .filter_map(|d| d.suggested_manifest),
        );
    }
    if found.is_empty() {
        return Err(AppError::new(
            "unsupported",
            format!(
                "Nessun manifesto ricavabile da questo percorso: scrivilo a mano ({CLI} schema)"
            ),
        ));
    }
    Ok((found, new))
}

fn validate(id: Option<String>, all: bool) -> Result<Output> {
    let core = core();
    first_import(&core)?;
    let entries = match id {
        Some(id) => vec![core.entry(&id)?],
        None if all => core.list_models(),
        None => return Err(AppError::new("config-invalid", "Indica un id oppure --all")),
    };
    let has = |code: IssueCode| {
        entries
            .iter()
            .any(|e| e.issues.iter().any(|i| i.code == code))
    };
    let code = if has(IssueCode::ConfigInvalid) {
        3
    } else if entries.iter().any(|e| !e.startable) {
        5
    } else {
        0
    };
    let report: Vec<Value> = entries
        .iter()
        .map(|e| json!({ "id": e.manifest.id, "startable": e.startable, "issues": e.issues }))
        .collect();
    let text: Vec<String> = entries.iter().map(line).collect();
    let mut out = output(report, text.join("\n"))?;
    out.code = code;
    Ok(out)
}

fn failed(state: RunState) -> AppError {
    match state {
        RunState::Failed {
            message, log_tail, ..
        } => {
            let mut error = AppError::new("start-failed", message);
            error.detail = Some(log_tail.join("\n"));
            error
        }
        _ => AppError::new("start-failed", "Avvio interrotto"),
    }
}

fn test(id: &str) -> Result<Output> {
    let core = core();
    first_import(&core)?;
    if core.get_run_state() != RunState::Idle {
        return Err(AppError::new(
            "busy",
            format!("C'è già un modello avviato: fermalo con {CLI} stop"),
        ));
    }
    let began = Instant::now();
    core.start_model(id)?;
    let state = core.runner.wait_settled(Duration::from_secs(1200));
    if !matches!(state, RunState::Ready { .. }) {
        return Err(failed(state));
    }
    let load_seconds = began.elapsed().as_secs_f64();
    let manifest = core.live_manifest(id)?;
    let asked = Instant::now();
    let reply = chat(&manifest);
    let vram = gpu::vram().map(|v| v.0);
    core.stop_model()?;
    let (reply, reasoning) = reply?;
    let seconds = asked.elapsed().as_secs_f64();
    let text = format!(
        "Pronto in {load_seconds:.1} s. Risposta in {seconds:.1} s: {reply:?}. Modello fermato."
    );
    output(
        json!({ "id": id, "loadSeconds": load_seconds, "replySeconds": seconds,
                "reply": reply, "reasoning": reasoning, "vramUsedBytes": vram }),
        text,
    )
}

fn chat(manifest: &ModelManifest) -> Result<(String, Option<String>)> {
    let fail =
        |e: String| AppError::new("start-failed", "La richiesta di prova è fallita").detail(e);
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(600)))
        .build()
        .into();
    let body = json!({
        "model": manifest.endpoint.served_model,
        "messages": [{ "role": "user", "content": "Rispondi solo con: OK" }],
        "max_tokens": 512,
        "stream": false
    });
    let mut response = agent
        .post(&format!(
            "http://127.0.0.1:{}/v1/chat/completions",
            manifest.endpoint.port
        ))
        .header("content-type", "application/json")
        .send(body.to_string())
        .map_err(|e| fail(e.to_string()))?;
    let text = response
        .body_mut()
        .read_to_string()
        .map_err(|e| fail(e.to_string()))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| fail(e.to_string()))?;
    let message = &value["choices"][0]["message"];
    if !message.is_object() {
        return Err(fail(text));
    }
    let reasoning = message["reasoning_content"]
        .as_str()
        .or_else(|| message["reasoning"].as_str());
    Ok((
        message["content"].as_str().unwrap_or("").to_string(),
        reasoning.map(str::to_string),
    ))
}

/** Esito di un supervisore: un file per processo, così non si sovrascrivono. */
fn result_file(dirs: &Dirs, supervisor: u32) -> PathBuf {
    dirs.data.join(format!("supervisor-{supervisor}.json"))
}

fn spawn_supervisor(id: &str) -> Result<std::process::Child> {
    let exe = std::env::current_exe().map_err(|e| AppError::io("Eseguibile non trovato", e))?;
    let mut command = Command::new(exe);
    command
        .args(["__supervise", id])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    win::spawn_detached(&mut command).map_err(|e| AppError::io("Supervisore non avviato", e))
}

/**
 * Se `id` è già in avvio si attende quello; altrimenti un supervisore staccato
 * avvia e possiede il motore.
 */
fn start(id: &str) -> Result<Output> {
    let core = core();
    first_import(&core)?;
    // avviso prima dell'avvio: non blocca
    if let Ok(entry) = core.entry(id) {
        for issue in entry
            .issues
            .iter()
            .filter(|i| i.code == IssueCode::MemoryRisk)
        {
            eprintln!("Attenzione: {}", issue.message);
        }
    }
    let ready_output = |state: RunState, supervisor: Option<u32>| {
        let mut value = serde_json::to_value(&state).expect("serializzabile");
        value["supervisorPid"] = supervisor.into();
        let port = value["port"].clone();
        output(
            value,
            format!("Pronto: {id} sulla porta {port}. Per fermarlo: {CLI} stop"),
        )
    };
    let current = core.get_run_state();
    let loading = matches!(&current, RunState::Starting { model_id, .. } if model_id == id);
    let mut child = None;
    if !loading {
        if matches!(&current, RunState::Ready { model_id, .. } if model_id.as_deref() == Some(id)) {
            return ready_output(current, None);
        }
        core.check_startable(id)?;
        child = Some(spawn_supervisor(id)?);
    }
    let supervisor = child.as_ref().map(|c| c.id());
    let mut lost = 0;
    // il nostro supervisore è uscito senza errori: qualcuno ha fermato il motore
    let mut stopped = false;
    loop {
        std::thread::sleep(Duration::from_millis(200));
        // prima il processo, poi lo stato: se è uscito, ciò che ha scritto si vede già
        let exited = child
            .as_mut()
            .is_some_and(|c| c.try_wait().ok().flatten().is_some());
        if exited {
            stopped = child
                .take()
                .and_then(|mut c| c.wait().ok())
                .is_some_and(|status| status.success());
            let file = result_file(&core.catalog.dirs, supervisor.unwrap_or_default());
            let written = std::fs::read_to_string(&file).unwrap_or_default();
            let _ = std::fs::remove_file(&file);
            if let Ok(error) = serde_json::from_str::<AppError>(&written) {
                return Err(error);
            }
        }
        let state = core.get_run_state();
        match &state {
            RunState::Ready { model_id, .. } if model_id.as_deref() == Some(id) => {
                // un supervisore uscito ha lasciato il motore a chi lo possedeva già
                return ready_output(state, child.as_ref().map(|c| c.id()));
            }
            _ if child.is_some() => {}
            RunState::Starting { model_id, .. } if model_id == id => lost = 0,
            RunState::Starting { model_id, .. }
            | RunState::Ready {
                model_id: Some(model_id),
                ..
            } => {
                return Err(AppError::new(
                    "busy",
                    format!("Avvio di {id} sostituito da quello di {model_id}"),
                ));
            }
            // la lettura può cadere mentre il file viene sostituito: si riprova
            _ if lost < 3 => lost += 1,
            _ if stopped => {
                return Err(AppError::new(
                    "start-failed",
                    format!("Avvio di {id} fermato prima che fosse pronto"),
                ));
            }
            _ => {
                let mut error = AppError::new("start-failed", "L'avvio in corso non è riuscito");
                error.detail = Some(runner::log_tail(&core.runner.log_file(id), 40).join("\n"));
                return Err(error);
            }
        }
    }
}

fn supervise(id: &str) -> Result<Output> {
    let core = core();
    let report = |error: AppError| {
        let text = serde_json::to_string(&error).expect("serializzabile");
        let file = result_file(&core.catalog.dirs, std::process::id());
        let _ = manifest::write_atomic(&file, text.as_bytes());
        error
    };
    core.start_model(id).map_err(&report)?;
    loop {
        match core.runner.state() {
            state @ RunState::Failed { .. } => return Err(report(failed(state))),
            _ if core.runner.active_model().is_none() => break,
            _ => std::thread::sleep(Duration::from_millis(200)),
        }
    }
    output(json!({}), "")
}

fn harness_command(command: HarnessCmd) -> Result<Output> {
    let core = core();
    first_import(&core)?;
    match command {
        HarnessCmd::List => {
            let all = core.list_harnesses();
            let text: Vec<String> = all
                .iter()
                .map(|h| {
                    format!(
                        "{:<17} {:<10} {}",
                        harness::slug(h.id),
                        match (h.installed, &h.version) {
                            (false, _) => "assente",
                            (true, Some(v)) => v,
                            (true, None) => "installato",
                        },
                        h.note.as_deref().unwrap_or("")
                    )
                })
                .collect();
            output(&all, text.join("\n"))
        }
        HarnessCmd::Setup { id, model, apply } => {
            let id = harness::parse_id(&id)?;
            let preview = core.preview_harness_setup(id, &model)?;
            if apply {
                let info = core.apply_harness_setup(id, &model, &preview.token)?;
                let text = format!("{} configurato per {model}.", info.name);
                return output(info, text);
            }
            let mut text: String = preview
                .files
                .iter()
                .map(|f| format!("{}\n{}\n", f.path, f.diff))
                .collect();
            text += if preview.files.is_empty() {
                "Nessuna modifica: è già così."
            } else {
                "Nulla è stato scritto: ripeti con --apply."
            };
            output(preview, text)
        }
        HarnessCmd::Restore { id } => {
            let info = core.restore_harness(harness::parse_id(&id)?)?;
            let text = info
                .note
                .clone()
                .unwrap_or_else(|| format!("{} ripristinato.", info.name));
            output(info, text)
        }
        HarnessCmd::Open {
            id,
            cwd,
            full_access,
            args,
        } => {
            let id = harness::parse_id(&id)?;
            let cwd = std::path::absolute(cwd).map_err(|e| AppError::io("Cartella", e))?;
            let (launch, _) = core.harness_launch(id, &cwd.to_string_lossy(), full_access)?;
            // Ctrl+C arriva anche all'harness, che lo gestisce: qui si aspetta
            // che esca, per poter poi cancellare i file della sessione
            win::hold_ctrl_c();
            let status = Command::new(&launch.exe)
                .args(&launch.args)
                .args(args)
                .current_dir(&launch.cwd)
                .env_clear()
                .envs(launch.environment())
                .status();
            launch.cleanup();
            let status = status.map_err(|e| AppError::io("L'harness non parte", e))?;
            let code = status.code().unwrap_or(1);
            let mut out = output(json!({ "exitCode": code }), "")?;
            out.code = u8::from(code != 0);
            Ok(out)
        }
    }
}

fn doctor() -> Result<Output> {
    let core = core();
    let dirs = &core.catalog.dirs;
    let probe_file = dirs.data.join(".prova");
    let writable = manifest::write_atomic(&probe_file, b"x").is_ok();
    let _ = std::fs::remove_file(&probe_file);
    // sola lettura: l'importazione non scrive nulla
    let scan = importers::scan(&Roots::from_home(&dirs.home));
    let models = core.list_models();
    let blocked: Vec<Value> = models
        .iter()
        .filter(|m| !m.startable)
        .map(|m| json!({ "id": m.manifest.id, "issues": m.issues }))
        .collect();
    let state_copies = store::corrupted_copies(&dirs.data);
    let gpu = gpu::sample();
    let others = core.list_external_engines();
    let log = match core.get_run_state() {
        RunState::Ready {
            model_id: Some(model_id),
            ..
        } => runner::log_tail(&core.runner.log_file(&model_id), 5),
        _ => Vec::new(),
    };
    let engines = external::listening()
        .iter()
        .filter(|p| external::classify(&p.name, &p.command).is_some())
        .count();
    let text = format!(
        "Cartella dati: {} ({})\nGPU: {}\nProfili riconosciuti: {} (errori: {})\n\
         Modelli nel catalogo: {} ({} non avviabili)\nMotori in ascolto: {engines}",
        dirs.data.display(),
        if writable {
            "scrivibile"
        } else {
            "NON scrivibile"
        },
        gpu.as_ref().map_or("non disponibile".into(), |g| format!(
            "{} driver {}",
            g.name, g.driver
        )),
        scan.manifests.len(),
        scan.errors.len(),
        models.len(),
        blocked.len(),
    );
    let text = state_copies.iter().fold(text, |text, copy| {
        format!(
            "{text}\nAttenzione: file illeggibile conservato in {}",
            copy.display()
        )
    });
    let mut out = output(
        json!({
            "ok": writable,
            "version": env!("CARGO_PKG_VERSION"),
            "dataDir": dirs.data,
            "dataWritable": writable,
            "gpu": gpu,
            "ramTotalBytes": win::total_ram(),
            "recognizedProfiles": scan.manifests.len(),
            "importErrors": scan.errors,
            "corruptedStateCopies": state_copies,
            "models": models.len(),
            "notStartable": blocked,
            "run": core.get_run_state(),
            "externalEngines": others,
            "logTail": log,
        }),
        text,
    )?;
    out.code = u8::from(!writable);
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn la_memoria_ha_la_stessa_unita_dell_app() {
        assert_eq!(format!("{:.1}", super::gib(8_589_934_592)), "8.0");
    }

    #[test]
    fn il_comando_ha_il_nome_di_brand() {
        assert_eq!(env!("CARGO_BIN_NAME"), plancia_core::brand::CLI);
    }
}
