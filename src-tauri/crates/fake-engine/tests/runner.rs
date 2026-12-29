//! Runner provato con il finto motore: processi veri, porte vere.
use plancia_core::brand;
use plancia_core::catalog::Dirs;
use plancia_core::runner::{Event, Runner, RunnerOptions};
use plancia_core::types::*;
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const FAKE: &str = env!("CARGO_BIN_EXE_fake-engine");

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn model(id: &str, port: u16, extra: &[&str]) -> ModelManifest {
    let mut args = vec!["--port".to_string(), port.to_string()];
    args.extend(extra.iter().map(|s| s.to_string()));
    ModelManifest {
        schema_version: 1,
        id: id.into(),
        name: id.into(),
        description: None,
        engine: EngineKind::Custom,
        model_files: vec![],
        engine_config_path: None,
        launch: LaunchSpec {
            exe: FAKE.into(),
            args,
            cwd: None,
            env: [("PROVA".to_string(), "è-%USERNAME%".to_string())].into(),
        },
        endpoint: Endpoint {
            host: "127.0.0.1".into(),
            port: port.into(),
            health_path: "/health".into(),
            served_model: "finto".into(),
            openai: true,
            anthropic: false,
        },
        settings: Default::default(),
        capabilities: Default::default(),
        quantization: None,
        tags: vec![],
    }
}

struct Env {
    dirs: Dirs,
    events: Arc<Mutex<Vec<Event>>>,
    _dir: tempfile::TempDir,
}

impl Env {
    fn new() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("Utente Città");
        Env {
            dirs: Dirs {
                data: home.join(brand::DATA_DIR),
                home,
            },
            events: Default::default(),
            _dir: dir,
        }
    }
    fn runner(&self, timeout_ms: u64) -> Runner {
        let events = self.events.clone();
        Runner::new(
            self.dirs.clone(),
            RunnerOptions {
                start_timeout: Some(Duration::from_millis(timeout_ms)),
                poll: Duration::from_millis(50),
                stop_grace: Duration::from_millis(300),
                ..Default::default()
            },
            Arc::new(move |e| events.lock().unwrap().push(e)),
        )
    }
}

#[test]
fn pronto_dice_la_porta_su_cui_il_motore_ascolta() {
    let env = Env::new();
    let runner = env.runner(10_000);
    let port = free_port();
    runner.start(&model("p", port, &[])).unwrap();
    let state = settle(&runner);
    assert_eq!(serde_json::to_value(&state).unwrap()["port"], port);
    runner.stop().unwrap();
}

fn listening(port: u16) -> bool {
    plancia_core::win::listeners()
        .iter()
        .any(|l| l.port == port)
}

fn alive(pid: u32) -> bool {
    plancia_core::win::process_alive(pid)
}

