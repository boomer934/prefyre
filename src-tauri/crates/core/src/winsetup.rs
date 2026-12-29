//! Ciò che l'installazione cambia nel profilo di Windows: PATH dell'utente,
//! avvio con Windows e dati da cancellare. Tutto passa dalla riga di comando o
//! dall'app, mai da NSIS: le sue stringhe troncherebbero un PATH lungo.
use std::io;
use std::path::Path;
use winreg::enums::*;
use winreg::types::ToRegValue;
use winreg::{RegKey, RegValue};

/** Chiave (in HKCU) del PATH dell'utente. */
pub const ENVIRONMENT_KEY: &str = "Environment";
/** Chiave (in HKCU) dei programmi avviati con Windows. */
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/** Confronto fra voci del PATH: maiuscole, virgolette e `\` finale non contano. */
fn same_entry(a: &str, b: &str) -> bool {
    let clean = |s: &str| {
        s.trim()
            .trim_matches('"')
            .trim_end_matches(['\\', '/'])
            .to_lowercase()
    };
    !clean(a).is_empty() && clean(a) == clean(b)
}

/** `None`: la voce c'è già. Il resto del testo non si tocca. */
pub fn path_with(current: &str, dir: &str) -> Option<String> {
    if current.split(';').any(|e| same_entry(e, dir)) {
        return None;
    }
    Some(if current.is_empty() {
        dir.to_string()
    } else if current.ends_with(';') {
        format!("{current}{dir};")
    } else {
        format!("{current};{dir}")
    })
}

/** `None`: la voce non c'è. Toglie solo quella, lasciando identiche le altre. */
pub fn path_without(current: &str, dir: &str) -> Option<String> {
    let parts: Vec<&str> = current.split(';').collect();
    let kept: Vec<&str> = parts
        .iter()
        .copied()
        .filter(|e| !same_entry(e, dir))
        .collect();
    (kept.len() != parts.len()).then(|| kept.join(";"))
}

fn text_of(value: &RegValue) -> io::Result<String> {
    let invalid = || io::Error::other("il PATH dell'utente non è un testo leggibile: non lo tocco");
    if !matches!(value.vtype, REG_SZ | REG_EXPAND_SZ) || !value.bytes.len().is_multiple_of(2) {
        return Err(invalid());
    }
    let mut units: Vec<u16> = value
        .bytes
        .chunks_exact(2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
        .collect();
    while units.last() == Some(&0) {
        units.pop();
    }
    String::from_utf16(&units).map_err(|_| invalid())
}

/**
 * Aggiunge (`add`) o toglie `dir` dal valore `Path` di `HKCU\<key>`, per intero
 * qualunque sia la sua lunghezza e senza cambiarne il tipo. `true` se ha scritto.
 */
pub fn edit_path(key: &str, dir: &str, add: bool) -> io::Result<bool> {
    if dir.is_empty() || dir.contains(';') {
        return Err(io::Error::other("cartella non valida per il PATH"));
    }
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(key)?;
    let (current, vtype) = match key.get_raw_value("Path") {
        Ok(value) => (text_of(&value)?, value.vtype),
        // solo «non esiste» vale come vuoto: ogni altro errore ferma tutto
        Err(e) if e.kind() == io::ErrorKind::NotFound => (String::new(), REG_EXPAND_SZ),
        Err(e) => return Err(e),
    };
    let next = if add {
        path_with(&current, dir)
    } else {
        path_without(&current, dir)
    };
    let Some(next) = next else {
        return Ok(false);
    };
    let mut value = next.to_reg_value();
    value.vtype = vtype;
    key.set_raw_value("Path", &value)?;
    Ok(true)
}

/** Avvisa i programmi aperti che le variabili d'ambiente sono cambiate. */
pub fn announce_environment() {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let what: Vec<u16> = "Environment".encode_utf16().chain([0]).collect();
    // SAFETY: la stringa vive per tutta la chiamata.
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            what.as_ptr() as isize,
            SMTO_ABORTIFHUNG,
            2000,
            std::ptr::null_mut(),
        );
    }
}

