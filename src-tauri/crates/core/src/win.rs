//! Chiamate a Windows: porte in ascolto, Job Object, processi e Ctrl+C.
#![allow(unsafe_code)]
use std::collections::HashSet;
use std::ffi::c_void;
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::NetworkManagement::IpHelper::*;
use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
use windows_sys::Win32::System::Console::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::*;

#[link(name = "ntdll")]
extern "system" {
    fn NtResumeProcess(process: HANDLE) -> i32;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Listener {
    pub port: u16,
    pub pid: u32,
}

/** Porte TCP in ascolto, IPv4 e IPv6. */
pub fn listeners() -> Vec<Listener> {
    let mut out = Vec::new();
    for (family, row, port_at, pid_at) in [
        // dimensione della riga e posizione (in DWORD) di porta e PID
        (AF_INET, 6usize, 2usize, 5usize),
        (AF_INET6, 14, 5, 13),
    ] {
        let mut size = 0u32;
        let mut table: Vec<u32> = Vec::new();
        for _ in 0..4 {
            let pointer = if table.is_empty() {
                std::ptr::null_mut()
            } else {
                table.as_mut_ptr().cast::<c_void>()
            };
            // SAFETY: il buffer è lungo almeno `size` byte.
            let code = unsafe {
                GetExtendedTcpTable(
                    pointer,
                    &mut size,
                    0,
                    family.into(),
                    TCP_TABLE_OWNER_PID_LISTENER,
                    0,
                )
            };
            if code == NO_ERROR && !table.is_empty() {
                let count = table[0] as usize;
                for r in table[1..].chunks_exact(row).take(count) {
                    out.push(Listener {
                        port: u16::from_be(r[port_at] as u16),
                        pid: r[pid_at],
                    });
                }
                break;
            }
            table = vec![0; (size as usize).div_ceil(4) + 64];
            size = (table.len() * 4) as u32;
        }
    }
    out
}

pub fn process_alive(pid: u32) -> bool {
    // SAFETY: l'handle è controllato e chiuso.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut code = 0;
        let ok = GetExitCodeProcess(h, &mut code);
        CloseHandle(h);
        ok != 0 && code == STILL_ACTIVE as u32
    }
}

/** Ora di avvio di un processo vivo: distingue un PID riusato. */
pub fn process_created(pid: u32) -> Option<u64> {
    // SAFETY: l'handle è controllato e chiuso; le strutture sono inizializzate.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let mut code = 0;
        let mut times: [FILETIME; 4] = std::mem::zeroed();
        let [created, exited, kernel, user] = &mut times;
        let ok = GetExitCodeProcess(h, &mut code) != 0
            && code == STILL_ACTIVE as u32
            && GetProcessTimes(h, created, exited, kernel, user) != 0;
        let out = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
        CloseHandle(h);
        ok.then_some(out)
    }
}

/** Ora di avvio in secondi Unix. */
pub fn process_started(pid: u32) -> Option<f64> {
    // FILETIME: centinaia di nanosecondi dal 1601
    process_created(pid).map(|t| t as f64 / 1e7 - 11_644_473_600.0)
}

pub fn terminate(pid: u32) -> io::Result<()> {
    // SAFETY: l'handle è controllato e chiuso.
    unsafe {
        let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if h.is_null() {
            return Err(io::Error::last_os_error());
        }
        let ok = TerminateProcess(h, 1);
        let error = io::Error::last_os_error();
        CloseHandle(h);
        if ok == 0 {
            Err(error)
        } else {
            Ok(())
        }
    }
}

/** RAM fisica totale e libera (disponibile) in byte. */
pub fn ram() -> Option<(u64, u64)> {
    // SAFETY: struttura inizializzata con la sua dimensione.
    unsafe {
        let mut m: MEMORYSTATUSEX = std::mem::zeroed();
        m.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
        (GlobalMemoryStatusEx(&mut m) != 0).then_some((m.ullTotalPhys, m.ullAvailPhys))
    }
}

pub fn total_ram() -> Option<u64> {
    ram().map(|(total, _)| total)
}

fn job_name(id: u64) -> Vec<u16> {
    format!("Local\\{}-job-{id}", crate::brand::CLI)
        .encode_utf16()
        .chain([0])
        .collect()
}

