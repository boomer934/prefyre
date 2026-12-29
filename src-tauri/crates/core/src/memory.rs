//! Stima della memoria che serve a un modello, confrontata con quella libera.
//! È una stima: dimensioni vere dei file e parametri del profilo, non una misura.
use crate::types::{EngineKind, ModelManifest};
use std::fs::File;
use std::io::{BufReader, Read, Seek};
use std::path::Path;

const GIB: f64 = (1u64 << 30) as f64;
/** Basalt: server Python e tamponi del motore (la sua «RAM floor» misurata è 4,4 GiB). */
const BASALT_HOST: f64 = 4.4 * GIB;
/** Basalt: pesi dell'encoder immagini tenuti in RAM. */
const BASALT_VISION: f64 = 0.9 * GIB;
/** Processo del motore oltre ai pesi e al KV. */
const OVERHEAD: f64 = 1.0 * GIB;

/** VRAM non disponibile per un modello: desktop (circa 970 MiB a riposo) e tamponi del motore. */
pub const DESKTOP_VRAM: u64 = 1229 << 20;
/** Contesto proposto quando la memoria che serve non si può stimare. */
pub const CAUTIOUS_CONTEXT: u32 = 32_768;
/** Sotto questo contesto un modello serve a poco: è il minimo proposto. */
const MIN_CONTEXT: u32 = 4096;

/**
 * Contesto da proporre per un modello nuovo: il più grande (a multipli di 1024)
 * che con i pesi sta nella memoria della scheda secondo la stima di `kv_bytes`,
 * mai oltre il massimo del modello. `None` se il massimo non è noto.
 */
pub fn suggested_context(
    model: &Path,
    size: Option<u64>,
    max: Option<u32>,
    vram_total: Option<u64>,
) -> Option<u32> {
    let max = max?;
    let fit = gguf_shape(model)
        .zip(size.zip(vram_total))
        .and_then(|(shape, (size, vram))| {
            let per_token = kv_bytes(shape, 1, None);
            let room = vram.saturating_sub(DESKTOP_VRAM).saturating_sub(size);
            (per_token > 0.0).then(|| (room as f64 / per_token) as u32 / 1024 * 1024)
        });
    Some(match fit {
        Some(fit) => fit.clamp(MIN_CONTEXT.min(max), max),
        None => max.min(CAUTIOUS_CONTEXT),
    })
}

/** Forma del modello letta dall'intestazione GGUF. */
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shape {
    /** teste KV sommate su tutti i livelli */
    pub kv_heads: u64,
    /** lunghezza di chiave più valore di una testa */
    pub head_len: u64,
}

fn number<R: Read>(r: &mut R, size: usize) -> Option<u64> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b[..size]).ok()?;
    Some(u64::from_le_bytes(b))
}

fn string<R: Read>(r: &mut R) -> Option<String> {
    let len = number(r, 8)?;
    if len > 1 << 16 {
        return None;
    }
    let mut bytes = vec![0; len as usize];
    r.read_exact(&mut bytes).ok()?;
    String::from_utf8(bytes).ok()
}

fn width(kind: u64) -> Option<i64> {
    Some(match kind {
        0 | 1 | 7 => 1,
        2 | 3 => 2,
        4..=6 => 4,
        10..=12 => 8,
        _ => return None,
    })
}

/** Intero o array (uno per livello, con la somma); il resto si salta. */
#[derive(Clone, Copy)]
enum Found {
    One(u64),
    PerLayer(u64),
    Other,
}

fn value<R: Read + Seek>(r: &mut BufReader<R>, kind: u64) -> Option<Found> {
    if let Some(w) = width(kind) {
        return Some(Found::One(number(r, w as usize)?));
    }
    match kind {
        8 => {
            let len = number(r, 8)?;
            r.seek_relative(i64::try_from(len).ok()?).ok()?;
            Some(Found::Other)
        }
        9 => {
            let item = number(r, 4)?;
            let count = number(r, 8)?;
            if count > 1 << 24 {
                return None;
            }
            match width(item) {
                Some(w) if count <= 1024 => {
                    let mut sum = 0u64;
                    for _ in 0..count {
                        sum = sum.saturating_add(number(r, w as usize)?);
                    }
                    Some(Found::PerLayer(sum))
                }
                Some(w) => {
                    r.seek_relative(w * count as i64).ok()?;
                    Some(Found::Other)
                }
                None => {
                    for _ in 0..count {
                        value(r, item)?;
                    }
                    Some(Found::Other)
                }
            }
        }
        _ => None,
    }
}

