use plancia_core::brand;
use plancia_core::catalog::{Catalog, Dirs, Probe, Saved};
use plancia_core::types::*;
use std::path::PathBuf;

struct Env {
    _dir: tempfile::TempDir,
    root: PathBuf,
    catalog: Catalog,
}

fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Città nuova");
    std::fs::create_dir_all(&root).unwrap();
    let catalog = Catalog::new(Dirs {
        home: root.clone(),
        data: root.join(brand::DATA_DIR),
    });
    Env {
        _dir: dir,
        root,
        catalog,
    }
}

impl Env {
    fn file(&self, name: &str) -> String {
        let path = self.root.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"x").unwrap();
        path.to_str().unwrap().into()
    }
    fn manifest(&self, id: &str) -> ModelManifest {
        ModelManifest {
            schema_version: 1,
            id: id.into(),
            name: id.into(),
            description: None,
            engine: EngineKind::Llamacpp,
            model_files: vec![self.file("m/modello.gguf")],
            engine_config_path: None,
            launch: LaunchSpec {
                exe: self.file("bin/llama-server.exe"),
                args: vec![
                    "-m".into(),
                    "x".into(),
                    "--port".into(),
                    "8099".into(),
                    "-c".into(),
                    "4096".into(),
                ],
                cwd: None,
                env: Default::default(),
            },
            endpoint: Endpoint {
                host: "127.0.0.1".into(),
                port: 8099,
                health_path: "/health".into(),
                served_model: id.into(),
                openai: true,
                anthropic: true,
            },
            settings: ModelSettings {
                context_tokens: Some(4096),
                ..Default::default()
            },
            capabilities: Default::default(),
            quantization: None,
            tags: vec![],
        }
    }
    fn entry(&self, id: &str, probe: &Probe) -> ModelEntry {
        self.catalog
            .entries(probe)
            .into_iter()
            .find(|e| e.manifest.id == id)
            .unwrap()
    }
}

fn codes(entry: &ModelEntry) -> Vec<IssueCode> {
    entry.issues.iter().map(|i| i.code).collect()
}

#[test]
fn modello_integro_mai_provato_ma_avviabile() {
    let e = env();
    e.catalog.save(&e.manifest("a")).unwrap();
    let entry = e.entry("a", &Probe::default());
    assert_eq!(codes(&entry), [IssueCode::NeverTested]);
    assert!(entry.startable);
    assert_eq!(entry.size_bytes, Some(1));
    e.catalog.record_start("a", None).unwrap();
    let entry = e.entry("a", &Probe::default());
    assert!(codes(&entry).is_empty());
    assert!(entry.last_used_at.is_some());
}

#[test]
fn file_parte_e_motore_mancanti() {
    let e = env();
    let mut m = e.manifest("a");
    m.model_files = vec![e.root.join("assente.gguf").to_str().unwrap().into()];
    e.catalog.save(&m).unwrap();
    let mut split = e.manifest("b");
    split.model_files = vec![
        e.file("m/x-00001-of-00002.gguf"),
        e.root
            .join("m/x-00002-of-00002.gguf")
            .to_str()
            .unwrap()
            .into(),
    ];
    e.catalog.save(&split).unwrap();
    let mut engine = e.manifest("c");
    engine
        .launch
        .args
        .extend(["--python".into(), r"C:\niente\python.exe".into()]);
    e.catalog.save(&engine).unwrap();

    let p = Probe::default();
    for (id, code) in [
        ("a", IssueCode::ModelFileMissing),
        ("b", IssueCode::ModelPartMissing),
        ("c", IssueCode::EngineMissing),
    ] {
        let entry = e.entry(id, &p);
        assert!(codes(&entry).contains(&code), "{id}: {:?}", entry.issues);
        assert!(!entry.startable);
        assert!(entry
            .issues
            .iter()
            .all(|i| !i.message.is_empty() && i.fix.is_some()));
    }
}