fn eventually(what: &str, check: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(10);
    while !check() {
        assert!(Instant::now() < end, "scaduto: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn starts(env: &Env) -> usize {
    let events = env.events.lock().unwrap();
    events
        .iter()
        .filter(|e| matches!(e, Event::Log(l) if l.contains("fake-engine: avvio")))
        .count()
}

fn settle(r: &Runner) -> RunState {
    r.wait_settled(Duration::from_secs(20))
}

fn ready_pid(state: RunState) -> u32 {
    match state {
        RunState::Ready {
            pid, owned: true, ..
        } => pid,
        other => panic!("atteso pronto, ho {other:?}"),
    }
}

#[test]
fn pronto_poi_arresto() {
    let env = Env::new();
    let runner = env.runner(10_000);
    let port = free_port();
    runner
        .start(&model("a", port, &["--delay-ms", "300"]))
        .unwrap();
    assert!(matches!(runner.state(), RunState::Starting { .. }));
    let pid = ready_pid(settle(&runner));
    assert!(listening(port));
    runner.stop().unwrap();
    assert_eq!(runner.state(), RunState::Idle);
    assert!(!alive(pid));
    assert!(!listening(port));
    assert!(!env.dirs.data.join("run.json").exists());

    let events = env.events.lock().unwrap();
    let logs: Vec<&str> = events
        .iter()
        .filter_map(|e| match e {
            Event::Log(l) => Some(l.as_str()),
            _ => None,
        })
        .collect();
    let user = std::env::var("USERNAME").unwrap();
    assert!(
        logs.contains(&format!("fake-engine: PROVA=è-{user}").as_str()),
        "{logs:?}"
    );
    let state = plancia_core::store::load(&env.dirs.data);
    assert!(state.models["a"].last_tested_at.is_some());
}

#[test]
fn crash_in_caricamento() {
    let env = Env::new();
    let runner = env.runner(10_000);
    runner
        .start(&model("a", free_port(), &["--mode", "crash"]))
        .unwrap();
    match settle(&runner) {
        RunState::Failed {
            exit_code,
            log_tail,
            message,
            ..
        } => {
            assert_eq!(exit_code, Some(3));
            assert!(log_tail.iter().any(|l| l.contains("memoria esaurita")));
            assert!(!message.is_empty());
        }
        other => panic!("{other:?}"),
    }
    let state = plancia_core::store::load(&env.dirs.data);
    assert!(state.models["a"].last_start_error.is_some());
}

#[test]
fn blocco_e_caricamento_infinito_scadono() {
    for mode in ["hang", "loading", "unloaded"] {
        let env = Env::new();
        let runner = env.runner(1_500);
        let port = free_port();
        runner.start(&model("a", port, &["--mode", mode])).unwrap();
        let state = settle(&runner);
        assert!(
            matches!(&state, RunState::Failed { message, .. } if message.contains("non è pronto")),
            "{mode}: {state:?}"
        );
        eventually("porta libera", || !listening(port));
        if mode == "loading" {
            assert!(env.events.lock().unwrap().iter().any(|e| matches!(
                e,
                Event::State(RunState::Starting { progress: Some(p), .. }) if (*p - 0.4).abs() < 1e-6
            )));
        }
    }
}

#[test]
fn porta_occupata_nessuna_chiusura() {
    let env = Env::new();
    let runner = env.runner(5_000);
    let owner = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = owner.local_addr().unwrap().port();
    let error = runner.start(&model("a", port, &[])).unwrap_err();
    assert_eq!(error.code, "port-conflict");
    assert!(error.message.contains(&port.to_string()));
    assert!(
        listening(port),
        "il programma del proprietario resta acceso"
    );
    assert_eq!(runner.state(), RunState::Idle);
}

#[test]
fn eseguibile_mancante() {
    let env = Env::new();
    let runner = env.runner(5_000);
    let mut m = model("a", free_port(), &[]);
    m.launch.exe = r"C:\niente\motore.exe".into();
    assert_eq!(runner.start(&m).unwrap_err().code, "engine-missing");
    assert_eq!(runner.state(), RunState::Idle);
}

#[test]
fn cambio_modello_e_arresto_durante_caricamento() {
    let env = Env::new();
    let runner = env.runner(10_000);
    let port = free_port();
    runner.start(&model("a", port, &[])).unwrap();
    let first = ready_pid(settle(&runner));
    // stessa porta: il secondo parte solo dopo che il primo l'ha liberata
    runner.start(&model("b", port, &[])).unwrap();
    let second = ready_pid(settle(&runner));
    assert!(!alive(first) && alive(second));
    runner
        .start(&model("c", free_port(), &["--mode", "hang"]))
        .unwrap();
    runner.stop().unwrap();
    assert_eq!(runner.state(), RunState::Idle);
    assert!(!alive(second));
}

#[test]
fn chiusura_del_proprietario_non_lascia_orfani() {
    let env = Env::new();
    let runner = env.runner(10_000);
    let port = free_port();
    runner.start(&model("a", port, &["--child"])).unwrap();
    let pid = ready_pid(settle(&runner));
    let child: u32 = std::fs::read_to_string(env.dirs.data.join("logs/a.log"))
        .unwrap()
        .lines()
        .find_map(|l| l.strip_prefix("fake-engine: figlio "))
        .unwrap()
        .parse()
        .unwrap();
    assert!(alive(child));
    drop(runner);
    eventually("processi chiusi", || !alive(pid) && !alive(child));
}

#[test]
fn app_e_cli_vedono_lo_stesso_motore() {
    let env = Env::new();
    let app = env.runner(10_000);
    let cli = env.runner(10_000);
    let port = free_port();
    app.start(&model("a", port, &[])).unwrap();
    let pid = ready_pid(settle(&app));
    assert_eq!(ready_pid(cli.state()), pid);
    // lo stesso modello non viene riavviato
    cli.start(&model("a", port, &[])).unwrap();
    assert!(alive(pid));
    cli.stop().unwrap();
    eventually("fermato dall'altro", || {
        !alive(pid) && app.state() == RunState::Idle
    });
}

// --- correzioni della revisione ---

use plancia_core::service::Core;

fn core(env: &Env) -> Core {
    Core::new(env.dirs.clone(), None, Arc::new(|_| {}))
}

/// Il finto motore con il nome di llama-server, così viene riconosciuto come motore.
fn as_llama_server(env: &Env) -> String {
    std::fs::create_dir_all(&env.dirs.home).unwrap();
    let path = env.dirs.home.join("llama-server.exe");
    std::fs::copy(FAKE, &path).unwrap();
    path.to_str().unwrap().into()
}

fn child_of(env: &Env, id: &str) -> u32 {
    let log = env.dirs.data.join("logs").join(format!("{id}.log"));
    std::fs::read_to_string(log)
        .unwrap()
        .lines()
        .find_map(|l| l.strip_prefix("fake-engine: figlio "))
        .unwrap()
        .parse()
        .unwrap()
}

// punto 1
#[test]
fn i_processi_del_nostro_motore_non_sono_esterni() {
    let env = Env::new();
    let core = core(&env);
    let (port, child_port) = (free_port(), free_port());
    let mut m = model("a", port, &["--child-port", &child_port.to_string()]);
    m.launch.exe = as_llama_server(&env);
    core.catalog.save(&m).unwrap();
    core.start_model("a").unwrap();
    let pid = ready_pid(core.runner.wait_settled(Duration::from_secs(20)));
    eventually("figlio in ascolto", || listening(child_port));
    let child = child_of(&env, "a");
    let ours = |core: &Core| {
        core.list_external_engines()
            .iter()
            .filter(|e| e.pid == pid || e.pid == child)
            .count()
    };
    assert_eq!(ours(&core), 0, "figlio o motore fra gli esterni");
    // la porta nel manifesto cambia mentre il motore gira
    let mut moved = model("a", free_port(), &[]);
    moved.launch.exe = m.launch.exe.clone();
    core.catalog.save(&moved).unwrap();
    assert_eq!(ours(&core), 0, "dopo il cambio di porta");
    assert_eq!(core.stop_external(pid).unwrap_err().code, "not-found");
    assert_eq!(core.stop_external(child).unwrap_err().code, "not-found");
    assert!(alive(pid) && alive(child));
    core.stop_model().unwrap();
}

// punto 3
#[test]
fn l_aggancio_ha_la_precedenza_su_un_avvio_fallito() {
    let env = Env::new();
    let core = core(&env);
    core.catalog
        .save(&model("rotto", free_port(), &["--mode", "crash"]))
        .unwrap();
    core.start_model("rotto").unwrap();
    let state = core.runner.wait_settled(Duration::from_secs(20));
    assert!(matches!(state, RunState::Failed { .. }), "{state:?}");
    let port = free_port();
    let mut external = std::process::Command::new(as_llama_server(&env))
        .args(["--port", &port.to_string()])
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    eventually("motore esterno in ascolto", || listening(port));
    core.attach_external(external.id()).unwrap();
    let state = core.get_run_state();
    let _ = external.kill();
    let _ = external.wait();
    assert!(
        matches!(&state, RunState::Ready { owned: false, pid, .. } if *pid == external.id()),
        "{state:?}"
    );
}

// punto 5
#[test]
fn il_precarico_di_ollama_non_blocca_l_arresto() {
    let env = Env::new();
    let runner = env.runner(60_000);
    let mut m = model("o", free_port(), &["--mode", "slow-preload"]);
    m.engine = EngineKind::Ollama;
    runner.start(&m).unwrap();
    eventually(
        "precarico in corso",
        || matches!(runner.state(), RunState::Starting { phase, .. } if phase.contains("modello")),
    );
    std::thread::sleep(Duration::from_millis(300));
    let began = Instant::now();
    runner.stop().unwrap();
    assert!(
        began.elapsed() < Duration::from_secs(5),
        "{:?}",
        began.elapsed()
    );
    assert_eq!(runner.state(), RunState::Idle);
}

// punto 6
#[test]
fn avvii_in_gara_fra_processi() {
    let env = Env::new();
    let a = env.runner(30_000);
    a.start(&model("a", free_port(), &[])).unwrap();
    ready_pid(settle(&a));
    let (b, c) = (env.runner(30_000), env.runner(30_000));
    let began = Instant::now();
    let slow = ["--delay-ms", "1500"];
    std::thread::scope(|s| {
        let one = s.spawn(|| b.start(&model("b", free_port(), &slow)));
        let two = s.spawn(|| c.start(&model("c", free_port(), &slow)));
        one.join().unwrap().unwrap();
        two.join().unwrap().unwrap();
    });
    assert!(
        began.elapsed() < Duration::from_secs(20),
        "{:?}",
        began.elapsed()
    );
    eventually(
        "uno solo pronto",
        || matches!(&b.state(), RunState::Ready { model_id, .. } if model_id.as_deref() != Some("a")),
    );
}

#[test]
fn due_avvii_insieme_dello_stesso_modello_non_si_riavviano() {
    for _ in 0..5 {
        let env = Env::new();
        let (a, b) = (env.runner(30_000), env.runner(30_000));
        let m = model("a", free_port(), &["--delay-ms", "500"]);
        std::thread::scope(|s| {
            let one = s.spawn(|| a.start(&m));
            let two = s.spawn(|| b.start(&m));
            one.join().unwrap().unwrap();
            two.join().unwrap().unwrap();
        });
        eventually("pronto", || matches!(a.state(), RunState::Ready { .. }));
        // il motore è partito una volta sola: nessun arresto e un solo avvio
        eventually("registro", || starts(&env) >= 1);
        assert_eq!(starts(&env), 1);
        assert!(!env
            .events
            .lock()
            .unwrap()
            .iter()
            .any(|e| matches!(e, Event::State(RunState::Stopping { .. }))));
        // un solo proprietario: l'altro non ha avviato nulla
        assert_eq!(
            usize::from(a.active_model().is_some()) + usize::from(b.active_model().is_some()),
            1
        );
    }
}

// punto 8
#[test]
fn niente_pronto_fantasma_dopo_un_crash() {
    let env = Env::new();
    std::fs::create_dir_all(&env.dirs.data).unwrap();
    std::fs::write(
        env.dirs.data.join("run.json"),
        r#"{"state":"ready","modelId":"a","startedAt":"x","readyAt":"x","pid":4000000,"owned":true,
            "engine":{"pid":4000000,"createdAt":1,"port":1}}"#,
    )
    .unwrap();
    // un'altra lettura in corso tiene il blocco per un istante
    let _probe = plancia_core::store::try_lock(&env.dirs.data.join("run.lock")).unwrap();
    assert_eq!(env.runner(1000).state(), RunState::Idle);
}

// contratto: motore esterno sconosciuto, e stacco che non lo chiude
#[test]
fn stacco_senza_chiudere_il_motore_esterno() {
    let env = Env::new();
    let core = core(&env);
    let port = free_port();
    let mut external = std::process::Command::new(as_llama_server(&env))
        .args(["--port", &port.to_string()])
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    eventually("motore esterno in ascolto", || listening(port));
    let attached = core.attach_external(external.id()).unwrap();
    core.detach_external();
    let after = core.get_run_state();
    let still_alive = alive(external.id());
    let _ = external.kill();
    let _ = external.wait();
    let value = serde_json::to_value(attached).unwrap();
    assert!(
        value["modelId"].is_null() && value["readyAt"].is_null(),
        "{value}"
    );
    assert_eq!(after, RunState::Idle);
    assert!(still_alive);
}

#[test]
fn staccato_un_aggancio_non_torna_il_vecchio_fallimento() {
    let env = Env::new();
    let core = core(&env);
    let crash = model("a", free_port(), &["--mode", "crash"]);
    core.runner.start(&crash).unwrap();
    assert!(matches!(settle(&core.runner), RunState::Failed { .. }));

    let port = free_port();
    let mut external = std::process::Command::new(as_llama_server(&env))
        .args(["--port", &port.to_string()])
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    eventually("esterno in ascolto", || listening(port));
    core.attach_external(external.id()).unwrap();
    core.detach_external();
    assert_eq!(core.get_run_state(), RunState::Idle);
    external.kill().unwrap();
    external.wait().unwrap();
}

#[test]
fn un_nipote_resta_del_motore_anche_senza_il_genitore() {
    let env = Env::new();
    let core = core(&env);
    let grandchild = free_port();
    core.catalog
        .save(&model("nipote", grandchild, &[]))
        .unwrap();
    let m = model(
        "a",
        free_port(),
        &["--orphan-port", &grandchild.to_string()],
    );
    core.runner.start(&m).unwrap();
    assert!(matches!(settle(&core.runner), RunState::Ready { .. }));
    eventually("nipote in ascolto", || listening(grandchild));
    assert!(core
        .list_external_engines()
        .iter()
        .all(|e| u32::from(e.port) != u32::from(grandchild)));
    assert!(!core.probe().busy_ports.contains(&grandchild));
    core.stop_model().unwrap();
    eventually("nipote chiuso", || !listening(grandchild));
}

/// Il telemetria legge il registro di un motore avviato da un altro processo.
#[test]
fn il_fallimento_di_un_altro_processo_si_vede() {
    let env = Env::new();
    let watcher = env.runner(5_000);
    let owner = env.runner(5_000);
    owner
        .start(&model(
            "a",
            free_port(),
            &["--mode", "crash", "--delay-ms", "200"],
        ))
        .unwrap();
    assert!(matches!(settle(&owner), RunState::Failed { .. }));
    drop(owner);
    match watcher.state() {
        RunState::Failed { log_tail, .. } => {
            assert!(log_tail.iter().any(|l| l.contains("errore fatale")))
        }
        other => panic!("{other:?}"),
    }
    // chi parte dopo non eredita il fallimento
    assert_eq!(env.runner(5_000).state(), RunState::Idle);
    watcher.stop().unwrap();
    assert_eq!(watcher.state(), RunState::Idle);
}
