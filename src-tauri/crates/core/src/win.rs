//! Chiamate a Windows: porte in ascolto, Job Object, processi e Ctrl+C.
#![allow(unsafe_code)]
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
    let count = (list[0] as u64 >> 32) as usize;
    list[1..].iter().take(count).map(|p| *p as u32).collect()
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

    /** Chiude l'intero albero. */
    pub fn kill(&self) {
        self.job.terminate();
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

/** Nessuna finestra di console per i programmi lanciati dietro le quinte. */
pub fn no_window(command: &mut Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(test)]
mod pty_tests {
    #[test]
    fn gli_argomenti_sono_quotati() {
        use super::quote_arg;
        assert_eq!(quote_arg("a"), "a");
        assert_eq!(quote_arg(""), "\"\"");
        assert_eq!(quote_arg(r"C:\a b\"), r#""C:\a b\\""#);
        assert_eq!(quote_arg(r#"{"a":1}"#), r#""{\"a\":1}""#);
    }
}
