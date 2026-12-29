//! Traduce le risposte dei motori. Funzioni pure, provate con le registrazioni
//! in `tests/fixtures/telemetry`. Un dato che il motore non dà resta `None`.
use crate::types::*;
use serde_json::Value;

const MIB: u64 = 1024 * 1024;

fn u(v: &Value) -> Option<u64> {
    v.as_u64()
}

fn f(v: &Value) -> Option<f64> {
    v.as_f64()
}

fn ratio(part: f64, whole: f64) -> Option<f64> {
    (whole > 0.0).then(|| (part / whole).clamp(0.0, 1.0))
}

pub fn iso(unix_seconds: f64) -> String {
    chrono::DateTime::from_timestamp_millis((unix_seconds * 1000.0) as i64)
        .unwrap_or_default()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// `GET /slots` di llama.cpp, riassunto.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct LlamaSlots {
    pub running: u32,
    pub context_total: Option<u64>,
    pub context_used: Option<u64>,
    /** task, token nel prompt, token generati: un elemento per slot occupato */
    pub busy: Vec<(u64, u64, u64)>,
    /** slot occupati di cui il motore non dice task o fase (Strata) */
    pub opaque: u32,
    pub slots: usize,
    /** `n_ctx` di uno slot: con più slot può essere il totale condiviso */
    pub slot_context: Option<u64>,
    pub speculative: bool,
}

pub fn llama_slots(body: &Value) -> Option<LlamaSlots> {
    let slots = body.as_array()?;
    let mut out = LlamaSlots::default();
    let sum = |key: &str| {
        slots
            .iter()
            .map(|s| u(&s[key]))
            .sum::<Option<u64>>()
            .filter(|_| !slots.is_empty())
    };
    out.slots = slots.len();
    out.slot_context = slots.iter().filter_map(|s| u(&s["n_ctx"])).max();
    // con più slot il totale dipende da come è diviso il contesto: lo decide chi lo sa
    out.context_total = out.slot_context.filter(|_| slots.len() == 1);
    out.context_used = sum("n_prompt_tokens");
    for slot in slots {
        out.speculative |= slot["speculative"] == true;
        if slot["is_processing"] != true {
            continue;
        }
        out.running += 1;
        let next = &slot["next_token"];
        let decoded = u(&next[0]["n_decoded"]).or_else(|| u(&next["n_decoded"]));
        match (u(&slot["id_task"]), decoded) {
            (Some(id), Some(decoded)) => {
                out.busy
                    .push((id, u(&slot["n_prompt_tokens"]).unwrap_or(0), decoded))
            }
            _ => out.opaque += 1,
        }
    }
    Some(out)
}

/** Valore di una metrica Prometheus senza etichette. */
pub fn prometheus(text: &str, name: &str) -> Option<f64> {
    text.lines().find_map(|line| {
        line.strip_prefix(name)?
            .strip_prefix(' ')?
            .trim()
            .parse()
            .ok()
    })
}

#[derive(Debug, Default)]
pub struct Reading {
    pub inference: Option<InferenceSample>,
    pub experts: Option<ExpertSample>,
    pub requests: Vec<RequestRecord>,
    pub slots: Option<Vec<SlotSample>>,
    pub conversation_cache: Option<ConversationCacheSample>,
    pub vram_parts: Option<VramParts>,
    /** `requests` contiene tutto ciò che è in corso: il resto è sparito */
    pub complete: bool,
    /** arrivo dell'evento del flusso: riletto, non vale come nuova lettura */
    pub event: Option<std::time::Instant>,
}

