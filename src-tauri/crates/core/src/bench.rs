//! Prova di velocità ripetibile: stesso prompt e stessa lunghezza, storico su disco.
use crate::brand::NAME;
use crate::manifest::{read_text, write_atomic};
use crate::service::Core;
use crate::telemetry::adapters::prometheus;
use crate::telemetry::{agent, get_text, get_value};
use crate::types::*;
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const MAX_TOKENS: u64 = 256;
const KEPT: usize = 500;

/** Versione del testo di prova: le velocità di testi diversi non si confrontano. */
pub(crate) const PROMPT: u32 = 2;

/**
 * Circa mille token di testo vario e una risposta libera: un testo ripetitivo o
 * un conteggio si indovinano, e la decodifica speculativa gonfia la velocità.
 * Il numero in testa evita che la cache serva il prompt.
 */
fn prompt(nonce: u128) -> String {
    format!(
        "Prova {nonce}. Leggi i sette brani.\n\n{}\nOra scrivi un racconto di almeno \
         cinquecento parole che faccia incontrare tre dei personaggi: inventa \
         dialoghi, luoghi e un imprevisto. Non riassumere i brani.",
        include_str!("bench_testo.txt")
    )
}

/** Il record di un testo precedente non vale contro quello di adesso. */
fn note_best(model: &mut crate::store::ModelState, tps: f64) {
    let best = model
        .best_decode_tps
        .filter(|_| model.best_prompt == PROMPT);
    model.best_decode_tps = Some(best.unwrap_or(0.0).max(tps));
    model.best_prompt = PROMPT;
}

#[derive(Default)]
struct Measured {
    prompt_tokens: Option<u64>,
    output_tokens: Option<u64>,
    prefill_tps: Option<f64>,
    decode_tps: Option<f64>,
    ttft_ms: Option<f64>,
    /** campi calcolati con l'orologio di Prefyre */
    derived: Vec<String>,
}

/** Consuma la risposta a eventi; i tempi del motore hanno la precedenza sull'orologio. */
fn read_stream(
    lines: impl Iterator<Item = std::io::Result<String>>,
    started: Instant,
    on_token: &mut dyn FnMut(u64),
) -> Result<Measured> {
    let mut m = Measured::default();
    let (mut first, mut last, mut chunks) = (None, None, 0u64);
    for line in lines {
        let line = line.map_err(|e| AppError::io("Risposta del motore interrotta", e))?;
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            continue;
        };
        let Ok(event) = serde_json::from_str::<Value>(data) else {
            continue;
        };
        if let Some(message) = event["error"]["message"].as_str() {
            return Err(AppError::new("engine", message));
        }
        let delta = &event["choices"][0]["delta"];
        let text = ["content", "reasoning_content", "reasoning"]
            .iter()
            .any(|k| delta[*k].as_str().is_some_and(|s| !s.is_empty()));
        if text {
            let now = started.elapsed();
            first.get_or_insert(now);
            last = Some(now);
            chunks += 1;
            on_token(chunks);
        }
        let usage = &event["usage"];
        if let Some(n) = usage["prompt_tokens"].as_u64() {
            m.prompt_tokens = Some(n);
            m.output_tokens = usage["completion_tokens"].as_u64();
        }
        let timings = &event["timings"];
        if let Some(v) = timings["prompt_per_second"].as_f64() {
            m.prefill_tps = Some(v);
        }
        if let Some(v) = timings["predicted_per_second"].as_f64() {
            m.decode_tps = Some(v);
        }
    }
    m.ttft_ms = first.map(|d| d.as_secs_f64() * 1000.0);
    if m.ttft_ms.is_some() {
        m.derived.push("ttftMs".into());
    }
    // senza tempi dal motore si calcola con l'orologio
    if m.decode_tps.is_none() {
        m.decode_tps = first
            .zip(last)
            .zip(m.output_tokens)
            .filter(|((f, l), n)| *n > 1 && *l > *f)
            .map(|((f, l), n)| (n - 1) as f64 / (l - f).as_secs_f64());
        if m.decode_tps.is_some() {
            m.derived.push("decodeTps".into());
        }
    }
    if m.prefill_tps.is_none() {
        m.prefill_tps = m
            .prompt_tokens
            .zip(first)
            .map(|(n, f)| n as f64 / f.as_secs_f64());
        if m.prefill_tps.is_some() {
            m.derived.push("prefillTps".into());
        }
    }
    Ok(m)
}

