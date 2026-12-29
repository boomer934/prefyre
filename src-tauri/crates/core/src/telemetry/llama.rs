//! Compone la lettura di llama.cpp (anche dentro Ollama) da `/slots`,
//! `/metrics` e registro. Senza una fonte che lo dica, il dato resta `None`.
use super::adapters::{self, iso, LlamaSlots, Reading};
use super::logs::{Task, Tracker};
use crate::types::*;
use std::time::{Duration, Instant};

/** Oltre questo tempo senza righe nuove il registro non descrive più il presente. */
const STALE: Duration = Duration::from_secs(7);

#[derive(Debug, Default)]
pub struct Llama {
    /** task, token generati, istante: per la velocità di decode */
    anchor: Option<(u64, u64, Instant)>,
    decode_tps: Option<f64>,
    /** motore agganciato senza registro: richieste in corso, per task */
    open: Vec<(u64, RequestRecord)>,
}

impl Llama {
    /** Il server interno di Ollama non c'è più: ciò che era in corso non finirà. */
    pub fn server_gone(&mut self, tracker: &mut Tracker, now: Instant) {
        self.open.clear();
        tracker.abandon(now, STALE, &[]);
    }

    pub fn reading(
        &mut self,
        tracker: &mut Tracker,
        followed: bool,
        slots: Option<LlamaSlots>,
        metrics: Option<&str>,
        now: Instant,
    ) -> Reading {
        let metric = |name: &str| adapters::prometheus(metrics?, name);
        let busy = slots.as_ref().and_then(|s| s.busy.last().copied());
        let fresh = |t: &&Task| {
            t.updated
                .is_some_and(|u| now.saturating_duration_since(u) <= STALE)
        };
        // il registro si abbina allo slot mostrato: richieste diverse non si mescolano
        let task = match (&slots, busy) {
            (Some(_), Some((id, ..))) => tracker.active.get(&id),
            (Some(_), None) => None,
            (None, _) => tracker.current(),
        }
        .filter(fresh)
        .cloned();
        let activity = match &slots {
            Some(s) => match busy {
                Some((_, _, n)) if n > 0 => Some(Activity::Decode),
                Some(_) => Some(Activity::Prefill),
                None if s.opaque > 0 => None,
                None => Some(Activity::Idle),
            },
            None => match &task {
                Some(t) if t.decoding => Some(Activity::Decode),
                Some(_) => Some(Activity::Prefill),
                None => {
                    (metric("llamacpp:requests_processing") == Some(0.0)).then_some(Activity::Idle)
                }
            },
        };

        let mut derived = Vec::new();
        // velocità di decode dai token contati fra due letture; altrimenti dal registro
        let mut measured = None;
        match busy {
            Some((id, _, n)) if n > 0 => {
                match self.anchor {
                    Some((task_id, n0, at)) if task_id == id && n >= n0 => {
                        let span = now.saturating_duration_since(at).as_secs_f64();
                        if span >= 0.4 {
                            self.decode_tps = Some((n - n0) as f64 / span);
                        }
                        if span >= 1.0 {
                            self.anchor = Some((id, n, now));
                        }
                    }
                    _ => {
                        self.anchor = Some((id, n, now));
                        self.decode_tps = None;
                    }
                }
                measured = self.decode_tps;
            }
            _ => {
                self.anchor = None;
                self.decode_tps = None;
            }
        }

        let draft_acceptance = metric("llamacpp:spec_decode_num_draft_tokens_total")
            .filter(|total| *total > 0.0)
            .and_then(|total| {
                Some(metric("llamacpp:spec_decode_num_accepted_tokens_total")? / total)
            });
        // senza nessuna fonte non c'è un campione; con una fonte che non dice
        // cosa fa, il campione c'è e l'attività è `None`
        let sourced = slots.is_some() || metrics.is_some() || followed;
        let inference = sourced.then(|| {
            let decoding = activity == Some(Activity::Decode);
            let reading = task
                .as_ref()
                .filter(|_| activity == Some(Activity::Prefill));
            if decoding && measured.is_some() {
                derived.push("decodeTps".to_string());
            }
            if reading.is_some_and(|t| t.progress_derived && t.progress.is_some()) {
                derived.push("prefillProgress".into());
            }
            if draft_acceptance.is_some() {
                derived.push("draftAcceptance".into());
            }
            let context_total = slots.as_ref().and_then(|s| {
                if s.slots <= 1 {
                    return s.context_total;
                }
                match tracker.kv_unified? {
                    true => s.slot_context,
                    false => s.slot_context.map(|c| c * s.slots as u64),
                }
            });
            InferenceSample {
                activity,
                decode_tps: measured
                    .or_else(|| task.as_ref().and_then(|t| t.decode_tps))
                    .filter(|_| decoding),
                prefill_tps: reading.and_then(|t| t.prefill_tps),
                prefill_progress: reading.and_then(|t| t.progress),
                ttft_ms: None,
                context_used: slots.as_ref().and_then(|s| s.context_used),
                context_total,
                requests_running: slots.as_ref().map(|s| s.running).or_else(|| {
                    followed.then(|| tracker.active.values().filter(|t| fresh(t)).count() as u32)
                }),
                requests_waiting: metric("llamacpp:requests_deferred").map(|v| v as u32),
                draft_acceptance,
                derived,
            }
        });

        if let Some(s) = slots.as_ref().filter(|s| followed && s.opaque == 0) {
            let running: Vec<u64> = s.busy.iter().map(|b| b.0).collect();
            tracker.abandon(now, STALE, &running);
        }
        let requests = if followed {
            tracker.requests().collect()
        } else {
            self.attached(tracker, slots.as_ref(), measured)
        };
        Reading {
            inference,
            requests,
            complete: false,
            event: None,
            ..Default::default()
        }
    }