/** Ciò che il file dice di sé. */
#[derive(Debug, Clone, PartialEq)]
pub struct Info {
    pub architecture: String,
    /** contesto con cui il modello è stato addestrato; `None` se non lo dice */
    pub context_length: Option<u32>,
}

/** `None`: non è un GGUF leggibile o non dice la sua architettura. */
pub fn gguf_info(path: &Path) -> Option<Info> {
    let mut r = BufReader::new(File::open(path).ok()?);
    if number(&mut r, 4)? != u64::from(u32::from_le_bytes(*b"GGUF")) {
        return None;
    }
    let _version = number(&mut r, 4)?;
    let _tensors = number(&mut r, 8)?;
    let pairs = number(&mut r, 8)?;
    let mut architecture: Option<String> = None;
    let mut context = None;
    for _ in 0..pairs.min(10_000) {
        let Some(name) = string(&mut r) else { break };
        let Some(kind) = number(&mut r, 4) else { break };
        if name == "general.architecture" && kind == 8 {
            architecture = string(&mut r);
            continue;
        }
        let Some(found) = value(&mut r, kind) else {
            break;
        };
        if let (Some(arch), Found::One(v)) = (&architecture, found) {
            if name == format!("{arch}.context_length") {
                context = u32::try_from(v).ok().filter(|v| *v > 0);
            }
        }
        // dopo c'è il vocabolario, che è lungo
        if name.starts_with("tokenizer.") && architecture.is_some() {
            break;
        }
    }
    Some(Info {
        architecture: architecture?,
        context_length: context,
    })
}

/** Valori che alcuni convertitori lasciano al posto del nome. */
fn generic_name(name: &str) -> bool {
    let plain: String = name
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    [
        "source",
        "model",
        "unknown",
        "untitled",
        "default",
        "none",
        "null",
        "gguf",
        "llm",
        "checkpoint",
        "weights",
        "output",
        "merged",
        "temp",
        "tmp",
        "test",
        "hf",
        "hfmodel",
        "basemodel",
        "mymodel",
        "modelname",
    ]
    .contains(&plain.as_str())
}

/** Nome che il file si dà (`general.name`); `None` se non lo dice o è generico. */
pub fn gguf_name(path: &Path) -> Option<String> {
    let mut r = BufReader::new(File::open(path).ok()?);
    if number(&mut r, 4)? != u64::from(u32::from_le_bytes(*b"GGUF")) {
        return None;
    }
    let _version = number(&mut r, 4)?;
    let _tensors = number(&mut r, 8)?;
    let pairs = number(&mut r, 8)?;
    for _ in 0..pairs.min(10_000) {
        let name = string(&mut r)?;
        let kind = number(&mut r, 4)?;
        if name == "general.name" && kind == 8 {
            let value = string(&mut r)?.trim().to_string();
            let real = value.chars().any(char::is_alphabetic) && !generic_name(&value);
            return real.then_some(value);
        }
        if name.starts_with("tokenizer.") {
            break;
        }
        value(&mut r, kind)?;
    }
    None
}

pub fn gguf_shape(path: &Path) -> Option<Shape> {
    let mut r = BufReader::new(File::open(path).ok()?);
    if number(&mut r, 4)? != u64::from(u32::from_le_bytes(*b"GGUF")) {
        return None;
    }
    let _version = number(&mut r, 4)?;
    let _tensors = number(&mut r, 8)?;
    let pairs = number(&mut r, 8)?;
    let [mut layers, mut heads, mut kv_heads, mut embedding, mut key, mut val] = [None; 6];
    let mut recurrent = false;
    for _ in 0..pairs.min(10_000) {
        let name = string(&mut r)?;
        let kind = number(&mut r, 4)?;
        let found = Some(value(&mut r, kind)?);
        // architetture ibride (Mamba, ricorrenti): il KV non segue la formula
        recurrent |= name.contains(".ssm.");
        for (suffix, slot) in [
            (".block_count", &mut layers),
            (".attention.head_count", &mut heads),
            (".attention.head_count_kv", &mut kv_heads),
            (".embedding_length", &mut embedding),
            (".attention.key_length", &mut key),
            (".attention.value_length", &mut val),
        ] {
            if name.ends_with(suffix) && !name.starts_with("clip.") {
                *slot = found;
            }
        }
        // le voci che servono precedono il vocabolario, che è lungo
        if name.starts_with("tokenizer.") && layers.is_some() && !recurrent {
            break;
        }
    }
    if recurrent {
        return None;
    }
    let one = |f: Option<Found>| match f {
        Some(Found::One(v)) => Some(v),
        _ => None,
    };
    let layers = one(layers)?;
    let heads = one(heads).filter(|h| *h > 0);
    let derived = one(embedding).zip(heads).map(|(e, h)| e / h);
    let kv_heads = match kv_heads {
        Some(Found::PerLayer(sum)) => sum,
        other => one(other).or(heads)?.checked_mul(layers)?,
    };
    Some(Shape {
        kv_heads,
        head_len: one(key).or(derived)? + one(val).or(derived)?,
    })
}

