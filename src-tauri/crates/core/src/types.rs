//! Replica dei tipi di `src/lib/contract.ts`.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineKind {
    Basalt,
    Llamacpp,
    Fermion,
    Strata,
    Ollama,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum IssueCode {
    ModelFileMissing,
    ModelPartMissing,
    EngineMissing,
    ConfigInvalid,
    PortConflict,
    MemoryRisk,
    NeverTested,
    LastStartFailed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Blocking,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Issue {
    pub code: IssueCode,
    pub severity: Severity,
    pub message: String,
    pub fix: Option<String>,
}

impl Issue {
    pub fn blocking(code: IssueCode, message: impl Into<String>, fix: &str) -> Self {
        Self::new(code, Severity::Blocking, message, fix)
    }
    pub fn warning(code: IssueCode, message: impl Into<String>, fix: &str) -> Self {
        Self::new(code, Severity::Warning, message, fix)
    }
    fn new(code: IssueCode, severity: Severity, message: impl Into<String>, fix: &str) -> Self {
        Issue {
            code,
            severity,
            message: message.into(),
            fix: (!fix.is_empty()).then(|| fix.to_string()),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LaunchSpec {
    pub exe: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    /** `%NOME%` nel valore viene sostituito con la variabile ereditata */
    pub env: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelSettings {
    pub context_tokens: Option<u32>,
    pub kv_type: Option<String>,
    pub temperature: Option<f64>,
    pub top_p: Option<f64>,
    pub top_k: Option<u32>,
    pub min_p: Option<f64>,
    pub reasoning_effort: Option<String>,
    pub max_output_tokens: Option<u32>,
    pub port: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Endpoint {
    pub host: String,
    pub port: u32,
    pub health_path: String,
    pub served_model: String,
    pub openai: bool,
    pub anthropic: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Capabilities {
    pub tools: bool,
    pub vision: bool,
    pub reasoning: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelManifest {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub engine: EngineKind,
    pub model_files: Vec<String>,
    pub engine_config_path: Option<String>,
    pub launch: LaunchSpec,
    pub endpoint: Endpoint,
    pub settings: ModelSettings,
    pub capabilities: Capabilities,
    pub quantization: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    pub manifest: ModelManifest,
    pub issues: Vec<Issue>,
    pub startable: bool,
    pub favorite: bool,
    pub editable_settings: Vec<String>,
    pub size_bytes: Option<u64>,
    pub last_used_at: Option<String>,
    pub last_tested_at: Option<String>,
    pub best_decode_tps: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredModel {
    pub path: String,
    pub engine_guess: EngineKind,
    pub size_bytes: u64,
    pub suggested_manifest: Option<ModelManifest>,
    /** perché non c'è un manifesto suggerito */
    pub unavailable_reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "state",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum RunState {
    Idle,
    Starting {
        model_id: String,
        started_at: String,
        phase: String,
        progress: Option<f64>,
    },
    Ready {
        /** `None`: motore esterno che non corrisponde a un manifesto */
        model_id: Option<String>,
        started_at: String,
        /** `None`: non sappiamo da quando è pronto */
        ready_at: Option<String>,
        /** porta su cui il motore ascolta davvero (Ollama può essere spostato) */
        port: u16,
        pid: u32,
        owned: bool,
    },
    Stopping {
        model_id: String,
    },
    Failed {
        model_id: String,
        message: String,
        exit_code: Option<i32>,
        log_tail: Vec<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalEngine {
    pub pid: u32,
    pub engine: EngineKind,
    pub port: u16,
    pub served_model: Option<String>,
    pub matched_model_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        AppError {
            code: code.into(),
            message: message.into(),
            detail: None,
        }
    }
    pub fn detail(mut self, detail: impl ToString) -> Self {
        self.detail = Some(detail.to_string());
        self
    }
    pub fn io(message: impl Into<String>, error: impl ToString) -> Self {
        AppError::new("io", message).detail(error)
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)?;
        if let Some(d) = &self.detail {
            write!(f, " ({d})")?;
        }
        Ok(())
    }
}

impl std::error::Error for AppError {}

pub type Result<T> = std::result::Result<T, AppError>;

// ---- telemetria, benchmark e impostazioni ----

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuSample {
    pub name: String,
    pub driver: String,
    pub cuda: Option<String>,
    pub temp_c: Option<f64>,
    pub util_pct: Option<f64>,
    pub power_w: Option<f64>,
    pub power_limit_w: Option<f64>,
    pub vram_used_bytes: Option<u64>,
    pub vram_total_bytes: Option<u64>,
    pub core_mhz: Option<u32>,
    pub mem_mhz: Option<u32>,
    pub fan_pct: Option<u32>,
    /** motivi di rallentamento; `None` se non sta rallentando o non si sa */
    pub throttle: Option<String>,
    pub pcie_rx_bytes_per_sec: Option<f64>,
    pub pcie_tx_bytes_per_sec: Option<f64>,
    /** dette dal motore (Basalt), non dalla scheda */
    pub vram_parts: Option<VramParts>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct VramParts {
    pub experts: Option<u64>,
    pub kv: Option<u64>,
    pub other: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSample {
    pub cpu_pct: f64,
    pub ram_used_bytes: u64,
    pub ram_total_bytes: u64,
    pub disk_read_bytes_per_sec: Option<f64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Activity {
    #[default]
    Idle,
    Prefill,
    Decode,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InferenceSample {
    /** `None`: il motore non lo dice */
    pub activity: Option<Activity>,
    pub decode_tps: Option<f64>,
    pub prefill_tps: Option<f64>,
    pub prefill_progress: Option<f64>,
    pub ttft_ms: Option<f64>,
    pub context_used: Option<u64>,
    pub context_total: Option<u64>,
    pub requests_running: Option<u32>,
    pub requests_waiting: Option<u32>,
    pub draft_acceptance: Option<f64>,
    pub derived: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpertSample {
    pub vram_bytes: Option<u64>,
    pub ram_bytes: Option<u64>,
    pub disk_bytes: Option<u64>,
    pub hit_rate: Option<f64>,
    pub total: Option<u64>,
    pub on_disk: Option<u64>,
    pub cpu_hit_rate: Option<f64>,
    pub peer_hit_rate: Option<f64>,
    pub pcie_share: Option<f64>,
    pub ssd_share: Option<f64>,
    pub lookups_per_sec: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SlotState {
    Idle,
    Prefill,
    Decode,
    Preempted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotSample {
    pub id: u64,
    pub state: SlotState,
    pub prompt_tokens: Option<u64>,
    pub prefill_done: Option<u64>,
    pub cached_tokens: Option<u64>,
    pub generated: Option<u64>,
    pub max_tokens: Option<u64>,
    pub tps: Option<f64>,
    pub context_used: Option<u64>,
    pub context_total: Option<u64>,
    pub draft_length: Option<f64>,
    pub vram_hit_rate: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationCacheSample {
    pub parked: Option<u64>,
    pub bytes: Option<u64>,
    pub budget_bytes: Option<u64>,
    pub evictions: Option<u64>,
    pub restores: Option<u64>,
    pub restored_tokens: Option<u64>,
    pub disk_conversations: Option<u64>,
    pub disk_bytes: Option<u64>,
    pub disk_budget_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EngineRecordEntry {
    pub tps: f64,
    pub tokens: u64,
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineTotals {
    pub since: Option<String>,
    pub requests: u64,
    pub prompt_tokens: u64,
    pub reused_tokens: Option<u64>,
    pub output_tokens: u64,
    pub prompt_ms: Option<f64>,
    pub decode_ms: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EngineRecords {
    pub decode: Option<EngineRecordEntry>,
    pub prefill: Option<EngineRecordEntry>,
    pub totals: Option<EngineTotals>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExpertMap {
    pub total: u64,
    /** 0 = VRAM, 1 = RAM, 2 = SSD */
    pub tier: Vec<u8>,
    pub routed: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryTick {
    pub at: String,
    pub gpu: Option<GpuSample>,
    pub system: SystemSample,
    pub inference: Option<InferenceSample>,
    pub experts: Option<ExpertSample>,
    pub slots: Option<Vec<SlotSample>>,
    pub conversation_cache: Option<ConversationCacheSample>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    pub engine: EngineKind,
    pub version: Option<String>,
    pub commit: Option<String>,
    pub exe_path: String,
    pub config_path: Option<String>,
    pub effective_args: Vec<String>,
    pub details: Vec<(String, String)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RequestStatus {
    Running,
    Done,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestRecord {
    pub id: String,
    pub at: String,
    pub prompt_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub prefill_tps: Option<f64>,
    pub decode_tps: Option<f64>,
    pub ttft_ms: Option<f64>,
    pub duration_ms: Option<f64>,
    pub status: RequestStatus,
    pub cached_tokens: Option<u64>,
    pub draft_acceptance: Option<f64>,
    pub finish_reason: Option<String>,
    pub hit_rate: Option<f64>,
    pub path: Option<String>,
    /** campi calcolati da Prefyre invece che detti dal motore */
    pub derived: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchResult {
    pub id: String,
    pub model_id: String,
    pub at: String,
    pub engine_version: Option<String>,
    pub prompt_tokens: u64,
    pub output_tokens: u64,
    pub prefill_tps: Option<f64>,
    pub decode_tps: Option<f64>,
    pub ttft_ms: Option<f64>,
    pub peak_temp_c: Option<f64>,
    pub peak_vram_bytes: Option<u64>,
    /** campi calcolati con l'orologio invece che dal motore; assente nello storico vecchio */
    #[serde(default)]
    pub derived: Vec<String>,
    /** versione del testo di prova; `None` nelle prove salvate prima del campo */
    #[serde(default)]
    pub prompt_version: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchProgress {
    pub model_id: String,
    pub phase: String,
    pub progress: f64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Motion {
    Full,
    Reduced,
    #[default]
    System,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CustomTheme {
    pub from: String,
    pub to: String,
    pub angle_deg: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Theme {
    pub preset: String,
    pub custom: Option<CustomTheme>,
}

impl Default for Theme {
    fn default() -> Self {
        Theme {
            preset: "banco-di-prova".into(),
            custom: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub close_to_tray: bool,
    pub start_with_windows: bool,
    pub motion: Motion,
    pub temp_alert_c: f64,
    pub recent_folders: Vec<String>,
    pub model_folders: Vec<String>,
    pub theme: Theme,
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings {
            close_to_tray: false,
            start_with_windows: false,
            motion: Motion::System,
            temp_alert_c: 83.0,
            recent_folders: Vec::new(),
            model_folders: Vec::new(),
            theme: Theme::default(),
        }
    }
}

// ---- harness, terminale e chat ----

/** Evento `terminal://data`. */
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalData {
    pub id: String,
    pub data_base64: String,
}

/** Evento `terminal://exit`. */
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExit {
    pub id: String,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HarnessId {
    ClaudeCode,
    Opencode,
    DeepseekHarness,
    Antigravity,
    Hermes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HarnessMode {
    Embedded,
    Window,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LocalModels {
    Supported,
    Unsupported,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HarnessLink {
    Session,
    Config,
    None,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessInfo {
    pub id: HarnessId,
    pub name: String,
    pub installed: bool,
    pub version: Option<String>,
    pub exe_path: Option<String>,
    pub mode: HarnessMode,
    pub local_models: LocalModels,
    pub link: HarnessLink,
    pub configured_for_model_id: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileDiff {
    pub path: String,
    pub diff: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessSetupPreview {
    pub harness_id: HarnessId,
    pub model_id: String,
    pub files: Vec<FileDiff>,
    pub token: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSession {
    pub id: String,
    pub harness_id: HarnessId,
    pub model_id: Option<String>,
    pub cwd: String,
    pub started_at: String,
    pub alive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatDelta {
    pub chat_id: String,
    pub text: String,
    pub reasoning: bool,
    pub done: bool,
    pub error: Option<String>,
}