pub fn list(data: &Path) -> Vec<BenchResult> {
    read_text(&data.join("bench.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn append(data: &Path, result: &BenchResult) -> Result<()> {
    let _lock = crate::store::lock(&data.join("bench.lock"))?;
    let path = data.join("bench.json");
    let mut all = match std::fs::read(&path) {
        Ok(bytes) => {
            let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
            match serde_json::from_slice::<Vec<BenchResult>>(bytes) {
                Ok(all) => all,
                // lo storico illeggibile si mette da parte, non si sovrascrive
                Err(_) => {
                    crate::store::set_aside(data, "bench.json", "lo storico riparte vuoto")?;
                    Vec::new()
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        // c'è ma non si legge: riscriverlo lo perderebbe
        Err(e) => return Err(AppError::io("Storico delle prove non leggibile", e)),
    };
    all.push(result.clone());
    let from = all.len().saturating_sub(KEPT);
    let text = serde_json::to_string_pretty(&all[from..]).expect("storico serializzabile");
    write_atomic(&path, text.as_bytes())
}

/** Il motore sta servendo anche richieste che non sono della prova? */
fn others(agent: &ureq::Agent, port: u16, own: usize) -> bool {
    let processing = get_value(agent, port, "/slots").and_then(|v| {
        Some(
            v.as_array()?
                .iter()
                .filter(|s| s["is_processing"] == true)
                .count(),
        )
    });
    if processing.is_some_and(|n| n > own) {
        return true;
    }
    let Some(metrics) = get_text(agent, port, "/metrics") else {
        return false;
    };
    // llama.cpp scrive in formato Prometheus, Basalt in JSON
    if let Ok(json) = serde_json::from_str::<Value>(&metrics) {
        let slots = &json["live"]["slots"];
        return slots["queue_depth"].as_u64().is_some_and(|n| n > 0)
            || slots["active"].as_u64().is_some_and(|n| n > own as u64);
    }
    prometheus(&metrics, "llamacpp:requests_deferred").is_some_and(|n| n > 0.0)
}

fn disturbed() -> AppError {
    AppError::new(
        "disturbed",
        "Il motore stava servendo altre richieste: prova scartata, ripetila a motore libero",
    )
}

impl Core {
    /** PID del motore di Prefyre che serve proprio `id`. */
    fn serving(&self, id: &str) -> Option<u32> {
        match self.get_run_state() {
            RunState::Ready {
                model_id: Some(m),
                owned: true,
                pid,
                ..
            } if m == id => Some(pid),
            _ => None,
        }
    }

    pub fn list_bench(&self) -> Vec<BenchResult> {
        list(&self.catalog.dirs.data)
    }

    /**
     * Misura il modello, avviandolo se nessun motore di Prefyre è acceso.
     * Non ferma nulla e non cambia il modello in uso.
     */
    pub fn run_bench(
        &self,
        id: &str,
        progress: &mut dyn FnMut(BenchProgress),
    ) -> Result<BenchResult> {
        let mut report = |phase: &str, value: f64| {
            progress(BenchProgress {
                model_id: id.into(),
                phase: phase.into(),
                progress: value,
            })
        };
        self.catalog.get(id)?;
        // un file, non un Mutex: vale anche fra app e riga di comando
        let lock = self.catalog.dirs.data.join("bench.run");
        let Some(_one) = crate::store::try_lock(&lock) else {
            return Err(AppError::new("busy", "C'è già una prova in corso"));
        };
        if matches!(self.get_run_state(), RunState::Starting { model_id, .. } if model_id == id) {
            self.runner.wait_settled(Duration::from_secs(960));
        }
        match self.get_run_state() {
            RunState::Ready {
                model_id: Some(m),
                owned: true,
                ..
            } if m == id => {}
            RunState::Idle | RunState::Failed { .. } => {
                report("avvio del modello", 0.0);
                self.start_model(id)?;
                match self.runner.wait_settled(Duration::from_secs(960)) {
                    RunState::Ready { .. } => {}
                    RunState::Failed { message, .. } => {
                        return Err(AppError::new("start-failed", message))
                    }
                    _ => return Err(AppError::new("start-failed", "Il modello non è pronto")),
                }
            }
            _ => {
                return Err(AppError::new(
                    "busy",
                    format!("C'è già un altro modello in uso: fermalo prima della prova di {NAME}"),
                ))
            }
        }

        // nel frattempo può essere partito un altro modello
        let changed = || AppError::new("busy", "Il modello è cambiato durante la prova: scartata");
        let pid = self.serving(id).ok_or_else(changed)?;
        let manifest = self.live_manifest(id)?;
        let port = manifest.endpoint.port as u16;
        let http = agent();
        if others(&http, port, 0) {
            return Err(disturbed());
        }

        // picchi di temperatura e VRAM durante la richiesta
        let done = Arc::new(AtomicBool::new(false));
        let watching = done.clone();
        let watch = std::thread::spawn(move || {
            let (mut temp, mut vram) = (None::<f64>, None::<u64>);
            let mut shared = false;
            for round in 0u32.. {
                let last = watching.load(Ordering::SeqCst);
                // il motore si interroga una volta al secondo, la GPU quattro
                if last || round % 4 == 0 {
                    shared |= others(&http, port, 1);
                }
                if let Some(gpu) = crate::gpu::sample() {
                    temp = gpu.temp_c.into_iter().chain(temp).reduce(f64::max);
                    vram = vram.max(gpu.vram_used_bytes);
                }
                if last {
                    break;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            (temp, vram, shared)
        });

        report("lettura del prompt", 0.1);
        let measured = self.ask(&manifest, &mut |n| {
            if n % 16 == 1 {
                report(
                    "generazione",
                    0.2 + 0.75 * (n as f64 / MAX_TOKENS as f64).min(1.0),
                );
            }
        });
        done.store(true, Ordering::SeqCst);
        let (peak_temp_c, peak_vram_bytes, shared) = watch.join().unwrap_or_default();
        if self.serving(id) != Some(pid) {
            return Err(changed());
        }
        if shared {
            return Err(disturbed());
        }
        let m = measured?;
        let (Some(prompt_tokens), Some(output_tokens)) = (m.prompt_tokens, m.output_tokens) else {
            return Err(AppError::new(
                "engine",
                "Il motore non ha detto quanti token ha usato",
            ));
        };
        let at = crate::store::now();
        let result = BenchResult {
            id: format!("{id}@{at}"),
            model_id: id.into(),
            engine_version: self.build_info().and_then(|b| b.version),
            at,
            prompt_tokens,
            output_tokens,
            prefill_tps: m.prefill_tps,
            decode_tps: m.decode_tps,
            ttft_ms: m.ttft_ms,
            peak_temp_c,
            peak_vram_bytes,
            derived: m.derived,
            prompt_version: Some(PROMPT),
        };
        append(&self.catalog.dirs.data, &result)?;
        if let Some(tps) = result.decode_tps {
            crate::store::update(&self.catalog.dirs.data, |s| {
                let model = s.models.entry(id.into()).or_default();
                note_best(model, tps);
            })?;
        }
        report("finita", 1.0);
        Ok(result)
    }

    fn ask(&self, manifest: &ModelManifest, on_token: &mut dyn FnMut(u64)) -> Result<Measured> {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis());
        let body = serde_json::json!({
            "model": manifest.endpoint.served_model,
            "messages": [{ "role": "user", "content": prompt(nonce) }],
            "max_tokens": MAX_TOKENS,
            "temperature": 0,
            "stream": true,
            "stream_options": { "include_usage": true },
        });
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(600)))
            .http_status_as_error(false)
            .build()
            .into();
        let url = format!(
            "http://127.0.0.1:{}/v1/chat/completions",
            manifest.endpoint.port
        );
        let started = Instant::now();
        let mut response = agent
            .post(&url)
            .header("content-type", "application/json")
            .send(body.to_string())
            .map_err(|e| AppError::io("Il motore non risponde", e))?;
        if !response.status().is_success() {
            return Err(AppError::new(
                "engine",
                format!("Il motore ha risposto {}", response.status()),
            ));
        }
        let reader = BufReader::new(response.body_mut().as_reader());
        read_stream(reader.lines(), started, on_token)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(events: &[&str]) -> Measured {
        let lines = events.iter().map(|e| Ok(format!("data: {e}")));
        read_stream(lines, Instant::now() - Duration::from_secs(1), &mut |_| {}).unwrap()
    }

    #[test]
    fn il_testo_di_prova_e_vario() {
        let text = prompt(7);
        assert!(text.starts_with("Prova 7."));
        assert!(!text.contains("conta da 1"));
        let words: Vec<&str> = text.split_whitespace().collect();
        let distinct: std::collections::HashSet<_> = words.windows(4).collect();
        assert!(words.len() > 500, "{} parole", words.len());
        assert!(
            distinct.len() * 100 > words.len() * 98,
            "sequenze ripetute nel testo"
        );
    }

    #[test]
    fn uno_storico_senza_versione_del_testo_si_rilegge() {
        let dir = tempfile::tempdir().unwrap();
        let old = r#"[{"id":"m@t","modelId":"m","at":"t","engineVersion":null,
            "promptTokens":1000,"outputTokens":256,"prefillTps":null,"decodeTps":259.0,
            "ttftMs":null,"peakTempC":null,"peakVramBytes":null}]"#;
        std::fs::write(dir.path().join("bench.json"), old).unwrap();
        let all = list(dir.path());
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].prompt_version, None);
        // si scrive come `null`, non si omette
        let json = serde_json::to_value(&all[0]).unwrap();
        assert!(json["promptVersion"].is_null() && json.get("promptVersion").is_some());
    }

    #[test]
    fn il_record_di_un_testo_vecchio_non_si_confronta() {
        let mut model = crate::store::ModelState {
            best_decode_tps: Some(259.0),
            ..Default::default()
        };
        note_best(&mut model, 120.0);
        assert_eq!(model.best_decode_tps, Some(120.0));
        note_best(&mut model, 90.0);
        assert_eq!(model.best_decode_tps, Some(120.0));
    }

    #[test]
    fn i_tempi_del_motore_hanno_la_precedenza() {
        let m = run(&[
            r#"{"choices":[{"delta":{"reasoning_content":"a"}}]}"#,
            r#"{"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":250},"timings":{"prompt_per_second":2191.4,"predicted_per_second":55.7}}"#,
            "[DONE]",
        ]);
        assert_eq!(m.prompt_tokens, Some(1000));
        assert_eq!(m.decode_tps, Some(55.7));
        assert_eq!(m.prefill_tps, Some(2191.4));
        assert!(m.ttft_ms.unwrap() >= 1000.0);
    }

    #[test]
    fn senza_tempi_si_usa_l_orologio() {
        let m = run(&[
            r#"{"choices":[{"delta":{"content":"a"}}]}"#,
            r#"{"usage":{"prompt_tokens":500,"completion_tokens":1}}"#,
        ]);
        assert!(m.prefill_tps.unwrap() <= 500.0);
        assert_eq!(m.decode_tps, None);
    }
}
