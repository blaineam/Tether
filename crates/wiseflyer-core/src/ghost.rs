//! Ghost replay data — JSON-compatible with Swift `GhostReplayData` (Codable).
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GhostSnapshot {
    pub timestamp_ms: u16,
    pub y_position: i16,
    pub did_tap: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GhostReplayData {
    pub version: u8,
    pub final_score: i64,
    pub death_timestamp: f64,
    pub snapshots: Vec<GhostSnapshot>,
}

/// Frame-driven recorder (15 Hz sampling plus every tap), the same
/// normalisation as Swift `GhostRecorder`: ratio of playable height, clamped
/// to [-0.5, 1.5], scaled to Int16.
pub struct GhostRecorder {
    floor_h: f64,
    playable: f64,
    snaps: Vec<GhostSnapshot>,
    last_sample_frame: u32,
}

impl GhostRecorder {
    pub fn new(scene_h: f64, floor_h: f64) -> Self {
        GhostRecorder { floor_h, playable: scene_h - floor_h, snaps: vec![], last_sample_frame: 0 }
    }
    /// `frame` is the 1-based sim frame (60 Hz).
    pub fn record(&mut self, frame: u32, y: f64, tap: bool) {
        let ms = frame as f64 * 1000.0 / 60.0;
        // 15 Hz == every 4th 60 Hz frame (integer math, no float drift)
        if !(tap || frame - self.last_sample_frame >= 4) { return; }
        self.last_sample_frame = frame;
        let ratio = (y - self.floor_h) / self.playable;
        let r = f64::max(-0.5, f64::min(1.5, ratio));
        let v = r * 32767.0;
        self.snaps.push(GhostSnapshot {
            timestamp_ms: f64::min(ms, 65535.0) as u16,
            y_position: v as i16,
            did_tap: tap,
        });
    }
    pub fn finalize(self, score: i64, death_frame: u32) -> GhostReplayData {
        GhostReplayData { version: 1, final_score: score, death_timestamp: death_frame as f64 / 60.0, snapshots: self.snaps }
    }
}

/// Y (in world units) of the ghost at `t_ms`, linearly interpolated.
pub fn ghost_y_at(g: &GhostReplayData, t_ms: f64, scene_h: f64, floor_h: f64) -> Option<f64> {
    let s = &g.snapshots;
    if s.is_empty() { return None; }
    let to_y = |v: i16| floor_h + (v as f64 / 32767.0) * (scene_h - floor_h);
    if t_ms <= s[0].timestamp_ms as f64 { return Some(to_y(s[0].y_position)); }
    for w in s.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        if t_ms <= b.timestamp_ms as f64 {
            let span = b.timestamp_ms as f64 - a.timestamp_ms as f64;
            let f = if span > 0.0 { (t_ms - a.timestamp_ms as f64) / span } else { 1.0 };
            return Some(to_y(a.y_position) + (to_y(b.y_position) - to_y(a.y_position)) * f);
        }
    }
    Some(to_y(s[s.len() - 1].y_position))
}
