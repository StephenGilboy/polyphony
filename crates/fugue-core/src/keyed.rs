//! HMAC-SHA256 over length-prefixed fields, for the duplicate key and the
//! Feed cursor. Each use has its own key type and its own label (NIST SP
//! 800-224 R6); tags are never truncated.

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

/// A MAC under a 32-byte key. HMAC pads a key shorter than the hash's block
/// (64 bytes for SHA-256) with zeros (RFC 2104), so the key is written into a
/// zeroed block and the infallible constructor is used.
pub(crate) fn mac(key: &[u8; 32]) -> Hmac<Sha256> {
    let mut block = [0u8; 64];
    for (slot, byte) in block.iter_mut().zip(key) {
        *slot = *byte;
    }
    <Hmac<Sha256> as KeyInit>::new(&block.into())
}

/// Feeds `field` as its length (u64, big-endian) and then its bytes.
pub(crate) fn update(m: &mut Hmac<Sha256>, field: &[u8]) {
    let len = u64::try_from(field.len()).unwrap_or(u64::MAX);
    m.update(&len.to_be_bytes());
    m.update(field);
}
