//! Importatori provati su copie di file d'esempio (percorso utente sostituito).
use plancia_core::importers::{scan, Roots};
use plancia_core::types::{EngineKind, ModelManifest};
use std::path::{Path, PathBuf};

fn copy(from: &Path, to: &Path, root: &str) {
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy(&entry.path(), &target, root);
            continue;
        }
        let bytes = std::fs::read(entry.path()).unwrap();
        let (bom, body) = match bytes.strip_prefix(b"\xEF\xBB\xBF") {
            Some(rest) => (true, rest),
            None => (false, &bytes[..]),
        };
        let json = target.extension().is_some_and(|e| e == "json");
        let root = if json {
            root.replace('\\', "\\\\")
        } else {
            root.to_string()
        };
        let mut text = String::from_utf8(body.to_vec())
            .unwrap()
            .replace("__ROOT__", &root);
        if bom {
            text.insert(0, '\u{feff}');
        }
        std::fs::create_dir_all(to).unwrap();
        std::fs::write(target, text).unwrap();
    }
}

struct Home {
    _dir: tempfile::TempDir,
    path: PathBuf,
    models: Vec<ModelManifest>,
}

impl Home {
    fn load() -> Home {
        let dir = tempfile::tempdir().unwrap();
        // spazi e accenti nel percorso: devono arrivare intatti
        let path = dir.path().join("Utente Città");
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/home");
        copy(&fixtures, &path, path.to_str().unwrap());
        let report = scan(&Roots::from_home(&path));
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        for m in &report.manifests {
            plancia_core::manifest::validate(m).unwrap_or_else(|e| panic!("{}: {e}", m.id));
        }
        Home {
            _dir: dir,
            path,
            models: report.manifests,
        }
    }
    fn get(&self, id: &str) -> &ModelManifest {
        self.models.iter().find(|m| m.id == id).unwrap_or_else(|| {
            panic!(
                "manca {id}: {:?}",
                self.models.iter().map(|m| &m.id).collect::<Vec<_>>()
            )
        })
    }
    fn p(&self, relative: &str) -> String {
        self.path.join(relative).to_str().unwrap().to_string()
    }
}

fn after<'a>(m: &'a ModelManifest, flag: &str) -> &'a str {
    let i = m
        .launch
        .args
        .iter()
        .position(|a| a == flag)
        .unwrap_or_else(|| panic!("{flag} assente in {:?}", m.launch.args));
    &m.launch.args[i + 1]
}

#[test]
fn profilo_basalt_riproduce_avvia_ps1() {
    let h = Home::load();
    let m = h.get("basalt-moe128");
    assert_eq!(m.engine, EngineKind::Basalt);
    assert_eq!(m.launch.exe, h.p(r"basalt\app-0.11.0\bin\basalt.exe"));
    assert_eq!(
        m.launch.args,
        [
            "serve",
            "--python",
            &h.p(r"basalt\.venv-0.11.0\Scripts\python.exe"),
            "--config",
            &h.p(r"basalt\moe128\profilo.json"),
            "--host",
            "127.0.0.1",
            "--port",
            "8080"
        ]
    );
    assert_eq!(m.launch.cwd.as_deref(), Some(h.p("basalt").as_str()));
    let cuda = h.p(r"basalt\.venv\Lib\site-packages\nvidia\cu13\bin\x86_64");
    let scripts = h.p(r"basalt\.venv-0.11.0\Scripts");
    assert_eq!(m.launch.env["PATH"], format!("{cuda};{scripts};%PATH%"));
    assert_eq!(m.launch.env["VIRTUAL_ENV"], h.p(r"basalt\.venv-0.11.0"));
    assert_eq!(m.launch.env["PYTHONUTF8"], "1");
    assert_eq!(m.launch.env["HF_HUB_DISABLE_TELEMETRY"], "1");
    assert_eq!(
        m.model_files,
        [h.p(r"basalt\models\Aurora-32B-STQ-2.500bpw-8GB.basalt")]
    );
    assert_eq!(m.endpoint.port, 8080);
    assert_eq!(m.endpoint.served_model, "aurora-32b-stq-8gb");
    assert_eq!(m.settings.context_tokens, Some(131072));
    assert_eq!(m.settings.kv_type.as_deref(), Some("nvfp4"));
    assert!(m.capabilities.vision && m.capabilities.tools);
}

