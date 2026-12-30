//! App Tauri: i comandi e gli eventi del contratto.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;

use plancia_core::alerts::TempAlert;
use plancia_core::catalog::Dirs;
use plancia_core::runner::Event;
use plancia_core::service::Core;
use plancia_core::telemetry::{Monitor, Shared, Store};
use plancia_core::terminal::TerminalEvent;
use plancia_core::types::*;
use plancia_core::win;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, MutexGuard, OnceLock};
use std::time::{Duration, SystemTime};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_window_state::StateFlags;

fn base64(bytes: &[u8]) -> String {
    base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes)
}
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

type App<'a> = State<'a, Arc<Core>>;

pub(crate) fn emit_state(app: &AppHandle, core: &Core) {
    let _ = app.emit("run://state", core.get_run_state());
}

#[tauri::command(async)]
fn list_models(core: App<'_>) -> Vec<ModelEntry> {
    core.list_models()
}

#[tauri::command(async)]
fn discover_models(core: App<'_>) -> Vec<DiscoveredModel> {
    core.discover_models()
}

#[tauri::command(async)]
fn save_manifest(core: App<'_>, mut manifest: ModelManifest) -> Result<ModelEntry> {
    // `add` da terminale salva il file com'è; il modulo dell'app cambia solo i campi
    plancia_core::settings::align_launch(&mut manifest);
    // dal modulo passano solo modelli nuovi: le modifiche usano `update_settings`
    core.add_manifest(&manifest).map(|(_, entry)| entry)
}

#[tauri::command(async)]
fn remove_manifest(core: App<'_>, id: String) -> Result<()> {
    core.remove_manifest(&id)
}

#[tauri::command(async)]
fn update_settings(core: App<'_>, id: String, settings: ModelSettings) -> Result<ModelEntry> {
    core.update_settings(&id, &settings)
}

#[tauri::command(async)]
fn restore_settings(core: App<'_>, id: String) -> Result<ModelEntry> {
    core.restore_settings(&id)
}

#[tauri::command(async)]
fn set_favorite(core: App<'_>, id: String, favorite: bool) -> Result<()> {
    core.catalog.set_favorite(&id, favorite)
}

#[tauri::command(async)]
fn get_run_state(core: App<'_>) -> RunState {
    core.get_run_state()
}

#[tauri::command(async)]
fn start_model(core: App<'_>, id: String) -> Result<()> {
    core.start_model(&id)
}

#[tauri::command(async)]
fn stop_model(app: AppHandle, core: App<'_>) -> Result<()> {
    core.stop_model()?;
    emit_state(&app, &core);
    Ok(())
}

#[tauri::command(async)]
fn list_external_engines(core: App<'_>) -> Vec<ExternalEngine> {
    core.list_external_engines()
}

#[tauri::command(async)]
fn attach_external(app: AppHandle, core: App<'_>, pid: u32) -> Result<()> {
    let state = core.attach_external(pid)?;
    let _ = app.emit("run://state", state);
    Ok(())
}

#[tauri::command(async)]
fn detach_external(app: AppHandle, core: App<'_>) {
    core.detach_external();
    emit_state(&app, &core);
}

#[tauri::command(async)]
fn stop_external(app: AppHandle, core: App<'_>, pid: u32) -> Result<()> {
    core.stop_external(pid)?;
    emit_state(&app, &core);
    Ok(())
}

/** Lettura dal vivo: 2 Hz con la finestra visibile, 0,2 Hz nascosta. */
#[derive(Default)]
struct Telemetry {
    /** storico e richieste: il motore si legge fuori da questo blocco */
    store: Shared,
    /** detto dalla pagina */
    page_hidden: AtomicBool,
    /** finestra ridotta a icona o nell'area di notifica */
    window_hidden: AtomicBool,
    thread: OnceLock<std::thread::Thread>,
}

impl Telemetry {
    fn hidden(&self) -> bool {
        self.page_hidden.load(Ordering::SeqCst) || self.window_hidden.load(Ordering::SeqCst)
    }

    fn set_window_hidden(&self, hidden: bool) {
        if self.window_hidden.swap(hidden, Ordering::SeqCst) != hidden {
            self.wake();
        }
    }

    fn wake(&self) {
        if let Some(thread) = self.thread.get() {
            thread.unpark();
        }
    }

    fn data(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|p| p.into_inner())
    }
}

type Live<'a> = State<'a, Arc<Telemetry>>;

