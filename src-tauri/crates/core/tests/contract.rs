//! Scrive in `src/lib/contract.samples.ts` esempi di ogni tipo come li serializza
//! il core, annotati con `satisfies`: se nomi, campi o `null` divergono da
//! `contract.ts`, `npm run typecheck` fallisce. Questa prova fallisce se il file
//! non corrisponde al core; si rigenera con `UPDATE_CONTRACT=1 cargo test`.
use plancia_core::types::*;
use serde::Serialize;
use std::fmt::Write;
use std::path::Path;

struct File {
    out: String,
    count: usize,
}

impl File {
    fn sample<T: Serialize>(&mut self, ts: &str, value: T) {
        self.count += 1;
        let json = serde_json::to_string_pretty(&value).unwrap();
        let _ = write!(
            self.out,
            "\nexport const s{} = {json} satisfies {ts};\n",
            self.count
        );
    }

    /** Controlla nei due sensi che le stringhe di un'unione siano le stesse. */
    fn union<T: Serialize>(&mut self, ts: &str, all: &[T]) {
        self.count += 1;
        let keys: Vec<String> = all
            .iter()
            .map(|v| format!("  {}: true,", serde_json::to_string(v).unwrap()))
            .collect();
        let _ = write!(
            self.out,
            "\nexport const s{} = {{\n{}\n}} satisfies Record<{ts}, true>;\n",
            self.count,
            keys.join("\n")
        );
    }
}

/**
 * Tutte le varianti di un enum: il `match` senza caso di riserva non compila se
 * il core ne aggiunge una che qui manca.
 */
macro_rules! variants {
    ($kind:ident: $($variant:ident),+) => {{
        let _complete = |value: $kind| match value {
            $($kind::$variant => ()),+
        };
        &[$($kind::$variant),+]
    }};
}

fn s(text: &str) -> String {
    text.to_string()
}

fn manifest(full: bool) -> ModelManifest {
    let some = |v: &str| full.then(|| s(v));
    ModelManifest {
        schema_version: 1,
        id: s("m"),
        name: s("M"),
        description: some("d"),
        engine: EngineKind::Llamacpp,
        model_files: vec![s("a.gguf")],
        engine_config_path: some("c"),
        launch: LaunchSpec {
            exe: s("e"),
            args: vec![s("-m")],
            cwd: some("c"),
            env: [(s("A"), s("b"))].into(),
        },
        endpoint: Endpoint {
            host: s("127.0.0.1"),
            port: 8080,
            health_path: s("/health"),
            served_model: s("m"),
            openai: true,
            anthropic: false,
        },
        settings: settings(full),
        capabilities: Capabilities::default(),
        quantization: some("Q4"),
        tags: vec![s("t")],
    }
}

fn settings(full: bool) -> ModelSettings {
    if !full {
        return ModelSettings::default();
    }
    ModelSettings {
        context_tokens: Some(1),
        kv_type: Some(s("q8_0")),
        temperature: Some(0.5),
        top_p: Some(0.9),
        top_k: Some(40),
        min_p: Some(0.1),
        reasoning_effort: Some(s("low")),
        max_output_tokens: Some(1),
        port: Some(8080),
    }
}

fn entry(full: bool) -> ModelEntry {
    ModelEntry {
        manifest: manifest(full),
        issues: vec![
            Issue::warning(IssueCode::MemoryRisk, "m", ""),
            Issue::blocking(IssueCode::EngineMissing, "m", "f"),
        ],
        startable: true,
        favorite: false,
        // gli stessi nomi che il catalogo può dichiarare modificabili
        editable_settings: serde_json::to_value(settings(true))
            .unwrap()
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect(),
        size_bytes: full.then_some(1),
        last_used_at: full.then(|| s("t")),
        last_tested_at: full.then(|| s("t")),
        best_decode_tps: full.then_some(1.0),
    }
}