fn slot_sample(s: &Value) -> Option<SlotSample> {
    let state = match s["state"].as_str()? {
        "prefill" => SlotState::Prefill,
        "decoding" => SlotState::Decode,
        "preempted" => SlotState::Preempted,
        _ => SlotState::Idle,
    };
    let busy = s["is_processing"] == true;
    Some(SlotSample {
        id: u(&s["id"])?,
        state,
        prompt_tokens: u(&s["prompt_tokens"]).filter(|_| busy),
        prefill_done: u(&s["prefill_done"]).filter(|_| busy),
        cached_tokens: u(&s["reused"]),
        generated: u(&s["generated"]).filter(|_| busy),
        max_tokens: u(&s["max_tokens"]),
        tps: f(&s["tok_s"]).filter(|v| busy && *v > 0.0),
        context_used: u(&s["ctx_used"]),
        context_total: u(&s["n_ctx"]).filter(|v| *v > 0),
        draft_length: f(&s["draft_len"]),
        vram_hit_rate: f(&s["hit"]["vram"]),
    })
}

/** Cache delle conversazioni: le righe `CONV` del motore più le dimensioni configurate. */
fn conversation_cache(c: &Value) -> Option<ConversationCacheSample> {
    c.as_object().filter(|o| !o.is_empty())?;
    Some(ConversationCacheSample {
        parked: u(&c["parked"]),
        bytes: u(&c["bytes"]),
        budget_bytes: u(&c["cache_mib"]).map(|m| m * MIB),
        evictions: u(&c["evictions"]),
        // il motore dice solo quanti token ha ripreso l'ultima volta, non quante volte
        restores: None,
        restored_tokens: u(&c["restored"]),
        disk_conversations: u(&c["disk_files"]),
        disk_bytes: u(&c["disk_bytes"]),
        disk_budget_bytes: u(&c["disk_budget"]).or_else(|| u(&c["disk_mib"]).map(|m| m * MIB)),
    })
}

/** Somma fra le schede delle parti di VRAM dette dal motore. */
fn vram_parts(metrics: &Value) -> Option<VramParts> {
    let gpus = metrics["hardware"]["gpus"].as_array()?;
    let sum = |key: &str| {
        gpus.iter()
            .map(|g| u(&g["vram_parts"][key]))
            .sum::<Option<u64>>()
            .filter(|_| !gpus.is_empty())
    };
    let parts = VramParts {
        experts: sum("experts"),
        kv: sum("kv"),
        other: sum("other"),
    };
    (parts != VramParts::default()).then_some(parts)
}

/** `GET /metrics` di Basalt: record migliori e totali. */
pub fn basalt_records(metrics: &Value) -> Option<EngineRecords> {
    let entry = |v: &Value, tokens: &str| {
        Some(EngineRecordEntry {
            tps: f(&v["tok_s"])?,
            tokens: u(&v[tokens])?,
            at: iso(f(&v["time"])?),
        })
    };
    let best = &metrics["best"];
    let t = &metrics["totals"];
    let totals = (|| {
        Some(EngineTotals {
            since: f(&t["since"]).map(iso),
            requests: u(&t["requests"])?,
            prompt_tokens: u(&t["prompt"])?,
            reused_tokens: u(&t["reused"]),
            output_tokens: u(&t["written"])?,
            prompt_ms: f(&t["prompt_ms"]),
            decode_ms: f(&t["decode_ms"]),
        })
    })();
    let records = EngineRecords {
        decode: entry(&best["decode"], "output_tokens"),
        prefill: entry(&best["prefill"], "read_tokens"),
        totals,
    };
    (records.decode.is_some() || records.prefill.is_some() || records.totals.is_some())
        .then_some(records)
}

/** Mappa degli esperti. Basalt: 0 VRAM, 1 altra scheda, 2 RAM, 3 file. */
pub fn basalt_expert_map(metrics: &Value) -> Option<ExpertMap> {
    let map = &metrics["experts_map"];
    let tier: Vec<u8> = map["tier"]
        .as_array()?
        .iter()
        .map(|t| match u(t) {
            Some(0 | 1) => Some(0),
            Some(2) => Some(1),
            Some(3) => Some(2),
            _ => None,
        })
        .collect::<Option<_>>()?;
    let routed: Vec<f64> = map["routed"]
        .as_array()?
        .iter()
        .map(f)
        .collect::<Option<_>>()?;
    // il «total» di Basalt conta le coppie (strato, esperto), ma la mappa ha al
    // massimo 576 celle, ognuna una fetta di quelle coppie: si contano le celle
    (tier.len() == routed.len()).then_some(ExpertMap {
        total: tier.len() as u64,
        tier,
        routed,
    })
}

