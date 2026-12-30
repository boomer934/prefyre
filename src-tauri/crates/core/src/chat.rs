//! Chat rapida con il modello attivo, in streaming, col ragionamento separato.
//! La connessione è un socket nostro: annullare la chiude subito, anche durante
//! la lettura del prompt, e il motore smette di lavorare.
use crate::service::Core;
use crate::types::*;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

pub type ChatListener = Arc<dyn Fn(ChatDelta) + Send + Sync>;

/** Una risposta in corso. */
pub struct Chat {
    socket: TcpStream,
    cancelled: Arc<AtomicBool>,
}

impl Chat {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        let _ = self.socket.shutdown(Shutdown::Both);
    }
}

/** Toglie la suddivisione a blocchi di HTTP/1.1. */
struct Body<R> {
    inner: R,
    chunked: bool,
    left: usize,
    done: bool,
}

impl<R: BufRead> Read for Body<R> {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if !self.chunked {
            return self.inner.read(out);
        }
        while self.left == 0 {
            if self.done {
                return Ok(0);
            }
            let mut line = String::new();
            if self.inner.read_line(&mut line)? == 0 {
                return Ok(0);
            }
            let size = line.trim().split(';').next().unwrap_or("");
            if size.is_empty() {
                continue;
            }
            self.left = usize::from_str_radix(size, 16).map_err(std::io::Error::other)?;
            self.done = self.left == 0;
        }
        let n = out.len().min(self.left);
        let n = self.inner.read(&mut out[..n])?;
        self.left -= n;
        Ok(n)
    }
}

/** Legge gli eventi della risposta; `true` se è arrivata fino in fondo. */
fn read_events(
    body: impl Read,
    send: &mut dyn FnMut(&str, bool),
) -> std::result::Result<bool, String> {
    for line in BufReader::new(body).lines() {
        let line = line.map_err(|e| e.to_string())?;
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            continue;
        };
        if data == "[DONE]" {
            return Ok(true);
        }
        let Ok(event) = serde_json::from_str::<Value>(data) else {
            continue;
        };
        let error = &event["error"];
        if let Some(message) = error["message"].as_str().or_else(|| error.as_str()) {
            return Err(message.into());
        }
        let choice = &event["choices"][0];
        let delta = &choice["delta"];
        let reasoning = delta["reasoning_content"]
            .as_str()
            .or_else(|| delta["reasoning"].as_str());
        if let Some(text) = reasoning.filter(|t| !t.is_empty()) {
            send(text, true);
        }
        if let Some(text) = delta["content"].as_str().filter(|t| !t.is_empty()) {
            send(text, false);
        }
        if choice["finish_reason"].is_string() {
            return Ok(true);
        }
    }
    Ok(false)
}

fn respond(socket: TcpStream, send: &mut dyn FnMut(&str, bool)) -> std::result::Result<(), String> {
    let mut reader = BufReader::new(socket);
    let mut status = String::new();
    reader.read_line(&mut status).map_err(|e| e.to_string())?;
    let ok = status.split_whitespace().nth(1) == Some("200");
    let mut chunked = false;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header).map_err(|e| e.to_string())? == 0 {
            return Err("Il motore ha chiuso la connessione".into());
        }
        let header = header.trim().to_ascii_lowercase();
        if header.is_empty() {
            break;
        }
        chunked |= header.starts_with("transfer-encoding:") && header.contains("chunked");
    }
    let body = Body {
        inner: reader,
        chunked,
        left: 0,
        done: false,
    };
    if !ok {
        let mut text = String::new();
        let _ = body.take(2000).read_to_string(&mut text);
        return Err(format!(
            "Il motore ha risposto {}: {}",
            status.split_whitespace().nth(1).unwrap_or("?"),
            text.trim()
        ));
    }
    if read_events(body, send)? {
        Ok(())
    } else {
        Err("Risposta interrotta dal motore".into())
    }
}

