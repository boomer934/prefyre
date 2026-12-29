//! Il nome del programma sta in `brand.rs`; qui si controlla ciò che non può leggerlo.
use plancia_core::brand;
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(path: &str) -> String {
    std::fs::read_to_string(root().join(path)).unwrap()
}

#[test]
fn il_nome_definitivo() {
    assert_eq!(brand::NAME, "Prefyre");
    assert_eq!(brand::CLI, "prefyre");
    assert_eq!(brand::DATA_DIR, ".prefyre");
    assert_eq!(brand::IDENTIFIER, "it.prefyre.app");
}

#[test]
fn tauri_conf_usa_il_nome_di_brand() {
    let conf: serde_json::Value = serde_json::from_str(&read("tauri.conf.json")).unwrap();
    assert_eq!(conf["productName"], brand::NAME, "productName");
    assert_eq!(conf["identifier"], brand::IDENTIFIER, "identifier");
    for window in conf["app"]["windows"].as_array().unwrap() {
        assert_eq!(window["title"], brand::NAME, "titolo della finestra");
    }
}

#[test]
fn gli_eseguibili_hanno_il_nome_di_brand() {
    let cli = format!("[[bin]]\nname = \"{}\"\n", brand::CLI);
    let app = format!("[[bin]]\nname = \"{}-app\"\n", brand::CLI);
    assert!(
        read("crates/cli/Cargo.toml")
            .replace('\r', "")
            .contains(&cli),
        "nome della CLI"
    );
    assert!(
        read("Cargo.toml").replace('\r', "").contains(&app),
        "nome dell'app"
    );
}

fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            sources(&path, out);
        } else {
            out.push(path);
        }
    }
}

#[test]
fn nessun_nome_scritto_fuori_da_brand() {
    let mut files = vec![root().join("../schemas/model-manifest.schema.json")];
    for dir in [
        "src",
        "crates/core/src",
        "crates/cli/src",
        "crates/fake-engine/src",
    ] {
        sources(&root().join(dir), &mut files);
    }
    let wanted = brand::NAME.to_lowercase();
    let mut found = Vec::new();
    for file in files.iter().filter(|f| !f.ends_with("brand.rs")) {
        // nella CLI i commenti `///` diventano il testo di aiuto
        let help = file.ends_with("cli/src/main.rs");
        for (i, line) in std::fs::read_to_string(file).unwrap().lines().enumerate() {
            let line = line.trim();
            let comment = line.starts_with("//") || line.starts_with("/*") || line.starts_with('*');
            if comment && !(help && line.starts_with("///")) {
                continue;
            }
            // i nomi dei pacchetti Rust sono interni
            let text = line.replace("plancia_core", "").to_lowercase();
            // neppure il nome di lavoro deve restare
            if text.contains(&wanted) || text.contains("plancia") {
                found.push(format!("{}:{}: {line}", file.display(), i + 1));
            }
        }
    }
    assert!(
        found.is_empty(),
        "usa brand:: al posto del nome:\n{}",
        found.join("\n")
    );
}