    /** Senza registro si vede solo ciò che è negli slot: quando sparisce, è finito. */
    fn attached(
        &mut self,
        tracker: &mut Tracker,
        slots: Option<&LlamaSlots>,
        decode_tps: Option<f64>,
    ) -> Vec<RequestRecord> {
        // una lettura mancata non dice che le richieste sono finite
        let Some(slots) = slots else {
            return Vec::new();
        };
        let mut out = Vec::new();
        if slots.opaque == 0 {
            self.open.retain(|(task, record)| {
                let running = slots.busy.iter().any(|b| b.0 == *task);
                if !running {
                    out.push(RequestRecord {
                        status: RequestStatus::Done,
                        // l'ultimo conteggio visto non è quello finale
                        output_tokens: None,
                        ..record.clone()
                    });
                }
                running
            });
        }
        let shown = slots.busy.last().map(|b| b.0);
        for &(task, tokens, n) in &slots.busy {
            let i = match self.open.iter().position(|o| o.0 == task) {
                Some(i) => i,
                None => {
                    let record = RequestRecord {
                        id: tracker.next_id(),
                        // prima volta che la si vede
                        at: iso(chrono::Utc::now().timestamp_millis() as f64 / 1000.0),
                        prompt_tokens: None,
                        output_tokens: None,
                        prefill_tps: None,
                        decode_tps: None,
                        ttft_ms: None,
                        duration_ms: None,
                        status: RequestStatus::Running,
                        cached_tokens: None,
                        draft_acceptance: None,
                        finish_reason: None,
                        hit_rate: None,
                        path: None,
                        derived: Vec::new(),
                    };
                    self.open.push((task, record));
                    self.open.len() - 1
                }
            };
            let record = &mut self.open[i].1;
            record.output_tokens = Some(n);
            // durante il prefill si vedono i token letti, non il totale
            if n > 0 && record.prompt_tokens.is_none() {
                record.prompt_tokens = tokens.checked_sub(n).filter(|v| *v > 0);
                // sottrazione nostra: il motore non dice il totale in ingresso
                if record.prompt_tokens.is_some() {
                    record.derived.push("promptTokens".into());
                }
            }
            if shown == Some(task) {
                record.decode_tps = decode_tps.or(record.decode_tps);
                if record.decode_tps.is_some() && !record.derived.iter().any(|d| d == "decodeTps") {
                    record.derived.push("decodeTps".into());
                }
            }
            out.push(record.clone());
        }
        out
    }
}
