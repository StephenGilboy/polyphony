//! The Release file of a Motif from another repository (KIT-0001, D-406).

use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::answer;

/// The checked Release in a Release file's exact bytes, with its fingerprint,
/// or the first rule it breaks. It takes bytes, never text: a decoder may
/// drop a byte order mark or replace what isn't UTF-8, and the fingerprint
/// has to cover the file as it is.
#[wasm_bindgen]
pub fn check_release(bytes: &[u8]) -> String {
    answer(counterpoint::Release::read(bytes))
}