#[test]
fn porta_memoria_e_avvio_fallito() {
    let e = env();
    e.catalog.save(&e.manifest("a")).unwrap();
    e.catalog.record_start("a", Some("esploso")).unwrap();
    let entry = e.entry(
        "a",
        &Probe {
            busy_ports: vec![8099],
            vram_bytes: Some(0),
            ram_bytes: Some(1),
            free: plancia_core::memory::Free {
                ram: Some(1),
                vram: Some(0),
            },
            running: None,
        },
    );
    assert_eq!(
        codes(&entry),
        [
            IssueCode::PortConflict,
            IssueCode::MemoryRisk,
            IssueCode::LastStartFailed,
            IssueCode::NeverTested
        ]
    );
    assert!(!entry.startable, "porta occupata: bloccante");
}

#[test]
fn manifesto_rotto_resta_visibile() {
    let e = env();
    std::fs::create_dir_all(e.root.join(brand::DATA_DIR).join("models")).unwrap();
    std::fs::write(
        e.root.join(brand::DATA_DIR).join("models/rotto.json"),
        "\u{feff}{ no",
    )
    .unwrap();
    let entry = e.entry("rotto", &Probe::default());
    assert_eq!(codes(&entry), [IssueCode::ConfigInvalid]);
    assert!(!entry.startable);
}

#[test]
fn salvataggio_idempotente_e_rimozione_senza_toccare_i_pesi() {
    let e = env();
    let m = e.manifest("a");
    assert_eq!(e.catalog.save(&m).unwrap(), Saved::Created);
    assert_eq!(e.catalog.save(&m).unwrap(), Saved::Unchanged);
    let mut changed = m.clone();
    changed.name = "Altro".into();
    assert_eq!(e.catalog.save(&changed).unwrap(), Saved::Updated);
    e.catalog.set_favorite("a", true).unwrap();
    assert!(e.entry("a", &Probe::default()).favorite);
    e.catalog.remove("a").unwrap();
    assert!(e.catalog.entries(&Probe::default()).is_empty());
    assert!(std::path::Path::new(&m.model_files[0]).exists());
    assert_eq!(e.catalog.get("a").unwrap_err().code, "not-found");
    assert_eq!(e.catalog.get("../su").unwrap_err().code, "config-invalid");
}

#[test]
fn impostazioni_con_backup_e_ripristino() {
    let e = env();
    let m = e.manifest("a");
    e.catalog.save(&m).unwrap();
    let settings = ModelSettings {
        context_tokens: Some(8192),
        temperature: Some(0.3),
        ..Default::default()
    };
    let new = e.catalog.update_settings("a", &settings).unwrap();
    assert_eq!(
        new.launch.args,
        ["-m", "x", "--port", "8099", "-c", "8192", "--temp", "0.3"]
    );
    assert_eq!(new.settings, settings);
    assert_eq!(e.catalog.restore_settings("a").unwrap(), m);
    assert_eq!(
        e.catalog.restore_settings("a").unwrap_err().code,
        "not-found"
    );
    let bad = ModelSettings {
        top_p: Some(9.0),
        ..m.settings.clone()
    };
    assert_eq!(
        e.catalog.update_settings("a", &bad).unwrap_err().code,
        "config-invalid"
    );
    assert_eq!(e.catalog.get("a").unwrap(), m);
}

#[test]
fn impostazioni_non_supportate_rifiutate() {
    let e = env();
    let mut m = e.manifest("s");
    m.engine = EngineKind::Strata;
    e.catalog.save(&m).unwrap();
    let settings = ModelSettings {
        context_tokens: Some(8192),
        ..Default::default()
    };
    assert_eq!(
        e.catalog.update_settings("s", &settings).unwrap_err().code,
        "unsupported"
    );
}

