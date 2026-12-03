//! PlayClock: elapsed only counts while actually playing. `now` is seconds
//! on any monotonic-enough timeline (the host supplies it).
pub const REASON_PLAYER: u8 = 1;
pub const REASON_AWAY: u8 = 2;

#[derive(Clone, Debug, PartialEq)]
pub struct PlayClock {
    pub played: f64,
    pub running_since: Option<f64>,
    pub reasons: u8,
    pub is_stopped: bool,
}

impl PlayClock {
    pub fn started_at(now: f64) -> Self {
        Self { played: 0.0, running_since: Some(now), reasons: 0, is_stopped: false }
    }
    pub fn rehydrate(played: f64, started_at: Option<f64>) -> Self {
        Self { played: played.max(0.0), running_since: started_at, reasons: 0, is_stopped: false }
    }
    pub fn is_running(&self) -> bool {
        self.running_since.is_some()
    }
    pub fn is_paused(&self) -> bool {
        self.reasons != 0
    }
    pub fn elapsed(&self, now: f64) -> f64 {
        match self.running_since {
            None => self.played,
            Some(s) => self.played + (now - s).max(0.0),
        }
    }
    pub fn pause(&mut self, reason: u8, now: f64) {
        self.reasons |= reason;
        self.fold(now);
    }
    pub fn resume(&mut self, reason: u8, now: f64) {
        self.reasons &= !reason;
        if self.reasons != 0 || self.is_stopped || self.running_since.is_some() {
            return;
        }
        self.running_since = Some(now);
    }
    pub fn stop(&mut self, now: f64) {
        self.fold(now);
        self.is_stopped = true;
    }
    fn fold(&mut self, now: f64) {
        self.played = self.elapsed(now);
        self.running_since = None;
    }
}
