//! Adattatori provati sulle risposte registrate dai motori veri.
use plancia_core::telemetry::adapters::*;
use plancia_core::telemetry::logs::Tracker;
use plancia_core::types::*;
use serde_json::Value;

fn text(name: &str) -> String {
    std::fs::read_to_string(format!(
        "{}/tests/fixtures/telemetry/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

fn json(name: &str) -> Value {
    serde_json::from_str(&text(name)).unwrap()
}

#[test]
fn slot_di_llama_cpp() {
    let prefill = llama_slots(&json("llama_slots_prefill.json")).unwrap();
    assert_eq!(prefill.busy, [(5, 1029, 0)]);
    assert_eq!(prefill.context_total, Some(131072));
    let decode = llama_slots(&json("llama_slots_decode.json")).unwrap();
    assert_eq!(decode.busy, [(5, 17421, 10)]);
    let after = llama_slots(&json("llama_slots_after.json")).unwrap();
    assert_eq!((after.running, after.context_used), (0, Some(17660)));
    let metrics = text("llama_metrics.txt");
    assert_eq!(
        prometheus(&metrics, "llamacpp:requests_deferred"),
        Some(0.0)
    );
    assert_eq!(prometheus(&metrics, "llamacpp:non_esiste"), None);
}

#[test]
fn registro_di_llama_cpp() {
    let log = text("llama_log.txt");
    let mut t = Tracker::new(1, Some(1_000_000.0));
    for line in log.lines() {
        t.line(line);
        if line.contains("progress = 0.50") {
            let task = t.current().unwrap();
            assert_eq!(task.progress, Some(0.5));
            assert_eq!(task.prefill_tps, Some(2319.97));
            assert!(!task.decoding);
        }
        if line.contains("tg_3s") {
            assert_eq!(t.current().unwrap().decode_tps, Some(56.06));
        }
    }
    let done: Vec<RequestRecord> = t.requests().collect();
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].status, RequestStatus::Done);
    assert_eq!(done[0].output_tokens, Some(250));
    assert_eq!(done[0].decode_tps, Some(55.81));
    assert_eq!(done[0].prefill_tps, Some(2196.43));
    assert_eq!(done[0].duration_ms, Some(12388.76));
    assert!(done[0].at.starts_with("1970-01-12T13:46:4"));
}

#[test]
fn registro_di_ollama() {
    let mut t = Tracker::new(1, None);
    let mut progress = Vec::new();
    for line in text("ollama_log.txt").lines() {
        t.line(line);
        progress.extend(t.current().and_then(|c| c.progress));
    }
    assert!(
        progress.iter().any(|p| *p > 0.0 && *p < 1.0),
        "{progress:?}"
    );
    let done: Vec<RequestRecord> = t.requests().collect();
    assert_eq!(done[0].prompt_tokens, Some(5882));
    assert_eq!(done[0].output_tokens, Some(200));
    assert_eq!(done[0].decode_tps, Some(72.16));
}

#[test]
fn registro_di_fermion() {
    let mut t = Tracker::new(1, None);
    text("fermion_log.txt").lines().for_each(|l| t.line(l));
    let done: Vec<RequestRecord> = t.requests().collect();
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].prompt_tokens, Some(8045));
    assert_eq!(done[0].output_tokens, Some(200));
    assert_eq!(done[0].decode_tps, Some(48.0));
    assert_eq!(done[0].duration_ms, Some(8490.0));
}

