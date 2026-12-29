//! Configurazione permanente, facoltativa: serve solo a chi vuole il modello
//! locale anche aprendo l'harness fuori da Prefyre (OpenCode e Hermes).
//! Anteprima, `token` legato all'hash dei file, copia, scrittura atomica che
//! lascia commenti e voci come sono, ripristino.
use super::{opencode_provider, slug, SessionModel, LOCAL_KEY};
use crate::brand::{CLI, NAME};
use crate::catalog::Dirs;
use crate::manifest::write_atomic;
use crate::service::Core;
use crate::types::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use yaml_rust2::{Yaml, YamlLoader};

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new("config-invalid", message)
}

// ---- JSONC: si cambia solo il pezzo che serve ----

/** Salta spazi e commenti. */
fn skip(text: &[u8], mut i: usize) -> usize {
    loop {
        match (text.get(i), text.get(i + 1)) {
            (Some(c), _) if c.is_ascii_whitespace() => i += 1,
            (Some(b'/'), Some(b'/')) => {
                while text.get(i).is_some_and(|c| *c != b'\n') {
                    i += 1;
                }
            }
            (Some(b'/'), Some(b'*')) => {
                i += 2;
                while i < text.len() && !text[i..].starts_with(b"*/") {
                    i += 1;
                }
                i += 2;
            }
            _ => return i,
        }
    }
}

fn string_end(text: &[u8], mut i: usize) -> Option<usize> {
    i += 1;
    while i < text.len() {
        match text[i] {
            b'\\' => i += 2,
            b'"' => return Some(i + 1),
            _ => i += 1,
        }
    }
    None
}

