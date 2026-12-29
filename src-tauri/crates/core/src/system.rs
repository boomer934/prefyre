//! CPU, RAM e lettura da disco del computer.
use crate::types::SystemSample;
use std::time::Instant;
use sysinfo::{DiskRefreshKind, Disks, System};

pub struct SystemReader {
    system: System,
    disks: Disks,
    disks_at: Instant,
}

impl Default for SystemReader {
    fn default() -> Self {
        Self::new()
    }
}

impl SystemReader {
    pub fn new() -> Self {
        let mut system = System::new();
        system.refresh_cpu_usage();
        SystemReader {
            system,
            disks: Disks::new_with_refreshed_list_specifics(
                DiskRefreshKind::nothing().with_io_usage(),
            ),
            disks_at: Instant::now(),
        }
    }

    /** CPU e disco sono medie dall'ultima lettura. */
    pub fn sample(&mut self) -> SystemSample {
        self.system.refresh_cpu_usage();
        let seconds = self.disks_at.elapsed().as_secs_f64();
        self.disks
            .refresh_specifics(false, DiskRefreshKind::nothing().with_io_usage());
        self.disks_at = Instant::now();
        // più volumi dello stesso disco riportano gli stessi contatori
        let read = self
            .disks
            .iter()
            .map(|d| d.usage().read_bytes)
            .max()
            .filter(|_| seconds > 0.05);
        let (total, free) = crate::win::ram().unwrap_or((0, 0));
        SystemSample {
            cpu_pct: f64::from(self.system.global_cpu_usage()),
            ram_used_bytes: total.saturating_sub(free),
            ram_total_bytes: total,
            disk_read_bytes_per_sec: read.map(|r| r as f64 / seconds),
        }
    }
}
