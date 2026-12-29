//! GPU via NVML. Senza scheda NVIDIA tutto vale `None`; mai `nvidia-smi`.
use crate::types::GpuSample;
use nvml_wrapper::bitmasks::device::ThrottleReasons;
use nvml_wrapper::enum_wrappers::device::PcieUtilCounter;
use nvml_wrapper::enum_wrappers::device::{Clock, TemperatureSensor};
use nvml_wrapper::Nvml;
use std::sync::OnceLock;

fn nvml() -> Option<&'static Nvml> {
    static NVML: OnceLock<Option<Nvml>> = OnceLock::new();
    NVML.get_or_init(|| Nvml::init().ok()).as_ref()
}

/** VRAM usata e totale in byte: lettura minima, per runner e catalogo. */
pub fn vram() -> Option<(u64, u64)> {
    let memory = nvml()?.device_by_index(0).ok()?.memory_info().ok()?;
    Some((memory.used, memory.total))
}

fn throttle_text(r: ThrottleReasons) -> Option<String> {
    let names = [
        (ThrottleReasons::SW_POWER_CAP, "limite di potenza"),
        (ThrottleReasons::HW_SLOWDOWN, "rallentamento hardware"),
        (ThrottleReasons::SW_THERMAL_SLOWDOWN, "temperatura"),
        (
            ThrottleReasons::HW_THERMAL_SLOWDOWN,
            "temperatura (hardware)",
        ),
        (ThrottleReasons::HW_POWER_BRAKE_SLOWDOWN, "freno di potenza"),
    ];
    let active: Vec<&str> = names
        .iter()
        .filter(|(flag, _)| r.contains(*flag))
        .map(|(_, name)| *name)
        .collect();
    (!active.is_empty()).then(|| active.join(", "))
}

pub fn sample() -> Option<GpuSample> {
    let nvml = nvml()?;
    let device = nvml.device_by_index(0).ok()?;
    let memory = device.memory_info().ok();
    Some(GpuSample {
        name: device.name().ok()?,
        driver: nvml.sys_driver_version().ok()?,
        cuda: nvml.sys_cuda_driver_version().ok().map(|v| {
            format!(
                "{}.{}",
                nvml_wrapper::cuda_driver_version_major(v),
                nvml_wrapper::cuda_driver_version_minor(v)
            )
        }),
        temp_c: device
            .temperature(TemperatureSensor::Gpu)
            .ok()
            .map(f64::from),
        util_pct: device.utilization_rates().ok().map(|u| f64::from(u.gpu)),
        power_w: device.power_usage().ok().map(|mw| f64::from(mw) / 1000.0),
        power_limit_w: device
            .enforced_power_limit()
            .ok()
            .map(|mw| f64::from(mw) / 1000.0),
        vram_used_bytes: memory.as_ref().map(|m| m.used),
        vram_total_bytes: memory.as_ref().map(|m| m.total),
        core_mhz: device.clock_info(Clock::Graphics).ok(),
        mem_mhz: device.clock_info(Clock::Memory).ok(),
        fan_pct: device.fan_speed(0).ok(),
        throttle: device
            .current_throttle_reasons()
            .ok()
            .and_then(throttle_text),
        // NVML dà KiB al secondo
        pcie_rx_bytes_per_sec: device
            .pcie_throughput(PcieUtilCounter::Receive)
            .ok()
            .map(|k| f64::from(k) * 1024.0),
        pcie_tx_bytes_per_sec: device
            .pcie_throughput(PcieUtilCounter::Send)
            .ok()
            .map(|k| f64::from(k) * 1024.0),
        vram_parts: None,
    })
}
