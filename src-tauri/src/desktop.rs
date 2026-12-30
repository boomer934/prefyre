//! Ciò che fa di Prefyre un programma di Windows: area di notifica, chiusura,
//! finestra, avvio con il PC e notifiche.
use crate::Telemetry;
use plancia_core::alerts::{TempAlert, LONG_START};
use plancia_core::brand::{CLI, ENV_HOME, NAME};
use plancia_core::service::Core;
use plancia_core::types::*;
use plancia_core::win::Mark;
use plancia_core::winsetup;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Window, WindowEvent, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_notification::NotificationExt;

pub const MAIN: &str = "main";
/** Argomento con cui Windows avvia l'app all'accesso: resta nell'area di notifica. */
pub const HIDDEN_ARG: &str = "--hidden";

fn window_seen(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN)
        .is_some_and(|w| w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false))
}

/** La visibilità vera della finestra governa telemetria, disegno e memoria video. */
pub fn sync_visibility(app: &AppHandle) {
    let seen = window_seen(app);
    app.state::<Arc<Telemetry>>().set_window_hidden(!seen);
    if let Some(window) = app.get_webview_window(MAIN) {
        // la pagina diventa `document.hidden` e WebView2 lascia la GPU
        let _ = window.with_webview(move |webview| {
            // SAFETY: chiamata sul thread della finestra, con il controller vivo.
            let _ = unsafe { webview.controller().SetIsVisible(seen) };
        });
    }
}

/** Uscita avviata: un secondo avvio non deve far ricomparire la finestra. */
static CLOSING: AtomicBool = AtomicBool::new(false);

pub fn show_window(app: &AppHandle) {
    if CLOSING.load(Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        sync_visibility(app);
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if app.state::<Arc<Core>>().get_settings().close_to_tray {
                let _ = window.hide();
                sync_visibility(app);
            } else {
                request_quit(app);
            }
        }
        // ridurre a icona e ripristinare arrivano come cambi di misura
        WindowEvent::Resized(_) | WindowEvent::Focused(_) => sync_visibility(app),
        _ => {}
    }
}

/** Vale dalla richiesta di uscita fino all'annullamento: una alla volta. */
static QUITTING: AtomicBool = AtomicBool::new(false);

/** Oltre questo tempo si esce comunque: i Job Object chiudono ciò che resta. */
const CLOSE_LIMIT: Duration = Duration::from_secs(15);

/** La conferma serve solo se uscendo si perde lavoro. */
fn question(harnesses: usize, answering: bool) -> Option<String> {
    let mut what = Vec::new();
    match harnesses {
        0 => {}
        1 => what.push("un harness aperto".to_string()),
        n => what.push(format!("{n} harness aperti")),
    }
    if answering {
        what.push("la risposta in corso".into());
    }
    (!what.is_empty()).then(|| format!("Uscendo si chiude: {}. Uscire?", what.join(" e ")))
}

/** Nome tenuto da un'istanza che si sta chiudendo, finché il processo vive. */
const CLOSING_MARK: &str = concat!(env!("CARGO_PKG_NAME"), "-in-chiusura");

/**
 * Riaperto mentre si chiude: si aspetta la fine e poi si parte. Va chiamata
 * prima del controllo di istanza unica, che altrimenti farebbe solo uscire.
 */
pub fn wait_for_closing() {
    let end = Instant::now() + CLOSE_LIMIT + Duration::from_secs(5);
    while Mark::held(CLOSING_MARK) && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
    }
}

/** La finestra sparisce subito, poi si chiude tutto entro `CLOSE_LIMIT`. */
fn close_and_exit(app: &AppHandle) {
    CLOSING.store(true, Ordering::SeqCst);
    // mai rilasciato: lo toglie Windows quando il processo finisce
    std::mem::forget(Mark::new(CLOSING_MARK));
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.hide();
    }
    std::thread::spawn(|| {
        std::thread::sleep(CLOSE_LIMIT);
        std::process::exit(0);
    });
    app.state::<Arc<Core>>().close_everything();
    app.exit(0);
}

/** Uscita dalla X o dal menu dell'icona: chiude tutto ciò che Prefyre ha avviato. */
pub fn request_quit(app: &AppHandle) {
    if QUITTING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    // durante un arresto il motore è bloccato: si aspetta qui, non sul thread della finestra
    std::thread::spawn(move || ask_quit(app));
}

fn ask_quit(app: AppHandle) {
    let core = app.state::<Arc<Core>>();
    let harnesses = core.terminals.list().iter().filter(|t| t.alive).count();
    let Some(text) = question(harnesses, core.answering()) else {
        close_and_exit(&app);
        return;
    };
    show_window(&app);
    let handle = app.clone();
    let mut dialog =
        app.dialog()
            .message(text)
            .title(NAME)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Esci".into(),
                "Annulla".into(),
            ));
    if let Some(window) = app.get_webview_window(MAIN) {
        dialog = dialog.parent(&window);
    }
    dialog.show(move |yes| {
        if !yes {
            QUITTING.store(false, Ordering::SeqCst);
            return;
        }
        // l'arresto attende la VRAM: in disparte, mai sul thread della finestra
        std::thread::spawn(move || close_and_exit(&handle));
    });
}