#[test]
fn sincronizzazione_importa_aggiorna_e_rispetta_utente() {
    let e = env();
    e.file(r"llm\bin\llama-server.exe");
    let script = e.root.join(r"llm\start-prova.ps1");
    let write = |ctx: u32| {
        std::fs::write(
            &script,
            format!(
                "& '{}' -m '{}' -c {ctx} --port 8099\n",
                e.file(r"llm\bin\llama-server.exe"),
                e.file("m/p.gguf")
            ),
        )
        .unwrap()
    };
    write(100_000);
    assert_eq!(e.catalog.sync().unwrap().added, ["llama-prova"]);
    assert!(e.catalog.sync().unwrap().added.is_empty());
    write(200_000);
    assert_eq!(e.catalog.sync().unwrap().updated, ["llama-prova"]);
    // modificato dall'utente: la sincronizzazione non lo sovrascrive
    let mut mine = e.catalog.get("llama-prova").unwrap();
    mine.name = "Mio".into();
    e.catalog.save(&mine).unwrap();
    write(300_000);
    assert!(e.catalog.sync().unwrap().updated.is_empty());
    assert_eq!(e.catalog.get("llama-prova").unwrap().name, "Mio");
    // rimosso dall'utente: non ricompare
    e.catalog.remove("llama-prova").unwrap();
    assert!(e.catalog.sync().unwrap().added.is_empty());
}

#[test]
fn scoperta_di_pesi_senza_manifesto() {
    let e = env();
    let m = e.manifest("a");
    e.catalog.save(&m).unwrap();
    e.file(r"llm\bin\llama-server.exe");
    let new = e.file(r"llm\models\Nuovo-Q4_K_M.gguf");
    std::fs::write(&new, header("llama", Some(4096))).unwrap();
    // il motore porta scritte le architetture che conosce
    std::fs::write(e.file(r"llm\bin\llama.dll"), b"\0llama\0").unwrap();
    let odd = e.file(r"llm\models\Strano.gguf");
    std::fs::write(&odd, header("ignota", None)).unwrap();
    e.file(r"llm\models\mmproj-BF16.gguf");
    e.file(r"llm\fork\models\ggml-vocab-llama.gguf");
    e.file(r"llm\models\Grande-00001-of-00002.gguf");
    e.file(r"llm\models\Grande-00002-of-00002.gguf");
    e.file(r"basalt\models\Altro.basalt");
    let found = e.catalog.discover(&[], None);
    let paths: Vec<&str> = found.iter().map(|d| d.path.as_str()).collect();
    assert!(paths.contains(&new.as_str()));
    assert_eq!(found.len(), 4, "{paths:?}");
    let gguf = found.iter().find(|d| d.path == new).unwrap();
    let suggested = gguf.suggested_manifest.as_ref().unwrap();
    plancia_core::manifest::validate(suggested).unwrap();
    assert_eq!(suggested.id, "nuovo-q4-k-m");
    // contesto e architettura vengono dal file
    assert_eq!(suggested.settings.context_tokens, Some(4096));
    assert_eq!(
        suggested.description.as_deref(),
        Some("Architettura llama · contesto massimo del modello: 4096")
    );
    assert_eq!(gguf.unavailable_reason, None);
    let odd = found.iter().find(|d| d.path == odd).unwrap();
    assert!(odd.suggested_manifest.is_none());
    assert!(odd
        .unavailable_reason
        .as_ref()
        .unwrap()
        .contains("\"ignota\""));
    // non è un GGUF: lo dice, senza inventare un profilo
    let grande = found.iter().find(|d| d.path.contains("Grande")).unwrap();
    assert!(grande.unavailable_reason.as_ref().unwrap().contains("GGUF"));

    // senza contesto nel file il manifesto resta null e non si passa `-c`
    std::fs::write(&new, header("llama", None)).unwrap();
    let found = e.catalog.discover(&[], None);
    let gguf = found.iter().find(|d| d.path == new).unwrap();
    let suggested = gguf.suggested_manifest.as_ref().unwrap();
    assert_eq!(suggested.settings.context_tokens, None);
    assert!(!suggested.launch.args.iter().any(|a| a == "-c"));
}

// un GGUF aggiunto non sostituisce mai un profilo che ha già lo stesso id
#[test]
fn le_cartelle_ripetute_si_leggono_una_volta() {
    let e = env();
    let file = e.file(r"llm\models\nuovo.gguf");
    std::fs::write(&file, header("llama", Some(4096))).unwrap();
    let folder = std::path::Path::new(&file)
        .parent()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let repeated = [
        PathBuf::from(&folder),
        PathBuf::from(folder.to_uppercase()),
        PathBuf::from(format!("{}/", folder.replace('\\', "/"))),
    ];
    let found = e.catalog.discover(&repeated, None);
    assert_eq!(found.len(), 1);
}

