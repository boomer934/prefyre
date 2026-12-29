//! Unico punto in cui è scritto il nome del programma: per cambiarlo si modifica questo file.
//! `Cargo.toml` e `tauri.conf.json` non possono leggerlo: `cargo test` (tests/brand.rs) li
//! confronta con questi valori e dice quale riga aggiornare.

/// Nome mostrato a chi usa il programma.
pub const NAME: &str = "Prefyre";
/// Nome del comando da terminale; l'eseguibile dell'app è `<CLI>-app`.
pub const CLI: &str = "prefyre";
/// Cartella dei dati dentro `%USERPROFILE%`.
pub const DATA_DIR: &str = ".prefyre";
/// Identificatore dell'app Tauri.
pub const IDENTIFIER: &str = "it.prefyre.app";
/// Variabili che spostano dati e profili nelle prove.
pub const ENV_HOME: &str = "PREFYRE_HOME";
pub const ENV_USER_HOME: &str = "PREFYRE_USER_HOME";