#[test]
fn basalt_in_lettura_e_in_generazione() {
    let prefill = basalt(&json("basalt_metrics_prefill.json"), None);
    let p = prefill.inference.unwrap();
    assert_eq!(p.activity, Some(Activity::Prefill));
    assert_eq!(p.prefill_tps, Some(3024.6));
    assert_eq!(p.decode_tps, None);
    assert_eq!(p.context_total, Some(131072));

    let slots = json("basalt_slots_decode.json");
    let decode = basalt(&json("basalt_metrics_decode.json"), Some(&slots));
    let d = decode.inference.unwrap();
    assert_eq!(d.activity, Some(Activity::Decode));
    assert_eq!(d.decode_tps, Some(44.3));
    assert_eq!(d.ttft_ms, Some(5540.0));
    assert_eq!(d.context_used, Some(11656));
    assert_eq!(d.requests_running, Some(1));
    assert_eq!(d.draft_acceptance, Some(8.0 / 12.0));
    let e = decode.experts.unwrap();
    assert_eq!(e.hit_rate, Some(0.57));
    assert_eq!(e.disk_bytes, Some(6_933_234_688));
    assert_eq!(e.ram_bytes, Some(0));
    assert_eq!(
        decode.requests.last().unwrap().status,
        RequestStatus::Running
    );

    let after = basalt(&json("basalt_metrics_after.json"), None);
    let r = &after.requests[0];
    assert_eq!(r.output_tokens, Some(300));
    assert_eq!(r.decode_tps, Some(77.2));
    assert_eq!(r.ttft_ms, Some(5540.0));
    assert_eq!(after.inference.unwrap().activity, Some(Activity::Idle));
}

#[test]
fn il_flusso_di_basalt_ha_la_stessa_forma() {
    let idle = basalt(&json("basalt_state_stream.json"), None);
    let i = idle.inference.unwrap();
    assert_eq!(i.activity, Some(Activity::Idle));
    assert_eq!(i.decode_tps, None);
    assert!(idle.experts.unwrap().vram_bytes.unwrap() > 0);
}

#[test]
fn senza_dati_non_si_inventa_nulla() {
    let empty = basalt(&serde_json::json!({}), None);
    assert!(empty.inference.is_none() && empty.experts.is_none());
}

#[test]
fn basalt_slot_cache_record_e_mappa() {
    let slots = json("basalt_slots_decode.json");
    let decode = basalt(&json("basalt_metrics_decode.json"), Some(&slots));
    let s = &decode.slots.unwrap()[0];
    assert_eq!(s.state, SlotState::Decode);
    assert_eq!((s.generated, s.max_tokens), (Some(42), Some(300)));
    assert_eq!(s.vram_hit_rate, Some(0.57));
    let e = decode.experts.unwrap();
    assert_eq!((e.total, e.on_disk), (Some(10240), Some(6943)));
    assert_eq!(
        (e.cpu_hit_rate, e.lookups_per_sec),
        (Some(0.43), Some(13919.0))
    );
    assert_eq!(decode.vram_parts.unwrap().experts, Some(3_202_351_104));
    assert_eq!(decode.conversation_cache.unwrap().budget_bytes, Some(0));

    let records = basalt_records(&serde_json::json!({
        "best": { "decode": { "tok_s": 96.1, "time": 10.0, "output_tokens": 256 } },
        "totals": { "since": 0, "requests": 2, "prompt": 30, "reused": 4, "written": 8,
                    "prompt_ms": 1.0, "decode_ms": 2.0, "cost_usd": 3.0 }
    }))
    .unwrap();
    assert_eq!(records.decode.unwrap().tokens, 256);
    assert!(records.prefill.is_none());
    let totals = records.totals.unwrap();
    assert_eq!((totals.requests, totals.reused_tokens), (2, Some(4)));
    assert!(basalt_records(&serde_json::json!({ "best": {} })).is_none());

    let map = basalt_expert_map(&serde_json::json!({ "experts_map": {
        "total": 10240, "tier": [0, 1, 2, 3], "routed": [1.0, 0, 2.5, 0] } }))
    .unwrap();
    assert_eq!(map.tier, [0, 0, 1, 2]);
    // 10240 sono le coppie, non le celle: non restano celle «senza dato»
    assert_eq!(map.total as usize, map.tier.len());
    assert!(basalt_expert_map(&serde_json::json!({ "experts_map": null })).is_none());
}

#[test]
fn le_richieste_dicono_quali_numeri_sono_calcolati() {
    let metrics = serde_json::json!({ "live": {}, "requests": [
        { "time": 1.0, "prompt_tokens": 100, "prompt_ms": 50.0, "drafts_accepted": 1, "drafts_offered": 2 },
        { "time": 2.0 } ] });
    let requests = basalt(&metrics, None).requests;
    assert_eq!(requests[0].derived, ["prefillTps", "draftAcceptance"]);
    assert!(requests[1].derived.is_empty());
}