fn tick(full: bool) -> TelemetryTick {
    let n = full.then_some(1.0);
    let u = full.then_some(1u64);
    let w = full.then_some(1u32);
    let t = |v: &str| full.then(|| s(v));
    TelemetryTick {
        at: s("t"),
        gpu: Some(GpuSample {
            name: s("g"),
            driver: s("d"),
            cuda: t("13"),
            temp_c: n,
            util_pct: n,
            power_w: n,
            power_limit_w: n,
            vram_used_bytes: u,
            vram_total_bytes: u,
            core_mhz: w,
            mem_mhz: w,
            fan_pct: w,
            throttle: t("x"),
            pcie_rx_bytes_per_sec: n,
            pcie_tx_bytes_per_sec: n,
            vram_parts: full.then_some(VramParts {
                experts: u,
                kv: u,
                other: u,
            }),
        }),
        system: SystemSample {
            cpu_pct: 1.0,
            ram_used_bytes: 1,
            ram_total_bytes: 2,
            disk_read_bytes_per_sec: n,
        },
        inference: Some(InferenceSample {
            activity: full.then_some(Activity::Decode),
            decode_tps: n,
            prefill_tps: n,
            prefill_progress: n,
            ttft_ms: n,
            context_used: u,
            context_total: u,
            requests_running: w,
            requests_waiting: w,
            draft_acceptance: n,
            derived: vec![s("ttftMs")],
        }),
        experts: Some(ExpertSample {
            vram_bytes: u,
            ram_bytes: u,
            disk_bytes: u,
            hit_rate: n,
            total: u,
            on_disk: u,
            cpu_hit_rate: n,
            peer_hit_rate: n,
            pcie_share: n,
            ssd_share: n,
            lookups_per_sec: n,
        }),
        slots: Some(vec![SlotSample {
            id: 0,
            state: SlotState::Idle,
            prompt_tokens: u,
            prefill_done: u,
            cached_tokens: u,
            generated: u,
            max_tokens: u,
            tps: n,
            context_used: u,
            context_total: u,
            draft_length: n,
            vram_hit_rate: n,
        }]),
        conversation_cache: Some(ConversationCacheSample {
            parked: u,
            bytes: u,
            budget_bytes: u,
            evictions: u,
            restores: u,
            restored_tokens: u,
            disk_conversations: u,
            disk_bytes: u,
            disk_budget_bytes: u,
        }),
    }
}