/** Voci dell'area di notifica che cambiano con lo stato. */
pub struct Tray {
    model: MenuItem<Wry>,
    stop: MenuItem<Wry>,
}

pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str, enabled: bool| {
        MenuItem::with_id(app, id, text, enabled, None::<&str>)
    };
    let open = item("open", &format!("Apri {NAME}"), true)?;
    let model = item("model", "Nessun modello attivo", false)?;
    let stop = item("stop", "Ferma il modello", false)?;
    let quit = item("quit", "Esci", true)?;
    let line = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &line, &model, &stop, &line, &quit])?;
    let mut builder = TrayIconBuilder::with_id(MAIN)
        .tooltip(NAME)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app),
            "stop" => {
                let app = app.clone();
                // l'arresto attende la VRAM: mai sul thread della finestra
                std::thread::spawn(move || {
                    let core = app.state::<Arc<Core>>();
                    if let Err(e) = core.stop_model() {
                        notify(&app, &e.message);
                    }
                    crate::emit_state(&app, &core);
                });
            }
            "quit" => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    app.manage(Tray { model, stop });
    Ok(())
}

fn model_name(core: &Core, id: Option<&str>) -> String {
    id.and_then(|id| core.catalog.get(id).ok())
        .map_or_else(|| "motore esterno".into(), |m| m.name)
}

pub fn notify(app: &AppHandle, body: &str) {
    if let Err(e) = app.notification().builder().title(NAME).body(body).show() {
        eprintln!("notifica non inviata: {e}");
    }
}

/** Segue lo stato del motore: menu dell'area di notifica e avvisi a finestra nascosta. */
#[derive(Default)]
pub struct StateWatch {
    starting: Option<Instant>,
}

impl StateWatch {
    pub fn update(&mut self, app: &AppHandle, core: &Core, state: &RunState) {
        let (label, stoppable) = match state {
            RunState::Idle => ("Nessun modello attivo".to_string(), false),
            RunState::Starting { model_id, .. } => (
                format!("In avvio: {}", model_name(core, Some(model_id))),
                true,
            ),
            RunState::Ready {
                model_id, owned, ..
            } => (
                format!("Attivo: {}", model_name(core, model_id.as_deref())),
                *owned,
            ),
            RunState::Stopping { model_id } => (
                format!("In arresto: {}", model_name(core, Some(model_id))),
                false,
            ),
            RunState::Failed { model_id, .. } => (
                format!("Errore: {}", model_name(core, Some(model_id))),
                false,
            ),
        };
        if let Some(tray) = app.try_state::<Tray>() {
            let _ = tray.model.set_text(&label);
            let _ = tray.stop.set_enabled(stoppable);
            if let Some(icon) = app.tray_by_id(MAIN) {
                let _ = icon.set_tooltip(Some(format!("{NAME}. {label}")));
            }
        }
        match state {
            RunState::Starting { .. } => {
                self.starting.get_or_insert_with(Instant::now);
            }
            RunState::Ready { model_id, .. } => {
                let long = self
                    .starting
                    .take()
                    .is_some_and(|t| t.elapsed() >= LONG_START);
                if long && !window_seen(app) {
                    let name = model_name(core, model_id.as_deref());
                    notify(app, &format!("{name} è pronto"));
                }
            }
            RunState::Failed { message, .. } => {
                if self.starting.take().is_some() && !window_seen(app) {
                    notify(app, &format!("Avvio non riuscito: {message}"));
                }
            }
            _ => self.starting = None,
        }
    }
}

pub fn temperature(app: &AppHandle, core: &Core, alert: &mut TempAlert, tick: &TelemetryTick) {
    let temp = tick.gpu.as_ref().and_then(|g| g.temp_c);
    let limit = core.get_settings().temp_alert_c;
    if alert.update(temp, limit, Instant::now()) {
        let temp = temp.unwrap_or_default();
        notify(
            app,
            &format!("La GPU è a {temp:.0} °C, oltre la soglia di {limit:.0} °C"),
        );
    }
}

/**
 * Allinea l'avvio con Windows all'impostazione. Le prove (dati spostati o
 * versione di sviluppo) scrivono in una chiave a parte, mai in quella vera.
 */
pub fn autostart(enabled: bool) -> Result<()> {
    let key = if cfg!(debug_assertions) || std::env::var_os(ENV_HOME).is_some() {
        format!(r"Software\{CLI}-prova\Run")
    } else {
        winsetup::RUN_KEY.to_string()
    };
    let command = enabled
        .then(std::env::current_exe)
        .transpose()
        .map_err(|e| AppError::io("Percorso del programma sconosciuto", e))?
        .map(|exe| format!("\"{}\" {HIDDEN_ARG}", exe.display()));
    winsetup::set_autostart(&key, NAME, command.as_deref())
        .map_err(|e| AppError::io("Avvio con Windows non modificato", e))
}

#[cfg(test)]
mod tests {
    use super::question;

    #[test]
    fn si_chiede_solo_se_si_perde_lavoro() {
        assert_eq!(question(0, false), None);
        assert_eq!(
            question(1, false).unwrap(),
            "Uscendo si chiude: un harness aperto. Uscire?"
        );
        assert_eq!(
            question(2, true).unwrap(),
            "Uscendo si chiude: 2 harness aperti e la risposta in corso. Uscire?"
        );
    }
}