/** PID dei processi nel Job di un motore, se esiste ancora. */
pub fn job_members(id: u64) -> Vec<u32> {
    const QUERY: u32 = 0x0004; // JOB_OBJECT_QUERY
    let name = job_name(id);
    // la struttura è: due DWORD (una `usize`) e poi i PID
    let mut list = [0usize; 513];
    // SAFETY: handle controllato e chiuso; buffer della dimensione dichiarata.
    unsafe {
        let h = OpenJobObjectW(QUERY, 0, name.as_ptr());
        if h.is_null() {
            return Vec::new();
        }
        let ok = QueryInformationJobObject(
            h,
            JobObjectBasicProcessIdList,
            list.as_mut_ptr().cast(),
            size_of_val(&list) as u32,
            std::ptr::null_mut(),
        );
        CloseHandle(h);
        if ok == 0 {
            return Vec::new();
        }
    }
    pids(&list)
}

fn pids(list: &[usize]) -> Vec<u32> {
    let count = (list[0] as u64 >> 32) as usize;
    list[1..].iter().take(count).map(|p| *p as u32).collect()
}

/** Percorso dell'eseguibile di un processo vivo. */
pub fn process_image(pid: u32) -> Option<std::path::PathBuf> {
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    // SAFETY: handle controllato e chiuso; buffer della lunghezza dichiarata.
    let ok = unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut length);
        CloseHandle(h);
        ok != 0
    };
    ok.then(|| String::from_utf16_lossy(&path[..length as usize]).into())
}

/** Job con chiusura automatica: se Prefyre muore, Windows chiude tutto l'albero. */
pub struct Job(HANDLE);

// SAFETY: un handle di Job si può usare da qualsiasi thread.
unsafe impl Send for Job {}

