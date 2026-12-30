//! Terminali ConPTY: dati binari, ridimensionamento e Job Object, così alla
//! chiusura muore l'intero albero. L'uscita è raccolta a blocchi per non
//! inondare l'interfaccia di eventi.
use crate::types::*;
use crate::win::{self, Pty};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/** Un blocco parte dopo questo tempo o a questa dimensione. */
const FLUSH_AFTER: Duration = Duration::from_millis(16);
const FLUSH_AT: usize = 128 * 1024;

#[derive(Debug, Clone)]
pub enum TerminalEvent {
    Data { id: String, bytes: Vec<u8> },
    Exit { id: String, exit_code: Option<i32> },
}

pub type TerminalListener = Arc<dyn Fn(TerminalEvent) + Send + Sync>;

/** Ciò che serve per avviare un programma in un terminale o direttamente. */
#[derive(Debug, Clone, Default)]
pub struct Launch {
    pub exe: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: BTreeMap<String, String>,
    /** prefissi delle variabili ereditate da togliere */
    pub env_remove: Vec<&'static str>,
    /** file di sessione da cancellare alla fine */
    pub temp_files: Vec<PathBuf>,
    /** testo che precede il link di accesso da aprire nel browser */
    pub login_prefix: Option<&'static str>,
}

impl Launch {
    /** L'ambiente completo del nuovo processo. */
    pub fn environment(&self) -> BTreeMap<String, String> {
        let mut out: BTreeMap<String, String> = std::env::vars_os()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.to_string_lossy().into_owned(),
                )
            })
            .filter(|(k, _)| {
                let k = k.to_ascii_uppercase();
                !self.env_remove.iter().any(|p| k.starts_with(p))
            })
            .collect();
        for (k, v) in &self.env {
            out.retain(|old, _| !old.eq_ignore_ascii_case(k));
            out.insert(k.clone(), v.clone());
        }
        out
    }

    pub fn cleanup(&self) {
        for file in &self.temp_files {
            let _ = std::fs::remove_file(file);
        }
    }
}

struct Terminal {
    session: TerminalSession,
    pty: Arc<Pty>,
    input: Arc<Mutex<std::fs::File>>,
    alive: Arc<AtomicBool>,
    temp_files: Vec<PathBuf>,
}

/** Chi non si è lasciato chiudere si dichiara nel registro di Prefyre. */
fn report(log: Option<&Path>, left: Vec<u32>) {
    let Some(log) = log.filter(|_| !left.is_empty()) else {
        return;
    };
    let line = format!(
        "{} processi di un terminale non chiusi: {left:?}\n",
        crate::store::now()
    );
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log);
    if let Ok(mut file) = file {
        let _ = file.write_all(line.as_bytes());
    }
}

/** Chiude l'albero e cancella i file di sessione prima di tornare. */
fn end(terminals: Vec<Terminal>, spare: Option<PathBuf>, log: Option<&Path>) {
    for terminal in &terminals {
        report(log, terminal.pty.kill(spare.as_deref()));
        for file in &terminal.temp_files {
            let _ = std::fs::remove_file(file);
        }
    }
}

#[derive(Default)]
pub struct Terminals {
    next: AtomicU32,
    open: Mutex<BTreeMap<String, Terminal>>,
    /** l'app si sta chiudendo: non se ne aprono altri */
    closed: AtomicBool,
    /** al posto del browser predefinito di Windows, per le prove */
    pub browser: Option<PathBuf>,
    /** registro di ciò che non si è riusciti a chiudere */
    pub log: Option<PathBuf>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn check_size(cols: u16, rows: u16) -> Result<()> {
    if (2..=1000).contains(&cols) && (2..=1000).contains(&rows) {
        Ok(())
    } else {
        Err(AppError::new(
            "config-invalid",
            "Dimensioni del terminale non valide",
        ))
    }
}

fn missing(id: &str) -> AppError {
    AppError::new("not-found", format!("Terminale {id} non trovato"))
}

/** Riunisce i pezzi arrivati ravvicinati in un solo evento. */
fn batch(chunks: Receiver<Vec<u8>>, send: &mut dyn FnMut(Vec<u8>)) {
    let mut sent: Option<Instant> = None;
    while let Ok(mut block) = chunks.recv() {
        // dopo una pausa il blocco parte subito, con ciò che c'è già; con
        // l'uscita continua si aspetta FLUSH_AFTER dal precedente
        let deadline = sent.map_or_else(Instant::now, |s| s + FLUSH_AFTER);
        while block.len() < FLUSH_AT {
            match chunks.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(more) => block.extend(more),
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => break,
            }
        }
        // `send` non aspetta l'interfaccia (gli eventi si accodano): il freno è
        // questo, un blocco ogni FLUSH_AFTER, cioè circa 8 MB/s
        std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
        sent = Some(Instant::now());
        send(block);
    }
}

