//! Wise Flyer deterministic core. See `DESIGN.md` for the spec.
//! Parity with `tools/wiseflyer-ref-swift` (and WASM) is enforced by
//! `tests/golden.rs` and `web/wiseflyer-parity.mjs`.

pub mod ghost;
pub mod match_model;
pub mod pipes;
pub mod sim;

pub use ghost::{GhostRecorder, GhostReplayData, GhostSnapshot};
pub use match_model::*;
pub use pipes::PipeGenerator;
pub use sim::{Config, Event, WiseFlyer};
