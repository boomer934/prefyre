//! Punti della revisione di B2 che vogliono processi veri.
use plancia_core::brand;
use plancia_core::catalog::Dirs;
use plancia_core::service::Core;
use plancia_core::telemetry::{Monitor, Shared};
use plancia_core::types::*;
use std::net::TcpListener;
use std::sync::Arc;
use std::time::{Duration, Instant};

const FAKE: &str = env!("CARGO_BIN_EXE_fake-engine");
const WAIT: Duration = Duration::from_secs(20);

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

struct Env {
    dirs: Dirs,
    _dir: tempfile::TempDir,
}

impl Env {
    fn new() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().to_path_buf();
        Env {
            dirs: Dirs {
                data: home.join(brand::DATA_DIR),
                home,
            },
            _dir: dir,
        }
    }
    fn core(&self) -> Core {
        Core::new(self.dirs.clone(), None, Arc::new(|_| {}))
    }
}

fn add(core: &Core, id: &str, extra: &[&str]) -> ModelManifest {
    let port = free_port();
    let mut args = vec!["--port".to_string(), port.to_string()];
    args.extend(extra.iter().map(|s| s.to_string()));
    let m = ModelManifest {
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
            env: [
                ("OLLAMA_DEBUG", "1"),
                ("OLLAMA_DEBUG_LOG_REQUESTS", "1"),
                ("LLAMA_ARG_LOG_VERBOSITY", "5"),
            ]
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .into(),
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
    };
    core.catalog.save(&m).unwrap();
    m
}

fn start(core: &Core, id: &str) {
    core.start_model(id).unwrap();
    let state = core.runner.wait_settled(WAIT);
    assert!(matches!(state, RunState::Ready { .. }), "{state:?}");
}

#[test]
fn p7_la_prova_di_a_non_prende_i_numeri_di_b() {
    let env = Env::new();
    let core = Arc::new(env.core());
    let a = add(&core, "a", &["--delay-ms", "1500"]);
    // B sulla stessa porta di A: la risposta che arriva lì è la sua
    let mut b = add(&core, "b", &[]);
    b.endpoint.port = a.endpoint.port;
    b.launch.args = vec!["--port".into(), a.endpoint.port.to_string()];
    core.catalog.save(&b).unwrap();
    let swapper = core.clone();
    let swap = std::thread::spawn(move || {
        while !matches!(swapper.get_run_state(), RunState::Starting { .. }) {
            std::thread::sleep(Duration::from_millis(20));
        }
        swapper.start_model("b").unwrap();
    });
    let result = core.run_bench("a", &mut |_| {});
    swap.join().unwrap();
    core.stop_model().unwrap();
    assert!(result.is_err(), "{result:?}");
    assert!(core.list_bench().is_empty());
}

#[test]
fn p8_le_variabili_dei_prompt_non_passano_al_motore() {
    let env = Env::new();
    let core = env.core();
    add(&core, "a", &[]);
    start(&core, "a");
    let log = std::fs::read_to_string(core.runner.log_file("a")).unwrap();
    core.stop_model().unwrap();
    assert!(
        !log.contains("OLLAMA_DEBUG") && !log.contains("LOG_VERBOSITY"),
        "{log}"
    );
}

#[test]
fn p10_lo_storico_vecchio_si_legge_e_le_copie_restano() {
    let env = Env::new();
    let core = env.core();
    add(&core, "a", &[]);
    start(&core, "a");
    let path = env.dirs.data.join("bench.json");
    let old = r#"[{"id":"x","modelId":"a","at":"t","engineVersion":null,"promptTokens":1,
        "outputTokens":1,"prefillTps":null,"decodeTps":null,"ttftMs":null,
        "peakTempC":null,"peakVramBytes":null}]"#;
    std::fs::write(&path, old).unwrap();
    assert_eq!(core.list_bench().len(), 1);
    for _ in 0..2 {
        std::fs::write(&path, "{rotto").unwrap();
        core.run_bench("a", &mut |_| {}).unwrap();
    }
    // presente ma illeggibile: non va riscritto
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert!(core.run_bench("a", &mut |_| {}).is_err());
    core.stop_model().unwrap();
    assert_eq!(
        plancia_core::store::corrupted_copies(&env.dirs.data).len(),
        2
    );
}

#[test]
fn p12_un_motore_muto_non_blocca_lo_storico() {
    let env = Env::new();
    let core = env.core();
    let mut m = add(&core, "a", &["--mode", "mute"]);
    m.engine = EngineKind::Llamacpp;
    m.launch.exe = FAKE.into();
    core.catalog.save(&m).unwrap();
    start(&core, "a");
    let store = Shared::default();
    let mut monitor = Monitor::with(store.clone());
    std::thread::scope(|scope| {
        let sampling = scope.spawn(|| monitor.sample(&core));
        std::thread::sleep(Duration::from_millis(300));
        let started = Instant::now();
        let _ = store.lock().unwrap().requests(10);
        assert!(started.elapsed() < Duration::from_millis(100));
        sampling.join().unwrap();
    });
    core.stop_model().unwrap();
}