#[test]
fn varianti_basalt() {
    let h = Home::load();
    let exact = h.get("basalt-aurora-turbo-esatto");
    assert!(exact
        .engine_config_path
        .as_deref()
        .unwrap()
        .ends_with("profilo-esatto.json"));
    assert!(exact.launch.exe.contains("app-0.11.0-turbo"));
    let turbo = h.get("basalt-aurora-turbo");
    assert_eq!(turbo.settings.temperature, Some(0.6));
    assert_eq!(turbo.settings.reasoning_effort.as_deref(), Some("high"));
    // profilo vecchio: usa .venv
    let nemo = h.get("basalt-granito-128k");
    assert!(nemo.launch.env["VIRTUAL_ENV"].ends_with(r"basalt\.venv"));
    assert!(!nemo.capabilities.vision);
}

#[test]
fn profili_basalt_nella_radice() {
    let h = Home::load();
    let m = h.get("basalt-radice");
    assert_eq!(m.launch.exe, h.p(r"basalt\app\bin\basalt.exe"));
    assert!(!m.launch.args.contains(&"--python".to_string()));
    assert_eq!(after(m, "--config"), h.p(r"basalt\basalt_config.json"));
    let max = h.get("basalt-radice-max-0.8.0");
    assert_eq!(max.launch.exe, h.p(r"basalt\app-0.8.0\bin\basalt.exe"));
    assert_eq!(
        after(max, "--python"),
        h.p(r"basalt\.venv\Scripts\python.exe")
    );
    assert_eq!(
        m.model_files,
        [h.p(r"basalt\models\Aurora-32B-NVFP4.basalt")]
    );
}

#[test]
fn pico_da_script() {
    let h = Home::load();
    let m = h.get("pico");
    assert_eq!(
        m.launch.exe,
        h.p(r"llm\pico\llama.cpp\build\bin\llama-server.exe")
    );
    assert_eq!(
        m.model_files,
        [h.p(r"llm\pico\models\Pico2.0-4B-Q6_K.gguf")]
    );
    assert_eq!(after(m, "-c"), "131072");
    assert_eq!(
        after(m, "--override-kv"),
        "pico2.num_loops=int:2,pico2.recurrent_kv_cache_mode=str:per_loop"
    );
    assert_eq!(m.endpoint.port, 8091);
    assert_eq!(m.endpoint.served_model, "pico");
    assert_eq!(m.settings.context_tokens, Some(131072));
    assert_eq!(m.settings.temperature, Some(1.0));
    assert!(m.capabilities.reasoning);
}

#[test]
fn script_start_con_array_e_splat() {
    let h = Home::load();
    let m = h.get("llama-lucciola-128k");
    assert_eq!(m.launch.exe, h.p(r"llm\bin\llama-server.exe"));
    assert_eq!(m.model_files, [h.p(r"llm\models\Lucciola-3B-Q4_K_M.gguf")]);
    assert_eq!(after(m, "--temp"), "1.0");
    assert_eq!(after(m, "-ctk"), "q4_0");
    // gli interruttori sono spenti: niente --reasoning off
    assert!(!m.launch.args.contains(&"--reasoning".to_string()));
    let lince = h.get("llama-lince-6gb");
    assert_eq!(after(lince, "--presence-penalty"), "1.5");
    assert!(lince.launch.env["PATH"].ends_with(";%PATH%"));
}

#[test]
fn gguf_diviso_elenca_tutte_le_parti() {
    let h = Home::load();
    let m = h.get("llama-aurora-128k-iq2");
    assert!(m.launch.exe.ends_with("bel-server.exe"));
    for part in ["00001", "00002"] {
        let file = h.p(&format!(
            r"llm\models\Aurora-32B-UD-IQ2_XXS-{part}-of-00002.gguf"
        ));
        assert!(m.model_files.contains(&file), "{:?}", m.model_files);
    }
    assert!(m
        .model_files
        .iter()
        .any(|f| f.ends_with("Aurora-32B-DFlash2-MXFP4.gguf")));
    assert_eq!(after(m, "--n-cpu-moe"), "28");
}

#[test]
fn profili_di_llm_server() {
    let h = Home::load();
    let code = h.get("llm-server-code");
    assert_eq!(code.launch.exe, h.p(r"llm\bin\llama-server.exe"));
    assert_eq!(after(code, "-c"), "24576");
    assert_eq!(after(code, "--alias"), "local-code");
    assert_eq!(after(code, "--port"), "8090");
    assert_eq!(after(code, "--reasoning"), "off");
    assert_eq!(
        after(code, "--chat-template-file"),
        h.p(r"llm\modello-chat.jinja")
    );
    assert_eq!(h.get("llm-server-fast").settings.temperature, Some(0.7));
    assert_eq!(
        h.get("llm-server-best").settings.context_tokens,
        Some(32768)
    );
}

