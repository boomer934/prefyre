//! Lettura statica (mai esecuzione) degli script PowerShell di avvio: variabili
//! semplici, array `@( ... )` e la riga `& '...server.exe' argomenti`.
//! Gli interruttori restano spenti, quindi i blocchi `if (...)` sono ignorati.
use std::collections::HashMap;
use std::path::Path;

pub struct Script {
    pub vars: HashMap<String, String>,
    arrays: HashMap<String, Vec<String>>,
    lines: Vec<String>,
}

pub struct Invocation {
    pub exe: String,
    pub args: Vec<String>,
    /** cartelle aggiunte in testa al PATH */
    pub path_dirs: Vec<String>,
}

/** Righe logiche: senza commenti, con continuazioni e array `@(` riuniti. */
pub fn logical_lines(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut pending = String::new();
    let mut in_block = false;
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let line = raw.trim();
        if in_block {
            in_block = !line.contains("#>");
            continue;
        }
        if line.starts_with("<#") {
            in_block = !line.contains("#>");
            continue;
        }
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(head) = line.strip_suffix('`') {
            pending.push_str(head);
            continue;
        }
        pending.push_str(line);
        let open = pending.matches("@(").count() > 0 && depth(&pending) > 0;
        if open {
            // separa gli elementi scritti su righe diverse
            if !pending.ends_with("@(") && !pending.ends_with(',') {
                pending.push(',');
            }
            continue;
        }
        out.push(std::mem::take(&mut pending));
    }
    out
}

fn depth(text: &str) -> i32 {
    let mut quote = None;
    let mut depth = 0;
    for c in text.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == '\'' || c == '"' => quote = Some(c),
            None if c == '(' => depth += 1,
            None if c == ')' => depth -= 1,
            None => {}
        }
    }
    depth
}

impl Script {
    pub fn parse(text: &str, script_dir: &Path) -> Script {
        let mut script = Script {
            vars: HashMap::new(),
            arrays: HashMap::new(),
            lines: logical_lines(text),
        };
        script
            .vars
            .insert("PSScriptRoot".into(), script_dir.display().to_string());
        for line in script.lines.clone() {
            script.read_assignment(&line);
        }
        script
    }

    fn read_assignment(&mut self, line: &str) {
        // param() su una riga sola: un parametro per volta
        if let Some(inner) = line.strip_prefix("param(") {
            for part in inner.trim_end_matches(')').split(", ") {
                self.read_assignment(part);
            }
            return;
        }
        // riga di param(): `[int]$Ctx = 131072,`
        let mut rest = line;
        while rest.starts_with('[') {
            match rest.find(']') {
                Some(i) => rest = rest[i + 1..].trim_start(),
                None => return,
            }
        }
        let Some(rest) = rest.strip_prefix('$') else {
            return;
        };
        let Some((name, value)) = rest.split_once('=') else {
            return;
        };
        let name = name.trim();
        if name.is_empty() || !name.chars().all(|c| c.is_alphanumeric() || c == '_') {
            return;
        }
        let mut value = value.trim().trim_end_matches(',').trim();
        if value.starts_with("if ") || value.starts_with("if(") {
            // ramo `else`: l'interruttore è spento
            let Some(i) = value.find("else") else { return };
            value = value[i + 4..]
                .trim()
                .trim_start_matches('{')
                .trim_end_matches('}')
                .trim();
        }
        if let Some(body) = value.strip_prefix("@(") {
            let body = body.strip_suffix(')').unwrap_or(body);
            let items = self.tokens(body);
            self.arrays.insert(name.into(), items);
        } else if value.starts_with(['\'', '"'])
            || value.parse::<f64>().is_ok()
            || value == "$PSScriptRoot"
        {
            if let Some(token) = self.tokens(value).into_iter().next() {
                self.vars.insert(name.into(), token);
            }
        }
    }

    pub fn expand(&self, text: &str) -> String {
        let mut out = String::new();
        let mut chars = text.chars().peekable();
        while let Some(c) = chars.next() {
            if c != '$' {
                out.push(c);
                continue;
            }
            let braced = chars.next_if_eq(&'{').is_some();
            let mut name = String::new();
            while let Some(c) =
                chars.next_if(|c| c.is_alphanumeric() || *c == '_' || (*c == ':' && name == "env"))
            {
                name.push(c);
            }
            if braced {
                chars.next_if_eq(&'}');
            }
            match self.vars.get(&name) {
                Some(value) => out.push_str(value),
                None if name.starts_with("env:") => {
                    out.push('%');
                    out.push_str(&name[4..]);
                    out.push('%');
                }
                None => {
                    out.push('$');
                    out.push_str(&name);
                }
            }
        }
        out
    }

    /** Divide in argomenti, espandendo variabili e `@array`. */
    pub fn tokens(&self, text: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut chars = text.chars().peekable();
        while let Some(&c) = chars.peek() {
            if c.is_whitespace() || c == ',' {
                chars.next();
            } else if c == '\'' || c == '"' {
                chars.next();
                let mut value = String::new();
                for n in chars.by_ref() {
                    if n == c {
                        break;
                    }
                    value.push(n);
                }
                out.push(if c == '"' { self.expand(&value) } else { value });
            } else {
                let mut word = String::new();
                while let Some(n) = chars.next_if(|n| !n.is_whitespace() && *n != ',') {
                    word.push(n);
                }
                if let Some(name) = word.strip_prefix('@') {
                    // `@args` (argomenti di chi chiama) non è un array noto: si ignora
                    out.extend(self.arrays.get(name).cloned().unwrap_or_default());
                } else {
                    out.push(self.expand(&word));
                }
            }
        }
        out
    }

    /** Il primo `& <...server.exe> ...` dello script. */
    pub fn server_invocation(&self) -> Option<Invocation> {
        let mut path_dirs = Vec::new();
        for line in &self.lines {
            if let Some(i) = line.find("$env:PATH") {
                if let Some((_, value)) = line[i..].split_once('=') {
                    let value = value.trim().trim_end_matches('}').trim();
                    if let Some(joined) = self.tokens(value).first() {
                        path_dirs.extend(
                            joined
                                .split(';')
                                .filter(|d| !d.is_empty() && !d.contains('%'))
                                .map(str::to_string),
                        );
                    }
                }
            }
            let Some(rest) = line.strip_prefix("& ") else {
                continue;
            };
            let mut tokens = self.tokens(rest);
            if tokens
                .first()
                .is_some_and(|t| t.to_ascii_lowercase().ends_with("server.exe"))
            {
                let exe = tokens.remove(0);
                return Some(Invocation {
                    exe,
                    args: tokens,
                    path_dirs,
                });
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn continuazioni_array_e_variabili() {
        let text = "\u{feff}# commento\n$M = 'C:\\mo delli'\n$a = @(\n  '-m', \"$M\\x.gguf\"\n  '-c', 10\n)\n& 'C:\\llama-server.exe' @a `\n  --port 81 @args\n";
        let call = Script::parse(text, Path::new("C:\\"))
            .server_invocation()
            .unwrap();
        assert_eq!(
            call.args,
            ["-m", "C:\\mo delli\\x.gguf", "-c", "10", "--port", "81"]
        );
    }
}