fn value_end(text: &[u8], start: usize) -> Option<usize> {
    match text.get(start)? {
        b'"' => string_end(text, start),
        b'{' | b'[' => {
            let (mut depth, mut i) = (0, start);
            loop {
                i = skip(text, i);
                match text.get(i)? {
                    b'"' => {
                        i = string_end(text, i)?;
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => {
                        depth -= 1;
                        if depth == 0 {
                            return Some(i + 1);
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
        }
        _ => {
            let mut i = start;
            while text
                .get(i)
                .is_some_and(|c| !c.is_ascii_whitespace() && !b",}]/".contains(c))
            {
                i += 1;
            }
            Some(i)
        }
    }
}

/** Un membro di un oggetto: dove comincia la chiave, il valore e la virgola vicina. */
struct Member {
    key: usize,
    start: usize,
    end: usize,
    comma_before: Option<usize>,
}

/** Il membro `key` dell'oggetto che comincia in `object`. */
fn entry(text: &[u8], object: usize, key: &str) -> Option<Member> {
    let mut i = skip(text, object + 1);
    let mut comma_before = None;
    while text.get(i) == Some(&b'"') {
        let end = string_end(text, i)?;
        let name = &text[i + 1..end - 1];
        let colon = skip(text, end);
        if text.get(colon) != Some(&b':') {
            return None;
        }
        let start = skip(text, colon + 1);
        let stop = value_end(text, start)?;
        if name == key.as_bytes() {
            return Some(Member {
                key: i,
                start,
                end: stop,
                comma_before,
            });
        }
        i = skip(text, stop);
        if text.get(i) == Some(&b',') {
            comma_before = Some(i);
            i = skip(text, i + 1);
        }
    }
    None
}

/** Inizio e fine del valore di `key`. */
fn member(text: &[u8], object: usize, key: &str) -> Option<(usize, usize)> {
    entry(text, object, key).map(|m| (m.start, m.end))
}

/** Toglie un membro, con la sua virgola e la riga che resta vuota. */
fn remove(text: &str, m: &Member) -> String {
    let bytes = text.as_bytes();
    let after = skip(bytes, m.end);
    let (mut from, mut to, mut before) = (m.key, m.end, None);
    if bytes.get(after) == Some(&b',') {
        to = after + 1;
    } else {
        before = m.comma_before;
    }
    let line = text[..from].rfind('\n').map_or(0, |n| n + 1);
    let next = text[to..].find('\n').map_or(text.len(), |n| to + n + 1);
    if text[line..from].trim().is_empty() && text[to..next].trim().is_empty() {
        (from, to) = (line, next);
    }
    let mut out = format!("{}{}", &text[..from], &text[to..]);
    if let Some(comma) = before {
        out.remove(comma);
    }
    out
}

/** JSONC senza commenti né virgole finali, leggibile da serde. */
fn plain(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let next = skip(bytes, i);
        if next > i {
            out.push(b' ');
            i = next;
            continue;
        }
        if bytes[i] == b'"' {
            let end = string_end(bytes, i).unwrap_or(bytes.len());
            out.extend(&bytes[i..end]);
            i = end;
            continue;
        }
        if bytes[i] == b',' && matches!(bytes.get(skip(bytes, i + 1)), Some(b'}' | b']')) {
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parses(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(&plain(text)).is_ok_and(|v| v.is_object())
}

/** Inserisce un membro in testa all'oggetto che comincia in `object`. */
fn insert(text: &str, object: usize, member: &str, indent: &str, eol: &str) -> String {
    let empty = text.as_bytes().get(skip(text.as_bytes(), object + 1)) == Some(&b'}');
    let comma = if empty { "" } else { "," };
    format!(
        "{}{eol}{indent}{member}{comma}{}",
        &text[..=object],
        &text[object + 1..]
    )
}

/** Aggiunge o sostituisce `providers.prefyre`. */
pub fn edit_opencode(old: &str, model: &SessionModel) -> Result<String> {
    let (bom, body) = match old.strip_prefix('\u{feff}') {
        Some(rest) => ("\u{feff}", rest),
        None => ("", old),
    };
    let body = if body.trim().is_empty() { "{}" } else { body };
    if !parses(body) {
        return Err(invalid(
            "La configurazione di OpenCode non è leggibile: non la tocco",
        ));
    }
    let eol = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let provider = serde_json::to_string_pretty(&opencode_provider(model))
        .expect("provider serializzabile")
        .replace('\n', &format!("{eol}    "));
    let bytes = body.as_bytes();
    let root = skip(bytes, 0);
    let new = match member(bytes, root, "providers") {
        Some((start, _)) if bytes[start] == b'{' => match member(bytes, start, CLI) {
            Some((from, to)) => format!("{}{provider}{}", &body[..from], &body[to..]),
            None => insert(body, start, &format!("\"{CLI}\": {provider}"), "    ", eol),
        },
        Some(_) => return Err(invalid("\"providers\" non è un oggetto")),
        None => insert(
            body,
            root,
            &format!("\"providers\": {{{eol}    \"{CLI}\": {provider}{eol}  }}"),
            "  ",
            eol,
        ),
    };
    if !parses(&new) {
        return Err(invalid("La modifica non produrrebbe un file valido"));
    }
    Ok(format!("{bom}{new}"))
}

/**
 * Toglie le nostre voci da un file che nel frattempo è cambiato: il resto
 * resta com'è. `before` è il file di prima, per rimettere ciò che c'era.
 */
fn unapply_opencode(current: &str, before: Option<&str>) -> Result<String> {
    let strip = |t: &str| t.strip_prefix('\u{feff}').unwrap_or(t).to_string();
    let bom = if current.starts_with('\u{feff}') {
        "\u{feff}"
    } else {
        ""
    };
    let mut body = strip(current);
    if !parses(&body) {
        return Err(invalid(
            "La configurazione di OpenCode non è leggibile: non la tocco",
        ));
    }
    let before = before.map(strip);
    let providers = |t: &str| {
        let root = skip(t.as_bytes(), 0);
        member(t.as_bytes(), root, "providers")
            .map(|p| p.0)
            .filter(|p| t.as_bytes()[*p] == b'{')
    };
    let previous = before.as_deref().and_then(|b| {
        let (from, to) = member(b.as_bytes(), providers(b)?, CLI)?;
        Some(b[from..to].to_string())
    });
    if let Some(object) = providers(&body) {
        if let Some(ours) = entry(body.as_bytes(), object, CLI) {
            body = match previous {
                Some(old) => format!("{}{old}{}", &body[..ours.start], &body[ours.end..]),
                None => remove(&body, &ours),
            };
        }
    }
    // «providers» aggiunto da noi e rimasto vuoto
    if before.as_deref().is_none_or(|b| providers(b).is_none()) {
        let root = skip(body.as_bytes(), 0);
        if let Some(all) = entry(body.as_bytes(), root, "providers") {
            if body[all.start..all.end]
                .trim_matches(['{', '}'])
                .trim()
                .is_empty()
            {
                body = remove(&body, &all);
            }
        }
    }
    if !parses(&body) {
        return Err(invalid("La modifica non produrrebbe un file valido"));
    }
    Ok(format!("{bom}{body}"))
}

// ---- Hermes: YAML, riga per riga e riletto prima di scrivere ----

fn yaml(text: &str) -> Result<Yaml> {
    let mut docs = YamlLoader::load_from_str(text.trim_start_matches('\u{feff}')).map_err(|e| {
        // il messaggio non riporta il contenuto del file
        invalid(format!(
            "La configurazione di Hermes non è YAML valido (riga {}): non la tocco",
            e.marker().line()
        ))
    })?;
    match docs.len() {
        0 => Ok(Yaml::Null),
        1 => match docs.remove(0) {
            doc @ (Yaml::Hash(_) | Yaml::Null) => Ok(doc),
            _ => Err(invalid(
                "La configurazione di Hermes non è un elenco di voci",
            )),
        },
        _ => Err(invalid(
            "La configurazione di Hermes ha più documenti: non la tocco",
        )),
    }
}

fn scalar(value: &Yaml) -> Option<String> {
    match value {
        Yaml::String(s) | Yaml::Real(s) => Some(s.clone()),
        Yaml::Integer(i) => Some(i.to_string()),
        Yaml::Boolean(b) => Some(b.to_string()),
        _ => None,
    }
}

/** Il commento in coda a un valore scritto su una riga; `None` se non lo è. */
fn comment(rest: &str) -> Option<&str> {
    let value = rest.trim_start();
    let after = match value.chars().next() {
        None | Some('#') => return Some(rest),
        Some('>' | '|' | '&' | '*' | '!' | '[' | '{') => return None,
        Some(q @ ('"' | '\'')) => {
            let mut chars = value.char_indices().skip(1).peekable();
            let end = loop {
                let (i, c) = chars.next()?;
                if c == '\\' && q == '"' {
                    chars.next();
                } else if c == q {
                    if q == '\'' && chars.peek().is_some_and(|n| n.1 == '\'') {
                        chars.next();
                    } else {
                        break i + 1;
                    }
                }
            };
            let tail = &value[end..];
            let text = tail.trim_start();
            return (text.is_empty() || text.starts_with('#')).then_some(tail);
        }
        _ => value,
    };
    Some(
        after
            .match_indices('#')
            .find(|(i, _)| after[..*i].ends_with([' ', '\t']))
            .map_or("", |(i, _)| &after[after[..i].trim_end().len()..]),
    )
}

/** Il blocco `model:`: riga d'inizio, fine e rientro delle sue voci. */
fn model_block(lines: &[String]) -> Option<(usize, usize, String)> {
    let start = lines
        .iter()
        .position(|l| l.trim_start_matches('\u{feff}').starts_with("model:"))?;
    let end = lines[start + 1..]
        .iter()
        .position(|l| !(l.starts_with([' ', '\t', '#']) || l.trim().is_empty()))
        .map_or(lines.len(), |n| start + 1 + n);
    let indent = lines[start + 1..end]
        .iter()
        .find(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .map_or("  ".into(), |l| {
            l.chars().take_while(|c| *c == ' ').collect()
        });
    Some((start, end, indent))
}

fn key_line(lines: &[String], block: &(usize, usize, String), key: &str) -> Option<usize> {
    let prefix = format!("{}{key}:", block.2);
    lines[block.0 + 1..block.1]
        .iter()
        .position(|l| l.starts_with(&prefix))
        .map(|i| block.0 + 1 + i)
}

/** Le nostre voci: chiave, testo YAML, valore letto. */
fn hermes_values(model: &SessionModel) -> Vec<(&'static str, String, String)> {
    // le virgolette di JSON valgono anche in YAML
    let quoted = |v: &str| serde_json::Value::from(v).to_string();
    let url = model.v1_url();
    let mut values = vec![
        ("default", quoted(&model.served), model.served.clone()),
        ("provider", "custom".into(), "custom".into()),
        ("base_url", quoted(&url), url),
        (
            "api_mode",
            "chat_completions".into(),
            "chat_completions".into(),
        ),
        // una chiave di un altro servizio non deve arrivare al server locale
        ("api_key", LOCAL_KEY.into(), LOCAL_KEY.into()),
    ];
    if let Some(context) = model.context {
        values.push(("context_length", context.to_string(), context.to_string()));
    }
    values
}

/** Il documento senza le voci che cambiamo: deve restare identico. */
fn without(doc: &Yaml, keys: &[&str]) -> Yaml {
    let Yaml::Hash(root) = doc else {
        return Yaml::Hash(Default::default());
    };
    let mut root = root.clone();
    let name = Yaml::String("model".into());
    if let Some(Yaml::Hash(model)) = root.get(&name).cloned() {
        let mut model = model;
        for key in keys {
            model.remove(&Yaml::String((*key).into()));
        }
        if model.is_empty() {
            root.remove(&name);
        } else {
            root.insert(name, Yaml::Hash(model));
        }
    } else if root.get(&name) == Some(&Yaml::Null) {
        root.remove(&name);
    }
    Yaml::Hash(root)
}

/** Imposta le chiavi del blocco `model:` di Hermes, lasciando il resto. */
pub fn edit_hermes(old: &str, model: &SessionModel) -> Result<String> {
    let before = yaml(old)?;
    let values = hermes_values(model);
    match &before["model"] {
        Yaml::Hash(_) | Yaml::Null | Yaml::BadValue => {}
        _ => {
            return Err(invalid(
                "La voce `model` di Hermes è scritta su una riga: non la tocco",
            ))
        }
    }
    for (key, ..) in &values {
        if matches!(before["model"][*key], Yaml::Hash(_) | Yaml::Array(_)) {
            return Err(invalid(format!(
                "In Hermes `model.{key}` contiene altre voci: non la tocco"
            )));
        }
    }
    let eol = if old.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = old.lines().map(str::to_string).collect();
    if model_block(&lines).is_none() {
        if !matches!(before["model"], Yaml::BadValue) {
            return Err(invalid(
                "In Hermes la voce `model` è scritta in un modo che non so modificare \
                 (chiave fra virgolette?): non la tocco",
            ));
        }
        lines.push("model:".into());
    }
    let block = model_block(&lines).expect("appena aggiunto");
    let head = lines[block.0].split_once(':').map_or("", |(_, v)| v.trim());
    if !head.is_empty() && !head.starts_with('#') {
        return Err(invalid(
            "La voce `model` di Hermes è scritta su una riga: non la tocco",
        ));
    }
    let mut added = Vec::new();
    for (key, text, _) in &values {
        let prefix = format!("{}{key}:", block.2);
        let Some(i) = key_line(&lines, &block, key) else {
            if !matches!(before["model"][*key], Yaml::BadValue) {
                return Err(invalid(format!(
                    "In Hermes `model.{key}` è scritta in un modo che non so modificare \
                     (chiave fra virgolette?): non la tocco"
                )));
            }
            added.push(format!("{prefix} {text}"));
            continue;
        };
        let continued = lines[i + 1..block.1]
            .iter()
            .find(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
            .is_some_and(|l| l.chars().take_while(|c| *c == ' ').count() > block.2.len());
        let tail = comment(&lines[i][prefix.len()..]).filter(|_| !continued);
        let Some(tail) = tail else {
            return Err(invalid(format!(
                "In Hermes `model.{key}` è scritta su più righe o in forma complessa: non la tocco"
            )));
        };
        let gap = if tail.starts_with('#') { " " } else { "" };
        lines[i] = format!("{prefix} {text}{gap}{tail}");
    }
    lines.splice(block.0 + 1..block.0 + 1, added);
    let mut out = lines.join(eol);
    if old.ends_with('\n') || old.is_empty() {
        out.push_str(eol);
    }
    let after = yaml(&out)?;
    let keys: Vec<&str> = values.iter().map(|v| v.0).collect();
    let written = values
        .iter()
        .all(|(k, _, v)| scalar(&after["model"][*k]).as_ref() == Some(v));
    if !written || without(&before, &keys) != without(&after, &keys) {
        return Err(invalid(
            "La modifica cambierebbe altro nella configurazione di Hermes: non la tocco",
        ));
    }
    Ok(out)
}

/** Come `unapply_opencode`: una voce cambiata da te resta. */
fn unapply_hermes(
    current: &str,
    before: Option<&str>,
    applied: &BTreeMap<String, String>,
) -> Result<String> {
    let doc = yaml(current)?;
    let eol = if current.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut lines: Vec<String> = current.lines().map(str::to_string).collect();
    let old: Vec<String> = before.unwrap_or("").lines().map(str::to_string).collect();
    let old_block = model_block(&old);
    for (key, value) in applied {
        if scalar(&doc["model"][key.as_str()]).as_ref() != Some(value) {
            continue;
        }
        let Some(block) = model_block(&lines) else {
            break;
        };
        let Some(i) = key_line(&lines, &block, key) else {
            return Err(invalid(format!(
                "In Hermes `model.{key}` non è più scritta riga per riga: non la tocco"
            )));
        };
        let previous = old_block
            .as_ref()
            .and_then(|b| Some(&old[key_line(&old, b, key)?]));
        match previous {
            Some(line) => lines[i] = format!("{}{}", block.2, line.trim_start()),
            None => {
                lines.remove(i);
            }
        }
    }
    if old_block.is_none() {
        if let Some((start, end, _)) = model_block(&lines) {
            if lines[start + 1..end].iter().all(|l| l.trim().is_empty()) {
                lines.remove(start);
            }
        }
    }
    let mut out = lines.join(eol);
    if current.ends_with('\n') {
        out.push_str(eol);
    }
    yaml(&out)?;
    Ok(out)
}

fn unapply(
    id: HarnessId,
    current: &str,
    before: Option<&str>,
    values: &BTreeMap<String, String>,
) -> Result<String> {
    match id {
        HarnessId::Opencode => unapply_opencode(current, before),
        _ => unapply_hermes(current, before, values),
    }
}

// ---- anteprima, applicazione, ripristino ----

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    model_id: String,
    path: PathBuf,
    /** il file senza le nostre voci; `None`: non esisteva */
    backup: Option<PathBuf>,
    /** il file com'era prima della prima configurazione */
    #[serde(default)]
    original: Option<PathBuf>,
    applied: String,
    /** le voci scritte in Hermes, per riconoscerle */
    #[serde(default)]
    values: BTreeMap<String, String>,
}

struct Plan {
    path: PathBuf,
    old: Option<String>,
    /** il file senza le nostre voci: è da qui che si modifica */
    base: Option<String>,
    new: String,
    /** le righe che scriviamo, per mostrarle nell'anteprima */
    ours: Vec<String>,
    values: BTreeMap<String, String>,
    /** riga da mostrare nell'anteprima, anche se il file non cambia */
    warning: Option<String>,
}

fn hash(parts: &[&str]) -> String {
    let mut h = Sha256::new();
    for p in parts {
        h.update((p.len() as u64).to_le_bytes());
        h.update(p.as_bytes());
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn config_path(dirs: &Dirs, id: HarnessId) -> Result<PathBuf> {
    match id {
        HarnessId::Opencode => {
            let folder = dirs.home.join(r".config\opencode");
            let json = folder.join("opencode.json");
            let jsonc = folder.join("opencode.jsonc");
            Ok(if !jsonc.exists() && json.exists() {
                json
            } else {
                jsonc
            })
        }
        HarnessId::Hermes => Ok(dirs.home.join(r"AppData\Local\hermes\config.yaml")),
        _ => Err(AppError::new(
            "unsupported",
            format!(
                "Qui non serve: {NAME} collega l'harness solo per la sessione, senza toccare file"
            ),
        )),
    }
}

fn record_path(dirs: &Dirs, id: HarnessId) -> PathBuf {
    dirs.data.join("harness").join(format!("{}.json", slug(id)))
}

fn record(dirs: &Dirs, id: HarnessId) -> Option<Record> {
    serde_json::from_str(&std::fs::read_to_string(record_path(dirs, id)).ok()?).ok()
}

/** Il modello configurato, se la nostra voce è ancora nel file. */
pub fn configured_for(dirs: &Dirs, id: HarnessId) -> Option<String> {
    let record = record(dirs, id)?;
    let text = std::fs::read_to_string(&record.path).ok()?;
    let there = match id {
        HarnessId::Opencode => {
            let text = plain(text.trim_start_matches('\u{feff}'));
            let value: serde_json::Value = serde_json::from_str(&text).ok()?;
            value["providers"][CLI].is_object()
        }
        _ => {
            let doc = yaml(&text).ok()?;
            scalar(&doc["model"]["base_url"]).as_ref() == record.values.get("base_url")
        }
    };
    there.then_some(record.model_id)
}

fn read(path: &Path) -> Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(AppError::io("Configurazione non leggibile", e)),
    }
}

const SENSITIVE: [&str; 7] = [
    "token",
    "key",
    "secret",
    "password",
    "auth",
    "bearer",
    "credential",
];

fn sensitive(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    // anche un indirizzo con utente e password
    SENSITIVE.iter().any(|k| lower.contains(k)) || (lower.contains("://") && lower.contains('@'))
}

fn structural(line: &str) -> bool {
    line.chars()
        .all(|c| c.is_whitespace() || "{}[],".contains(c))
}

/** La chiave e il valore, solo se la prima parte è davvero un nome. */
fn pair(line: &str) -> Option<(&str, &str)> {
    let (key, value) = line.split_once(':')?;
    let name = key
        .trim()
        .trim_start_matches("- ")
        .trim_matches(['"', '\'']);
    let plain = !name.is_empty()
        && name.len() <= 40
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || "_-$.".contains(c));
    plain.then_some((key, value))
}

/** Riga scritta o tolta da noi: si nasconde ciò che ha l'aria di un segreto. */
fn changed(line: &str) -> String {
    let ours = pair(line)
        .is_some_and(|(_, v)| v.trim().trim_end_matches(',').trim_matches('"') == LOCAL_KEY);
    match pair(line) {
        _ if structural(line) || ours || !sensitive(line) => line.to_string(),
        Some((key, _)) => format!("{key}: ***"),
        None => "***".into(),
    }
}

/** Riga tua che non cambia: se ne vede la chiave, non il valore. */
fn context(line: &str) -> String {
    match pair(line) {
        _ if structural(line) => line.to_string(),
        Some((key, value)) if matches!(value.trim(), "" | "{" | "[") => format!("{key}:{value}"),
        Some((key, _)) => format!("{key}: …"),
        None => "…".into(),
    }
}

/** Righe cambiate con un poco di contorno; i segreti non escono. */
fn diff(old: &str, new: &str, ours: &[String]) -> String {
    let (a, b): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let head = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let tail = a[head..]
        .iter()
        .rev()
        .zip(b[head..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    // una riga «nuova» che è un pezzo di una tua resta tua
    let added = |line: &str| {
        let text = line.trim();
        let written = ours.iter().any(|o| o == text.trim_end_matches(','));
        if !written && !structural(text) && a.iter().any(|old| old.contains(text)) {
            context(line)
        } else {
            changed(line)
        }
    };
    let mut out = vec![format!("@@ riga {} @@", head + 1)];
    out.extend(
        a[head.saturating_sub(3)..head]
            .iter()
            .map(|l| format!(" {}", context(l))),
    );
    out.extend(
        a[head..a.len() - tail]
            .iter()
            // una riga che nel file nuovo c'è ancora non è tolta: è tua
            .map(|l| {
                let kept = b.contains(l);
                format!("-{}", if kept { context(l) } else { changed(l) })
            }),
    );
    out.extend(
        b[head..b.len() - tail]
            .iter()
            .map(|l| format!("+{}", added(l))),
    );
    out.extend(
        a[a.len() - tail..]
            .iter()
            .take(3)
            .map(|l| format!(" {}", context(l))),
    );
    out.join("\n")
}

fn backup_text(record: &Record) -> Result<Option<String>> {
    record
        .backup
        .as_ref()
        .map(|b| {
            std::fs::read_to_string(b)
                .map_err(|e| AppError::io("Copia di partenza non leggibile", e))
        })
        .transpose()
}

/** La copia di partenza c'era e non c'è più (cartella cancellata o spostata). */
fn lost(record: &Record) -> bool {
    record
        .backup
        .as_ref()
        .is_some_and(|b| matches!(b.try_exists(), Ok(false)))
}

/** Se non si può toccare il file, si dice almeno dov'è quello di partenza. */
fn with_original(mut error: AppError, record: &Record) -> AppError {
    if let Some(original) = record.original.as_ref().or(record.backup.as_ref()) {
        error.message += &format!(". Il file originale è in {}", original.display());
    }
    error
}

impl Core {
    fn plan(&self, id: HarnessId, model_id: &str) -> Result<(Plan, String)> {
        let path = config_path(&self.catalog.dirs, id)?;
        // la porta del manifesto: quella spostata di Ollama dura una sola sessione
        let manifest = self.catalog.get(model_id)?;
        let live = self
            .session_model()?
            .filter(|m| m.id == model_id)
            .and_then(|m| m.context);
        let model = SessionModel::from_manifest(&manifest, live);
        let old = read(&path)?;
        let current = old.as_deref().unwrap_or("");
        // riapplicando si toglie prima ciò che avevamo scritto: un valore del
        // modello di prima non deve restare in quello nuovo
        let previous = record(&self.catalog.dirs, id).filter(|r| r.path == path);
        let base = match (&previous, &old) {
            (Some(previous), Some(text)) if lost(previous) => Some(
                unapply(id, text, None, &previous.values)
                    .map_err(|e| with_original(e, previous))?,
            ),
            (Some(previous), Some(text)) if hash(&[text]) == previous.applied => {
                backup_text(previous)?
            }
            (Some(previous), Some(text)) => Some(
                unapply(
                    id,
                    text,
                    backup_text(previous)?.as_deref(),
                    &previous.values,
                )
                .map_err(|e| with_original(e, previous))?,
            ),
            _ => old.clone(),
        };
        let clean = base.as_deref().unwrap_or("");
        let new = match id {
            HarnessId::Opencode => edit_opencode(clean, &model)?,
            _ => edit_hermes(clean, &model)?,
        };
        let ours = match id {
            HarnessId::Opencode => serde_json::to_string_pretty(&opencode_provider(&model))
                .expect("provider serializzabile")
                .lines()
                .map(|l| l.trim().trim_end_matches(',').to_string())
                .collect(),
            _ => hermes_values(&model)
                .into_iter()
                .map(|(k, text, _)| format!("{k}: {text}"))
                .collect(),
        };
        let token = hash(&[slug(id), model_id, &path.to_string_lossy(), current, &new]);
        let values = match id {
            HarnessId::Opencode => BTreeMap::new(),
            _ => hermes_values(&model)
                .into_iter()
                .map(|(k, _, v)| (k.to_string(), v))
                .collect(),
        };
        // senza un contesto noto non scriviamo la voce: vale quella che c'è già
        let warning = (id == HarnessId::Hermes && model.context.is_none())
            .then(|| yaml(&new).ok())
            .flatten()
            .and_then(|doc| scalar(&doc["model"]["context_length"]))
            .map(|kept| {
                format!(
                    "# Attenzione: il contesto di questo modello non è noto, resta il \
                     context_length già presente ({kept})."
                )
            });
        let plan = Plan {
            path,
            old,
            base,
            new,
            ours,
            values,
            warning,
        };
        Ok((plan, token))
    }

    pub fn preview_harness_setup(
        &self,
        id: HarnessId,
        model_id: &str,
    ) -> Result<HarnessSetupPreview> {
        let (plan, token) = self.plan(id, model_id)?;
        let old = plan.old.as_deref().unwrap_or("");
        let shown = (old != plan.new).then(|| diff(old, &plan.new, &plan.ours));
        let text: Vec<String> = plan.warning.into_iter().chain(shown).collect();
        let files = if text.is_empty() {
            Vec::new()
        } else {
            vec![FileDiff {
                path: plan.path.to_string_lossy().into_owned(),
                diff: text.join("\n"),
            }]
        };
        Ok(HarnessSetupPreview {
            harness_id: id,
            model_id: model_id.into(),
            files,
            token,
        })
    }

    pub fn apply_harness_setup(
        &self,
        id: HarnessId,
        model_id: &str,
        token: &str,
    ) -> Result<HarnessInfo> {
        self.write_setup(id, model_id, token)?;
        Ok(self.harness_info(id))
    }

    /**
     * La sola scrittura: `harness_info` chiede la versione al programma
     * installato, e le prove non devono avviarlo.
     */
    fn write_setup(&self, id: HarnessId, model_id: &str, token: &str) -> Result<()> {
        let dirs = &self.catalog.dirs;
        let _lock = crate::store::lock(&dirs.data.join("harness.lock"))?;
        let (plan, expected) = self.plan(id, model_id)?;
        if token != expected {
            return Err(AppError::new(
                "conflict",
                "I file sono cambiati dopo l'anteprima: rifalla, non ho scritto nulla",
            ));
        }
        let previous = record(dirs, id).filter(|r| r.path == plan.path);
        let (backup, original) = match (previous, &plan.old) {
            (Some(previous), Some(old)) => {
                let gone = lost(&previous);
                let original = previous.original.clone().or(previous.backup.clone());
                let backup = if !gone && hash(&[old]) == previous.applied {
                    // sopra la nostra modifica: resta la copia di partenza
                    previous.backup
                } else {
                    // cambiato da te: la nuova partenza è il file di adesso
                    // senza le nostre voci
                    plan.base
                        .as_deref()
                        .map(|clean| self.save_copy(id, &plan.path, clean))
                        .transpose()?
                };
                (backup, original)
            }
            (previous, old) => {
                let copy = old
                    .as_deref()
                    .map(|old| self.save_copy(id, &plan.path, old))
                    .transpose()?;
                let original = previous.and_then(|p| p.original.or(p.backup));
                (copy.clone(), original.or(copy))
            }
        };
        write_atomic(&plan.path, plan.new.as_bytes())?;
        let record = Record {
            model_id: model_id.into(),
            path: plan.path,
            backup,
            original,
            applied: hash(&[&plan.new]),
            values: plan.values,
        };
        let text = serde_json::to_string_pretty(&record).expect("serializzabile");
        write_atomic(&record_path(dirs, id), text.as_bytes())
    }

    fn save_copy(&self, id: HarnessId, source: &Path, text: &str) -> Result<PathBuf> {
        let name = source
            .file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
        static NEXT: AtomicU32 = AtomicU32::new(0);
        // due copie nello stesso istante non si sovrascrivono
        let stamp = format!(
            "{}-{}-{}",
            crate::store::now().replace(':', "-"),
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        );
        let path = self
            .catalog
            .dirs
            .data
            .join("backups")
            .join("harness")
            .join(format!("{}-{stamp}-{name}", slug(id)));
        write_atomic(&path, text.as_bytes())?;
        Ok(path)
    }

    /**
     * Riporta il file com'era prima. Se nel frattempo è cambiato, la versione
     * attuale viene copiata da parte e indicata nella nota.
     */
    pub fn restore_harness(&self, id: HarnessId) -> Result<HarnessInfo> {
        let note = self.undo_setup(id)?;
        let mut info = self.harness_info(id);
        if note.is_some() {
            info.note = note;
        }
        Ok(info)
    }

    /** La sola scrittura; restituisce la nota se il file era cambiato. */
    fn undo_setup(&self, id: HarnessId) -> Result<Option<String>> {
        let dirs = &self.catalog.dirs;
        let _lock = crate::store::lock(&dirs.data.join("harness.lock"))?;
        let record = record(dirs, id)
            .ok_or_else(|| AppError::new("not-found", "Nessuna configurazione da ripristinare"))?;
        let current = read(&record.path)?;
        let changed = current
            .as_deref()
            .filter(|c| hash(&[c]) != record.applied)
            .map(|c| self.save_copy(id, &record.path, c))
            .transpose()?;
        // senza la copia di partenza resta una sola via: togliere le nostre voci
        let gone = lost(&record);
        let before = if gone { None } else { backup_text(&record)? };
        let text = match &changed {
            _ if gone => current
                .as_deref()
                .map(|current| unapply(id, current, None, &record.values))
                .transpose()
                .map_err(|e| with_original(e, &record))?,
            // intatto: si rimette la copia, byte per byte
            None => before,
            Some(_) => match current.as_deref() {
                Some(current) => Some(
                    unapply(id, current, before.as_deref(), &record.values)
                        .map_err(|e| with_original(e, &record))?,
                )
                .filter(|t| before.is_some() || !matches!(t.trim(), "" | "{}")),
                None => before,
            },
        };
        match text {
            Some(text) => write_atomic(&record.path, text.as_bytes())?,
            None if current.is_some() => std::fs::remove_file(&record.path)
                .map_err(|e| AppError::io("File non rimosso", e))?,
            None => {}
        }
        std::fs::remove_file(record_path(dirs, id))
            .map_err(|e| AppError::io("Stato non aggiornato", e))?;
        if gone {
            return Ok(Some(
                "La copia di partenza non c'è più: ho tolto solo le nostre voci. \
                 I valori che avevi prima al loro posto vanno rimessi a mano."
                    .into(),
            ));
        }
        Ok(changed.map(|path| {
            let mut note = format!(
                "Il file era cambiato dopo la configurazione: ho tolto solo le nostre voci. \
                 La versione di prima del ripristino è in {}",
                path.display()
            );
            if let Some(original) = record.original.or(record.backup) {
                note += &format!("; il file originale in {}", original.display());
            }
            note
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    const OPENCODE: &str = r#"{
  "$schema": "https://opencode.ai/config.json",
  // un commento con { parentesi } e "virgolette"
  "providers": {
    "fermion": { "settings": { "apiKey": "segretissimo" } }, /* resta */
  },
  "model": "fermion/lanterna-2",
}
"#;

    const HERMES: &str = "# mio\r\nplugins:\r\n  enabled: []\r\nmodel:\r\n  default: vecchio\r\n  # nota\r\n  provider: nous\r\n  context_length: 1000\r\nagent:\r\n  model: x\r\n";

    fn model() -> SessionModel {
        SessionModel {
            id: "pico".into(),
            name: "Pico".into(),
            served: "pico-4b".into(),
            port: 8080,
            context: Some(98_304),
            max_output: Some(8192),
            tools: true,
            vision: false,
            openai: true,
            anthropic: true,
        }
    }

    #[test]
    fn opencode_conserva_commenti_e_voci() {
        let new = edit_opencode(OPENCODE, &model()).unwrap();
        for kept in [
            "// un commento con { parentesi }",
            "/* resta */",
            "segretissimo",
        ] {
            assert!(new.contains(kept), "{new}");
        }
        let value: serde_json::Value = serde_json::from_str(&plain(&new)).unwrap();
        assert_eq!(value["model"], "fermion/lanterna-2");
        assert_eq!(
            value["providers"][CLI]["settings"]["baseURL"],
            "http://127.0.0.1:8080/v1"
        );
        // ripetuta non cambia nulla
        assert_eq!(edit_opencode(&new, &model()).unwrap(), new);
        for empty in ["", "{}", "{\n  // niente\n}", r#"{"providers":{}}"#] {
            assert!(edit_opencode(empty, &model()).is_ok(), "{empty}");
        }
        assert!(edit_opencode("{ rotto", &model()).is_err());
    }

    #[test]
    fn hermes_cambia_solo_il_blocco_model() {
        let new = edit_hermes(HERMES, &model()).unwrap();
        assert!(new.contains("# mio\r\n") && new.contains("  # nota\r\n"));
        assert!(new.contains("  default: \"pico-4b\"\r\n"));
        assert!(new.contains("  provider: custom\r\n"));
        assert!(new.contains("  context_length: 98304\r\n"));
        assert!(new.ends_with("agent:\r\n  model: x\r\n"));
        assert_eq!(edit_hermes(&new, &model()).unwrap(), new);
        assert!(edit_hermes("model: gpt\n", &model()).is_err());
    }

    #[test]
    fn hermes_conserva_i_commenti_e_rifiuta_cio_che_non_sa_cambiare() {
        let old =
            "model:\n  default: \"a # b\"  # il mio preferito\n  provider: nous # abbonamento\n";
        let new = edit_hermes(old, &model()).unwrap();
        assert!(
            new.contains("default: \"pico-4b\"  # il mio preferito"),
            "{new}"
        );
        assert!(new.contains("provider: custom # abbonamento"), "{new}");
        for bad in [
            "model:\n  base_url: >-\n    http://x\n",
            "model:\n  api_key: |\n    abc\n",
            "model:\n  default: uno\n    due\n",
            "model:\n  default:\n    name: x\n",
            "model:\n  \"default\": x\n",
            "\"model\":\n  default: x\n",
            "model:\n  default: \"aperta\n    ancora\"\n",
            "model:\n  default: [a, b]\n",
            "model: {default: x}\n",
            "a: 1\n  rotto: [\n",
        ] {
            let error = edit_hermes(bad, &model()).unwrap_err();
            assert_eq!(error.code, "config-invalid", "{bad}");
        }
    }

    #[test]
    fn l_anteprima_non_mostra_segreti() {
        let old = "platforms:\n  telegram:\n    bot_token: 111:AAA\n    altro: visibile-no\n# Authorization: Bearer sk-commento\nmodel:\n  api_key: sk-vecchia\n  base_url: http://u:pw@host\nheaders:\n  Authorization: Bearer sk-testa\n  - sk-elenco\n";
        let new = old
            .replace("api_key: sk-vecchia", "api_key: chiave-locale")
            .replace("base_url: http://u:pw@host", "base_url: http://127.0.0.1");
        let shown = diff(old, &new, &[]);
        for secret in ["111:AAA", "sk-", "u:pw", "visibile-no"] {
            assert!(!shown.contains(secret), "{secret}: {shown}");
        }
        assert!(shown.contains("+  api_key: chiave-locale"), "{shown}");
        let one = "{\"providers\":{\"x\":{\"token\":\"abc123\",\"credential\":\"zz9\"}}}";
        let shown = diff(one, &edit_opencode(one, &model()).unwrap(), &[]);
        assert!(
            !shown.contains("abc123") && !shown.contains("zz9"),
            "{shown}"
        );
    }

    #[test]
    fn riapplicare_dopo_una_modifica_e_ripristinare() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        for (id, relative, original, edit) in [
            (
                HarnessId::Opencode,
                r".config\opencode\opencode.jsonc",
                OPENCODE,
                (
                    "\"model\": \"fermion/lanterna-2\"",
                    "\"model\": \"mio/altro\"",
                ),
            ),
            (
                HarnessId::Hermes,
                r"AppData\Local\hermes\config.yaml",
                HERMES,
                ("enabled: []", "enabled: [mio]"),
            ),
        ] {
            let path = dir.path().join("casa").join(relative);
            let apply = || {
                let token = core.preview_harness_setup(id, "pico").unwrap().token;
                core.write_setup(id, "pico", &token).unwrap();
            };
            write_atomic(&path, original.as_bytes()).unwrap();
            apply();
            let ours = std::fs::read_to_string(&path).unwrap();
            std::fs::write(&path, ours.replace(edit.0, edit.1)).unwrap();
            apply();
            core.undo_setup(id).unwrap();
            assert_eq!(configured_for(&core.catalog.dirs, id), None);
            let now = std::fs::read_to_string(&path).unwrap();
            assert_eq!(now, original.replace(edit.0, edit.1));

            // cambiato dopo l'applicazione: stesso risultato, e l'originale resta
            write_atomic(&path, original.as_bytes()).unwrap();
            apply();
            let ours = std::fs::read_to_string(&path).unwrap();
            std::fs::write(&path, ours.replace(edit.0, edit.1)).unwrap();
            let note = core.undo_setup(id).unwrap().unwrap();
            assert_eq!(
                std::fs::read_to_string(&path).unwrap(),
                original.replace(edit.0, edit.1)
            );
            let kept = note.rsplit_once("originale in ").unwrap().1;
            assert_eq!(std::fs::read_to_string(kept).unwrap(), original);
        }
    }

    #[test]
    fn senza_la_cartella_delle_copie_si_tolgono_le_nostre_voci() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        for (id, relative, original) in [
            (
                HarnessId::Opencode,
                r".config\opencode\opencode.jsonc",
                OPENCODE,
            ),
            (
                HarnessId::Hermes,
                r"AppData\Local\hermes\config.yaml",
                HERMES,
            ),
        ] {
            let path = dir.path().join("casa").join(relative);
            let backups = core.catalog.dirs.data.join(r"backups\harness");
            let apply = || {
                let token = core.preview_harness_setup(id, "pico").unwrap().token;
                core.write_setup(id, "pico", &token).unwrap();
            };
            write_atomic(&path, original.as_bytes()).unwrap();
            apply();
            std::fs::remove_dir_all(&backups).unwrap();
            // riapplicare non riparte da un file vuoto
            apply();
            assert!(
                std::fs::read_to_string(&path).unwrap().contains("fermion")
                    || id == HarnessId::Hermes
            );
            std::fs::remove_dir_all(&backups).unwrap();
            let note = core.undo_setup(id).unwrap().unwrap();
            assert!(note.contains("non c'è più"), "{note}");
            assert_eq!(configured_for(&core.catalog.dirs, id), None);
            let now = std::fs::read_to_string(&path).unwrap();
            assert!(
                !now.contains(LOCAL_KEY) && !now.contains("127.0.0.1"),
                "{now}"
            );
            // ciò che era tuo è ancora lì
            let yours = if id == HarnessId::Hermes {
                "# mio"
            } else {
                "segretissimo"
            };
            assert!(now.contains(yours), "{now}");
            assert_eq!(core.undo_setup(id).unwrap_err().code, "not-found");
        }
    }

    #[test]
    fn hermes_avvisa_se_il_contesto_non_e_noto() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        let path = dir.path().join(r"casa\AppData\Local\hermes\config.yaml");
        let shown = || {
            let preview = core
                .preview_harness_setup(HarnessId::Hermes, "pico")
                .unwrap();
            preview
                .files
                .into_iter()
                .map(|f| f.diff)
                .collect::<String>()
        };
        write_atomic(&path, HERMES.as_bytes()).unwrap();
        assert!(
            shown().contains("context_length già presente (1000)"),
            "{}",
            shown()
        );
        // senza una voce già presente non c'è nulla da segnalare
        let bare = HERMES.replace("  context_length: 1000\r\n", "");
        write_atomic(&path, bare.as_bytes()).unwrap();
        assert!(!shown().contains("Attenzione"), "{}", shown());
    }

    #[test]
    fn l_anteprima_nasconde_le_righe_rimaste_e_mostra_le_nostre() {
        // la riga «- » di un valore tuo che nel file nuovo c'è ancora
        let shown = diff("mio: visibile-no\na: 1\n", "a: 2\nmio: visibile-no\n", &[]);
        assert!(shown.contains("-mio: …"), "{shown}");
        assert!(!shown.contains("visibile-no"), "{shown}");
        // un valore nostro identico a una riga che c'è già altrove
        let old = "aux:\n  provider: custom\n  api_key: sk-altrove\nmodel:\n  default: x\n";
        let new = "aux:\n  provider: custom\n  api_key: sk-altrove\nmodel:\n  provider: custom\n  default: x\n";
        let ours = ["provider: custom".to_string()];
        let shown = diff(old, new, &ours);
        assert!(shown.contains("+  provider: custom"), "{shown}");
        assert!(!shown.contains("sk-altrove"), "{shown}");
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        let path = dir.path().join(r"casa\.config\opencode\opencode.jsonc");
        let theirs = "{\n  \"providers\": {\n    \"x\": {\n      \"limit\": {\n        \"output\": 8192\n      }\n    }\n  }\n}\n";
        write_atomic(&path, theirs.as_bytes()).unwrap();
        add(&core, "noto", Some(32_768));
        let preview = core
            .preview_harness_setup(HarnessId::Opencode, "noto")
            .unwrap();
        let shown = &preview.files[0].diff;
        let output = shown
            .lines()
            .find(|l| l.starts_with('+') && l.contains("\"output\": 8"));
        assert!(output.is_some_and(|l| l.contains("8192")), "{shown}");
    }

    fn add(core: &Core, id: &str, context: Option<u32>) {
        let mut m = crate::importers::manifest(id.into(), id.into(), EngineKind::Llamacpp, 1);
        m.launch.exe = r"C:\x\llama-server.exe".into();
        m.endpoint.port = 8080;
        m.settings.context_tokens = context;
        core.catalog.save(&m).unwrap();
    }

    fn apply(core: &Core, id: HarnessId, model: &str) {
        let token = core.preview_harness_setup(id, model).unwrap().token;
        core.write_setup(id, model, &token).unwrap();
    }

    #[test]
    fn un_modello_senza_contesto_non_eredita_quello_di_prima() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        add(&core, "noto", Some(65_536));
        add(&core, "senza", None);
        let path = dir.path().join(r"casa\AppData\Local\hermes\config.yaml");
        for original in [
            HERMES.to_string(),
            HERMES.replace("  context_length: 1000\r\n", ""),
        ] {
            write_atomic(&path, original.as_bytes()).unwrap();
            apply(&core, HarnessId::Hermes, "noto");
            apply(&core, HarnessId::Hermes, "senza");
            let now = std::fs::read_to_string(&path).unwrap();
            assert!(!now.contains("65536"), "{now}");
            std::fs::write(&path, now.replace("enabled: []", "enabled: [mio]")).unwrap();
            core.undo_setup(HarnessId::Hermes).unwrap();
            assert_eq!(
                std::fs::read_to_string(&path).unwrap(),
                original.replace("enabled: []", "enabled: [mio]")
            );
        }
    }

    /** Riscrive il valore di ogni riga che comincia (rientro a parte) con `key`. */
    fn set_line(text: &str, key: &str, value: u64) -> String {
        text.split_inclusive('\n')
            .map(|line| {
                let body = line.trim_start();
                if !body.starts_with(key) {
                    return line.to_string();
                }
                let indent = &line[..line.len() - body.len()];
                let tail = &line[line.trim_end_matches([',', '\r', '\n']).len()..];
                format!("{indent}{key} {value}{tail}")
            })
            .collect()
    }

    #[test]
    fn sequenze_casuali_non_perdono_le_modifiche() {
        const HERMES_USER: &str = "altro: 0\r\nmodel:\r\n  mio: 0\r\n  default: vecchio\r\n  context_length: 1000\r\nagent:\r\n  model: x\r\n";
        const OPENCODE_USER: &str = "{\n  // nota\n  \"altro\": 0,\n  \"providers\": {\n    \"x\": {\n      \"mio\": 0\n    }\n  }\n}\n";
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        add(&core, "c64", Some(65_536));
        add(&core, "c128", Some(131_072));
        add(&core, "senza", None);
        let mut state = 0x5eed_u64;
        let mut random = |n: u64| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1);
            (state >> 33) % n
        };
        let hermes = r"casa\AppData\Local\hermes\config.yaml";
        for (id, relative, original, keys) in [
            (
                HarnessId::Hermes,
                hermes,
                HERMES_USER.to_string(),
                vec!["altro:", "mio:", "context_length:"],
            ),
            (
                HarnessId::Hermes,
                hermes,
                HERMES_USER.replace("  context_length: 1000\r\n", ""),
                vec!["altro:", "mio:"],
            ),
            (
                HarnessId::Opencode,
                r"casa\.config\opencode\opencode.jsonc",
                OPENCODE_USER.to_string(),
                vec!["\"altro\":", "\"mio\":"],
            ),
        ] {
            let path = dir.path().join(relative);
            for round in 0..25 {
                write_atomic(&path, original.as_bytes()).unwrap();
                // il file come sarebbe senza di noi
                let mut user = original.clone();
                let mut done = String::new();
                for step in 0..12 {
                    let read = || std::fs::read_to_string(&path).unwrap();
                    let at = format!("{id:?} giro {round}: {done}\n{}", read());
                    match random(4) {
                        0 | 1 => {
                            let model = ["c64", "c128", "senza"][random(3) as usize];
                            done += &format!("applica {model}, ");
                            apply(&core, id, model);
                            if model == "senza" && id == HarnessId::Hermes {
                                let context =
                                    |t: &str| scalar(&yaml(t).unwrap()["model"]["context_length"]);
                                assert_eq!(context(&read()), context(&user), "{at}{}", read());
                            }
                        }
                        2 => {
                            let key = keys[random(keys.len() as u64) as usize];
                            let value = 10 + round * 100 + step;
                            done += &format!("modifica {key} {value}, ");
                            std::fs::write(&path, set_line(&read(), key, value)).unwrap();
                            user = set_line(&user, key, value);
                        }
                        _ if configured_for(&core.catalog.dirs, id).is_some() => {
                            done += "ripristina, ";
                            core.undo_setup(id).unwrap();
                            assert_eq!(read(), user, "{at}");
                        }
                        _ => {}
                    }
                }
                if record(&core.catalog.dirs, id).is_some() {
                    core.undo_setup(id).unwrap();
                }
                assert_eq!(
                    std::fs::read_to_string(&path).unwrap(),
                    user,
                    "{id:?} giro {round}: {done}"
                );
            }
        }
    }

    #[test]
    fn se_il_file_non_e_valido_l_errore_dice_dov_e_l_originale() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        let path = dir.path().join(r"casa\AppData\Local\hermes\config.yaml");
        write_atomic(&path, HERMES.as_bytes()).unwrap();
        apply(&core, HarnessId::Hermes, "pico");
        std::fs::write(&path, "model: [rotto").unwrap();
        let message = core.undo_setup(HarnessId::Hermes).unwrap_err().message;
        let original = message.rsplit_once("originale è in ").unwrap().1;
        assert_eq!(std::fs::read_to_string(original).unwrap(), HERMES);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "model: [rotto");
    }

    #[test]
    fn configurato_solo_se_la_voce_c_e_ancora() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        for (id, relative, original) in [
            (
                HarnessId::Opencode,
                r".config\opencode\opencode.jsonc",
                OPENCODE,
            ),
            (
                HarnessId::Hermes,
                r"AppData\Local\hermes\config.yaml",
                HERMES,
            ),
        ] {
            let path = dir.path().join("casa").join(relative);
            write_atomic(&path, original.as_bytes()).unwrap();
            let token = core.preview_harness_setup(id, "pico").unwrap().token;
            core.apply_harness_setup(id, "pico", &token).unwrap();
            assert!(configured_for(&core.catalog.dirs, id).is_some());
            std::fs::write(&path, original).unwrap();
            assert_eq!(configured_for(&core.catalog.dirs, id), None);
        }
    }

    fn core(dir: &Path) -> Core {
        let dirs = Dirs {
            home: dir.join("casa"),
            data: dir.join("dati"),
        };
        let core = Core::new(dirs, None, Arc::new(|_| {}));
        let mut m =
            crate::importers::manifest("pico".into(), "Pico".into(), EngineKind::Llamacpp, 1);
        m.launch.exe = r"C:\x\llama-server.exe".into();
        m.endpoint.port = 8080;
        core.catalog.save(&m).unwrap();
        core
    }

    #[test]
    fn anteprima_applicazione_e_ripristino_su_copie() {
        let dir = tempfile::tempdir().unwrap();
        let core = core(dir.path());
        for (id, relative, original) in [
            (
                HarnessId::Opencode,
                r".config\opencode\opencode.jsonc",
                OPENCODE,
            ),
            (
                HarnessId::Hermes,
                r"AppData\Local\hermes\config.yaml",
                HERMES,
            ),
        ] {
            let path = dir.path().join("casa").join(relative);
            write_atomic(&path, original.as_bytes()).unwrap();
            let preview = core.preview_harness_setup(id, "pico").unwrap();
            assert_eq!(preview.files.len(), 1);
            assert!(!preview.files[0].diff.contains("segretissimo"));
            // il file cambia fra anteprima e applicazione: nessuna scrittura
            let touched = format!("{original}\n");
            std::fs::write(&path, &touched).unwrap();
            let error = core
                .apply_harness_setup(id, "pico", &preview.token)
                .unwrap_err();
            assert_eq!(error.code, "conflict");
            assert_eq!(std::fs::read_to_string(&path).unwrap(), touched);
            std::fs::write(&path, original).unwrap();

            let info = core
                .apply_harness_setup(id, "pico", &preview.token)
                .unwrap();
            assert_eq!(info.configured_for_model_id.as_deref(), Some("pico"));
            assert_ne!(std::fs::read_to_string(&path).unwrap(), original);
            let info = core.restore_harness(id).unwrap();
            assert_eq!(info.configured_for_model_id, None);
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
            assert!(core.restore_harness(id).is_err());
        }
        assert!(core
            .preview_harness_setup(HarnessId::ClaudeCode, "pico")
            .is_err());
    }
}