fn kv_element(kind: Option<&str>) -> f64 {
    match kind.map(str::to_ascii_lowercase).as_deref() {
        Some("q8_0" | "int8") => 1.0625,
        Some("q4_0" | "q4_1") => 0.6,
        Some("f32") => 4.0,
        _ => 2.0,
    }
}

pub fn kv_bytes(shape: Shape, context: u64, kind: Option<&str>) -> f64 {
    (context * shape.kv_heads * shape.head_len) as f64 * kv_element(kind)
}

/** Memoria libera adesso. */
#[derive(Debug, Clone, Copy, Default)]
pub struct Free {
    pub ram: Option<u64>,
    pub vram: Option<u64>,
}

/** RAM stimata che il modello occuperà; `None` se non sappiamo stimarla. */
pub fn ram_needed(m: &ModelManifest, size: Option<u64>, vram_free: Option<u64>) -> Option<f64> {
    match m.engine {
        EngineKind::Basalt => {
            // il profilo è già dentro `launch`: qui servono riserva e immagini
            let profile: serde_json::Value = m
                .engine_config_path
                .as_deref()
                .and_then(|p| crate::manifest::read_text(Path::new(p)).ok())
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_default();
            let field = |key: &str| match &profile["models"][0][key] {
                serde_json::Value::Null => profile["engine"][key].clone(),
                v => v.clone(),
            };
            let reserve = field("ram-reserve-mib").as_f64().unwrap_or(2048.0) * (1u64 << 20) as f64;
            let vision = field("vision").as_str().is_some_and(|v| v != "off");
            Some(BASALT_HOST + reserve + if vision { BASALT_VISION } else { 0.0 })
        }
        EngineKind::Llamacpp | EngineKind::Ollama | EngineKind::Fermion => {
            let size = size? as f64;
            let kv = m
                .model_files
                .first()
                .and_then(|f| gguf_shape(Path::new(f)))
                .zip(m.settings.context_tokens)
                .map_or(0.0, |(s, c)| {
                    kv_bytes(s, c.into(), m.settings.kv_type.as_deref())
                });
            let spill = (size + kv - vram_free? as f64).max(0.0);
            Some(spill + OVERHEAD)
        }
        _ => None,
    }
}

