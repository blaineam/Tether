//! Tether: the portable, deterministic game-core contract shared by every
//! platform (iOS via UniFFI, web via WASM, Android via JNI, and later an
//! emulator host). A core owns ALL simulation state and never touches a
//! clock, a global RNG, the network or the renderer.

mod rng;
pub use rng::{fnv1a64, SeededRng};

/// One player's input for a single step. `slot` is the player index.
#[derive(Clone, Debug, PartialEq)]
pub struct SlotInput<I> {
    pub slot: u8,
    pub input: I,
}

/// The contract every game core implements. Cores must be pure functions of
/// (seed, config, ordered inputs): same history in, bit-identical state out.
pub trait GameCore: Sized {
    type Config;
    type Input: Clone;
    type Event;

    fn new(seed: u64, config: Self::Config) -> Self;

    /// Advance one step with the inputs for that step (ordered by slot).
    fn step(&mut self, inputs: &[SlotInput<Self::Input>]) -> Vec<Self::Event>;

    /// Serialize full state (for rollback, late join, save states).
    fn snapshot(&self) -> Vec<u8>;

    /// Restore from `snapshot`. Returns false if the bytes are invalid.
    fn restore(&mut self, bytes: &[u8]) -> bool;

    /// State hash used for desync detection between peers.
    fn state_hash(&self) -> u64 {
        fnv1a64(&self.snapshot())
    }
}
