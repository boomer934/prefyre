//! Un caso per ogni punto della revisione di B2.
use plancia_core::appsettings;
use plancia_core::runner::effective_args;
use plancia_core::store::corrupted_copies;
use plancia_core::telemetry::adapters::*;
use plancia_core::telemetry::build::redact;
use plancia_core::telemetry::llama::Llama;
use plancia_core::telemetry::logs::Tracker;
use plancia_core::types::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/tests/fixtures/telemetry/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn slots(value: Value) -> Option<LlamaSlots> {
    llama_slots(&value)
}

fn feed(t: &mut Tracker, lines: &[&str]) {
    lines.iter().for_each(|l| t.line(l));
}

const START: &str = "slot launch_slot_: id  0 | task 0 | processing task";
const STOP: &str = "slot      release: id  0 | task 0 | stop processing: n_tokens = 1";

#[test]
fn p1_un_task_che_riparte_da_zero_e_una_richiesta_nuova() {
    let mut t = Tracker::new(1, None);
    feed(&mut t, &[START, STOP, START, STOP]);
    let ids: Vec<String> = t.requests().map(|r| r.id).collect();
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
}

#[test]
fn p2_la_richiesta_di_un_motore_agganciato_finisce() {
    let (mut llama, mut t) = (Llama::default(), Tracker::new(1, Some(0.0)));
    let mut read = |name: &str| {
        llama
            .reading(&mut t, false, slots(fixture(name)), None, Instant::now())
            .requests
    };
    let prefill = read("llama_slots_prefill.json");
    assert_eq!(
        prefill[0].prompt_tokens, None,
        "i token letti non sono il totale"
    );
    assert!(!prefill[0].at.starts_with("1970"), "non l'avvio del motore");
    let decode = read("llama_slots_decode.json");
    assert_eq!(decode[0].prompt_tokens, Some(17411));
    assert_eq!(decode[0].id, prefill[0].id);
    let after = read("llama_slots_after.json");
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].status, RequestStatus::Done);
    assert_eq!(after[0].id, prefill[0].id);
    assert!(read("llama_slots_after.json").is_empty());
}

#[test]
fn p3_basalt_tiene_lo_stesso_id_dall_inizio_alla_fine() {
    let running = basalt(
        &fixture("basalt_metrics_decode.json"),
        Some(&fixture("basalt_slots_decode.json")),
    );
    let after = basalt(&fixture("basalt_metrics_after.json"), None);
    let running = running.requests.last().unwrap();
    assert_eq!(running.status, RequestStatus::Running);
    assert!(
        after.requests.iter().any(|r| r.id == running.id),
        "{} non è fra le finite",
        running.id
    );
}

#[test]
fn p4_le_annullate_non_sono_completate() {
    let mut metrics = fixture("basalt_metrics_after.json");
    for finish in ["cancel", "disconnect"] {
        metrics["requests"][0]["finish"] = json!(finish);
        let r = &basalt(&metrics, None).requests[0];
        assert_eq!(r.status, RequestStatus::Cancelled, "{finish}");
    }
    let mut t = Tracker::new(1, None);
    feed(
        &mut t,
        &[START, "srv  operator(): cancel task, id_task = 0"],
    );
    let all: Vec<RequestRecord> = t.requests().collect();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].status, RequestStatus::Cancelled);
}

#[test]
fn p5_senza_saperlo_l_attivita_non_si_inventa() {
    let mut t = Tracker::new(1, None);
    let strata = slots(json!([{"id":0,"n_ctx":4096,"is_processing":true}]));
    let r = Llama::default().reading(&mut t, false, strata, None, Instant::now());
    assert_eq!(r.inference.unwrap().activity, None);
    assert!(r.requests.is_empty());
    let r = Llama::default().reading(&mut t, true, None, None, Instant::now());
    assert_eq!(
        r.inference.unwrap().activity,
        None,
        "senza /slots non è «inattivo»"
    );
    // nessuna fonte: nessun campione
    let r = Llama::default().reading(&mut t, false, None, None, Instant::now());
    assert!(r.inference.is_none());
    let mut metrics = fixture("basalt_metrics_idle.json");
    for state in ["loading", "asleep", "unloaded"] {
        metrics["live"]["state"] = json!(state);
        let sample = basalt(&metrics, None).inference.unwrap();
        assert_eq!(sample.activity, None, "{state}");
    }
}