/** Avviso se la RAM libera sembra poca. */
pub fn warning(m: &ModelManifest, size: Option<u64>, free: Free) -> Option<String> {
    // la stessa unità mostrata da app e riga di comando
    const GIB: f64 = (1u64 << 30) as f64;
    let need = ram_needed(m, size, free.vram)?;
    let ram = free.ram? as f64;
    (ram < need).then(|| {
        format!(
            "Poca RAM libera: adesso {:.1} GB, ne servono circa {:.1} GB (stima dalle dimensioni del modello e dal profilo)",
            ram / GIB,
            need / GIB
        )
        .replace('.', ",")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn basalt(dir: &Path) -> ModelManifest {
        let profile = dir.join("profilo.json");
        std::fs::write(&profile, r#"{"models":[{"model":"x","vision":"dynamic"}]}"#).unwrap();
        let mut m = crate::importers::manifest("b".into(), "b".into(), EngineKind::Basalt, 8080);
        m.engine_config_path = Some(profile.to_string_lossy().into_owned());
        m
    }

    #[test]
    fn basalt_moe128_come_nella_prova_vera() {
        // con 6,1-6,6 GB liberi l'avvio è fallito, con 8,9 è riuscito
        let dir = tempfile::tempdir().unwrap();
        let m = basalt(dir.path());
        let warns = |gb: f64| {
            let free = Free {
                ram: Some((gb * 1e9) as u64),
                vram: None,
            };
            warning(&m, Some(26_504_945_146), free)
        };
        assert!(warns(6.1).unwrap().contains("adesso 5,7 GB"));
        assert!(warns(6.6).unwrap().contains("stima"));
        assert_eq!(warns(8.9), None);
    }

    #[test]
    fn kv_e_pesi_contro_memoria_libera() {
        let shape = Shape {
            kv_heads: 32 * 8,
            head_len: 256,
        };
        assert_eq!(kv_bytes(shape, 1000, None), 131_072_000.0);
        let m = crate::importers::manifest("l".into(), "l".into(), EngineKind::Llamacpp, 8080);
        let gib = 1u64 << 30;
        let free = |ram| Free {
            ram: Some(ram * gib),
            vram: Some(7 * gib),
        };
        assert!(warning(&m, Some(15 * gib), free(6)).is_some());
        assert!(warning(&m, Some(15 * gib), free(10)).is_none());
        assert!(warning(&m, Some(3 * gib), free(2)).is_none());
    }

    #[test]
    fn il_contesto_proposto_sta_nella_scheda() {
        fn s(out: &mut Vec<u8>, v: &str) {
            out.extend((v.len() as u64).to_le_bytes());
            out.extend(v.as_bytes());
        }
        let mut b = b"GGUF".to_vec();
        b.extend(3u32.to_le_bytes());
        b.extend(0u64.to_le_bytes());
        b.extend(5u64.to_le_bytes());
        s(&mut b, "general.name");
        b.extend(8u32.to_le_bytes());
        s(&mut b, "Modello Prova 4B");
        // 32 livelli x 8 teste x (128+128) x 2 byte = 128 KiB per token
        for (k, v) in [
            ("x.block_count", 32u32),
            ("x.embedding_length", 1024),
            ("x.attention.head_count", 8),
            ("x.attention.head_count_kv", 8),
        ] {
            s(&mut b, k);
            b.extend(4u32.to_le_bytes());
            b.extend(v.to_le_bytes());
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("m.gguf");
        std::fs::write(&path, b).unwrap();
        assert_eq!(gguf_name(&path).as_deref(), Some("Modello Prova 4B"));

        let gib = 1u64 << 30;
        let suggest = |size, max, vram| suggested_context(&path, size, max, vram);
        let vram = Some(8 * gib);
        // 8192 - 1229 - 3072 = 3891 MiB: 31128 token, arrotondati a 30720
        assert_eq!(suggest(Some(3 * gib), Some(262_144), vram), Some(30_720));
        assert_eq!(suggest(Some(3 * gib), Some(8192), vram), Some(8192));
        // nemmeno i pesi stanno nella scheda: il minimo
        assert_eq!(suggest(Some(20 * gib), Some(262_144), vram), Some(4096));
        // stima impossibile: tetto prudente; massimo ignoto: niente
        assert_eq!(suggest(Some(3 * gib), Some(262_144), None), Some(32_768));
        assert_eq!(suggest(Some(3 * gib), None, vram), None);
    }

    #[test]
    fn i_nomi_generici_non_valgono() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("m.gguf");
        let named = |name: &str| {
            let mut b = b"GGUF".to_vec();
            b.extend(3u32.to_le_bytes());
            b.extend(0u64.to_le_bytes());
            b.extend(1u64.to_le_bytes());
            b.extend(12u64.to_le_bytes());
            b.extend(b"general.name");
            b.extend(8u32.to_le_bytes());
            b.extend((name.len() as u64).to_le_bytes());
            b.extend(name.as_bytes());
            std::fs::write(&path, b).unwrap();
            gguf_name(&path)
        };
        for generic in ["Source", "Model", "unknown", "", "  ", "HF_Model", "123"] {
            assert_eq!(named(generic), None, "{generic}");
        }
        assert_eq!(named("Vista3 VL 4B").as_deref(), Some("Vista3 VL 4B"));
    }

    #[test]
    fn legge_la_forma_da_un_gguf() {
        fn s(out: &mut Vec<u8>, v: &str) {
            out.extend((v.len() as u64).to_le_bytes());
            out.extend(v.as_bytes());
        }
        let mut b = b"GGUF".to_vec();
        b.extend(3u32.to_le_bytes());
        b.extend(0u64.to_le_bytes());
        b.extend(5u64.to_le_bytes());
        s(&mut b, "general.name");
        b.extend(8u32.to_le_bytes());
        s(&mut b, "prova");
        for (k, v) in [
            ("x.block_count", 4u32),
            ("x.embedding_length", 64),
            ("x.attention.head_count", 8),
        ] {
            s(&mut b, k);
            b.extend(4u32.to_le_bytes());
            b.extend(v.to_le_bytes());
        }
        s(&mut b, "x.attention.head_count_kv");
        b.extend(9u32.to_le_bytes());
        b.extend(4u32.to_le_bytes());
        b.extend(2u64.to_le_bytes());
        b.extend(2u32.to_le_bytes());
        b.extend(4u32.to_le_bytes());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("m.gguf");
        std::fs::write(&path, b).unwrap();
        assert_eq!(
            gguf_shape(&path),
            Some(Shape {
                kv_heads: 6,
                head_len: 16
            })
        );
    }
}
