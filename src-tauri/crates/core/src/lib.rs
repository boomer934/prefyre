//! Core di Prefyre: condiviso dall'app Tauri e dalla CLI `prefyre`.
pub mod alerts;
pub mod appsettings;
pub mod bench;
pub mod brand;
pub mod browser;
pub mod catalog;
pub mod chat;
mod discovery;
pub mod external;
pub mod gpu;
pub mod harness;
pub mod importers;
pub mod manifest;
pub mod memory;
pub mod psscript;
pub mod runner;
pub mod service;
pub mod settings;
pub mod store;
pub mod system;
pub mod telemetry;
pub mod terminal;
pub mod types;
pub mod win;
pub mod winsetup;

pub const SCHEMA: &str = include_str!("../../../../schemas/model-manifest.schema.json");
