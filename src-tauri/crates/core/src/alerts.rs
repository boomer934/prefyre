//! Quando vale la pena disturbare con una notifica di Windows.
use std::time::{Duration, Instant};

/** Sotto la soglia di almeno tanto l'avviso si riarma. */
const HYSTERESIS_C: f64 = 5.0;
/** Anche riarmato, non più di un avviso in questo tempo. */
const QUIET: Duration = Duration::from_secs(600);
/** Un avvio più lungo di così merita l'avviso «pronto» a finestra nascosta. */
pub const LONG_START: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct TempAlert {
    hot: bool,
    last: Option<Instant>,
}

impl TempAlert {
    /** `true` una volta sola quando la temperatura supera la soglia. */
    pub fn update(&mut self, temp: Option<f64>, limit: f64, now: Instant) -> bool {
        let Some(temp) = temp else {
            return false;
        };
        if temp < limit - HYSTERESIS_C {
            self.hot = false;
        }
        if temp <= limit || self.hot {
            return false;
        }
        if self.last.is_some_and(|t| now.duration_since(t) < QUIET) {
            return false;
        }
        self.hot = true;
        self.last = Some(now);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_ripete_di_continuo() {
        let mut alert = TempAlert::default();
        let start = Instant::now();
        let at = |s| start + Duration::from_secs(s);
        assert!(!alert.update(None, 80.0, at(0)));
        assert!(!alert.update(Some(80.0), 80.0, at(1)));
        assert!(alert.update(Some(81.0), 80.0, at(2)));
        assert!(!alert.update(Some(90.0), 80.0, at(3)));
        // oscillare attorno alla soglia non riarma
        assert!(!alert.update(Some(78.0), 80.0, at(700)));
        assert!(!alert.update(Some(82.0), 80.0, at(701)));
        // raffreddata davvero, ma troppo presto
        assert!(!alert.update(Some(60.0), 80.0, at(702)));
        assert!(alert.update(Some(85.0), 80.0, at(703)));
        assert!(!alert.update(Some(60.0), 80.0, at(704)));
        assert!(!alert.update(Some(85.0), 80.0, at(800)));
        assert!(alert.update(Some(85.0), 80.0, at(1400)));
    }
}
