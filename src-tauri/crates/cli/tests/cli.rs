//! La CLI vera, con cartelle temporanee e il finto motore.
//! Va eseguita con tutto il workspace (serve anche `fake-engine`).
use plancia_core::brand;
use serde_json::{json, Value};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};

/// L'eseguibile della CLI, accanto agli altri binari di prova.
fn bin() -> PathBuf {
    let deps = std::env::current_exe().unwrap();
    let target = deps.parent().unwrap().parent().unwrap();
    target.join(format!("{}.exe", brand::CLI))
}

fn fake() -> String {
    let path = bin().with_file_name("fake-engine.exe");
    assert!(path.is_file(), "esegui `cargo test` sul workspace");
    path.to_str().unwrap().into()
}

struct Env {
    dir: tempfile::TempDir,
}

impl Env {
    fn new() -> Env {
        Env {
            dir: tempfile::tempdir().unwrap(),
        }
    }
    fn run(&self, args: &[&str]) -> (i32, Value) {
        let home = self.dir.path().join("Utente Città");
        let out = Command::new(bin())
            .args(args)
            .arg("--json")
            .env(brand::ENV_USER_HOME, &home)
            .env(brand::ENV_HOME, home.join(brand::DATA_DIR))
            .output()
            .unwrap();
        let value = serde_json::from_slice(&out.stdout).unwrap_or_else(|_| {
            panic!(
                "uscita non JSON per {args:?}: {}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            )
        });
        (out.status.code().unwrap(), value)
    }
    fn manifest(&self, id: &str, port: u16, extra: &[&str]) -> String {
        let mut args = vec!["--port".to_string(), port.to_string()];
        args.extend(extra.iter().map(|s| s.to_string()));
        let m = json!({
            "schemaVersion": 1, "id": id, "name": id, "description": null, "engine": "custom",
            "modelFiles": [], "engineConfigPath": null,
            "launch": {"exe": fake(), "args": args, "cwd": null, "env": {}},
            "endpoint": {"host": "127.0.0.1", "port": port, "healthPath": "/health",
                         "servedModel": "finto", "openai": true, "anthropic": false},
            "settings": {"contextTokens": null, "kvType": null, "temperature": null, "topP": null,
                         "topK": null, "minP": null, "reasoningEffort": null, "maxOutputTokens": null},
            "capabilities": {"tools": false, "vision": false, "reasoning": false},
            "quantization": null, "tags": []
        });
        let path = self.dir.path().join(format!("{id} è.json"));
        std::fs::write(&path, format!("\u{feff}{m}")).unwrap();
        path.to_str().unwrap().into()
    }
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn wait_dead(pid: u32) {
    let end = Instant::now() + Duration::from_secs(10);
    while plancia_core::win::process_alive(pid) {
        assert!(Instant::now() < end, "il motore {pid} è ancora vivo");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn add_list_show_remove() {
    let env = Env::new();
    let file = env.manifest("a", free_port(), &[]);
    assert_eq!(env.run(&["add", "--file", &file]).1["result"], "created");
    assert_eq!(env.run(&["add", "--file", &file]).1["result"], "unchanged");
    let (code, list) = env.run(&["list"]);
    assert_eq!((code, list[0]["manifest"]["id"].as_str()), (0, Some("a")));
    assert_eq!(env.run(&["show", "a"]).1["startable"], true);
    assert_eq!(env.run(&["validate", "--all"]).0, 0);
    assert_eq!(env.run(&["remove", "a"]).0, 0);
    let (code, error) = env.run(&["show", "a"]);
    assert_eq!(
        (code, error["error"]["code"].as_str()),
        (4, Some("not-found"))
    );
}

#[test]
fn codici_di_uscita() {
    let env = Env::new();
    let bad = env.dir.path().join("rotto.json");
    std::fs::write(&bad, "{}").unwrap();
    assert_eq!(env.run(&["add", "--file", bad.to_str().unwrap()]).0, 3);
    let busy = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = busy.local_addr().unwrap().port();
    env.run(&["add", "--file", &env.manifest("occupata", port, &[])]);
    assert_eq!(env.run(&["start", "occupata"]).0, 6);
    env.run(&[
        "add",
        "--file",
        &env.manifest("crash", free_port(), &["--mode", "crash"]),
    ]);
    let (code, error) = env.run(&["start", "crash"]);
    assert_eq!(code, 7, "{error}");
    assert!(error["error"]["detail"]
        .as_str()
        .unwrap()
        .contains("memoria esaurita"));
}

#[test]
fn start_status_stop_in_processi_diversi() {
    let env = Env::new();
    env.run(&["add", "--file", &env.manifest("a", free_port(), &[])]);
    let (code, started) = env.run(&["start", "a"]);
    assert_eq!((code, started["state"].as_str()), (0, Some("ready")));
    let pid = started["pid"].as_u64().unwrap() as u32;
    let (_, status) = env.run(&["status"]);
    assert_eq!(status["run"]["pid"].as_u64().unwrap() as u32, pid);
    assert_eq!(env.run(&["stop"]).0, 0);
    wait_dead(pid);
    assert_eq!(env.run(&["status"]).1["run"]["state"], "idle");
}

#[test]
fn prova_completa_con_richiesta() {
    let env = Env::new();
    env.run(&["add", "--file", &env.manifest("a", free_port(), &[])]);
    let (code, result) = env.run(&["test", "a"]);
    assert_eq!(
        (code, result["reply"].as_str()),
        (0, Some("OK")),
        "{result}"
    );
    assert_eq!(env.run(&["status"]).1["run"]["state"], "idle");
}

#[test]
fn se_il_supervisore_muore_il_motore_non_resta_orfano() {
    let env = Env::new();
    env.run(&["add", "--file", &env.manifest("a", free_port(), &[])]);
    let (_, started) = env.run(&["start", "a"]);
    let engine = started["pid"].as_u64().unwrap() as u32;
    let supervisor = started["supervisorPid"].as_u64().unwrap() as u32;
    plancia_core::win::terminate(supervisor).unwrap();
    wait_dead(engine);
    assert_eq!(env.run(&["status"]).1["run"]["state"], "idle");
}

// --- correzioni della revisione ---

// punti 2 e 6
#[test]
fn start_mentre_lo_stesso_modello_sta_caricando() {
    let env = Env::new();
    env.run(&[
        "add",
        "--file",
        &env.manifest("a", free_port(), &["--delay-ms", "2000"]),
    ]);
    std::thread::scope(|s| {
        let first = s.spawn(|| env.run(&["start", "a"]));
        std::thread::sleep(Duration::from_millis(700));
        let second = env.run(&["start", "a"]);
        let first = first.join().unwrap();
        assert_eq!((first.0, second.0), (0, 0), "{first:?} {second:?}");
        assert_eq!(first.1["pid"], second.1["pid"]);
    });
    // e avviati nello stesso istante
    env.run(&["stop"]);
    std::thread::scope(|s| {
        let first = s.spawn(|| env.run(&["start", "a"]));
        let second = env.run(&["start", "a"]);
        let first = first.join().unwrap();
        assert_eq!((first.0, second.0), (0, 0), "{first:?} {second:?}");
        assert_eq!(first.1["pid"], second.1["pid"]);
    });
    env.run(&["stop"]);
}

#[test]
fn start_dice_che_e_stato_fermato() {
    let env = Env::new();
    let manifest = env.manifest("a", free_port(), &["--mode", "hang"]);
    env.run(&["add", "--file", &manifest]);
    std::thread::scope(|s| {
        let first = s.spawn(|| env.run(&["start", "a"]));
        std::thread::sleep(Duration::from_millis(800));
        env.run(&["stop"]);
        let (code, result) = first.join().unwrap();
        assert_eq!(code, 7, "{result}");
        assert!(result.to_string().contains("fermato"), "{result}");
    });
}

// punto 12
#[test]
fn anche_con_add_per_primo_i_profili_vengono_importati() {
    let env = Env::new();
    let manifests = env
        .dir
        .path()
        .join("Utente Città/.ollama/models/manifests/registry.ollama.ai/library/esistente");
    std::fs::create_dir_all(&manifests).unwrap();
    std::fs::write(manifests.join("1b"), r#"{"layers":[]}"#).unwrap();
    env.run(&["add", "--file", &env.manifest("nuovo", free_port(), &[])]);
    let (_, list) = env.run(&["list"]);
    let ids: Vec<&str> = list
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["manifest"]["id"].as_str())
        .collect();
    assert_eq!(ids, ["nuovo", "ollama-esistente-1b"]);
}

#[test]
fn il_contesto_fissato_da_num_ctx_non_si_cambia() {
    let env = Env::new();
    let models = env.dir.path().join(r"Utente Città\.ollama\models");
    let tags = models.join(r"manifests\registry.ollama.ai\library\finto");
    std::fs::create_dir_all(&tags).unwrap();
    std::fs::create_dir_all(models.join("blobs")).unwrap();
    std::fs::write(models.join(r"blobs\sha256-p"), r#"{"num_ctx":32768}"#).unwrap();
    std::fs::write(
        tags.join("latest"),
        r#"{"layers":[{"mediaType":"a.params","digest":"sha256:p"}]}"#,
    )
    .unwrap();
    let file = env.manifest("ollama-fisso", free_port(), &[]);
    let text = std::fs::read_to_string(&file).unwrap();
    let text = text
        .trim_start_matches('\u{feff}')
        .replace(r#""engine":"custom""#, r#""engine":"ollama""#)
        .replace(r#""contextTokens":null"#, r#""contextTokens":16384"#);
    std::fs::write(&file, text).unwrap();
    let (code, out) = env.run(&["add", "--file", &file]);
    assert_eq!(code, 3, "{out}");
    assert!(out.to_string().contains("num_ctx"), "{out}");
}
