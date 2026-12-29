//! Segue il registro del motore. llama.cpp (anche dentro Ollama) vi scrive
//! avanzamento del prefill e velocità durante la richiesta; Fermion una riga
//! a richiesta finita. Il testo dei prompt non viene letto né conservato.
use super::adapters::iso;
use crate::types::*;
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::time::{Duration, Instant};

/** Meno di quante ne tiene lo Store: ciò che esce di lì non deve rientrare. */
const FINISHED: usize = 100;

#[derive(Debug, Clone, Default)]
pub struct Task {
    pub total: Option<u64>,
    pub progress: Option<f64>,
    pub prefill_tps: Option<f64>,
    pub decode_tps: Option<f64>,
    pub generated: Option<u64>,
    pub prompt_tokens: Option<u64>,
    pub duration_ms: Option<f64>,
    /** la durata viene dagli orari del registro, non dal motore */
    pub duration_derived: bool,
    pub decoding: bool,
    pub at: String,
    /** numero progressivo nel Tracker: gli id dei task del motore ripartono da 0 */
    pub seq: u64,
    /** l'ora viene dal registro, non dal momento della lettura */
    pub timed: bool,
    /** avanzamento ricavato dai token letti */
    pub progress_derived: bool,
    /** secondi dall'avvio del motore alla riga che apre il task */
    pub began: Option<f64>,
    /** ultima riga letta: il registro di un motore muto invecchia */
    pub updated: Option<Instant>,
}

#[derive(Debug, Default)]
pub struct Tracker {
    /** prefisso degli id, unico per avvio del motore */
    pub run: u64,
    /** secondi Unix dell'avvio, se noti: i tempi delle righe sono relativi */
    pub started: Option<f64>,
    pub active: BTreeMap<u64, Task>,
    finished: VecDeque<RequestRecord>,
    seq: u64,
    /** mentre si legge l'arretrato, ciò che non ha un'ora non è una richiesta nuova */
    pub backlog: bool,
    /** contesto condiviso fra gli slot, come lo scrive llama-server all'avvio */
    pub kv_unified: Option<bool>,
    /** `seq` dei task che all'ultima lettura il motore non aveva */
    suspects: HashSet<u64>,
}

/** Orario `m.ss.mmm.uuu` in testa alla riga: secondi dall'avvio del motore. */
fn stamp(line: &str) -> Option<f64> {
    let p: Vec<f64> = line
        .split_whitespace()
        .next()?
        .split('.')
        .map(|x| x.parse().ok())
        .collect::<Option<_>>()?;
    (p.len() == 4).then(|| p[0] * 60.0 + p[1] + p[2] / 1000.0)
}

/** Numero subito dopo `key`, con le virgole delle migliaia. */
fn number_after(line: &str, key: &str) -> Option<f64> {
    let rest = line[line.find(key)? + key.len()..].trim_start();
    let text: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .filter(|c| *c != ',')
        .collect();
    text.parse().ok()
}

/** Il numero che precede `unit`. */
fn number_before(line: &str, unit: &str) -> Option<f64> {
    let head = line[..line.find(unit)?].trim_end();
    let start = head
        .rfind(|c: char| !(c.is_ascii_digit() || c == '.' || c == ','))
        .map_or(0, |i| {
            i + head[i..].chars().next().map_or(1, char::len_utf8)
        });
    head[start..].replace(',', "").parse().ok()
}

impl Tracker {
    pub fn new(run: u64, started: Option<f64>) -> Self {
        Tracker {
            run,
            started,
            ..Default::default()
        }
    }

    /** Ora della riga: `m.ss.mmm.uuu` dall'avvio del motore, altrimenti adesso. */
    fn time(&self, line: &str) -> (String, bool) {
        match (self.started, stamp(line)) {
            (Some(start), Some(offset)) => (iso(start + offset), true),
            _ => (crate::store::now(), false),
        }
    }

    fn record(&self, t: &Task, status: RequestStatus) -> RequestRecord {
        RequestRecord {
            id: format!("{}-{}", self.run, t.seq),
            at: t.at.clone(),
            prompt_tokens: t.total.or(t.prompt_tokens),
            output_tokens: t.generated,
            prefill_tps: t.prefill_tps,
            decode_tps: t.decode_tps,
            // llama.cpp non dice il tempo al primo token
            ttft_ms: None,
            duration_ms: t.duration_ms,
            status,
            cached_tokens: None,
            draft_acceptance: None,
            finish_reason: None,
            hit_rate: None,
            path: None,
            derived: t
                .duration_derived
                .then(|| "durationMs".to_string())
                .into_iter()
                .collect(),
        }
    }