fn generate() -> String {
    let mut f = File {
        out: String::new(),
        count: 0,
    };
    f.union(
        "EngineKind",
        variants!(EngineKind: Basalt, Llamacpp, Fermion, Strata, Ollama, Custom),
    );
    f.union(
        "IssueCode",
        variants!(IssueCode: ModelFileMissing, ModelPartMissing, EngineMissing, ConfigInvalid, PortConflict, MemoryRisk, NeverTested, LastStartFailed),
    );
    f.union("Issue['severity']", variants!(Severity: Blocking, Warning));
    f.union("Activity", variants!(Activity: Idle, Prefill, Decode));
    f.union(
        "SlotSample['state']",
        variants!(SlotState: Idle, Prefill, Decode, Preempted),
    );
    f.union(
        "RequestRecord['status']",
        variants!(RequestStatus: Running, Done, Error, Cancelled),
    );
    f.union(
        "HarnessId",
        variants!(HarnessId: ClaudeCode, Opencode, DeepseekHarness, Antigravity, Hermes),
    );
    f.union(
        "HarnessInfo['mode']",
        variants!(HarnessMode: Embedded, Window),
    );
    f.union(
        "HarnessInfo['localModels']",
        variants!(LocalModels: Supported, Unsupported, Unknown),
    );
    f.union(
        "HarnessInfo['link']",
        variants!(HarnessLink: Session, Config, None),
    );
    f.union(
        "AppSettings['motion']",
        variants!(Motion: Full, Reduced, System),
    );

    // ogni struttura due volte: con tutti i valori e con tutti i `null`
    for full in [true, false] {
        let n = full.then_some(1.0);
        let u = full.then_some(1u64);
        let t = |v: &str| full.then(|| s(v));
        f.sample("ModelEntry", entry(full));
        f.union("keyof ModelSettings", &entry(full).editable_settings);
        let m = serde_json::to_value(manifest(full)).unwrap();
        // i letterali (`schemaVersion`, `host`, `engine`) si allargano nel JSON
        f.sample("ModelManifest", m);
        f.sample(
            "Issue",
            Issue::blocking(IssueCode::EngineMissing, "m", if full { "f" } else { "" }),
        );
        f.sample(
            "DiscoveredModel",
            DiscoveredModel {
                path: s("p"),
                engine_guess: EngineKind::Llamacpp,
                size_bytes: 1,
                suggested_manifest: full.then(|| manifest(true)),
                unavailable_reason: t("r"),
            },
        );
        f.sample(
            "Omit<ExternalEngine, 'engine'> & { engine: string }",
            ExternalEngine {
                pid: 1,
                engine: EngineKind::Ollama,
                port: 1,
                served_model: t("m"),
                matched_model_id: t("m"),
            },
        );
        let at = tick(full);
        f.sample("Events['telemetry://tick']", &at);
        f.sample(
            "Omit<InferenceSample, 'activity'> & { activity: string | null }",
            &at.inference,
        );
        f.sample(
            "Omit<SlotSample, 'state'> & { state: string }",
            &at.slots.as_ref().unwrap()[0],
        );
        f.sample(
            "Omit<BuildInfo, 'engine' | 'details'> & { engine: string; details: string[][] }",
            BuildInfo {
                engine: EngineKind::Basalt,
                version: t("1"),
                commit: t("c"),
                exe_path: s("e"),
                config_path: t("c"),
                effective_args: vec![s("a")],
                details: vec![(s("k"), s("v"))],
            },
        );
        f.sample(
            "Omit<RequestRecord, 'status'> & { status: string }",
            RequestRecord {
                id: s("r"),
                at: s("t"),
                prompt_tokens: u,
                output_tokens: u,
                prefill_tps: n,
                decode_tps: n,
                ttft_ms: n,
                duration_ms: n,
                status: RequestStatus::Done,
                cached_tokens: u,
                draft_acceptance: n,
                finish_reason: t("stop"),
                hit_rate: n,
                path: t("/v1"),
                derived: vec![s("durationMs")],
            },
        );
        f.sample(
            "BenchResult",
            BenchResult {
                id: s("b"),
                model_id: s("m"),
                at: s("t"),
                engine_version: t("1"),
                prompt_tokens: 1,
                output_tokens: 1,
                prefill_tps: n,
                decode_tps: n,
                ttft_ms: n,
                peak_temp_c: n,
                peak_vram_bytes: u,
                derived: vec![s("ttftMs")],
                prompt_version: full.then_some(2),
            },
        );
        f.sample(
            "EngineRecords",
            EngineRecords {
                decode: full.then(|| EngineRecordEntry {
                    tps: 1.0,
                    tokens: 1,
                    at: s("t"),
                }),
                prefill: None,
                totals: full.then(|| EngineTotals {
                    since: t("t"),
                    requests: 1,
                    prompt_tokens: 1,
                    reused_tokens: u,
                    output_tokens: 1,
                    prompt_ms: n,
                    decode_ms: n,
                }),
            },
        );
        f.sample(
            "EngineRecords['totals']",
            Some(EngineTotals {
                since: t("t"),
                requests: 1,
                prompt_tokens: 1,
                reused_tokens: u,
                output_tokens: 1,
                prompt_ms: n,
                decode_ms: n,
            }),
        );
        f.sample(
            "Omit<HarnessInfo, 'id' | 'mode' | 'localModels' | 'link'> & Record<'id' | 'mode' | 'localModels' | 'link', string>",
            HarnessInfo {
                id: HarnessId::ClaudeCode,
                name: s("n"),
                installed: true,
                version: t("1"),
                exe_path: t("e"),
                mode: HarnessMode::Embedded,
                local_models: LocalModels::Supported,
                link: HarnessLink::Session,
                configured_for_model_id: t("m"),
                note: t("n"),
            },
        );
        f.sample(
            "Omit<TerminalSession, 'harnessId'> & { harnessId: string }",
            TerminalSession {
                id: s("t"),
                harness_id: HarnessId::Hermes,
                model_id: t("m"),
                cwd: s("c"),
                started_at: s("t"),
                alive: true,
            },
        );
        f.sample(
            "Events['terminal://exit']",
            TerminalExit {
                id: s("t"),
                exit_code: full.then_some(0),
            },
        );
        f.sample(
            "Events['chat://delta']",
            ChatDelta {
                chat_id: s("c"),
                text: s("x"),
                reasoning: false,
                done: true,
                error: t("e"),
            },
        );
        let mut app = AppSettings::default();
        app.theme.custom = full.then(|| CustomTheme {
            from: s("#000000"),
            to: s("#ffffff"),
            angle_deg: 90.0,
        });
        f.sample("Omit<AppSettings, 'motion'> & { motion: string }", app);
        f.sample("AppError", {
            let e = AppError::new("io", "m");
            if full {
                e.detail("d")
            } else {
                e
            }
        });
    }
    f.sample(
        "Events['terminal://data']",
        TerminalData {
            id: s("t"),
            data_base64: s("eA=="),
        },
    );
    f.sample(
        "Events['bench://progress']",
        BenchProgress {
            model_id: s("m"),
            phase: s("p"),
            progress: 0.5,
        },
    );
    f.sample(
        "ExpertMap",
        ExpertMap {
            total: 1,
            tier: vec![0],
            routed: vec![1.0],
        },
    );
    f.sample(
        "Omit<HarnessSetupPreview, 'harnessId'> & { harnessId: string }",
        HarnessSetupPreview {
            harness_id: HarnessId::Opencode,
            model_id: s("m"),
            files: vec![FileDiff {
                path: s("p"),
                diff: s("d"),
            }],
            token: s("t"),
        },
    );
    // lo stato ha forme diverse: ogni variante va contro la sua
    let states = [
        RunState::Idle,
        RunState::Starting {
            model_id: s("m"),
            started_at: s("t"),
            phase: s("p"),
            progress: None,
        },
        RunState::Starting {
            model_id: s("m"),
            started_at: s("t"),
            phase: s("p"),
            progress: Some(0.5),
        },
        RunState::Ready {
            model_id: None,
            started_at: s("t"),
            ready_at: None,
            port: 1,
            pid: 1,
            owned: false,
        },
        RunState::Ready {
            model_id: Some(s("m")),
            started_at: s("t"),
            ready_at: Some(s("t")),
            port: 1,
            pid: 1,
            owned: true,
        },
        RunState::Stopping { model_id: s("m") },
        RunState::Failed {
            model_id: s("m"),
            message: s("x"),
            exit_code: None,
            log_tail: vec![s("l")],
        },
        RunState::Failed {
            model_id: s("m"),
            message: s("x"),
            exit_code: Some(1),
            log_tail: vec![],
        },
    ];
    for state in states {
        // anche qui: uno stato nuovo del core va aggiunto all'elenco sopra
        match state {
            RunState::Idle
            | RunState::Starting { .. }
            | RunState::Ready { .. }
            | RunState::Stopping { .. }
            | RunState::Failed { .. } => {}
        }
        let json = serde_json::to_value(&state).unwrap();
        let tag = json["state"].as_str().unwrap().to_string();
        f.sample(
            &format!(
                "Omit<Extract<RunState, {{ state: '{tag}' }}>, 'state'> & {{ state: string }}"
            ),
            json,
        );
    }
    f.union(
        "RunState['state']",
        &["idle", "starting", "ready", "stopping", "failed"],
    );

    let mut names: Vec<&str> = f
        .out
        .lines()
        .filter_map(|l| l.split_once(" satisfies "))
        .flat_map(|(_, t)| t.split(|c: char| !c.is_ascii_alphanumeric()))
        .filter(|w| {
            w.starts_with(|c: char| c.is_ascii_uppercase())
                && !["Omit", "Record", "Extract"].contains(w)
        })
        .collect();
    names.sort_unstable();
    names.dedup();
    format!(
        "// Generato da src-tauri/crates/core/tests/contract.rs: non modificare a mano.\nimport type {{\n  {},\n}} from './contract';\n{}",
        names.join(",\n  "),
        f.out
    )
}

#[test]
fn gli_esempi_del_core_corrispondono_al_file_controllato_da_typescript() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../src/lib/contract.samples.ts");
    let want = generate();
    if std::env::var_os("UPDATE_CONTRACT").is_some() {
        std::fs::write(&path, &want).unwrap();
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have.replace('\r', "") == want,
        "src/lib/contract.samples.ts non corrisponde al core: \
         UPDATE_CONTRACT=1 cargo test -p plancia-core --test contract, poi npm run typecheck"
    );
}