impl Core {
    pub fn chat_send(
        self: &Arc<Self>,
        chat_id: &str,
        messages: &[ChatMessage],
        listener: ChatListener,
    ) -> Result<()> {
        if messages.is_empty()
            || messages
                .iter()
                .any(|m| !matches!(m.role.as_str(), "user" | "assistant"))
        {
            return Err(AppError::new("config-invalid", "Messaggi non validi"));
        }
        let model = self.session_model()?.ok_or_else(|| {
            AppError::new("not-found", "Avvia prima un modello per usare la chat")
        })?;
        let body =
            json!({ "model": model.served, "messages": messages, "stream": true }).to_string();
        let failed = |e| AppError::io("Il motore non risponde", e);
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], model.port));
        let mut socket =
            TcpStream::connect_timeout(&address, Duration::from_secs(5)).map_err(failed)?;
        socket
            .set_read_timeout(Some(Duration::from_secs(600)))
            .map_err(failed)?;
        write!(
            socket,
            "POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\
             Content-Type: application/json\r\nAccept: text/event-stream\r\n\
             Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            model.port,
            body.len()
        )
        .map_err(failed)?;
        let cancelled = Arc::new(AtomicBool::new(false));
        let chat = Chat {
            socket: socket.try_clone().map_err(failed)?,
            cancelled: cancelled.clone(),
        };
        let mut chats = self.chats();
        // controllato con il blocco: nessuna risposta parte dopo la chiusura
        if self.closing.load(Ordering::SeqCst) {
            chat.cancel();
            return Err(AppError::new("busy", "L'applicazione si sta chiudendo"));
        }
        if let Some(old) = chats.insert(chat_id.into(), chat) {
            old.cancel();
        }
        drop(chats);
        let (core, chat_id) = (self.clone(), chat_id.to_string());
        std::thread::spawn(move || {
            let delta = |text: &str, reasoning, done, error| ChatDelta {
                chat_id: chat_id.clone(),
                text: text.into(),
                reasoning,
                done,
                error,
            };
            let result = respond(socket, &mut |text, reasoning| {
                if !cancelled.load(Ordering::SeqCst) {
                    listener(delta(text, reasoning, false, None));
                }
            });
            let stopped = cancelled.load(Ordering::SeqCst);
            if !stopped {
                core.chats().remove(&chat_id);
            }
            let error = result.err().filter(|_| !stopped);
            listener(delta("", false, true, error));
        });
        Ok(())
    }

    pub fn chat_cancel(&self, chat_id: &str) {
        if let Some(chat) = self.chats().remove(chat_id) {
            chat.cancel();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_errore_scritto_come_testo_si_mostra() {
        let body = "data: {\"error\":\"memoria esaurita\"}\n\n";
        let error = read_events(body.as_bytes(), &mut |_, _| {}).unwrap_err();
        assert_eq!(error, "memoria esaurita");
    }

    fn events(raw: &str, chunked: bool) -> Vec<(String, bool)> {
        let body = Body {
            inner: raw.as_bytes(),
            chunked,
            left: 0,
            done: false,
        };
        let mut out = Vec::new();
        assert!(read_events(body, &mut |t, r| out.push((t.to_string(), r))).unwrap());
        out
    }

    #[test]
    fn ragionamento_separato_anche_a_blocchi_spezzati() {
        let stream = "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"penso\"}}]}\n\n\
                      data: {\"choices\":[{\"delta\":{\"content\":\"città\"}}]}\n\ndata: [DONE]\n\n";
        let wanted = [("penso".to_string(), true), ("città".to_string(), false)];
        assert_eq!(events(stream, false), wanted);
        // blocchi da 7 byte: tagliano righe e perfino un carattere accentato
        let mut raw = String::new();
        let mut chunked = Vec::new();
        for part in stream.as_bytes().chunks(7) {
            chunked.extend(format!("{:x}\r\n", part.len()).bytes());
            chunked.extend(part);
            chunked.extend(b"\r\n");
        }
        chunked.extend(b"0\r\n\r\n");
        let body = Body {
            inner: &chunked[..],
            chunked: true,
            left: 0,
            done: false,
        };
        let mut out = Vec::new();
        assert!(read_events(body, &mut |t, r| out.push((t.to_string(), r))).unwrap());
        raw.extend(out.iter().map(|(t, _)| t.as_str()));
        assert_eq!(raw, "pensocittà");
    }
}