    pub fn line(&mut self, line: &str) {
        if line.contains("[fermion] POST ") {
            self.fermion(line);
            return;
        }
        if let Some(rest) = line.split_once("kv_unified = ").map(|(_, r)| r) {
            self.kv_unified = Some(rest.trim_start_matches('\'').starts_with("true"));
        }
        // l'annullamento non porta "| task "
        if line.contains("cancel task") {
            let id = number_after(line, "id_task =").or_else(|| number_after(line, "| task "));
            if let Some(mut task) = id.and_then(|id| self.active.remove(&(id as u64))) {
                // «total time» non arriva: la durata è fra le due righe del registro
                let timed_by_engine = task.duration_ms.is_some();
                task.duration_ms = task.duration_ms.or_else(|| {
                    let span = stamp(line)? - task.began?;
                    (span >= 0.0).then(|| (span * 1000.0).round())
                });
                task.duration_derived = !timed_by_engine && task.duration_ms.is_some();
                self.close(task, RequestStatus::Cancelled);
            }
            return;
        }
        let Some(id) = number_after(line, "| task ").map(|v| v as u64) else {
            return;
        };
        if line.contains("| processing task") {
            let (at, timed) = self.time(line);
            self.seq += 1;
            let task = Task {
                at,
                timed,
                seq: self.seq,
                began: stamp(line),
                // l'arretrato non descrive il presente
                updated: (!self.backlog).then(Instant::now),
                ..Default::default()
            };
            // lo stesso id ancora aperto: il motore è ripartito senza chiudere il vecchio
            if let Some(old) = self.active.insert(id, task) {
                self.close(old, RequestStatus::Cancelled);
            }
            return;
        }
        if line.contains("release:") && line.contains("stop processing") {
            if let Some(task) = self.active.remove(&id) {
                self.close(task, RequestStatus::Done);
            }
            return;
        }
        let Some(task) = self.active.get_mut(&id) else {
            return;
        };
        task.updated = (!self.backlog).then(Instant::now);
        if let Some(total) = number_after(line, "task.n_tokens =") {
            task.total = Some(total as u64);
        } else if line.contains("prompt processing,") {
            task.progress = number_after(line, "progress =");
            task.progress_derived = false;
            task.prefill_tps = number_before(line, "tokens per second");
        } else if let Some(done) = number_after(line, "cached n_tokens =") {
            // Ollama non scrive la percentuale: la si ricava dai token letti
            task.progress = task
                .total
                .filter(|t| *t > 0)
                .map(|t| (done / t as f64).min(1.0));
            task.progress_derived = task.progress.is_some();
        } else if line.contains("tg_3s =") {
            task.decoding = true;
            task.decode_tps = number_after(line, "tg_3s =");
            task.generated = number_after(line, "n_gen =").map(|v| v as u64);
        } else if line.contains("prompt eval time =") {
            task.decoding = true;
            task.progress = Some(1.0);
            task.progress_derived = false;
            task.prefill_tps = number_before(line, "tokens per second").or(task.prefill_tps);
            task.prompt_tokens = number_before(line, " tokens (").map(|v| v as u64);
        } else if line.contains("eval time =") {
            task.decode_tps = number_before(line, "tokens per second").or(task.decode_tps);
            task.generated = number_before(line, " tokens (").map(|v| v as u64);
        } else if line.contains("total time =") {
            task.duration_ms = number_after(line, "total time =");
        }
    }

    fn fermion(&mut self, line: &str) {
        let Some(code) = line
            .split(" · ")
            .next()
            .and_then(|head| head.split_whitespace().last())
            .and_then(|c| c.parse::<u16>().ok())
        else {
            return;
        };
        if !line.contains("/completions") && !line.contains("/messages") {
            return;
        }
        self.seq += 1;
        let seconds = line
            .rsplit(" · ")
            .next()
            .and_then(|s| s.trim().strip_suffix('s'))
            .and_then(|s| s.parse::<f64>().ok());
        let record = RequestRecord {
            id: format!("{}-f{}", self.run, self.seq),
            // la riga di Fermion non ha l'ora
            at: crate::store::now(),
            prompt_tokens: number_before(line, " in ·").map(|v| v as u64),
            output_tokens: number_before(line, " out").map(|v| v as u64),
            prefill_tps: None,
            decode_tps: number_before(line, " tok/s"),
            ttft_ms: None,
            duration_ms: seconds.map(|s| s * 1000.0),
            status: if code < 400 {
                RequestStatus::Done
            } else {
                RequestStatus::Error
            },
            cached_tokens: None,
            draft_acceptance: None,
            finish_reason: None,
            hit_rate: None,
            path: None,
            derived: Vec::new(),
        };
        if !self.backlog {
            self.finish(record);
        }
    }

    fn close(&mut self, task: Task, status: RequestStatus) {
        if self.backlog && !task.timed {
            return;
        }
        let record = self.record(&task, status);
        self.finish(record);
    }

    fn finish(&mut self, record: RequestRecord) {
        self.finished.push_back(record);
        while self.finished.len() > FINISHED {
            self.finished.pop_front();
        }
    }

    /** Le ultime richieste finite e quelle in corso. */
    pub fn requests(&self) -> impl Iterator<Item = RequestRecord> + '_ {
        self.finished.iter().cloned().chain(
            self.active
                .values()
                .map(|t| self.record(t, RequestStatus::Running)),
        )
    }

    /**
     * Chiude come annullati i task che il motore non ha più e di cui il registro
     * tace da `stale`: la riga di chiusura non arriverà. Ne servono due di
     * fila: il registro si legge prima del motore, quindi la riga di chiusura
     * può comparire solo alla lettura successiva.
     */
    pub fn abandon(&mut self, now: Instant, stale: Duration, running: &[u64]) {
        let gone: Vec<u64> = self
            .active
            .iter()
            .filter(|(id, t)| {
                !running.contains(id)
                    && t.updated
                        .is_none_or(|u| now.saturating_duration_since(u) > stale)
            })
            .map(|(id, _)| *id)
            .collect();
        let before = std::mem::take(&mut self.suspects);
        for id in gone {
            let Some(seq) = self.active.get(&id).map(|t| t.seq) else {
                continue;
            };
            if !before.contains(&seq) {
                self.suspects.insert(seq);
            } else if let Some(task) = self.active.remove(&id) {
                self.close(task, RequestStatus::Cancelled);
            }
        }
    }

    /** Id per una richiesta vista senza registro (motore agganciato). */
    pub fn next_id(&mut self) -> String {
        self.seq += 1;
        format!("{}-{}", self.run, self.seq)
    }

    /** La richiesta in corso più recente. */
    pub fn current(&self) -> Option<&Task> {
        self.active.values().next_back()
    }
}
