//! Shared deterministic core for Pinline (compound-bow archery) and Ridgeshot
//! (long-range rifle). See DESIGN.md.
pub mod codec;
pub mod dmath;
pub mod matchengine;
pub mod model;
pub mod physics;
pub mod range;
pub mod rng;
pub mod sim;

pub use model::*;
pub use sim::{Action, Segment, ShotConfig, ShotEvent, ShotInput, ShotResult, ShotSim, Stage, DT};
