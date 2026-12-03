//! Portable match payload codec. iOS uses `z.` + base64(LZFSE) (Apple-only);
//! this adds `d.` + base64(zlib/deflate) readable everywhere. Legacy raw
//! base64 JSON still decodes. LZFSE (`z.`) cannot be decoded off-Apple and is
//! rejected with a clear error (the iOS apps should emit/accept `d.` for
//! cross-platform matches).
use crate::model::{wire, Game, Match};

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_encode(d: &[u8]) -> String {
    let mut o = String::with_capacity((d.len() + 2) / 3 * 4);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        o.push(B64[(n >> 18) as usize & 63] as char);
        o.push(B64[(n >> 12) as usize & 63] as char);
        o.push(if c.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        o.push(if c.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    o
}

pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buf = 0u32; let mut bits = 0;
    for ch in s.bytes() {
        if ch == b'=' { break; }
        let v = B64.iter().position(|&x| x == ch)? as u32;
        buf = buf << 6 | v; bits += 6;
        if bits >= 8 { bits -= 8; out.push((buf >> bits) as u8); buf &= (1 << bits) - 1; }
    }
    Some(out)
}

pub fn encode(game: Game, m: &Match) -> String {
    let json = wire::match_to_json(game, m).into_bytes();
    let z = miniz_oxide::deflate::compress_to_vec_zlib(&json, 9);
    if z.len() < json.len() { format!("d.{}", b64_encode(&z)) } else { b64_encode(&json) }
}

pub fn decode(game: Game, s: &str) -> Result<Match, String> {
    let json = if let Some(rest) = s.strip_prefix("d.") {
        let z = b64_decode(rest).ok_or("bad base64")?;
        miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&z, 4 << 20).map_err(|e| format!("inflate: {e:?}"))?
    } else if s.starts_with("z.") {
        return Err("LZFSE payload (z.) is Apple-only; ask the sender for a d. payload".into());
    } else { b64_decode(s).ok_or("bad base64")? };
    wire::match_from_json(game, std::str::from_utf8(&json).map_err(|e| e.to_string())?)
}
