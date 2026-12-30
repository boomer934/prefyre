//! Finto motore per le prove del runner.
//! Uso: fake-engine --port N [--mode ready|crash|hang|loading|unloaded] [--delay-ms N] [--child]
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

extern "system" {
    fn FreeConsole() -> i32;
}

/** Senza console propria: un figlio non deve aprire finestre. */
fn hidden(exe: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    let mut command = std::process::Command::new(exe);
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command
}

// il finto motore lascia apposta figli non attesi: servono alle prove
#[allow(clippy::zombie_processes)]
fn main() {
    // copiato come harness finto: resta aperto finché Ctrl+C non lo chiude
    let harness =
        std::env::current_exe().is_ok_and(|e| e.file_name().is_some_and(|n| n == "claude.exe"));
    if harness {
        std::fs::write("avviato", "").expect("segnale");
        std::thread::sleep(Duration::from_secs(20));
        return;
    }
    // copiato come browser finto: come quelli veri non resta legato alla console
    if std::env::current_exe().is_ok_and(|e| {
        e.file_name()
            .is_some_and(|n| n == "browser.exe" || n == "word.exe")
    }) {
        // SAFETY: nessun puntatore.
        unsafe { FreeConsole() };
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let mode = value("--mode").unwrap_or_else(|| "ready".into());
    let delay: u64 = value("--delay-ms")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let port: u16 = value("--port").and_then(|v| v.parse().ok()).unwrap_or(0);

    println!("fake-engine: avvio in modo {mode}");
    println!(
        "fake-engine: PROVA={}",
        std::env::var("PROVA").unwrap_or_default()
    );
    for name in [
        "OLLAMA_DEBUG",
        "OLLAMA_DEBUG_LOG_REQUESTS",
        "LLAMA_ARG_LOG_VERBOSITY",
    ] {
        if let Ok(v) = std::env::var(name) {
            println!("fake-engine: {name}={v}");
        }
    }
    // una richiesta aperta nel registro, come la scrive llama.cpp
    if args.iter().any(|a| a == "--log-task") {
        println!("slot launch_slot_: id  0 | task 0 | processing task");
    }
    if args.iter().any(|a| a == "--child") {
        let exe = std::env::current_exe().expect("exe");
        let mut child = hidden(exe)
            .args(["--mode", "hang"])
            .spawn()
            .expect("figlio");
        println!("fake-engine: figlio {}", child.id());
        std::thread::spawn(move || child.wait());
    }
    // un altro programma aperto da questo (come un documento scaricato)
    if let Some(exe) = value("--run") {
        let mut child = hidden(exe)
            .args(["--mode", "hang"])
            .spawn()
            .expect("programma");
        std::thread::spawn(move || child.wait());
    }
    if let Some(port) = value("--child-port") {
        let exe = std::env::current_exe().expect("exe");
        let mut child = std::process::Command::new(exe)
            .args(["--port", &port])
            .spawn()
            .expect("figlio");
        println!("fake-engine: figlio {}", child.id());
        if mode != "leave" {
            std::thread::spawn(move || child.wait());
        }
    }
    // un intermedio che avvia un server e poi esce
    if let Some(port) = value("--orphan-port") {
        let exe = std::env::current_exe().expect("exe");
        std::process::Command::new(exe)
            .args(["--mode", "leave", "--child-port", &port])
            .status()
            .expect("intermedio");
    }
    if mode == "leave" {
        return;
    }
    match mode.as_str() {
        "crash" => {
            std::thread::sleep(Duration::from_millis(delay));
            eprintln!("fake-engine: errore fatale: memoria esaurita");
            std::process::exit(3);
        }
        "hang" => loop {
            std::thread::sleep(Duration::from_secs(1));
        },
        _ => {}
    }
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("porta");
    let start = Instant::now();
    let mut asked = false;
    let mut reads = 0u32;
    for stream in listener.incoming() {
        let Ok(mut stream) = stream else { continue };
        let request = read_request(&mut stream);
        if mode == "slow-preload" && request.contains("/api/generate") {
            // il modello non finisce mai di caricarsi: la connessione resta aperta
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(600));
                drop(stream);
            });
            continue;
        }
        let loading = mode == "loading" || start.elapsed() < Duration::from_millis(delay);
        // /slots che non risponde mai
        if mode == "mute" && request.contains("/slots") {
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(600));
                drop(stream);
            });
            continue;
        }
        if request.contains("\"stream\":true") {
            // risposta della prova di velocità, dopo un attimo
            asked = true;
            let body = "data: {\"choices\":[{\"delta\":{\"content\":\"1\"}}]}\n\n\
                        data: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":2}}\n\n";
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1500));
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
            });
            continue;
        }
        // il flusso di Basalt: un evento con la richiesta, uno senza, poi silenzio
        if mode == "stream" && request.contains("/api/state/stream") {
            std::thread::spawn(move || {
                let event = |slots: &str| {
                    format!(
                        "data: {{\"started\":1,\"live\":{{\"state\":\"reading\"}},\"slots\":{slots},\"requests\":[]}}\n\n"
                    )
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n{}",
                    event(r#"[{"is_processing":true,"started":100.0}]"#)
                );
                std::thread::sleep(Duration::from_millis(1000));
                let _ = write!(stream, "{}", event("[]"));
                std::thread::sleep(Duration::from_secs(600));
            });
            continue;
        }
        // senza /metrics resta solo il flusso
        if mode == "stream" && request.contains("GET /metrics") {
            let _ = write!(
                stream,
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            continue;
        }
        // Basalt al risveglio: la stessa richiesta cambia ora di inizio, poi finisce
        if request.contains("GET /metrics") {
            reads += 1;
        }
        let body = if mode == "wake" && request.contains("/slots") {
            match reads {
                1 => r#"[{"is_processing":true,"started":100.0}]"#,
                2 | 3 => r#"[{"is_processing":true,"started":200.0}]"#,
                _ => "[]",
            }
            .to_string()
        } else if mode == "wake" && request.contains("/metrics") {
            let finished = if reads > 3 {
                r#"{"time":200.0,"finish":"length"}"#.replace('{', r#"{"id":"r1","#)
            } else {
                String::new()
            };
            format!(r#"{{"started":1,"live":{{"state":"reading"}},"requests":[{finished}]}}"#)
        } else if request.contains("/slots") {
            // «shared»: durante la prova arriva la richiesta di un altro
            let slot = r#"{"is_processing":true}"#;
            if mode == "shared" && asked {
                format!("[{slot},{slot}]")
            } else {
                "[]".to_string()
            }
        } else if request.contains("/v1/models") {
            r#"{"data":[{"id":"finto"}]}"#.to_string()
        } else if request.contains("/v1/chat/completions") {
            r#"{"choices":[{"message":{"content":"OK"}}]}"#.to_string()
        } else if mode == "unloaded" {
            // come Basalt dopo un caricamento fallito: 200 ma senza modello
            r#"{"status":"ok","loading":false,"loaded":false}"#.to_string()
        } else if loading {
            r#"{"status":"ok","loading":true,"percent":40}"#.to_string()
        } else {
            r#"{"status":"ok","loading":false,"loaded":true}"#.to_string()
        };
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
    }
}

/// Intestazioni e corpo intero: chiudere con byte non letti farebbe cadere la connessione.
fn read_request(stream: &mut std::net::TcpStream) -> String {
    let mut data = Vec::new();
    let mut buf = [0u8; 2048];
    loop {
        let n = stream.read(&mut buf).unwrap_or(0);
        data.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&data).to_string();
        let complete = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
            let length = head
                .lines()
                .filter_map(|l| l.split_once(':'))
                .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                .and_then(|(_, v)| v.trim().parse::<usize>().ok());
            body.len() >= length.unwrap_or(0)
        });
        if n == 0 || complete {
            return text;
        }
    }
}
