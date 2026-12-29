//! «harness open» chiuso con Ctrl+C: il file di sessione non resta.
use plancia_core::{brand, win};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[test]
fn ctrl_c_pulisce_il_file_di_sessione() {
    let cli = Path::new(env!("CARGO_BIN_EXE_prefyre"));
    // costruito da `cargo test --workspace` accanto alla CLI
    let fake = cli.with_file_name("fake-engine.exe");
    let dir = tempfile::tempdir().unwrap();
    let (home, work) = (dir.path().join("casa"), dir.path().join("lavoro"));
    let data = dir.path().join("dati");
    std::fs::create_dir_all(home.join(r".local\bin")).unwrap();
    std::fs::create_dir_all(&work).unwrap();
    std::fs::copy(&fake, home.join(r".local\bin\claude.exe")).unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let manifest = serde_json::json!({
        "schemaVersion": 1, "id": "m", "name": "m", "description": null, "engine": "custom",
        "modelFiles": [], "engineConfigPath": null,
        "launch": { "exe": fake, "args": ["--port", port.to_string()], "cwd": null, "env": {} },
        "endpoint": { "host": "127.0.0.1", "port": port, "healthPath": "/health",
                      "servedModel": "finto", "openai": true, "anthropic": true },
        "settings": { "contextTokens": null, "kvType": null, "temperature": null, "topP": null,
                      "topK": null, "minP": null, "reasoningEffort": null,
                      "maxOutputTokens": null, "port": null },
        "capabilities": { "tools": true, "vision": false, "reasoning": false },
        "quantization": null, "tags": []
    });
    let file = dir.path().join("m.json");
    std::fs::write(&file, manifest.to_string()).unwrap();
    let env = brand::CLI.to_uppercase();
    let command = || {
        let mut c = Command::new(cli);
        c.env(format!("{env}_HOME"), &data)
            .env(format!("{env}_USER_HOME"), &home);
        c
    };
    let run = |args: &[&str]| {
        let status = command().args(args).stdout(Stdio::null()).status();
        assert!(status.unwrap().success(), "{args:?}");
    };
    run(&["add", "--file", file.to_str().unwrap()]);
    run(&["start", "m"]);

    // l'attributo «ignora Ctrl+C» si eredita: qui non deve esserci
    win::allow_ctrl_c();
    let mut open = command()
        .args(["harness", "open", "claude-code", "--cwd"])
        .arg(&work)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .unwrap();
    let wait = |check: &mut dyn FnMut() -> bool| {
        let end = Instant::now() + Duration::from_secs(30);
        while !check() && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(50));
        }
        check()
    };
    let sessions = data.join("sessions");
    let files = || std::fs::read_dir(&sessions).map_or(0, |d| d.count());
    let started = wait(&mut || work.join("avviato").exists());
    let before = files();
    let sent = started && win::send_ctrl_c(cli, open.id());
    let closed = wait(&mut || open.try_wait().unwrap().is_some());
    let status = open.try_wait().unwrap();
    let left = files();
    let _ = open.kill();
    run(&["stop"]);
    assert!(started && sent && closed, "{started} {sent} {closed}");
    assert_eq!(before, 1);
    assert_eq!(left, 0, "{status:?}");
    // è uscito da sé, non ucciso da Ctrl+C
    assert!(
        status.unwrap().code().is_some_and(|c| c == 0 || c == 1),
        "{status:?}"
    );
}