#[test]
fn un_modello_nuovo_non_sovrascrive_un_profilo() {
    let e = env();
    e.file(r"llm\bin\llama-server.exe");
    std::fs::write(e.file(r"llm\bin\llama.dll"), b"\0llama\0").unwrap();
    let gguf = |name: &str| {
        std::fs::write(e.file(name), header("llama", None)).unwrap();
    };
    // due cartelle con lo stesso file, due nomi cinesi, il nome di un profilo importato
    gguf(r"llm\models\Uguale.gguf");
    gguf(r"llm\pico\models\Uguale.gguf");
    gguf(r"llm\models\模型.gguf");
    gguf(r"llm\models\数据.gguf");
    gguf(r"llm\models\Importato.gguf");
    let imported = e.manifest("importato");
    e.catalog.save(&imported).unwrap();

    let proposed: Vec<ModelManifest> = e
        .catalog
        .discover(&[], None)
        .into_iter()
        .filter_map(|d| d.suggested_manifest)
        .collect();
    let mut ids: Vec<&str> = proposed.iter().map(|m| m.id.as_str()).collect();
    ids.sort_unstable();
    assert_eq!(
        ids,
        ["importato-2", "modello", "modello-2", "uguale", "uguale-2"]
    );
    for m in &proposed {
        assert_eq!(e.catalog.add(m).unwrap(), Saved::Created);
    }
    assert_eq!(e.catalog.get("importato").unwrap(), imported);

    // l'id preso fra proposta e salvataggio: errore, e il profilo resta
    let mut late = proposed[0].clone();
    late.id = "importato".into();
    let error = e.catalog.add(&late).unwrap_err();
    assert!(error.to_string().contains("Esiste già"), "{error}");
    assert_eq!(e.catalog.get("importato").unwrap(), imported);
    // l'aggiornamento voluto resta
    assert_eq!(e.catalog.save(&late).unwrap(), Saved::Updated);
}

// i nomi grezzi prendono quello scritto nel GGUF, senza cambiare gli id
#[test]
fn il_nome_leggibile_viene_dal_gguf() {
    let e = env();
    let text = |out: &mut Vec<u8>, s: &str| {
        out.extend((s.len() as u64).to_le_bytes());
        out.extend(s.as_bytes());
    };
    let mut bytes = b"GGUF".to_vec();
    bytes.extend(3u32.to_le_bytes());
    bytes.extend(0u64.to_le_bytes());
    bytes.extend(1u64.to_le_bytes());
    text(&mut bytes, "general.name");
    bytes.extend(8u32.to_le_bytes());
    text(&mut bytes, "Modello Leggibile 4B");
    let weights = e.root.join("m.gguf");
    std::fs::write(&weights, bytes).unwrap();
    let add = |id: &str| {
        let mut m = e.manifest(id);
        m.name = id.into();
        m.model_files = vec![weights.to_str().unwrap().into()];
        e.catalog.save(&m).unwrap();
    };
    let names = || -> Vec<(String, String)> {
        e.catalog
            .entries(&Probe::default())
            .into_iter()
            .map(|x| (x.manifest.id, x.manifest.name))
            .collect()
    };
    add("a");
    assert_eq!(names(), [("a".into(), "Modello Leggibile 4B".into())]);
    add("b");
    assert_eq!(
        names(),
        [
            ("a".into(), "Modello Leggibile 4B (a)".into()),
            ("b".into(), "Modello Leggibile 4B (b)".into())
        ]
    );
    assert_eq!(e.catalog.get("a").unwrap().name, "a");
}

/** Intestazione GGUF minima. */
fn header(architecture: &str, context: Option<u32>) -> Vec<u8> {
    let text = |out: &mut Vec<u8>, s: &str| {
        out.extend((s.len() as u64).to_le_bytes());
        out.extend(s.as_bytes());
    };
    let mut out = b"GGUF".to_vec();
    out.extend(3u32.to_le_bytes());
    out.extend(0u64.to_le_bytes());
    out.extend((1 + u64::from(context.is_some())).to_le_bytes());
    text(&mut out, "general.architecture");
    out.extend(8u32.to_le_bytes());
    text(&mut out, architecture);
    if let Some(context) = context {
        text(&mut out, &format!("{architecture}.context_length"));
        out.extend(4u32.to_le_bytes());
        out.extend(context.to_le_bytes());
    }
    out
}