#[test]
fn p6_il_registro_muto_scade() {
    let mut t = Tracker::new(1, None);
    feed(
        &mut t,
        &[
            START,
            "slot print_timing: id  0 | task 0 | n_gen =    169, tg =  55.73 t/s, tg_3s =  56.06 t/s",
        ],
    );
    let mut llama = Llama::default();
    let now = llama
        .reading(&mut t, true, None, None, Instant::now())
        .inference
        .unwrap();
    assert_eq!(now.decode_tps, Some(56.06));
    let later = Instant::now() + Duration::from_secs(10);
    let stale = llama
        .reading(&mut t, true, None, None, later)
        .inference
        .unwrap();
    assert_eq!((stale.activity, stale.decode_tps), (None, None));
}

#[test]
fn r4_l_arretrato_non_vale_come_recente() {
    let mut t = Tracker::new(1, Some(0.0));
    t.backlog = true;
    feed(
        &mut t,
        &[
            "0.01.000.000 I slot launch_slot_: id  0 | task 0 | processing task",
            "0.02.000.000 I slot print_timing: id  0 | task 0 | n_gen = 9, tg_3s =  56.06 t/s",
        ],
    );
    t.backlog = false;
    let r = Llama::default().reading(&mut t, true, None, None, Instant::now());
    // contratto nuovo: il campione c’è, ma l’arretrato non dice cosa fa il motore
    let i = r.inference.unwrap();
    assert_eq!(
        (i.activity, i.decode_tps, i.requests_running),
        (None, None, Some(0))
    );
}

#[test]
fn t1_la_riga_di_chiusura_letta_dopo_gli_slot_vale() {
    let mut t = Tracker::new(1, None);
    feed(&mut t, &[START]);
    let mut llama = Llama::default();
    let free = || slots(json!([{"id":0,"n_ctx":4096,"is_processing":false}]));
    let later = Instant::now() + Duration::from_secs(8);
    // slot già libero, ma il registro è stato letto un attimo prima
    llama.reading(&mut t, true, free(), None, later);
    feed(
        &mut t,
        &[
            "slot print_timing: id  0 | task 0 |        eval time =    4000.00 ms /    40 tokens (  100.00 ms per token,    10.00 tokens per second)",
            STOP,
        ],
    );
    let all = llama.reading(&mut t, true, free(), None, later).requests;
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].status, RequestStatus::Done);
    assert_eq!(all[0].output_tokens, Some(40));
    assert_eq!(all[0].decode_tps, Some(10.0));
}

#[test]
fn t1_senza_riga_di_chiusura_si_annulla_alla_seconda_lettura() {
    let mut t = Tracker::new(1, None);
    feed(&mut t, &[START]);
    let mut llama = Llama::default();
    let later = Instant::now() + Duration::from_secs(8);
    let mut status = || {
        let free = slots(json!([{"id":0,"n_ctx":4096,"is_processing":false}]));
        llama.reading(&mut t, true, free, None, later).requests[0].status
    };
    assert_eq!(status(), RequestStatus::Running);
    assert_eq!(status(), RequestStatus::Cancelled);
}

#[test]
fn p9_l_avanzamento_ricavato_e_dichiarato() {
    let mut t = Tracker::new(1, None);
    feed(
        &mut t,
        &[
            START,
            "slot update_slots: id  0 | task 0 | task.n_tokens = 100",
            "slot update_slots: id  0 | task 0 | cached n_tokens = 50",
        ],
    );
    let i = Llama::default()
        .reading(&mut t, true, None, None, Instant::now())
        .inference
        .unwrap();
    assert_eq!(i.prefill_progress, Some(0.5));
    assert!(i.derived.contains(&"prefillProgress".to_string()));
}