/** Avvio con Windows: scrive o toglie il valore `name` in `HKCU\<key>`. */
pub fn set_autostart(key: &str, name: &str, command: Option<&str>) -> io::Result<()> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    match command {
        Some(command) => root.create_subkey(key)?.0.set_value(name, &command),
        None => match root
            .open_subkey_with_flags(key, KEY_SET_VALUE)
            .and_then(|k| k.delete_value(name))
        {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        },
    }
}

/**
 * Cancella la cartella dei dati. I collegamenti (junction) si tolgono senza
 * seguirli: ciò che indicano, pesi compresi, resta.
 */
pub fn remove_data(data: &Path) -> io::Result<()> {
    match std::fs::remove_dir_all(data) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIR: &str = r"C:\Users\x\AppData\Local\App\bin";

    #[test]
    fn aggiunge_e_toglie_solo_la_nostra_voce() {
        for before in [
            "",
            r"C:\a",
            r"C:\a;",
            r"C:\a;;%USERPROFILE%\b\;C:\con spazi\c",
        ] {
            let after = path_with(before, DIR).unwrap();
            assert_eq!(path_with(&after, DIR), None, "idempotente");
            assert_eq!(path_without(&after, DIR).unwrap(), before);
        }
        assert_eq!(path_without(r"C:\a;C:\b", DIR), None);
        // la stessa cartella scritta in altro modo è la nostra
        let other = format!("C:\\a;\"{}\\\"", DIR.to_uppercase());
        assert_eq!(path_with(&other, DIR), None);
        assert_eq!(path_without(&other, DIR).unwrap(), r"C:\a");
    }

    #[test]
    fn un_path_lunghissimo_resta_intero_nel_registro() {
        // chiave di prova: il PATH vero non si legge né si scrive
        let key = format!(r"Software\ProvaPercorso-{}", std::process::id());
        let root = RegKey::predef(HKEY_CURRENT_USER);
        let long = (0..600)
            .map(|i| format!(r"C:\cartella molto lunga\numero {i:04} àè"))
            .collect::<Vec<_>>()
            .join(";");
        assert!(long.len() > 8192, "oltre il limite anche di NSIS esteso");
        let mut value = long.to_reg_value();
        value.vtype = REG_EXPAND_SZ;
        root.create_subkey(&key)
            .unwrap()
            .0
            .set_raw_value("Path", &value)
            .unwrap();

        let read = || {
            let value = root.open_subkey(&key).unwrap().get_raw_value("Path");
            let value = value.unwrap();
            (text_of(&value).unwrap(), value.vtype)
        };
        assert!(edit_path(&key, DIR, true).unwrap());
        assert!(!edit_path(&key, DIR, true).unwrap());
        assert_eq!(read(), (format!("{long};{DIR}"), REG_EXPAND_SZ));
        assert!(edit_path(&key, DIR, false).unwrap());
        assert_eq!(read(), (long, REG_EXPAND_SZ));

        // un valore che non è testo non si tocca
        root.open_subkey_with_flags(&key, KEY_SET_VALUE)
            .unwrap()
            .set_value("Path", &7u32)
            .unwrap();
        assert!(edit_path(&key, DIR, true).is_err());

        set_autostart(&key, "Prova", Some("\"C:\\x y\\a.exe\" --hidden")).unwrap();
        let got: String = root.open_subkey(&key).unwrap().get_value("Prova").unwrap();
        assert_eq!(got, "\"C:\\x y\\a.exe\" --hidden");
        set_autostart(&key, "Prova", None).unwrap();
        set_autostart(&key, "Prova", None).unwrap();
        assert!(root
            .open_subkey(&key)
            .unwrap()
            .get_value::<String, _>("Prova")
            .is_err());
        root.delete_subkey_all(&key).unwrap();
    }

    #[test]
    fn cancellare_i_dati_non_segue_i_collegamenti() {
        let dir = tempfile::tempdir().unwrap();
        let weights = dir.path().join("pesi");
        std::fs::create_dir(&weights).unwrap();
        std::fs::write(weights.join("modello.gguf"), b"x").unwrap();
        let data = dir.path().join("dati");
        std::fs::create_dir(&data).unwrap();
        let link = data.join("collegamento");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([&link, &weights])
            .output()
            .unwrap();
        assert!(made.status.success());
        remove_data(&data).unwrap();
        assert!(!data.exists());
        assert!(weights.join("modello.gguf").is_file());
        remove_data(&data).unwrap();
    }
}
