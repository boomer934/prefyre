//! `AppSettings` dell'interfaccia, in `settings.json`.
use crate::manifest::write_atomic;
use crate::types::*;
use std::path::Path;

fn invalid(message: &str) -> AppError {
    AppError::new("config-invalid", message)
}

fn is_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn validate(s: &AppSettings) -> Result<()> {
    if !(40.0..=110.0).contains(&s.temp_alert_c) {
        return Err(invalid("La soglia di temperatura va fra 40 e 110 °C"));
    }
    let preset = &s.theme.preset;
    if preset.is_empty()
        || preset.len() > 40
        || !preset
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(invalid("Nome del tema non valido"));
    }
    match &s.theme.custom {
        None if preset == "custom" => Err(invalid("Il tema personalizzato richiede i due colori")),
        None => Ok(()),
        Some(c) if !is_color(&c.from) || !is_color(&c.to) => Err(invalid(
            "I colori del tema devono essere nella forma #RRGGBB",
        )),
        Some(c) if !(0.0..=360.0).contains(&c.angle_deg) => {
            Err(invalid("L'angolo del tema va fra 0 e 360"))
        }
        Some(_) => Ok(()),
    }
}

/**
 * File assente o non leggibile ora: valori predefiniti. Se il contenuto non è
 * valido se ne conserva una copia e si avvisa.
 */
pub fn load(data: &Path) -> AppSettings {
    let path = data.join("settings.json");
    let parse = || {
        let bytes = std::fs::read(&path).ok()?;
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
        Some(
            serde_json::from_slice::<AppSettings>(bytes)
                .ok()
                .filter(|s| validate(s).is_ok()),
        )
    };
    match parse() {
        Some(Some(settings)) => settings,
        None => AppSettings::default(),
        Some(None) => {
            if let Ok(_lock) = crate::store::lock(&data.join("settings.lock")) {
                // riletto col blocco: un altro processo può averlo già sistemato
                match parse() {
                    Some(Some(settings)) => return settings,
                    Some(None) => {
                        let lost = "impostazioni predefinite";
                        if let Err(e) = crate::store::set_aside(data, "settings.json", lost) {
                            eprintln!("Attenzione: {}", e.message);
                        }
                    }
                    None => {}
                }
            }
            AppSettings::default()
        }
    }
}

pub fn save(data: &Path, settings: &AppSettings) -> Result<AppSettings> {
    validate(settings)?;
    let text = serde_json::to_string_pretty(settings).expect("impostazioni serializzabili");
    let _lock = crate::store::lock(&data.join("settings.lock"))?;
    write_atomic(&data.join("settings.json"), text.as_bytes())?;
    Ok(settings.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn themed(preset: &str, from: &str, angle: f64) -> AppSettings {
        AppSettings {
            theme: Theme {
                preset: preset.into(),
                custom: Some(CustomTheme {
                    from: from.into(),
                    to: "#00ff00".into(),
                    angle_deg: angle,
                }),
            },
            ..Default::default()
        }
    }

    #[test]
    fn tema_e_soglie_validati() {
        assert!(validate(&AppSettings::default()).is_ok());
        assert!(validate(&themed("custom", "#A1b2C3", 360.0)).is_ok());
        // con un tema predefinito l'ultimo personalizzato si conserva
        assert!(validate(&themed("banco-di-prova", "#000000", 0.0)).is_ok());
        for bad in [
            themed("custom", "red", 10.0),
            themed("custom", "#fff", 10.0),
            themed("custom", "#gggggg", 10.0),
            themed("custom", "#000000", 361.0),
            themed("custom", "#000000", -1.0),
            themed("", "#000000", 1.0),
        ] {
            assert!(validate(&bad).is_err(), "{:?}", bad.theme);
        }
        let mut none = themed("custom", "#000000", 1.0);
        none.theme.custom = None;
        assert!(validate(&none).is_err());
    }

    #[test]
    fn salva_e_rilegge() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(dir.path()).theme.preset, "banco-di-prova");
        let saved = themed("custom", "#112233", 90.0);
        save(dir.path(), &saved).unwrap();
        assert_eq!(load(dir.path()), saved);
        assert!(save(dir.path(), &themed("custom", "no", 1.0)).is_err());
        assert_eq!(load(dir.path()), saved);
    }
}