/** L'ora di inizio è la stessa per lo slot in corso e per la richiesta finita. */
fn basalt_id(server: u64, start: f64) -> String {
    format!("{server}-{}", (start * 1000.0) as u64)
}

/** `GET /metrics` di Basalt (o un evento di `/api/state/stream`); `slots` se a parte. */
pub fn basalt(metrics: &Value, slots: Option<&Value>) -> Reading {
    let live = &metrics["live"];
    if !live.is_object() {
        return Reading::default();
    }
    let listed = slots.unwrap_or(&metrics["slots"]).as_array();
    let complete = listed.is_some();
    let slots: &[Value] = listed.map_or(&[], Vec::as_slice);
    let engine = &metrics["engine"];
    // loading, asleep, unloaded: non è inattività, è un dato che non c'è
    let known = match live["state"].as_str() {
        Some("reading") => Some(Activity::Prefill),
        Some("generating") => Some(Activity::Decode),
        Some("idle") => Some(Activity::Idle),
        _ => None,
    };
    let activity = known.unwrap_or(Activity::Idle);
    let busy = slots.iter().find(|s| s["is_processing"] == true);
    // l'ultimo slot usato conserva le bozze e le posizioni degli esperti
    let shown = busy.or_else(|| slots.first());
    let mut derived = Vec::new();
    let prefill_progress = busy
        .filter(|_| activity == Activity::Prefill)
        .and_then(|s| ratio(f(&s["prefill_done"])?, f(&s["prompt_tokens"])?));
    if prefill_progress.is_some() {
        derived.push("prefillProgress".to_string());
    }
    let context_used = if busy.is_some() || activity != Activity::Idle {
        u(&live["kv"]["used_tokens"])
    } else {
        slots.iter().map(|s| u(&s["ctx_used"])).max().flatten()
    };
    let draft_acceptance =
        shown.and_then(|s| ratio(f(&s["drafts_accepted"])?, f(&s["drafts_offered"])?));
    if draft_acceptance.is_some() {
        derived.push("draftAcceptance".into());
    }
    let sample = InferenceSample {
        activity: known,
        decode_tps: (activity == Activity::Decode)
            .then(|| f(&live["tok_s"]))
            .flatten(),
        prefill_tps: (activity == Activity::Prefill)
            .then(|| f(&live["prefill_tok_s_mean"]))
            .flatten()
            .filter(|v| *v > 0.0),
        prefill_progress,
        ttft_ms: busy.and_then(|s| f(&s["ttft_s"])).map(|s| s * 1000.0),
        context_used,
        context_total: u(&engine["max_context"]).filter(|v| *v > 0),
        requests_running: u(&live["slots"]["active"]).map(|v| v as u32),
        requests_waiting: u(&live["slots"]["queue_depth"]).map(|v| v as u32),
        draft_acceptance,
        derived,
    };

    let vram_experts = metrics["hardware"]["gpus"].as_array().and_then(|gpus| {
        gpus.iter()
            .map(|g| u(&g["vram_parts"]["experts"]))
            .sum::<Option<u64>>()
            .filter(|_| !gpus.is_empty())
    });
    let experts = ExpertSample {
        vram_bytes: vram_experts,
        ram_bytes: u(&engine["ram_experts_mib"]).map(|m| m * MIB),
        disk_bytes: u(&engine["spill"]["bytes"]),
        hit_rate: shown.and_then(|s| f(&s["hit"]["vram"])),
        total: u(&engine["expert_total"]),
        on_disk: u(&engine["spill"]["experts"]),
        cpu_hit_rate: shown.and_then(|s| f(&s["hit"]["cpu"])),
        peer_hit_rate: shown.and_then(|s| f(&s["hit"]["peer"])),
        // le quote lette per via PCIe e SSD le dà solo la richiesta finita
        pcie_share: f(&metrics["requests"][0]["pcie_share"]),
        ssd_share: f(&metrics["requests"][0]["ssd_share"]),
        lookups_per_sec: shown.and_then(|s| f(&s["hit"]["lookups_s"])),
    };

    let started = f(&metrics["started"]).unwrap_or(0.0) as u64;
    let mut requests: Vec<RequestRecord> = metrics["requests"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let prompt_ms = f(&r["prompt_ms"]);
            let read =
                u(&r["prompt_tokens"]).map(|p| p.saturating_sub(u(&r["reused"]).unwrap_or(0)));
            let mut record = RequestRecord {
                id: basalt_id(started, f(&r["time"])?),
                at: iso(f(&r["time"])?),
                prompt_tokens: u(&r["prompt_tokens"]),
                output_tokens: u(&r["output_tokens"]),
                prefill_tps: read
                    .zip(prompt_ms)
                    .filter(|(n, ms)| *n > 0 && *ms > 0.0)
                    .map(|(n, ms)| n as f64 * 1000.0 / ms),
                decode_tps: f(&r["decode_tok_s"]),
                ttft_ms: f(&r["ttft_s"]).map(|s| s * 1000.0),
                duration_ms: f(&r["duration_s"]).map(|s| s * 1000.0),
                status: match r["finish"].as_str() {
                    Some("error") => RequestStatus::Error,
                    Some("cancel" | "disconnect" | "cancelled" | "abort" | "aborted") => {
                        RequestStatus::Cancelled
                    }
                    _ => RequestStatus::Done,
                },
                cached_tokens: u(&r["reused"]),
                draft_acceptance: f(&r["drafts_accepted"])
                    .zip(f(&r["drafts_offered"]))
                    .and_then(|(a, o)| ratio(a, o)),
                finish_reason: r["finish"].as_str().map(str::to_string),
                hit_rate: f(&r["hit_rate"]),
                path: r["path"].as_str().map(str::to_string),
                derived: Vec::new(),
            };
            // rapporti calcolati qui dai conteggi del motore
            for (name, known) in [
                ("prefillTps", record.prefill_tps),
                ("draftAcceptance", record.draft_acceptance),
            ] {
                if known.is_some() {
                    record.derived.push(name.into());
                }
            }
            Some(record)
        })
        .collect();
    // durante un caricamento l'ora di inizio non è definitiva: Basalt la riscrive
    let running = slots
        .iter()
        .filter(|s| known.is_some() && s["is_processing"] == true);
    for slot in running {
        let Some(at) = f(&slot["started"]) else {
            continue;
        };
        requests.push(RequestRecord {
            id: basalt_id(started, at),
            at: iso(at),
            prompt_tokens: u(&slot["prompt_tokens"]).filter(|v| *v > 0),
            output_tokens: u(&slot["generated"]),
            prefill_tps: None,
            decode_tps: f(&slot["tok_s"]).filter(|v| *v > 0.0),
            ttft_ms: f(&slot["ttft_s"]).map(|s| s * 1000.0),
            duration_ms: None,
            status: RequestStatus::Running,
            cached_tokens: u(&slot["reused"]),
            draft_acceptance: None,
            finish_reason: None,
            hit_rate: None,
            path: slot["path"].as_str().map(str::to_string),
            derived: Vec::new(),
        });
    }
    Reading {
        inference: Some(sample),
        experts: Some(experts),
        requests,
        slots: (!slots.is_empty()).then(|| slots.iter().filter_map(slot_sample).collect()),
        conversation_cache: conversation_cache(&metrics["conversation"]),
        vram_parts: vram_parts(metrics),
        complete,
        event: None,
    }
}