// --- correzioni della revisione ---

// punto 4
#[test]
fn il_ripristino_tocca_solo_le_impostazioni() {
    let e = env();
    let m = e.manifest("a");
    e.catalog.save(&m).unwrap();
    let settings = ModelSettings {
        context_tokens: Some(8192),
        temperature: Some(0.3),
        ..Default::default()
    };
    let mut later = e.catalog.update_settings("a", &settings).unwrap();
    later.name = "Rinominato".into();
    later.endpoint.port = 8200;
    later.launch.args[3] = "8200".into();
    later.launch.args.push("--jinja".into());
    e.catalog.save(&later).unwrap();
    let restored = e.catalog.restore_settings("a").unwrap();
    assert_eq!(restored.name, "Rinominato");
    assert_eq!(restored.endpoint.port, 8200);
    assert_eq!(restored.settings, m.settings);
    assert_eq!(
        restored.launch.args,
        ["-m", "x", "--port", "8200", "-c", "4096", "--jinja"]
    );
}

// punto 7
#[test]
fn stato_illeggibile_conservato_in_copia() {
    let e = env();
    let data = e.root.join(brand::DATA_DIR);
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("state.json"), "{ \"favorites\": [\"a\"], rotto").unwrap();
    e.catalog.save(&e.manifest("a")).unwrap();
    let copies = plancia_core::store::corrupted_copies(&data);
    assert_eq!(copies.len(), 1);
    assert!(std::fs::read_to_string(&copies[0])
        .unwrap()
        .contains("rotto"));
}

// punto 9
#[test]
fn manifesti_pericolosi_rifiutati() {
    let e = env();
    let rejected = |change: &dyn Fn(&mut ModelManifest), word: &str| {
        let mut m = e.manifest("a");
        change(&mut m);
        let error = e.catalog.save(&m).unwrap_err();
        assert_eq!(error.code, "config-invalid", "{word}");
        assert!(error.message.contains(word), "{word}: {}", error.message);
    };
    let big = e.root.join("enorme");
    std::fs::create_dir_all(&big).unwrap();
    for i in 0..600 {
        std::fs::write(big.join(i.to_string()), b"").unwrap();
    }
    rejected(
        &|m| m.model_files = vec![big.to_str().unwrap().into()],
        "troppi file",
    );
    rejected(
        &|m| m.model_files = vec![r"\\server\quota\x.gguf".into()],
        "di rete",
    );
    rejected(
        &|m| m.launch.args.push(r"\\server\quota\x".into()),
        "di rete",
    );
    for exe in [r"C:\m\avvia.bat", r"C:\m\avvia.CMD", r"C:\m\avvia.cmd. "] {
        rejected(&|m| m.launch.exe = exe.into(), ".exe");
    }
    rejected(&|m| m.launch.args[3] = "8100".into(), "porta");
    rejected(&|m| m.launch.args.push("--port=8100".into()), "porta");
    rejected(
        &|m| {
            m.launch
                .env
                .insert("OLLAMA_HOST".into(), "127.0.0.1:8100".into());
        },
        "porta",
    );
}

// punto 11
#[test]
fn le_impostazioni_si_scrivono_sotto_blocco() {
    let e = env();
    let m = e.manifest("a");
    e.catalog.save(&m).unwrap();
    let data = e.root.join(brand::DATA_DIR);
    let held = plancia_core::store::try_lock(&data.join("catalog.lock")).unwrap();
    std::thread::scope(|s| {
        let update = s.spawn(|| {
            let settings = ModelSettings {
                context_tokens: Some(8192),
                ..Default::default()
            };
            e.catalog.update_settings("a", &settings).unwrap()
        });
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(
            !update.is_finished(),
            "ha scritto senza attendere il blocco"
        );
        // modifica di un altro processo, mentre tiene il blocco
        let mut other = m.clone();
        other.name = "Dalla CLI".into();
        std::fs::write(
            data.join("models/a.json"),
            plancia_core::manifest::to_json(&other),
        )
        .unwrap();
        drop(held);
        assert_eq!(update.join().unwrap().name, "Dalla CLI");
    });
}

