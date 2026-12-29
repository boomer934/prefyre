//! La build del motore attivo: solo valori letti davvero.
use super::{agent, get_value};
use crate::service::{Core, Target};
use crate::types::*;
use serde_json::Value;

fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(if *b { "sì" } else { "no" }.into()),
        _ => None,
    }
}

/** Le chiavi e i segreti non escono mai, nemmeno negli argomenti. */
pub fn redact(args: Vec<String>) -> Vec<String> {
    let secret = |a: &str| {
        let a = a.to_ascii_lowercase();
        // `-hft` è la forma breve di `--hf-token`
        let name = a.split('=').next().unwrap_or_default();
        name == "-hft"
            || (a.starts_with('-')
                && ["api-key", "token", "secret", "password"]
                    .iter()
                    .any(|k| a.contains(k)))
    };
    let mut hide = false;
    args.into_iter()
        .map(|a| {
            if std::mem::take(&mut hide) {
                return "***".into();
            }
            if secret(&a) {
                if let Some((flag, _)) = a.split_once('=') {
                    return format!("{flag}=***");
                }
                hide = !a.ends_with("-file");
            }
            a
        })
        .collect()
}

struct Details(Vec<(String, String)>);

impl Details {
    fn add(&mut self, label: &str, value: Option<String>) {
        if let Some(value) = value {
            self.0.push((label.into(), value));
        }
    }
}

/** Legge versione e particolari dagli endpoint del motore. */
fn facts(
    target: &Target,
    version: &mut Option<String>,
    commit: &mut Option<String>,
    d: &mut Details,
) {
    let agent = agent();
    let get = |path: &str| get_value(&agent, target.port, path).unwrap_or_default();
    match target.engine {
        EngineKind::Basalt => {
            let metrics = get("/metrics");
            let engine = &metrics["engine"];
            *version = text(&metrics["build"]["version"]).or_else(|| text(&engine["engine"]));
            *commit = text(&metrics["build"]["commit"]).or_else(|| text(&engine["commit"]));
            for (label, key) in [
                ("Quantizzazione", "quant"),
                ("Contesto", "max_context"),
                ("Tipo KV", "kv"),
                ("Slot", "batch_slots"),
                ("Esperti in VRAM (posti)", "expert_slots"),
                ("Cache esperti (MiB)", "expert_cache_mib"),
                ("Cache conversazioni (MiB)", "conversation_cache_mib"),
                ("Lunghezza bozza", "spec"),
                ("Bozza MTP massima", "mtp_max"),
                ("Quota PCIe", "pcie_frac"),
            ] {
                d.add(label, text(&engine[key]));
            }
            d.add("CPU", text(&metrics["hardware_static"]["cpu_name"]));
        }
        EngineKind::Fermion => {
            let health = get("/health");
            *version = text(&health["version"]);
            for (label, key) in [
                ("Backend", "backend"),
                ("Contesto", "max_seq"),
                ("Tipo KV", "kv_label"),
                ("Bozza", "spec_label"),
                ("Ragionamento", "effort"),
                ("Temperatura", "temperature"),
                ("VRAM del motore (GB)", "gpu_memory_used_gb"),
                ("Token in cache", "cached_tokens"),
                ("Ultimo decode (tok/s)", "last_decode_tok_s"),
            ] {
                d.add(label, text(&health[key]));
            }
        }
        EngineKind::Ollama => {
            *version = text(&get("/api/version")["version"]);
            let ps = get("/api/ps");
            let model = &ps["models"][0];
            d.add("Modello caricato", text(&model["name"]));
            d.add("Contesto", text(&model["context_length"]));
            d.add(
                "Quantizzazione",
                text(&model["details"]["quantization_level"]),
            );
            d.add("Byte in VRAM", text(&model["size_vram"]));
            d.add("Byte totali", text(&model["size"]));
        }
        _ => {
            let props = get("/props");
            if let Some(info) = text(&props["build_info"]) {
                match info.rsplit_once('-') {
                    Some((v, c)) => {
                        *version = Some(v.into());
                        *commit = Some(c.into());
                    }
                    None => *version = Some(info),
                }
            }
            d.add(
                "Contesto",
                text(&props["default_generation_settings"]["n_ctx"]),
            );
            d.add("Slot", text(&props["total_slots"]));
            d.add("Quantizzazione", text(&props["model_ftype"]));
            d.add("Immagini", text(&props["modalities"]["vision"]));
        }
    }
}

impl Core {
    pub fn build_info(&self) -> Option<BuildInfo> {
        let target = self.target()?;
        let manifest = target
            .model_id
            .as_deref()
            .and_then(|id| self.catalog.get(id).ok());
        let (exe_path, args, config_path) = match &manifest {
            Some(m) if target.owned => (
                m.launch.exe.clone(),
                crate::runner::effective_args(m.engine, &m.launch.exe, &m.launch.args),
                m.engine_config_path.clone(),
            ),
            // motore non nostro: ciò che dice il processo, non il manifesto
            _ => {
                let system = crate::external::system();
                let process = system.process(sysinfo::Pid::from_u32(target.pid))?;
                let command: Vec<String> = process
                    .cmd()
                    .iter()
                    .map(|a| a.to_string_lossy().into_owned())
                    .collect();
                let exe = command.first().cloned().unwrap_or_default();
                (exe, command.into_iter().skip(1).collect(), None)
            }
        };
        let (mut version, mut commit) = (None, None);
        let mut details = Details(Vec::new());
        if target.ready {
            facts(&target, &mut version, &mut commit, &mut details);
        }
        details.add(
            "Endpoint",
            Some(format!("http://127.0.0.1:{}", target.port)),
        );
        if let Some(gpu) = crate::gpu::sample() {
            details.add("GPU", Some(gpu.name));
            details.add("Driver", Some(gpu.driver));
            details.add("CUDA del driver", gpu.cuda);
        }
        Some(BuildInfo {
            engine: target.engine,
            version,
            commit,
            exe_path,
            config_path,
            effective_args: redact(args),
            details: details.0,
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn i_segreti_si_nascondono() {
        let args = [
            "--api-key",
            "abc",
            "--hf-token=xyz",
            "-m",
            "x",
            "--api-key-file",
            "f",
        ];
        assert_eq!(
            super::redact(args.map(String::from).to_vec()),
            [
                "--api-key",
                "***",
                "--hf-token=***",
                "-m",
                "x",
                "--api-key-file",
                "f"
            ]
        );
    }
}