#[test]
fn p14_non_si_ferma_il_modello_di_un_altro_e_si_prova_uno_per_volta() {
    let env = Env::new();
    let (cli, app) = (env.core(), env.core());
    add(&cli, "a", &[]);
    add(&cli, "b", &[]);
    start(&cli, "a");
    start(&app, "b");
    cli.runner.stop_mine("a").unwrap();
    assert!(
        matches!(app.get_run_state(), RunState::Ready { .. }),
        "{:?}",
        app.get_run_state()
    );
    let held = plancia_core::store::try_lock(&env.dirs.data.join("bench.run"));
    assert_eq!(app.run_bench("b", &mut |_| {}).unwrap_err().code, "busy");
    drop(held);
    app.stop_model().unwrap();
}

#[test]
fn p14_la_prova_disturbata_si_scarta() {
    let env = Env::new();
    let core = env.core();
    add(&core, "a", &["--mode", "shared"]);
    let error = core.run_bench("a", &mut |_| {}).unwrap_err();
    core.stop_model().unwrap();
    assert_eq!(error.code, "disturbed", "{}", error.message);
    assert!(core.list_bench().is_empty());
}

#[test]
fn p18_i_processi_si_elencano_solo_per_ollama() {
    let env = Env::new();
    let core = env.core();
    add(&core, "a", &["--child"]);
    start(&core, "a");
    let target = core.target().unwrap();
    core.stop_model().unwrap();
    assert_eq!(target.processes, [target.pid]);
}

#[test]
fn r3_l_arretrato_del_registro_non_si_emette() {
    use std::io::Write;
    let env = Env::new();
    let (cli, app) = (env.core(), env.core());
    add(&cli, "a", &[]);
    start(&cli, "a");
    let mut monitor = Monitor::new();
    let first = monitor.sample(&app);
    assert!(first.log_lines.is_empty(), "{:?}", first.log_lines);
    let mut log = std::fs::OpenOptions::new()
        .append(true)
        .open(cli.runner.log_file("a"))
        .unwrap();
    writeln!(log, "riga nuova").unwrap();
    let next = monitor.sample(&app);
    cli.stop_model().unwrap();
    assert_eq!(next.log_lines, ["riga nuova"]);
}

#[test]
fn r5_basalt_che_cambia_l_ora_non_lascia_orfane() {
    let env = Env::new();
    let core = env.core();
    let mut m = add(&core, "a", &["--mode", "wake"]);
    m.engine = EngineKind::Basalt;
    core.catalog.save(&m).unwrap();
    start(&core, "a");
    let mut monitor = Monitor::new();
    monitor.visible = false;
    for _ in 0..6 {
        monitor.sample(&core);
    }
    core.stop_model().unwrap();
    let all = monitor.requests(10);
    let status: Vec<RequestStatus> = all.iter().map(|r| r.status).collect();
    assert_eq!(
        status,
        [RequestStatus::Done, RequestStatus::Cancelled],
        "{all:?}"
    );
}

#[test]
fn r5_il_server_interno_di_ollama_che_cade() {
    let env = Env::new();
    let core = env.core();
    let inner = free_port().to_string();
    let mut m = add(&core, "a", &["--log-task", "--child-port", &inner]);
    m.engine = EngineKind::Ollama;
    core.catalog.save(&m).unwrap();
    start(&core, "a");
    let mut monitor = Monitor::new();
    let listening = || {
        plancia_core::win::listeners()
            .iter()
            .any(|l| l.port.to_string() == inner)
    };
    let end = Instant::now() + WAIT;
    while !listening() {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(50));
    }
    monitor.sample(&core);
    assert_eq!(monitor.requests(1)[0].status, RequestStatus::Running);
    let child = std::fs::read_to_string(core.runner.log_file("a"))
        .unwrap()
        .lines()
        .find_map(|l| l.strip_prefix("fake-engine: figlio ").map(str::to_string))
        .unwrap();
    std::process::Command::new("taskkill")
        .args(["/F", "/PID", &child])
        .output()
        .unwrap();
    std::thread::sleep(Duration::from_secs(8));
    monitor.sample(&core);
    monitor.sample(&core);
    let status = monitor.requests(1)[0].status;
    core.stop_model().unwrap();
    assert_eq!(status, RequestStatus::Cancelled);
}

#[test]
fn t2_lo_stesso_evento_del_flusso_conta_una_volta() {
    let env = Env::new();
    let core = env.core();
    let mut m = add(&core, "a", &["--mode", "stream"]);
    m.engine = EngineKind::Basalt;
    core.catalog.save(&m).unwrap();
    start(&core, "a");
    let mut monitor = Monitor::new();
    monitor.sample(&core);
    std::thread::sleep(Duration::from_millis(300));
    monitor.sample(&core);
    assert_eq!(monitor.requests(1)[0].status, RequestStatus::Running);
    std::thread::sleep(Duration::from_millis(1200));
    // il secondo evento, senza la richiesta, riletto tre volte
    for _ in 0..3 {
        monitor.sample(&core);
    }
    let status = monitor.requests(1)[0].status;
    core.stop_model().unwrap();
    assert_eq!(status, RequestStatus::Running);
}