// contratto: la porta è un'impostazione
#[test]
fn la_porta_si_cambia_insieme_all_argomento() {
    let e = env();
    e.catalog.save(&e.manifest("a")).unwrap();
    let entry = e.catalog.entry("a", &Probe::default()).unwrap();
    assert!(entry.editable_settings.iter().any(|f| f == "port"));
    assert_eq!(entry.manifest.settings.port, Some(8099));
    let mut settings = entry.manifest.settings.clone();
    settings.port = Some(8300);
    let changed = e.catalog.update_settings("a", &settings).unwrap();
    assert_eq!(changed.endpoint.port, 8300);
    assert_eq!(changed.launch.args[3], "8300");
    let restored = e.catalog.restore_settings("a").unwrap();
    assert_eq!(restored, e.manifest("a"));
}

#[test]
fn il_record_di_un_testo_precedente_non_arriva_alla_libreria() {
    let e = env();
    e.catalog.save(&e.manifest("a")).unwrap();
    let data = e.root.join(brand::DATA_DIR);
    std::fs::create_dir_all(&data).unwrap();
    let state = |extra: &str| {
        let text = format!(r#"{{"models":{{"a":{{"bestDecodeTps":201.5{extra}}}}}}}"#);
        std::fs::write(data.join("state.json"), text).unwrap();
    };
    state("");
    assert_eq!(e.entry("a", &Probe::default()).best_decode_tps, None);
    state(r#","bestPrompt":2"#);
    assert_eq!(e.entry("a", &Probe::default()).best_decode_tps, Some(201.5));
}

/** Modello di Ollama su disco, con o senza `PARAMETER num_ctx`. */
fn ollama_on_disk(e: &Env, tag: &str, params: &str) -> ModelManifest {
    let models = e.root.join(r".ollama\models");
    let tags = models.join(r"manifests\registry.ollama.ai\library\prova");
    std::fs::create_dir_all(&tags).unwrap();
    std::fs::create_dir_all(models.join("blobs")).unwrap();
    std::fs::write(models.join(format!(r"blobs\sha256-{tag}")), params).unwrap();
    std::fs::write(
        tags.join(tag),
        format!(r#"{{"layers":[{{"mediaType":"a.params","digest":"sha256:{tag}"}}]}}"#),
    )
    .unwrap();
    let mut m = e.manifest(&format!("ollama-prova-{tag}"));
    m.engine = EngineKind::Ollama;
    m.endpoint.served_model = format!("prova:{tag}");
    m
}

/** Scrive il file come l'avrebbe lasciato la versione precedente. */
fn write_old(e: &Env, m: &ModelManifest) -> std::path::PathBuf {
    let dir = e.root.join(brand::DATA_DIR).join("models");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{}.json", m.id));
    std::fs::write(&path, serde_json::to_string_pretty(m).unwrap()).unwrap();
    path
}

fn entry(e: &Env, id: &str) -> ModelEntry {
    let all = e.catalog.entries(&Probe::default());
    all.into_iter().find(|x| x.manifest.id == id).unwrap()
}

#[test]
fn con_num_ctx_il_contesto_e_in_sola_lettura() {
    let e = env();
    let mut m = ollama_on_disk(&e, "fisso", r#"{"num_ctx":32768}"#);
    m.settings.context_tokens = Some(32_768);
    e.catalog.save(&m).unwrap();
    let shown = entry(&e, &m.id);
    assert_eq!(shown.manifest.settings.context_tokens, Some(32_768));
    assert!(!shown.editable_settings.iter().any(|f| f == "contextTokens"));
    assert!(shown.editable_settings.iter().any(|f| f == "kvType"));

    let mut wanted = shown.manifest.settings.clone();
    wanted.context_tokens = Some(16_384);
    let error = e.catalog.update_settings(&m.id, &wanted).unwrap_err();
    assert!(error.to_string().contains("num_ctx"), "{error}");
    // gli altri campi si cambiano, senza scrivere la variabile del contesto
    wanted.context_tokens = Some(32_768);
    wanted.kv_type = Some("q8_0".into());
    let saved = e.catalog.update_settings(&m.id, &wanted).unwrap();
    assert!(!saved.launch.env.contains_key("OLLAMA_CONTEXT_LENGTH"));
}

#[test]
fn senza_num_ctx_il_contesto_resta_modificabile() {
    let e = env();
    let m = ollama_on_disk(&e, "libero", r#"{"top_k":20}"#);
    e.catalog.save(&m).unwrap();
    assert!(entry(&e, &m.id)
        .editable_settings
        .iter()
        .any(|f| f == "contextTokens"));
    let mut wanted = m.settings.clone();
    wanted.context_tokens = Some(16_384);
    let saved = e.catalog.update_settings(&m.id, &wanted).unwrap();
    assert_eq!(saved.launch.env["OLLAMA_CONTEXT_LENGTH"], "16384");
    e.catalog.sync().unwrap();
    assert_eq!(e.catalog.get(&m.id).unwrap(), saved);
}

#[test]
fn il_manifesto_gia_salvato_si_corregge() {
    let e = env();
    let mut m = ollama_on_disk(&e, "vecchio", r#"{"num_ctx":32768}"#);
    m.settings.context_tokens = Some(16_384);
    m.launch
        .env
        .insert("OLLAMA_CONTEXT_LENGTH".into(), "16384".into());
    let path = write_old(&e, &m);
    // già prima della scansione si vede e si usa il valore vero
    let read = e.catalog.get(&m.id).unwrap();
    assert_eq!(read.settings.context_tokens, Some(32_768));
    assert!(!read.launch.env.contains_key("OLLAMA_CONTEXT_LENGTH"));
    let summary = e.catalog.sync().unwrap();
    assert!(summary.updated.contains(&m.id));
    let text = std::fs::read_to_string(path).unwrap();
    assert!(!text.contains("OLLAMA_CONTEXT_LENGTH") && !text.contains("16384"));
}

#[test]
fn il_ripristino_non_riscrive_un_contesto_ignorato() {
    let e = env();
    let mut m = ollama_on_disk(&e, "libero", r#"{"top_k":20}"#);
    m.settings.context_tokens = Some(16_384);
    m.launch
        .env
        .insert("OLLAMA_CONTEXT_LENGTH".into(), "16384".into());
    e.catalog.save(&m).unwrap();
    let mut wanted = m.settings.clone();
    wanted.context_tokens = Some(8192);
    e.catalog.update_settings(&m.id, &wanted).unwrap();
    // poi il modello si fissa il contesto
    ollama_on_disk(&e, "libero", r#"{"num_ctx":32768}"#);
    let restored = e.catalog.restore_settings(&m.id).unwrap();
    assert_eq!(restored.settings.context_tokens, Some(32_768));
    let path = e.root.join(brand::DATA_DIR).join("models");
    let text = std::fs::read_to_string(path.join(format!("{}.json", m.id))).unwrap();
    assert!(!text.contains("OLLAMA_CONTEXT_LENGTH") && !text.contains("16384"));
}

#[test]
fn num_ctx_si_cerca_nella_cartella_di_ollama_models() {
    let e = env();
    let mut m = ollama_on_disk(&e, "altrove", r#"{"num_ctx":32768}"#);
    let moved = e.root.join("modelli altrove");
    std::fs::rename(e.root.join(r".ollama\models"), &moved).unwrap();
    e.catalog.save(&m).unwrap();
    // senza la variabile la cartella di sempre è vuota
    assert_eq!(
        e.catalog.get(&m.id).unwrap().settings.context_tokens,
        m.settings.context_tokens
    );
    m.launch
        .env
        .insert("OLLAMA_MODELS".into(), moved.to_str().unwrap().into());
    // un valore diverso si rifiuta, anche quando la cartella è quella della variabile
    assert!(e.catalog.save(&m).is_err());
    m.settings.context_tokens = None;
    e.catalog.save(&m).unwrap();
    assert_eq!(
        e.catalog.get(&m.id).unwrap().settings.context_tokens,
        Some(32_768)
    );
}
