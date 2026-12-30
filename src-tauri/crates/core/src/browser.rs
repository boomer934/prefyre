//! Il browser dell'utente non è figlio di Prefyre anche quando lo fa partire un
//! harness: il link di accesso lo apre Prefyre, fuori dal Job del terminale, e
//! alla chiusura i processi del browser predefinito si risparmiano.
#![allow(unsafe_code)]
use std::path::PathBuf;
use windows_sys::Win32::UI::Shell::{
    AssocQueryStringW, ShellExecuteW, ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/** Il programma che Windows usa per i link `https`; `None` se non si sa. */
pub fn default_exe() -> Option<PathBuf> {
    let (scheme, verb) = (wide("https"), wide("open"));
    let mut out = [0u16; 1024];
    let mut length = out.len() as u32;
    // SAFETY: stringhe terminate da zero; `out` è lungo quanto dichiarato.
    let code = unsafe {
        AssocQueryStringW(
            ASSOCF_IS_PROTOCOL,
            ASSOCSTR_EXECUTABLE,
            scheme.as_ptr(),
            verb.as_ptr(),
            out.as_mut_ptr(),
            &mut length,
        )
    };
    // `length` conta anche lo zero finale
    (code == 0 && length > 1).then(|| String::from_utf16_lossy(&out[..length as usize - 1]).into())
}

/** Apre l'indirizzo nel browser predefinito; non lo scrive da nessuna parte. */
pub fn open(url: &str) {
    let (verb, url) = (wide("open"), wide(url));
    // SAFETY: stringhe terminate da zero, valide per tutta la chiamata.
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            url.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
    }
}

/** Il testo senza le sequenze di controllo del terminale. */
fn plain(bytes: &[u8]) -> String {
    let mut out = Vec::new();
    let mut bytes = bytes.iter().copied();
    while let Some(b) = bytes.next() {
        if b != 0x1b {
            out.push(b);
            continue;
        }
        match bytes.next() {
            // CSI: finisce con un byte fra @ e ~
            Some(b'[') => {
                bytes.find(|c| (0x40..=0x7e).contains(c));
            }
            // OSC (titolo, collegamenti): finisce con BEL o ESC \
            Some(b']') if bytes.find(|c| *c == 7 || *c == 0x1b) == Some(0x1b) => {
                bytes.next();
            }
            _ => {}
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/** Cerca nell'uscita di un terminale il link di accesso locale, una volta sola. */
pub struct LoginLink {
    prefix: &'static str,
    seen: Vec<u8>,
    done: bool,
}

impl LoginLink {
    pub fn new(prefix: &'static str) -> LoginLink {
        LoginLink {
            prefix,
            seen: Vec::new(),
            done: false,
        }
    }

    pub fn feed(&mut self, bytes: &[u8]) -> Option<String> {
        if self.done {
            return None;
        }
        self.seen.extend_from_slice(bytes);
        let excess = self.seen.len().saturating_sub(16 * 1024);
        self.seen.drain(..excess);
        let text = plain(&self.seen);
        let wanted = format!("{}http://127.0.0.1:", self.prefix);
        let from = text.find(&wanted)? + self.prefix.len();
        let url = &text[from..];
        // senza un carattere che lo chiude può essere arrivato a metà
        let end = url.find(|c: char| !(c.is_ascii_alphanumeric() || ":/?=&._~%-".contains(c)))?;
        self.done = true;
        self.seen = Vec::new();
        Some(url[..end].into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn il_browser_predefinito_e_un_programma_che_c_e() {
        // su un PC senza associazione non c'è nulla da controllare
        if let Some(exe) = default_exe() {
            assert!(exe.is_file(), "{exe:?}");
        }
    }

    #[test]
    fn il_link_si_trova_anche_a_pezzi_e_una_volta_sola() {
        let mut link = LoginLink::new("dsh web: ");
        assert_eq!(link.feed(b"avvio\r\ndsh web: http://127.0.0.1:50"), None);
        assert_eq!(link.feed(b"00/?token=ab"), None);
        assert_eq!(
            link.feed(b"\x1b[0mc_-1\x1b]0;t\x07\r\n").as_deref(),
            Some("http://127.0.0.1:5000/?token=abc_-1")
        );
        assert_eq!(link.feed(b"dsh web: http://127.0.0.1:1/ \r\n"), None);
        // solo indirizzi di questo PC
        let mut other = LoginLink::new("dsh web: ");
        assert_eq!(other.feed(b"dsh web: http://esempio.test/ \r\n"), None);
    }
}
