//! Boards must never display profanity: every straight line, both directions,
//! is screened; generators re-roll deterministically on a hit.
pub const FLAGGED: &[&str] = &[
    "fuck", "shit", "cunt", "jizz", "nigg", "piss", "crap", "damn",
    "dick", "tits", "slut", "whore", "wank", "twat", "porn", "rape",
    "arse", "fart", "turd", "poop", "anus", "boob", "ass", "sex",
    "spic", "kike", "dyke", "gook", "chink", "wetback", "nazi", "kkk",
    "fick", "arsch", "fotze", "scheiss", "hure", "wichs", "muschi",
    "titten",
    "puta", "puto", "mierda", "joder", "polla", "verga", "culo",
    "pendejo", "carajo", "chinga", "cabron",
    "merde", "putain", "salope", "connard", "connasse", "encule",
    "pute", "foutre", "salaud",
    "cazzo", "figa", "stronzo", "puttana", "troia", "minchia",
    "caralho", "foda", "foder", "buceta", "porra", "bosta",
    "kuso", "manko", "shibal", "ssibal", "sibal", "tamade", "caonima",
    "shabi",
];

pub fn lines(size: usize, letters: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    let mut line = |cells: &[usize]| {
        if cells.len() >= 3 {
            out.push(cells.iter().map(|&i| letters[i] as char).collect::<String>());
        }
    };
    let n = size as i64;
    for r in 0..size {
        let v: Vec<usize> = (0..size).map(|c| r * size + c).collect();
        line(&v);
    }
    for c in 0..size {
        let v: Vec<usize> = (0..size).map(|r| r * size + c).collect();
        line(&v);
    }
    for start in 0..(2 * n - 1) {
        let mut down_right = Vec::new();
        let mut down_left = Vec::new();
        for r in 0..n {
            let c_right = start - (n - 1) + r;
            if (0..n).contains(&c_right) {
                down_right.push((r * n + c_right) as usize);
            }
            let c_left = start - r;
            if (0..n).contains(&c_left) {
                down_left.push((r * n + c_left) as usize);
            }
        }
        line(&down_right);
        line(&down_left);
    }
    out
}

pub fn first_violation(size: usize, letters: &[u8]) -> Option<&'static str> {
    for text in lines(size, letters) {
        let reversed: String = text.chars().rev().collect();
        for term in FLAGGED {
            if text.contains(term) || reversed.contains(term) {
                return Some(term);
            }
        }
    }
    None
}

pub fn salted(seed: u64, attempt: u64) -> u64 {
    if attempt == 0 { seed } else { seed ^ attempt.wrapping_mul(0x9E37_79B9_7F4A_7C15) }
}
