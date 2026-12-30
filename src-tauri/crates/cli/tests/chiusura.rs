//! La chiusura dell'app: dopo, nessun processo avviato da Prefyre resta.
//! Va eseguita con tutto il workspace (serve anche `fake-engine`).
use plancia_core::catalog::Dirs;
use plancia_core::service::Core;
use plancia_core::terminal::{Launch, Terminals};
use plancia_core::types::{HarnessId, RunState};
use plancia_core::{external, win};
use serde_json::json;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn cli() -> &'static Path {
    Path::new(env!("CARGO_BIN_EXE_prefyre"))
}

fn fake() -> PathBuf {
    let path = cli().with_file_name("fake-engine.exe");
    assert!(path.is_file(), "esegui `cargo test` sul workspace");
    path
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn wait(what: &str, mut check: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    while !check() {
        assert!(Instant::now() < end, "scaduto: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn manifest(id: &str, port: u16, extra: &[String]) -> plancia_core::types::ModelManifest {
    let mut args = vec!["--port".to_string(), port.to_string()];
    args.extend_from_slice(extra);
    serde_json::from_value(json!({
        "schemaVersion": 1, "id": id, "name": id, "description": null, "engine": "custom",
        "modelFiles": [], "engineConfigPath": null,
        "launch": {"exe": fake(), "args": args, "cwd": null, "env": {}},
        "endpoint": {"host": "127.0.0.1", "port": port, "healthPath": "/health",
                     "servedModel": "finto", "openai": true, "anthropic": false},
        "settings": {"contextTokens": null, "kvType": null, "temperature": null, "topP": null,
                     "topK": null, "minP": null, "reasoningEffort": null, "maxOutputTokens": null},
        "capabilities": {"tools": false, "vision": false, "reasoning": false},
        "quantization": null, "tags": []
    }))
    .unwrap()
}

fn core(dir: &Path) -> Core {
    let dirs = Dirs {
        home: dir.into(),
        data: dir.join("dati"),
    };
    Core::new(dirs, Some(cli().into()), Arc::new(|_| {}))
}

/** Una shell con un figlio (cmd) e un nipote (ping) che resta da solo. */
fn harness(terminals: &Terminals, temp: &Path) -> Vec<u32> {
    let launch = Launch {
        exe: std::env::var_os("ComSpec").unwrap().into(),
        args: [
            "/d",
            "/c",
            "start /b ping -n 90 127.0.0.1 >nul & ping -n 90 127.0.0.1 >nul",
        ]
        .map(String::from)
        .to_vec(),
        cwd: std::env::temp_dir(),
        temp_files: vec![temp.into()],
        ..Default::default()
    };
    std::fs::write(temp, "{}").unwrap();
    let before: Vec<u32> = external::tree(std::process::id());
    terminals
        .open(
            launch,
            HarnessId::ClaudeCode,
            None,
            80,
            24,
            Arc::new(|_| {}),
        )
        .unwrap();
    let mut new = Vec::new();
    wait("albero del terminale", || {
        new = external::tree(std::process::id())
            .into_iter()
            .filter(|p| !before.contains(p))
            .collect();
        new.len() >= 3
    });
    new
}

fn alive(pids: &[u32]) -> Vec<u32> {
    pids.iter()
        .copied()
        .filter(|p| win::process_alive(*p))
        .collect()
}

#[test]
fn chiudendo_non_resta_nulla_e_il_motore_altrui_resta() {
    let dir = tempfile::tempdir().unwrap();
    let core = core(dir.path());
    // un motore acceso da altri, a cui Prefyre si aggancia soltanto
    let port = free_port();
    let mut other = Command::new(fake())
        .args(["--port", &port.to_string()])
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    // con un figlio e con un server lasciato orfano da un intermedio
    let (child, orphan) = (free_port(), free_port());
    let extra = ["--child", "--orphan-port", &orphan.to_string()].map(String::from);
    core.runner.start(&manifest("m", child, &extra)).unwrap();
    wait("motore pronto", || {
        matches!(core.runner.state(), RunState::Ready { .. })
    });
    let engine = core.runner.engine().unwrap();
    let engines = external::engine_processes(engine.pid, engine.job);
    assert!(engines.len() >= 3, "{engines:?}");
    let session = dir.path().join("sessione.json");
    let shell = harness(&core.terminals, &session);

    let start = Instant::now();
    core.close_everything();
    assert!(
        start.elapsed() < Duration::from_secs(12),
        "{:?}",
        start.elapsed()
    );
    wait("processi chiusi", || {
        alive(&engines).is_empty() && alive(&shell).is_empty()
    });
    assert!(!session.exists(), "il file di sessione resta");
    assert!(
        other.try_wait().unwrap().is_none(),
        "chiuso un motore altrui"
    );
    // dopo la chiusura non parte più nulla
    assert!(core.start_model("m").is_err());
    other.kill().unwrap();
    other.wait().unwrap();
}

/**
 * Il browser aperto da un harness resta, con ciò che ha aperto lui; fratelli e
 * browser in automazione no.
 */
#[test]
fn il_browser_dell_utente_sopravvive_alla_chiusura() {
    browser_survives(false);
}

#[test]
fn il_browser_sopravvive_anche_se_l_harness_esce_da_se() {
    browser_survives(true);
}

fn browser_survives(harness_exits: bool) {
    let dir = tempfile::tempdir().unwrap();
    let browser = dir.path().join("browser.exe");
    let word = dir.path().join("word.exe");
    std::fs::copy(fake(), &browser).unwrap();
    std::fs::copy(fake(), &word).unwrap();
    let mut terminals = Terminals::default();
    terminals.browser = Some(browser.clone());
    let name = browser.to_str().unwrap();
    // quando esce da sé, l'harness finisce dopo qualche secondo. I numeri dei
    // ping distinguono i nostri da quelli delle prove in parallelo
    let (sibling, last) = if harness_exits { (71, 7) } else { (73, 75) };
    let line = format!(
        "start /b {name} --mode hang --child --run {} & start /b {name} --mode hang --headless \
         & start /b ping -n {sibling} 127.0.0.1 >nul & ping -n {last} 127.0.0.1 >nul",
        word.display()
    );
    let launch = Launch {
        exe: std::env::var_os("ComSpec").unwrap().into(),
        args: vec!["/d".into(), "/c".into(), line],
        cwd: std::env::temp_dir(),
        ..Default::default()
    };
    let session = terminals
        .open(
            launch,
            HarnessId::ClaudeCode,
            None,
            80,
            24,
            Arc::new(|_| {}),
        )
        .unwrap();
    let image = |pid: u32| win::process_image(pid).unwrap_or_default();
    let system = |pid: &u32| {
        external::system()
            .process(sysinfo::Pid::from_u32(*pid))
            .map(|p| format!("{:?}", p.cmd()))
            .unwrap_or_default()
    };
    let mine = |pids: &[u32]| -> (Vec<u32>, Vec<u32>) {
        pids.iter().copied().partition(|p| {
            image(*p) == word || image(*p) == browser && !system(p).contains("headless")
        })
    };
    let mut all = Vec::new();
    wait("albero del terminale", || {
        all = external::tree(std::process::id())
            .into_iter()
            .filter(|p| {
                image(*p) == word
                    || image(*p) == browser && system(p).contains("hang")
                    || image(*p).ends_with("PING.EXE")
                        && [sibling, last]
                            .iter()
                            .any(|n| system(p).contains(&format!("\"{n}\"")))
            })
            .collect();
        // il browser, il suo figlio e il programma che ha aperto; poi
        // l'automazione e i due ping
        mine(&all).0.len() == 3 && mine(&all).1.len() >= 3
    });
    let (kept, closed) = mine(&all);
    // il finto browser si stacca dalla console appena parte
    std::thread::sleep(Duration::from_secs(1));
    if harness_exits {
        wait("uscita dell'harness", || !terminals.list()[0].alive);
    } else {
        terminals.close(&session.id).unwrap();
    }
    wait("fratelli chiusi", || alive(&closed).is_empty());
    std::thread::sleep(Duration::from_millis(500));
    let survived = alive(&kept);
    for pid in &kept {
        let _ = win::terminate(*pid);
    }
    assert_eq!(survived, kept, "chiuso il browser o ciò che ha aperto");
}

#[test]
fn un_modello_in_caricamento_si_ferma() {
    let dir = tempfile::tempdir().unwrap();
    let core = core(dir.path());
    let extra = ["--mode", "loading", "--child"].map(String::from);
    core.runner
        .start(&manifest("m", free_port(), &extra))
        .unwrap();
    let engine = core.runner.engine().unwrap();
    let mut all = Vec::new();
    wait("figlio del motore", || {
        all = external::engine_processes(engine.pid, engine.job);
        all.len() >= 2
    });
    core.close_everything();
    wait("motore chiuso", || alive(&all).is_empty());
}

#[test]
fn si_chiude_anche_il_motore_avviato_dalla_riga_di_comando() {
    let dir = tempfile::tempdir().unwrap();
    let core = core(dir.path());
    let port = free_port();
    core.catalog.save(&manifest("m", port, &[])).unwrap();
    let env = plancia_core::brand::CLI.to_uppercase();
    let status = Command::new(cli())
        .args(["start", "m"])
        .env(format!("{env}_HOME"), dir.path().join("dati"))
        .env(format!("{env}_USER_HOME"), dir.path())
        .stdout(Stdio::null())
        .status()
        .unwrap();
    assert!(status.success());
    let engine = core.runner.engine().expect("il motore della CLI");
    core.close_everything();
    wait("motore della CLI chiuso", || {
        !win::process_alive(engine.pid)
    });
}

/** Il «processo dell'app» da uccidere: lo avvia la prova seguente. */
#[test]
#[ignore = "solo come processo figlio di `arresto_brusco`"]
fn app_finta() {
    let Some(dir) = std::env::var_os("PROVA_APP_FINTA") else {
        return;
    };
    let dir = PathBuf::from(dir);
    let core = core(&dir);
    core.runner
        .start(&manifest("m", free_port(), &["--child".into()]))
        .unwrap();
    let engine = core.runner.engine().unwrap();
    let mut all = harness(&core.terminals, &dir.join("sessione.json"));
    wait("figlio del motore", || {
        external::engine_processes(engine.pid, engine.job).len() >= 2
    });
    all.extend(external::engine_processes(engine.pid, engine.job));
    let all: Vec<String> = all.iter().map(u32::to_string).collect();
    println!("PID {}", all.join(" "));
    std::io::stdout().flush().unwrap();
    std::thread::sleep(Duration::from_secs(60));
}

#[test]
fn arresto_brusco() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = Command::new(std::env::current_exe().unwrap())
        .args(["app_finta", "--exact", "--ignored", "--nocapture"])
        .env("PROVA_APP_FINTA", dir.path())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let pids: Vec<u32> = BufReader::new(app.stdout.take().unwrap())
        .lines()
        .find_map(|l| {
            let line = l.unwrap();
            let (_, pids) = line.split_once("PID ")?;
            Some(pids.split(' ').map(|p| p.parse().unwrap()).collect())
        })
        .expect("i PID dell'app finta");
    assert!(alive(&pids).len() >= 4, "{pids:?}");
    app.kill().unwrap();
    app.wait().unwrap();
    wait("nessun orfano", || alive(&pids).is_empty());
}