impl Job {
    /** `id` diverso da zero: gli altri processi di Prefyre possono elencarne i membri. */
    pub fn new(id: u64) -> io::Result<Job> {
        let name = job_name(id);
        // SAFETY: parametri validi; l'handle è posseduto da `Job`.
        unsafe {
            // senza nome quando `id` è zero: con un nome sarebbero tutti lo stesso Job
            let pointer = if id == 0 {
                std::ptr::null()
            } else {
                name.as_ptr()
            };
            let h = CreateJobObjectW(std::ptr::null(), pointer);
            if h.is_null() {
                return Err(io::Error::last_os_error());
            }
            let job = Job(h);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                size_of_val(&info) as u32,
            );
            if ok == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(job)
        }
    }

    /** Avvia il processo sospeso, lo mette nel job e solo allora lo fa partire. */
    pub fn spawn(&self, command: &mut Command) -> io::Result<Child> {
        allow_ctrl_c();
        command.creation_flags(CREATE_SUSPENDED | CREATE_NO_WINDOW);
        let mut child = command.spawn()?;
        let h = child.as_raw_handle() as HANDLE;
        // SAFETY: l'handle del figlio è valido finché `child` vive.
        let ok = unsafe { AssignProcessToJobObject(self.0, h) != 0 && NtResumeProcess(h) >= 0 };
        if !ok {
            let error = io::Error::last_os_error();
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        Ok(child)
    }

    pub fn members(&self) -> Vec<u32> {
        let mut list = [0usize; 513];
        // SAFETY: handle valido; buffer della dimensione dichiarata.
        let ok = unsafe {
            QueryInformationJobObject(
                self.0,
                JobObjectBasicProcessIdList,
                list.as_mut_ptr().cast(),
                size_of_val(&list) as u32,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            Vec::new()
        } else {
            pids(&list)
        }
    }

    /** Chiudere l'handle non chiude più chi è rimasto. */
    pub fn release(&self) {
        // SAFETY: struttura inizializzata, della dimensione dichiarata.
        unsafe {
            let info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            SetInformationJobObject(
                self.0,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                size_of_val(&info) as u32,
            );
        }
    }

    /**
     * Chiude `pid` solo se è davvero in questo Job: l'handle tiene il processo,
     * quindi un PID riusato non porta a chiuderne un altro.
     */
    pub fn end_member(&self, pid: u32) -> bool {
        // SAFETY: l'handle è controllato, usato finché è aperto e chiuso.
        unsafe {
            let h = OpenProcess(
                PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION,
                0,
                pid,
            );
            if h.is_null() {
                return false;
            }
            let mut inside = 0;
            let ok = IsProcessInJob(h, self.0, &mut inside) != 0
                && inside != 0
                && TerminateProcess(h, 1) != 0;
            CloseHandle(h);
            ok
        }
    }

    pub fn terminate(&self) {
        // SAFETY: handle valido.
        unsafe {
            TerminateJobObject(self.0, 1);
        }
    }

    /** Processi ancora vivi nel job. */
    pub fn active(&self) -> u32 {
        // SAFETY: struttura della dimensione dichiarata.
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            let ok = QueryInformationJobObject(
                self.0,
                JobObjectBasicAccountingInformation,
                (&raw mut info).cast(),
                size_of_val(&info) as u32,
                std::ptr::null_mut(),
            );
            if ok == 0 {
                0
            } else {
                info.ActiveProcesses
            }
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: handle posseduto.
        unsafe {
            CloseHandle(self.0);
        }
    }
}

/** I figli ereditano l'«ignora Ctrl+C»: va tolto prima di avviare un motore. */
pub fn allow_ctrl_c() {
    // SAFETY: nessun puntatore.
    unsafe {
        SetConsoleCtrlHandler(None, 0);
    }
}

/**
 * Ctrl+C e Ctrl+Break non chiudono questo processo. È un gestore e non
 * l'attributo «ignora», che i figli erediterebbero.
 */
pub fn hold_ctrl_c() {
    unsafe extern "system" fn handled(kind: u32) -> i32 {
        i32::from(kind == CTRL_C_EVENT || kind == CTRL_BREAK_EVENT)
    }
    // SAFETY: il gestore non tocca memoria e vive quanto il programma.
    unsafe {
        SetConsoleCtrlHandler(Some(handled), 1);
    }
}

pub const CTRL_C_ARG: &str = "__ctrl-c";

/**
 * Da chiamare all'inizio di ogni eseguibile di Prefyre: se è stato lanciato
 * come aiutante, manda Ctrl+C alla console del motore ed esce.
 */
pub fn run_ctrl_c_helper() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some(CTRL_C_ARG) {
        return;
    }
    let pid = args.get(2).and_then(|p| p.parse::<u32>().ok());
    let sent = pid.is_some_and(|pid| {
        // SAFETY: nessun puntatore; il processo aiutante esce subito dopo.
        unsafe {
            FreeConsole();
            AttachConsole(pid) != 0
                && SetConsoleCtrlHandler(None, 1) != 0
                && GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0) != 0
        }
    });
    std::process::exit(if sent { 0 } else { 1 });
}

/** Lancia l'aiutante senza finestra; true se Ctrl+C è stato inviato. */
pub fn send_ctrl_c(helper: &std::path::Path, pid: u32) -> bool {
    Command::new(helper)
        .args([CTRL_C_ARG, &pid.to_string()])
        .stdin(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .is_ok_and(|s| s.success())
}

/** Rende non ereditabili i nostri flussi, così un figlio staccato non blocca chi aspetta. */
pub fn keep_std_handles_private() {
    for id in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: handle standard del processo.
        unsafe {
            let h = GetStdHandle(id);
            if !h.is_null() && h != INVALID_HANDLE_VALUE {
                SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0);
            }
        }
    }
}

/** Avvia un processo che sopravvive a chi lo lancia. */
pub fn spawn_detached(command: &mut Command) -> io::Result<Child> {
    keep_std_handles_private();
    let flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
    command.creation_flags(flags | CREATE_BREAKAWAY_FROM_JOB);
    command.spawn().or_else(|_| {
        // il job di chi ci lancia vieta l'uscita: si resta dentro
        command.creation_flags(flags);
        command.spawn()
    })
}

// ---- pseudoconsole (ConPTY) ----

/** Un programma dentro una pseudoconsole, con il suo Job. */
pub struct Pty {
    console: std::sync::Mutex<Option<HPCON>>,
    process: OwnedHandle,
    job: Job,
    pid: u32,
    /** vero dopo la chiusura dell'albero: si fa una volta sola */
    killed: std::sync::Mutex<bool>,
}

// SAFETY: handle di processo, Job e pseudoconsole si usano da qualsiasi thread;
// la pseudoconsole è protetta dal Mutex.
unsafe impl Send for Pty {}
// SAFETY: come sopra.
unsafe impl Sync for Pty {}