impl Terminals {
    fn spare(&self) -> Option<PathBuf> {
        self.browser.clone().or_else(crate::browser::default_exe)
    }

    pub fn open(
        &self,
        launch: Launch,
        harness_id: HarnessId,
        model_id: Option<String>,
        cols: u16,
        rows: u16,
        listener: TerminalListener,
    ) -> Result<TerminalSession> {
        check_size(cols, rows)?;
        let spawned = win::spawn_pty(&launch, cols, rows).map_err(|e| {
            launch.cleanup();
            AppError::io("Il terminale non parte", e)
        })?;
        let (pty, mut output, input) = (Arc::new(spawned.pty), spawned.output, spawned.input);
        let id = format!(
            "t{}-{}",
            std::process::id(),
            self.next.fetch_add(1, Ordering::SeqCst)
        );
        let session = TerminalSession {
            id: id.clone(),
            harness_id,
            model_id,
            cwd: launch.cwd.to_string_lossy().into_owned(),
            started_at: crate::store::now(),
            alive: true,
        };
        let alive = Arc::new(AtomicBool::new(true));
        let temp_files = launch.temp_files.clone();

        // canale limitato (64 × 32 KB): pieno, si smette di leggere e ConPTY
        // rallenta il programma; la memoria resta sotto i 3 MB, senza perdere byte
        let (sender, receiver) = std::sync::mpsc::sync_channel(64);
        std::thread::spawn(move || {
            let mut buffer = vec![0u8; 32 * 1024];
            while let Ok(n @ 1..) = output.read(&mut buffer) {
                if sender.send(buffer[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        let emitter = {
            let (listener, id) = (listener.clone(), id.clone());
            let mut login = launch.login_prefix.map(crate::browser::LoginLink::new);
            std::thread::spawn(move || {
                batch(receiver, &mut |bytes| {
                    if let Some(url) = login.as_mut().and_then(|l| l.feed(&bytes)) {
                        crate::browser::open(&url);
                    }
                    listener(TerminalEvent::Data {
                        id: id.clone(),
                        bytes,
                    })
                })
            })
        };
        {
            let (pty, alive, id) = (pty.clone(), alive.clone(), id.clone());
            let (spare, log) = (self.spare(), self.log.clone());
            std::thread::spawn(move || {
                let exit_code = pty.wait();
                // chiude gli eventuali figli rimasti e fa finire la lettura
                report(log.as_deref(), pty.kill(spare.as_deref()));
                pty.close();
                let _ = emitter.join();
                alive.store(false, Ordering::SeqCst);
                launch.cleanup();
                listener(TerminalEvent::Exit { id, exit_code });
            });
        }
        let terminal = Terminal {
            session: session.clone(),
            pty,
            input: Arc::new(Mutex::new(input)),
            alive,
            temp_files,
        };
        let mut open = lock(&self.open);
        // controllato con il blocco: nessuno entra dopo la chiusura
        if self.closed.load(Ordering::SeqCst) {
            drop(open);
            end(vec![terminal], self.spare(), self.log.as_deref());
            return Err(AppError::new("busy", "L'applicazione si sta chiudendo"));
        }
        open.insert(id, terminal);
        Ok(session)
    }

    pub fn list(&self) -> Vec<TerminalSession> {
        lock(&self.open)
            .values()
            .map(|t| TerminalSession {
                alive: t.alive.load(Ordering::SeqCst),
                ..t.session.clone()
            })
            .collect()
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<()> {
        let input = lock(&self.open)
            .get(id)
            .map(|t| t.input.clone())
            .ok_or_else(|| missing(id))?;
        // fuori dal blocco della mappa: un programma che non legge non ferma gli altri
        let result = lock(&input).write_all(data);
        result.map_err(|e| AppError::io("Il terminale non riceve", e))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<()> {
        check_size(cols, rows)?;
        let open = lock(&self.open);
        let terminal = open.get(id).ok_or_else(|| missing(id))?;
        terminal
            .pty
            .resize(cols, rows)
            .map_err(|e| AppError::io("Terminale non ridimensionato", e))
    }

    /** Chiude l'albero di processi e dimentica il terminale. */
    pub fn close(&self, id: &str) -> Result<()> {
        let terminal = lock(&self.open).remove(id).ok_or_else(|| missing(id))?;
        end(vec![terminal], self.spare(), self.log.as_deref());
        Ok(())
    }

    pub fn close_all(&self) {
        let all = std::mem::take(&mut *lock(&self.open));
        end(
            all.into_values().collect(),
            self.spare(),
            self.log.as_deref(),
        );
    }

    /** Alla chiusura dell'app: chiude tutto e rifiuta i nuovi. */
    pub fn shut(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.close_all();
    }
}

impl Drop for Terminals {
    fn drop(&mut self) {
        self.close_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    #[test]
    fn l_uscita_ha_un_freno_e_non_perde_byte() {
        let (sender, receiver) = channel();
        for i in 0..32u8 {
            sender.send(vec![i; 32 * 1024]).unwrap();
        }
        drop(sender);
        let mut blocks = Vec::new();
        let start = Instant::now();
        batch(receiver, &mut |b| blocks.push(b));
        // 1 MB in blocchi da 128 KB: otto, distanziati
        assert_eq!(blocks.len(), 8);
        assert!(start.elapsed() >= FLUSH_AFTER * 7, "{:?}", start.elapsed());
        let all: Vec<u8> = blocks.concat();
        assert_eq!(all.len(), 32 * 32 * 1024);
        assert!(all.chunks(32 * 1024).zip(0u8..).all(|(c, i)| c[0] == i));
    }

    #[test]
    fn dopo_una_pausa_il_blocco_parte_subito() {
        let (sender, receiver) = channel();
        sender.send(vec![1]).unwrap();
        let mut sender = Some(sender);
        let mut from = Instant::now();
        let mut waits = Vec::new();
        batch(receiver, &mut |_| {
            waits.push(from.elapsed());
            if waits.len() == 1 {
                std::thread::sleep(FLUSH_AFTER * 3);
                from = Instant::now();
                sender.as_ref().unwrap().send(vec![2]).unwrap();
            } else {
                sender = None;
            }
        });
        assert_eq!(waits.len(), 2);
        assert!(waits.iter().all(|w| *w < FLUSH_AFTER), "{waits:?}");
    }

    fn cmd(args: &[&str]) -> Launch {
        Launch {
            exe: std::env::var_os("ComSpec").unwrap().into(),
            args: args.iter().map(|a| a.to_string()).collect(),
            cwd: std::env::temp_dir(),
            env: [("PROVA_TERMINALE".to_string(), "città 7".to_string())].into(),
            ..Default::default()
        }
    }

    /** Raccoglie l'uscita finché non compare `wanted` o il terminale finisce. */
    fn until(events: &Receiver<TerminalEvent>, all: &mut Vec<u8>, wanted: &str) -> Option<i32> {
        let end = Instant::now() + Duration::from_secs(20);
        while Instant::now() < end {
            match events.recv_timeout(Duration::from_millis(100)) {
                Ok(TerminalEvent::Data { bytes, .. }) => all.extend(bytes),
                Ok(TerminalEvent::Exit { exit_code, .. }) => return exit_code,
                Err(_) => {}
            }
            if !wanted.is_empty() && String::from_utf8_lossy(all).contains(wanted) {
                return None;
            }
        }
        panic!("scaduto: {}", String::from_utf8_lossy(all));
    }

    fn listener() -> (TerminalListener, Receiver<TerminalEvent>) {
        let (sender, receiver) = channel();
        let sender = Mutex::new(sender);
        (
            Arc::new(move |e| {
                let _ = lock(&sender).send(e);
            }),
            receiver,
        )
    }

    #[test]
    fn scrive_legge_ridimensiona_e_chiude_tutto_l_albero() {
        let terminals = Terminals::default();
        let (listener, events) = listener();
        let session = terminals
            .open(
                cmd(&["/d", "/q"]),
                HarnessId::Antigravity,
                None,
                80,
                24,
                listener,
            )
            .unwrap();
        assert!(terminals.resize(&session.id, 0, 30).is_err());
        let mut all = Vec::new();
        terminals.resize(&session.id, 120, 30).unwrap();
        terminals
            .write(&session.id, b"echo [%PROVA_TERMINALE%]\r\n")
            .unwrap();
        until(&events, &mut all, "[città 7]");
        // un nipote che resta vivo da solo
        terminals
            .write(&session.id, b"start /b ping -n 60 127.0.0.1 >nul\r\n")
            .unwrap();
        std::thread::sleep(Duration::from_millis(1000));
        let pid = lock(&terminals.open)[&session.id].pty.pid();
        let tree = crate::external::tree(pid);
        assert!(tree.len() > 1, "{tree:?}");
        terminals.close(&session.id).unwrap();
        until(&events, &mut all, "");
        std::thread::sleep(Duration::from_millis(300));
        assert!(tree
            .iter()
            .all(|p| crate::win::process_created(*p).is_none()));
        assert!(terminals.list().is_empty());
    }

    #[test]
    fn il_link_resta_intero_anche_se_va_a_capo() {
        let terminals = Terminals::default();
        let (l, events) = listener();
        let url = format!("http://127.0.0.1:50000/?token={}", "Ab9_-".repeat(24));
        let line = format!("echo dsh web: {url}&echo pronto");
        terminals
            .open(
                cmd(&["/d", "/q", "/k", &line]),
                HarnessId::DeepseekHarness,
                None,
                40,
                10,
                l,
            )
            .unwrap();
        let mut all = Vec::new();
        until(&events, &mut all, "pronto");
        let mut link = crate::browser::LoginLink::new("dsh web: ");
        assert_eq!(link.feed(&all), Some(url));
    }

    #[test]
    fn chiuderne_uno_non_tocca_gli_altri() {
        let terminals = Terminals::default();
        let open = |l| {
            terminals
                .open(cmd(&["/d", "/q"]), HarnessId::Antigravity, None, 80, 24, l)
                .unwrap()
        };
        let (first, _a) = listener();
        let (second, events) = listener();
        let (one, two) = (open(first), open(second));
        terminals.close(&one.id).unwrap();
        terminals.write(&two.id, b"echo ancora-qui\r\n").unwrap();
        until(&events, &mut Vec::new(), "ancora-qui");
    }

    #[test]
    fn codice_di_uscita_e_cartella_inesistente() {
        let terminals = Terminals::default();
        let (l, events) = listener();
        terminals
            .open(
                cmd(&["/d", "/c", "exit 3"]),
                HarnessId::Antigravity,
                None,
                80,
                24,
                l,
            )
            .unwrap();
        assert_eq!(until(&events, &mut Vec::new(), ""), Some(3));
        assert!(!terminals.list()[0].alive);
        let mut bad = cmd(&[]);
        bad.cwd = r"C:\non\esiste\proprio".into();
        assert!(terminals
            .open(bad, HarnessId::Antigravity, None, 80, 24, listener().0)
            .is_err());
    }
}