#[test]
fn fermion() {
    let h = Home::load();
    let m = h.get("fermion-lanterna-esempio");
    assert_eq!(m.engine, EngineKind::Fermion);
    assert_eq!(m.launch.args[..2], ["serve", "lanterna-2"]);
    assert_eq!(after(m, "--ctx"), "131072");
    assert_eq!(after(m, "--kv"), "fkv5");
    assert_eq!(after(m, "--temperature"), "0.6");
    assert_eq!(m.launch.env["N2_MOE_HOST_CTX"], "131072");
    assert_eq!(m.endpoint.port, 8000);
    assert_eq!(m.settings.max_output_tokens, Some(16384));
    assert!(m.model_files[0].ends_with(r".fermion\models\lanterna-2-server.weights"));
    assert_eq!(m.model_files.len(), 2);
}

#[test]
fn strata_dai_bat() {
    let h = Home::load();
    let m = h.get("strata-aurora-32b-compact");
    assert_eq!(m.engine, EngineKind::Strata);
    assert!(m.launch.exe.ends_with(r"python\python.exe"));
    assert!(m.launch.args[0].ends_with(r"serve\server.py"));
    assert!(
        !m.launch.args.contains(&"--open".to_string()),
        "niente browser"
    );
    assert_eq!(after(m, "--host"), "127.0.0.1");
    assert_eq!(m.endpoint.port, 8080);
    assert_eq!(m.endpoint.served_model, "aurora-32b-compact");
    assert_eq!(m.settings.context_tokens, Some(131072));
    assert!(m
        .model_files
        .iter()
        .any(|f| f.ends_with("Aurora-32B-Compact.strata")));
}

#[test]
fn ollama_da_entrambe_le_cartelle() {
    let h = Home::load();
    let m = h.get("ollama-scriba-7b");
    assert_eq!(m.engine, EngineKind::Ollama);
    assert_eq!(m.endpoint.served_model, "scriba:7b");
    assert_eq!(m.endpoint.port, 11434);
    assert_eq!(m.launch.args, ["serve"]);
    assert_eq!(m.launch.env["OLLAMA_HOST"], "127.0.0.1:11434");
    assert!(m.model_files[0].contains("sha256-039c2873"));
    h.get("ollama-sassolino-9b-latest");
}

#[test]
fn ollama_dice_quantizzazione_e_contesto_senza_avviarsi() {
    let home = tempfile::tempdir().unwrap();
    let models = home.path().join(r".ollama\models");
    let tag = models.join(r"manifests\registry.ollama.ai\library\prova");
    let blobs = models.join("blobs");
    std::fs::create_dir_all(&tag).unwrap();
    std::fs::create_dir_all(&blobs).unwrap();
    // GGUF minimo: architettura e contesto massimo
    let mut gguf = b"GGUF".to_vec();
    gguf.extend(3u32.to_le_bytes());
    gguf.extend(0u64.to_le_bytes());
    gguf.extend(2u64.to_le_bytes());
    let text = |out: &mut Vec<u8>, s: &str| {
        out.extend((s.len() as u64).to_le_bytes());
        out.extend(s.as_bytes());
    };
    text(&mut gguf, "general.architecture");
    gguf.extend(8u32.to_le_bytes());
    text(&mut gguf, "x");
    text(&mut gguf, "x.context_length");
    gguf.extend(4u32.to_le_bytes());
    gguf.extend(262_144u32.to_le_bytes());
    std::fs::write(blobs.join("sha256-pesi"), gguf).unwrap();
    std::fs::write(blobs.join("sha256-conf"), r#"{"file_type":"Q4_K_M"}"#).unwrap();
    let write = |name: &str, params: &str| {
        std::fs::write(blobs.join(format!("sha256-{name}")), params).unwrap();
        std::fs::write(
            tag.join(name),
            format!(
                r#"{{"config":{{"digest":"sha256:conf"}},"layers":[
                {{"mediaType":"a.projector","digest":"sha256:occhi"}},
                {{"mediaType":"a.model","digest":"sha256:pesi"}},
                {{"mediaType":"a.params","digest":"sha256:{name}"}}]}}"#
            ),
        )
        .unwrap();
    };
    write("fisso", r#"{"num_ctx":8192}"#);
    write("libero", r#"{"top_k":20}"#);
    let found = scan(&Roots::from_home(home.path())).manifests;
    let get = |id: &str| found.iter().find(|m| m.id == id).unwrap();
    let fixed = get("ollama-prova-fisso");
    assert_eq!(fixed.quantization.as_deref(), Some("Q4_K_M"));
    assert_eq!(fixed.settings.context_tokens, Some(8192));
    assert!(fixed.model_files[0].ends_with("sha256-pesi"));
    let free = get("ollama-prova-libero");
    assert_eq!(
        free.settings.context_tokens, None,
        "il massimo non è quello in uso"
    );
    assert_eq!(
        free.description.as_deref(),
        Some("Contesto massimo del modello: 262144")
    );
}