pub struct SpawnedPty {
    pub pty: Pty,
    pub output: std::fs::File,
    pub input: std::fs::File,
}

fn pipe() -> io::Result<(OwnedHandle, OwnedHandle)> {
    let (mut read, mut write): (HANDLE, HANDLE) = (std::ptr::null_mut(), std::ptr::null_mut());
    // SAFETY: i due puntatori sono validi; gli handle passano a `OwnedHandle`.
    unsafe {
        if CreatePipe(&mut read, &mut write, std::ptr::null(), 0) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok((
            OwnedHandle::from_raw_handle(read),
            OwnedHandle::from_raw_handle(write),
        ))
    }
}

/** Quoting degli argomenti secondo le regole del runtime C di Windows. */
pub fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"', '\n']) {
        return arg.into();
    }
    let mut out = String::from("\"");
    let mut slashes = 0;
    for c in arg.chars() {
        match c {
            '\\' => slashes += 1,
            '"' => {
                out.extend(std::iter::repeat_n('\\', slashes * 2 + 1));
                slashes = 0;
                out.push('"');
                continue;
            }
            _ => {
                out.extend(std::iter::repeat_n('\\', slashes));
                slashes = 0;
                out.push(c);
                continue;
            }
        }
    }
    out.extend(std::iter::repeat_n('\\', slashes * 2));
    out.push('"');
    out
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/**
 * Avvia `launch` in una pseudoconsole. Il processo nasce già dentro il Job,
 * quindi nessun figlio può sfuggire alla chiusura.
 */
pub fn spawn_pty(launch: &crate::terminal::Launch, cols: u16, rows: u16) -> io::Result<SpawnedPty> {
    if !launch.cwd.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "la cartella non esiste",
        ));
    }
    allow_ctrl_c();
    let (input_read, input_write) = pipe()?;
    let (output_read, output_write) = pipe()?;
    let job = Job::new(0)?;

    let size = COORD {
        X: cols as i16,
        Y: rows as i16,
    };
    let mut console: HPCON = 0;
    // SAFETY: handle delle pipe validi; la console è chiusa da `Pty`.
    let code = unsafe {
        CreatePseudoConsole(
            size,
            input_read.as_raw_handle(),
            output_write.as_raw_handle(),
            0,
            &mut console,
        )
    };
    if code != 0 {
        return Err(io::Error::from_raw_os_error(code));
    }
    let close = |error: io::Error| {
        // SAFETY: console appena creata e non ancora ceduta.
        unsafe { ClosePseudoConsole(console) };
        error
    };

    let mut command = quote_arg(&launch.exe.to_string_lossy());
    for arg in &launch.args {
        command.push(' ');
        command.push_str(&quote_arg(arg));
    }
    let mut command = wide(&command);
    let exe = wide(&launch.exe.to_string_lossy());
    let cwd = wide(&launch.cwd.to_string_lossy());
    let mut variables: Vec<(String, String)> = launch.environment().into_iter().collect();
    variables.sort_by_key(|(k, _)| k.to_uppercase());
    let mut block: Vec<u16> = Vec::new();
    for (k, v) in variables {
        block.extend(format!("{k}={v}").encode_utf16());
        block.push(0);
    }
    block.push(0);

    let jobs = [job.0];
    let mut length = 0;
    // SAFETY: prima chiamata solo per la dimensione.
    unsafe { InitializeProcThreadAttributeList(std::ptr::null_mut(), 2, 0, &mut length) };
    let mut memory = vec![0usize; length.div_ceil(size_of::<usize>())];
    let list: LPPROC_THREAD_ATTRIBUTE_LIST = memory.as_mut_ptr().cast();
    // SAFETY: `list` è lunga almeno `length` byte; `jobs` e `console` vivono fino a CreateProcessW.
    unsafe {
        if InitializeProcThreadAttributeList(list, 2, 0, &mut length) == 0
            || UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                console as *const c_void,
                size_of::<HPCON>(),
                std::ptr::null_mut(),
                std::ptr::null(),
            ) == 0
            || UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                jobs.as_ptr().cast(),
                size_of_val(&jobs),
                std::ptr::null_mut(),
                std::ptr::null(),
            ) == 0
        {
            return Err(close(io::Error::last_os_error()));
        }
    }
    // SAFETY: strutture inizializzate; stringhe terminate da zero.
    let process = unsafe {
        let mut startup: STARTUPINFOEXW = std::mem::zeroed();
        startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        // senza questo il figlio erediterebbe i flussi di chi lo lancia
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        startup.StartupInfo.hStdInput = INVALID_HANDLE_VALUE;
        startup.StartupInfo.hStdOutput = INVALID_HANDLE_VALUE;
        startup.StartupInfo.hStdError = INVALID_HANDLE_VALUE;
        startup.lpAttributeList = list;
        let mut info: PROCESS_INFORMATION = std::mem::zeroed();
        let ok = CreateProcessW(
            exe.as_ptr(),
            command.as_mut_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            0,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            block.as_ptr().cast(),
            cwd.as_ptr(),
            &startup.StartupInfo,
            &mut info,
        );
        let error = io::Error::last_os_error();
        DeleteProcThreadAttributeList(list);
        if ok == 0 {
            return Err(close(error));
        }
        CloseHandle(info.hThread);
        (
            OwnedHandle::from_raw_handle(info.hProcess),
            info.dwProcessId,
        )
    };
    Ok(SpawnedPty {
        pty: Pty {
            console: std::sync::Mutex::new(Some(console)),
            process: process.0,
            job,
            pid: process.1,
            killed: Default::default(),
        },
        output: output_read.into(),
        input: input_write.into(),
    })
}

