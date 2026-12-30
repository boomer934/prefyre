//! Motori in esecuzione non avviati da Prefyre: si mostrano, non si chiudono da soli.
use crate::types::EngineKind;
use std::collections::{BTreeMap, HashSet};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

pub struct Process {
    pub pid: u32,
    pub port: u16,
    pub name: String,
    pub command: String,
    pub started_at: u64,
}

pub fn classify(name: &str, command: &str) -> Option<EngineKind> {
    let name = name.to_ascii_lowercase();
    let command = command.to_ascii_lowercase();
    let python = name.starts_with("python");
    Some(match name.as_str() {
        "llama-server.exe" | "bel-server.exe" => EngineKind::Llamacpp,
        "ollama.exe" => EngineKind::Ollama,
        "fermion.exe" => EngineKind::Fermion,
        "basalt.exe" => EngineKind::Basalt,
        _ if python && command.contains("--engine strata") => EngineKind::Strata,
        _ if python && command.contains("fermion") => EngineKind::Fermion,
        _ if python && command.contains("basalt") => EngineKind::Basalt,
        _ => return None,
    })
}

pub fn system() -> System {
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_cmd(UpdateKind::Always)
            .with_memory()
            .without_tasks(),
    );
    system
}

/** Un processo per PID fra quelli in ascolto, con la porta più bassa. */
pub fn listening() -> Vec<Process> {
    let mut ports = BTreeMap::new();
    for l in crate::win::listeners() {
        let port = ports.entry(l.pid).or_insert(l.port);
        *port = (*port).min(l.port);
    }
    let system = system();
    ports
        .into_iter()
        .filter_map(|(pid, port)| {
            let p = system.process(Pid::from_u32(pid))?;
            Some(Process {
                pid,
                port,
                name: p.name().to_string_lossy().into_owned(),
                command: p
                    .cmd()
                    .iter()
                    .map(|a| a.to_string_lossy())
                    .collect::<Vec<_>>()
                    .join(" "),
                started_at: p.start_time(),
            })
        })
        .collect()
}

/** Il processo e i suoi discendenti, genitori per primi. */
pub fn tree(pid: u32) -> Vec<u32> {
    let system = system();
    let mut tree = vec![Pid::from_u32(pid)];
    let mut i = 0;
    while i < tree.len() {
        let parent = tree[i];
        let started = system.process(parent).map_or(0, |p| p.start_time());
        let children: Vec<Pid> = system
            .processes()
            .iter()
            // il PID del genitore può essere stato riusato: il figlio nasce dopo
            .filter(|(id, p)| {
                p.parent() == Some(parent) && p.start_time() >= started && !tree.contains(id)
            })
            .map(|(id, _)| *id)
            .collect();
        tree.extend(children);
        i += 1;
    }
    tree.iter().map(|p| p.as_u32()).collect()
}

/**
 * I processi di un motore di Prefyre: i membri del suo Job, anche se il genitore
 * intermedio è uscito, più l'albero (se il Job non si può leggere).
 */
pub fn engine_processes(pid: u32, job: u64) -> Vec<u32> {
    let mut all = tree(pid);
    if job != 0 {
        for member in crate::win::job_members(job) {
            if !all.contains(&member) {
                all.push(member);
            }
        }
    }
    all
}

/** Chiude il processo e i suoi discendenti, figli per primi. */
pub fn kill_tree(pid: u32) -> std::io::Result<()> {
    for child in tree(pid).iter().skip(1).rev() {
        let _ = crate::win::terminate(*child);
    }
    crate::win::terminate(pid)
}

/** Fra i processi di un browser, quelli pilotati da un programma, con i loro figli. */
pub fn driven(pids: &[u32]) -> Vec<u32> {
    let system = system();
    let automated = |pid: Pid| {
        system.process(pid).is_some_and(|p| {
            p.cmd().iter().any(|a| {
                let a = a.to_string_lossy();
                a.starts_with("--headless")
                    || a.starts_with("--remote-debugging-")
                    || a == "--enable-automation"
                    || a == "-headless"
                    || a == "-marionette"
            })
        })
    };
    pids.iter()
        .copied()
        .filter(|&pid| {
            let mut at = Pid::from_u32(pid);
            // si risale fra gli antenati dello stesso browser
            for _ in 0..8 {
                if automated(at) {
                    return true;
                }
                match system.process(at).and_then(|p| p.parent()) {
                    Some(parent) if pids.contains(&parent.as_u32()) => at = parent,
                    _ => break,
                }
            }
            false
        })
        .collect()
}

/** Allarga `kept` a chi, fra `pids`, discende da uno di loro. */
pub fn descendants(pids: &[u32], kept: &mut HashSet<u32>) {
    let system = system();
    // più giri: l'elenco non è in ordine di nascita
    loop {
        let born: Vec<u32> = pids
            .iter()
            .copied()
            .filter(|p| !kept.contains(p))
            .filter(|p| {
                let Some(child) = system.process(Pid::from_u32(*p)) else {
                    return false;
                };
                child.parent().is_some_and(|parent| {
                    kept.contains(&parent.as_u32())
                        // il PID del genitore può essere stato riusato
                        && system
                            .process(parent)
                            .is_none_or(|p| p.start_time() <= child.start_time())
                })
            })
            .collect();
        if born.is_empty() {
            break;
        }
        kept.extend(born);
    }
}

/** È ancora lo stesso processo, e non un altro con lo stesso PID? */
pub fn same_process(pid: u32, created: u64) -> bool {
    crate::win::process_created(pid) == Some(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_pid_riusato_non_e_lo_stesso_processo() {
        let me = std::process::id();
        let created = crate::win::process_created(me).unwrap();
        assert!(same_process(me, created));
        assert!(!same_process(me, created - 1));
    }

    #[test]
    fn riconosce_i_motori() {
        use EngineKind::*;
        for (name, command, expected) in [
            ("llama-server.exe", "", Some(Llamacpp)),
            ("bel-server.exe", "", Some(Llamacpp)),
            ("ollama.exe", "ollama.exe serve", Some(Ollama)),
            (
                "python.exe",
                r"python.exe C:\s\server.py --engine strata --port 8080",
                Some(Strata),
            ),
            (
                "python.exe",
                r"C:\Users\u\basalt\.venv\python.exe -m serve.server",
                Some(Basalt),
            ),
            ("python.exe", "python -m http.server", None),
            ("node.exe", "vite basalt", None),
        ] {
            assert_eq!(classify(name, command), expected, "{name} {command}");
        }
    }
}