#[test]
fn p11_le_impostazioni_non_valide_si_conservano() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("settings.json"), "{rotto").unwrap();
    assert_eq!(appsettings::load(dir.path()), AppSettings::default());
    let copies = corrupted_copies(dir.path());
    assert_eq!(copies.len(), 1);
    assert_eq!(std::fs::read_to_string(&copies[0]).unwrap(), "{rotto");
}

#[test]
fn p15_piu_slot_non_si_mescolano() {
    let two = json!([
        {"n_ctx":8000,"n_prompt_tokens":10,"is_processing":false},
        {"n_ctx":8000,"n_prompt_tokens":20,"is_processing":true,"id_task":1,
         "next_token":[{"n_decoded":0}]},
    ]);
    let total = |log: &[&str]| {
        let mut t = Tracker::new(1, None);
        feed(&mut t, log);
        Llama::default()
            .reading(&mut t, true, slots(two.clone()), None, Instant::now())
            .inference
            .unwrap()
    };
    // non si sa se il contesto è condiviso: niente totale
    assert_eq!(total(&[]).context_total, None);
    assert_eq!(
        total(&["n_slots = 2, kv_unified = 'true'"]).context_total,
        Some(8000)
    );
    assert_eq!(
        total(&["n_slots = 2, kv_unified = 'false'"]).context_total,
        Some(16000)
    );
    // il registro dell'altra richiesta (task 2) non finisce su quella mostrata (task 1)
    let other = total(&[
        "id  1 | task 2 | processing task",
        "id  1 | task 2 | prompt processing, n_tokens = 5, progress = 0.90, t = 1 s / 100.00 tokens per second",
    ]);
    assert_eq!((other.prefill_progress, other.prefill_tps), (None, None));
}

#[test]
fn p16_verbosita_bassa_resta_e_hft_si_nasconde() {
    let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let low = args(&["-lv", "1"]);
    assert_eq!(effective_args(EngineKind::Llamacpp, "x.exe", &low), low);
    assert_eq!(
        redact(args(&["-hft", "hf_abc", "-hft=hf_abc"])),
        args(&["-hft", "***", "-hft=***"])
    );
}

#[test]
fn p8_la_cartella_dei_prompt_si_toglie() {
    let args: Vec<String> = [
        "--log-prompts-dir",
        "C:\\p",
        "--log-prompts-dir=C:\\q",
        "-c",
        "1",
    ]
    .map(String::from)
    .into();
    assert_eq!(
        effective_args(EngineKind::Llamacpp, "x.exe", &args),
        ["-c", "1"]
    );
}

#[test]
fn p17_l_arretrato_senza_ora_non_e_nuovo() {
    let mut t = Tracker::new(1, None);
    t.backlog = true;
    feed(
        &mut t,
        &[
            START,
            STOP,
            "[fermion] POST /v1/chat/completions 200 · 5 in · 2 out · 1.0s",
        ],
    );
    assert_eq!(t.requests().count(), 0);
}

#[test]
fn l_annullata_ha_la_durata_scritta_nel_registro() {
    let mut t = Tracker::new(1, None);
    feed(
        &mut t,
        &[
            "1.00.109.463 I slot launch_slot_: id  0 | task 1782 | processing task, is_child = 0",
            "2.55.294.964 W srv          stop: cancel task, id_task = 1782",
        ],
    );
    let r = t.requests().next().unwrap();
    assert_eq!(r.duration_ms, Some(115_185.0));
    assert_eq!(r.derived, ["durationMs"]);
    // il registro non dice i token in ingresso: restano ignoti
    assert_eq!(r.prompt_tokens, None);

    let mut t = Tracker::new(1, None);
    feed(
        &mut t,
        &[
            "slot launch_slot_: id  0 | task 0 | processing task, is_child = 0",
            "slot   operator(): id  0 | task 0 | new prompt, n_ctx_slot = 32768, n_keep = 4, task.n_tokens = 5882",
            "srv          stop: cancel task, id_task = 0",
        ],
    );
    let r = t.requests().next().unwrap();
    // senza orari niente durata; i token scritti nel registro si leggono
    assert_eq!((r.duration_ms, r.prompt_tokens), (None, Some(5882)));
    assert!(r.derived.is_empty());
}