impl Pty {
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /** Attende la fine del programma principale. */
    pub fn wait(&self) -> Option<i32> {
        // SAFETY: handle posseduto.
        unsafe {
            WaitForSingleObject(self.process.as_raw_handle(), INFINITE);
            let mut code = 0;
            (GetExitCodeProcess(self.process.as_raw_handle(), &mut code) != 0)
                .then_some(code as i32)
        }
    }

    /**
     * Aggiunge a `kept` ciò che si risparmia: il browser `spare` e tutto ciò che
     * è nato da lui. Un browser pilotato da un programma (senza finestra o in
     * automazione) non è quello dell'utente. Chi è stato risparmiato resta tale
     * anche se poi il browser si chiude.
     */
    fn keep(&self, members: &[u32], spare: &std::path::Path, kept: &mut HashSet<u32>) {
        let spare = spare.to_string_lossy().to_lowercase();
        let browser: Vec<u32> = members
            .iter()
            .copied()
            .filter(|p| {
                process_image(*p).is_some_and(|i| i.to_string_lossy().to_lowercase() == spare)
            })
            .collect();
        if browser.is_empty() && kept.is_empty() {
            return;
        }
        let driven = crate::external::driven(&browser);
        kept.extend(browser.iter().filter(|p| !driven.contains(p)));
        crate::external::descendants(members, kept);
    }

    /**
     * Chiude l'intero albero, lasciando aperti il browser `spare` e i suoi
     * discendenti. Restituisce chi non si è lasciato chiudere. Chi arriva
     * mentre un altro sta chiudendo aspetta, e non rifà nulla.
     */
    pub fn kill(&self, spare: Option<&std::path::Path>) -> Vec<u32> {
        let mut killed = self.killed.lock().unwrap_or_else(|p| p.into_inner());
        if std::mem::replace(&mut *killed, true) {
            return Vec::new();
        }
        let mut kept = HashSet::new();
        let mut doomed = || {
            let members = self.job.members();
            if let Some(spare) = spare {
                self.keep(&members, spare, &mut kept);
            }
            let doomed: Vec<u32> = members.into_iter().filter(|p| !kept.contains(p)).collect();
            (doomed, !kept.is_empty())
        };
        let (_, spared) = doomed();
        if !spared {
            self.job.terminate();
        }
        let left = insist(
            || doomed().0,
            |pid| {
                if spared {
                    self.job.end_member(pid);
                }
            },
            150,
        );
        // con qualcuno ancora da chiudere il Job resta: lo chiuderà Windows
        if spared && left.is_empty() {
            self.job.release();
        }
        left
    }