fn telemetry(app: AppHandle, core: Arc<Core>, live: Arc<Telemetry>) {
    std::thread::spawn(move || {
        let _ = live.thread.set(std::thread::current());
        let mut monitor = Monitor::with(live.store.clone());
        let mut alert = TempAlert::default();
        loop {
            let hidden = live.hidden();
            monitor.visible = !hidden;
            let out = monitor.sample(&core);
            if let Some(tick) = out.tick {
                desktop::temperature(&app, &core, &mut alert, &tick);
                let _ = app.emit("telemetry://tick", tick);
            }
            for request in out.requests {
                let _ = app.emit("request://update", request);
            }
            for line in out.log_lines {
                let _ = app.emit("log://line", line);
            }
            std::thread::park_timeout(Duration::from_millis(if hidden { 5000 } else { 500 }));
        }
    });
}

#[tauri::command(async)]
fn get_build_info(core: App<'_>) -> Option<BuildInfo> {
    core.build_info()
}

#[tauri::command(async)]
fn get_history(live: Live<'_>, seconds: Option<u64>) -> Vec<TelemetryTick> {
    live.data().history(seconds.unwrap_or(u64::MAX))
}

#[tauri::command(async)]
fn get_engine_records(core: App<'_>) -> Option<EngineRecords> {
    core.engine_records()
}

#[tauri::command(async)]
fn get_expert_map(core: App<'_>) -> Option<ExpertMap> {
    core.expert_map()
}

#[tauri::command(async)]
fn get_requests(live: Live<'_>, limit: usize) -> Vec<RequestRecord> {
    live.data().requests(limit)
}

#[tauri::command(async)]
fn get_logs(core: App<'_>, live: Live<'_>, limit: usize) -> Vec<String> {
    let last = live.data().last_model();
    core.logs(last.as_deref(), limit)
}

#[tauri::command]
async fn run_bench(app: AppHandle, core: App<'_>, id: String) -> Result<BenchResult> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        core.run_bench(&id, &mut |progress| {
            let _ = app.emit("bench://progress", progress);
        })
    })
    .await
    .map_err(|e| AppError::io("Prova interrotta", e))?
}

#[tauri::command(async)]
fn list_bench(core: App<'_>) -> Vec<BenchResult> {
    core.list_bench()
}

#[tauri::command(async)]
fn get_settings(core: App<'_>) -> AppSettings {
    core.shown_settings()
}

#[tauri::command(async)]
fn save_settings(core: App<'_>, settings: AppSettings) -> Result<AppSettings> {
    let before = core.get_settings().start_with_windows;
    let mut saved = core.save_settings(&settings)?;
    saved.recent_folders = plancia_core::appsettings::reachable(saved.recent_folders);
    if saved.start_with_windows != before {
        desktop::autostart(saved.start_with_windows)?;
    }
    Ok(saved)
}

#[tauri::command]
fn set_visible(live: Live<'_>, visible: bool) {
    live.page_hidden.store(!visible, Ordering::SeqCst);
    live.wake();
}

#[tauri::command(async)]
fn list_harnesses(core: App<'_>) -> Vec<HarnessInfo> {
    core.list_harnesses()
}

#[tauri::command(async)]
fn preview_harness_setup(
    core: App<'_>,
    harness_id: HarnessId,
    model_id: String,
) -> Result<HarnessSetupPreview> {
    core.preview_harness_setup(harness_id, &model_id)
}

#[tauri::command(async)]
fn apply_harness_setup(
    core: App<'_>,
    harness_id: HarnessId,
    model_id: String,
    token: String,
) -> Result<HarnessInfo> {
    core.apply_harness_setup(harness_id, &model_id, &token)
}

#[tauri::command(async)]
fn restore_harness(core: App<'_>, harness_id: HarnessId) -> Result<HarnessInfo> {
    core.restore_harness(harness_id)
}

#[tauri::command(async)]
fn open_harness(
    app: AppHandle,
    core: App<'_>,
    harness_id: HarnessId,
    cwd: String,
    full_access: bool,
    cols: u16,
    rows: u16,
) -> Result<Option<TerminalSession>> {
    let listener = Arc::new(move |event| {
        let _ = match event {
            TerminalEvent::Data { id, bytes } => app.emit(
                "terminal://data",
                TerminalData {
                    id,
                    data_base64: base64(&bytes),
                },
            ),
            TerminalEvent::Exit { id, exit_code } => {
                app.emit("terminal://exit", TerminalExit { id, exit_code })
            }
        };
    });
    core.open_harness(harness_id, &cwd, full_access, (cols, rows), listener)
        .map(Some)
}

#[tauri::command(async)]
fn list_terminals(core: App<'_>) -> Vec<TerminalSession> {
    core.terminals.list()
}

#[tauri::command(async)]
fn terminal_write(core: App<'_>, id: String, data: String) -> Result<()> {
    core.terminals.write(&id, data.as_bytes())
}

#[tauri::command(async)]
fn terminal_resize(core: App<'_>, id: String, cols: u16, rows: u16) -> Result<()> {
    core.terminals.resize(&id, cols, rows)
}

