//! Splitmix64 helpers shared with Swift's `SeededRNG` / `seededShuffled` / `stableSeed64`.
use tether_core::SeededRng;

/// Deterministic Fisher–Yates, identical to Swift `Array.seededShuffled(using:)`.
pub fn seeded_shuffled<T: Clone>(items: &[T], rng: &mut SeededRng) -> Vec<T> {
    let mut v = items.to_vec();
    if v.len() > 1 {
        for i in (1..v.len()).rev() {
            let j = (rng.next_u64() % (i as u64 + 1)) as usize;
            v.swap(i, j);
        }
    }
    v
}

/// FNV-1a over the 16 UUID bytes (Swift `UUID.stableSeed64`). Returns None for a malformed UUID.
pub fn stable_seed64(uuid: &str) -> Option<u64> {
    let hex: Vec<u8> = uuid.bytes().filter(|b| *b != b'-').collect();
    if hex.len() != 32 {
        return None;
    }
    let nib = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for pair in hex.chunks(2) {
        let b = nib(pair[0])? << 4 | nib(pair[1])?;
        h = (h ^ b as u64).wrapping_mul(0x0000_0100_0000_01b3);
    }
    Some(h)
}