    pub fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        let console = self.console.lock().unwrap_or_else(|p| p.into_inner());
        let Some(console) = *console else {
            return Ok(());
        };
        let size = COORD {
            X: cols as i16,
            Y: rows as i16,
        };
        // SAFETY: console aperta finché si tiene il blocco.
        let code = unsafe { ResizePseudoConsole(console, size) };
        if code == 0 {
            Ok(())
        } else {
            Err(io::Error::from_raw_os_error(code))
        }
    }

    /** Chiude la pseudoconsole: la lettura dell'uscita arriva alla fine. */
    pub fn close(&self) {
        let console = self
            .console
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        if let Some(console) = console {
            // SAFETY: console posseduta, chiusa una sola volta.
            unsafe { ClosePseudoConsole(console) };
        }
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        self.close();
    }
}

/** Chiude finché non resta nessuno, per al più `rounds` giri; restituisce chi resta. */
fn insist(mut left: impl FnMut() -> Vec<u32>, mut end: impl FnMut(u32), rounds: u32) -> Vec<u32> {
    let mut doomed = left();
    for _ in 0..rounds {
        if doomed.is_empty() {
            break;
        }
        for pid in &doomed {
            end(*pid);
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
        // anche chi stava nascendo
        doomed = left();
    }
    doomed
}

/** Un nome visibile agli altri processi finché questo è vivo. */
pub struct Mark(HANDLE);

// SAFETY: l'handle non si usa, si tiene soltanto.
unsafe impl Send for Mark {}
// SAFETY: come sopra.
unsafe impl Sync for Mark {}

impl Mark {
    pub fn new(name: &str) -> Option<Mark> {
        let name = wide(&format!("Local\\{name}"));
        // SAFETY: nome terminato da zero; l'handle è posseduto da `Mark`.
        let h = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        (!h.is_null()).then_some(Mark(h))
    }

    /** Qualcuno tiene ancora quel nome? */
    pub fn held(name: &str) -> bool {
        const SYNCHRONIZE: u32 = 0x0010_0000;
        let name = wide(&format!("Local\\{name}"));
        // SAFETY: nome terminato da zero; l'handle è chiuso subito.
        unsafe {
            let h = OpenMutexW(SYNCHRONIZE, 0, name.as_ptr());
            if h.is_null() {
                return false;
            }
            CloseHandle(h);
            true
        }
    }
}

impl Drop for Mark {
    fn drop(&mut self) {
        // SAFETY: handle posseduto.
        unsafe {
            CloseHandle(self.0);
        }
    }
}

/** Nessuna finestra di console per i programmi lanciati dietro le quinte. */
pub fn no_window(command: &mut Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(test)]
mod pty_tests {
    #[test]
    fn non_si_chiude_un_processo_fuori_dal_job() {
        let job = super::Job::new(0).unwrap();
        let mut outside = std::process::Command::new(std::env::var_os("ComSpec").unwrap())
            .args(["/d", "/c", "ping -n 30 127.0.0.1 >nul"])
            .spawn()
            .unwrap();
        assert!(!job.end_member(outside.id()));
        assert!(outside.try_wait().unwrap().is_none());
        outside.kill().unwrap();
        outside.wait().unwrap();
    }

    #[test]
    fn si_insiste_e_si_dice_chi_resta() {
        let mut tries = 0;
        let left = super::insist(|| vec![7], |_| tries += 1, 3);
        assert_eq!((left, tries), (vec![7], 3));
        let mut alive = vec![1];
        let cell = std::cell::RefCell::new(&mut alive);
        let left = super::insist(|| cell.borrow().clone(), |_| cell.borrow_mut().clear(), 3);
        assert!(left.is_empty());
    }

    #[test]
    fn il_nome_si_vede_finche_e_tenuto() {
        let name = format!("prova-segno-{}", std::process::id());
        assert!(!super::Mark::held(&name));
        let mark = super::Mark::new(&name).unwrap();
        assert!(super::Mark::held(&name));
        drop(mark);
        assert!(!super::Mark::held(&name));
    }

    #[test]
    fn gli_argomenti_sono_quotati() {
        use super::quote_arg;
        assert_eq!(quote_arg("a"), "a");
        assert_eq!(quote_arg(""), "\"\"");
        assert_eq!(quote_arg(r"C:\a b\"), r#""C:\a b\\""#);
        assert_eq!(quote_arg(r#"{"a":1}"#), r#""{\"a\":1}""#);
    }
}