#[tauri::command(async)]
fn terminal_close(core: App<'_>, id: String) -> Result<()> {
    core.terminals.close(&id)
}

#[tauri::command(async)]
fn chat_send(
    app: AppHandle,
    core: App<'_>,
    chat_id: String,
    messages: Vec<ChatMessage>,
) -> Result<()> {
    let listener = Arc::new(move |delta| {
        let _ = app.emit("chat://delta", delta);
    });
    core.inner().chat_send(&chat_id, &messages, listener)
}

#[tauri::command(async)]
fn chat_cancel(core: App<'_>, chat_id: String) {
    core.chat_cancel(&chat_id);
}

#[tauri::command(async)]
fn pick_folder(app: AppHandle, core: App<'_>) -> Option<String> {
    let title = core.take_missing_folder().map_or_else(
        || "Scegli una cartella".into(),
        |gone| format!("La cartella {gone} non esiste più: scegline un'altra"),
    );
    app.dialog()
        .file()
        .set_title(title)
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

/** Impronta di manifesti e stato condiviso: la CLI può cambiarli ad app aperta. */
fn fingerprint(dirs: &Dirs) -> (Vec<(String, Option<SystemTime>)>, Option<SystemTime>) {
    let modified = |p: &std::path::Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    let mut models: Vec<_> = std::fs::read_dir(dirs.models())
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| {
            (
                e.file_name().to_string_lossy().into_owned(),
                modified(&e.path()),
            )
        })
        .collect();
    models.sort();
    (models, modified(&dirs.data.join("run.json")))
}

fn watch(app: AppHandle, core: Arc<Core>) {
    std::thread::spawn(move || {
        if let Err(e) = core.catalog.sync() {
            eprintln!("importazione dei profili: {e}");
        }
        let _ = app.emit("models://changed", ());
        let mut last = fingerprint(&core.catalog.dirs);
        let mut state = core.get_run_state();
        let mut seen = desktop::StateWatch::default();
        seen.update(&app, &core, &state);
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let now = fingerprint(&core.catalog.dirs);
            if now.0 != last.0 {
                let _ = app.emit("models://changed", ());
            }
            last = now;
            let current = core.get_run_state();
            if current != state {
                state = current.clone();
                seen.update(&app, &core, &current);
                let _ = app.emit("run://state", current);
            }
        }
    });
}

fn main() {
    win::run_ctrl_c_helper();
    desktop::wait_for_closing();
    let dirs = Dirs::from_env();
    // posizione e misura stanno con gli altri dati
    let window_file = dirs.data.join("window.json").to_string_lossy().into_owned();
    tauri::Builder::default()
        // per primo: un secondo avvio non deve fare altro
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            desktop::show_window(app)
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_filename(window_file)
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .on_window_event(desktop::on_window_event)
        .setup(move |app| {
            let handle = app.handle().clone();
            let core = Arc::new(Core::new(
                dirs,
                std::env::current_exe().ok(),
                Arc::new(move |event| {
                    let _ = match event {
                        Event::State(state) => handle.emit("run://state", state),
                        Event::Log(line) => handle.emit("log://line", line),
                    };
                }),
            ));
            plancia_core::appsettings::adopt_close_default(&core.catalog.dirs.data);
            app.manage(core.clone());
            let live = Arc::new(Telemetry::default());
            app.manage(live.clone());
            telemetry(app.handle().clone(), core.clone(), live);
            desktop::tray(app.handle())?;
            if let Err(e) = desktop::autostart(core.get_settings().start_with_windows) {
                eprintln!("{e}");
            }
            watch(app.handle().clone(), core);
            if std::env::args().any(|a| a == desktop::HIDDEN_ARG) {
                desktop::sync_visibility(app.handle());
            } else {
                desktop::show_window(app.handle());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_models,
            discover_models,
            save_manifest,
            remove_manifest,
            update_settings,
            restore_settings,
            set_favorite,
            get_run_state,
            start_model,
            stop_model,
            list_external_engines,
            attach_external,
            detach_external,
            stop_external,
            get_build_info,
            get_history,
            get_requests,
            get_logs,
            get_engine_records,
            get_expert_map,
            run_bench,
            list_bench,
            get_settings,
            save_settings,
            set_visible,
            list_harnesses,
            preview_harness_setup,
            apply_harness_setup,
            restore_harness,
            open_harness,
            list_terminals,
            terminal_write,
            terminal_resize,
            terminal_close,
            chat_send,
            chat_cancel,
            pick_folder
        ])
        .build(tauri::generate_context!())
        .expect("avvio dell'app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // il Job Object chiuderebbe comunque tutto: qui con garbo
                app.state::<Arc<Core>>().close_everything();
            }
        });
}
