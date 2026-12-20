//! The Panel rules (CTR-0009) across WASM: a Page's Panel Blocks checked
//! against the closed list. The Blocks come as JSON text, read with
//! Counterpoint's own `PageBlocks::from_json` (size, shape, Block cap).

use counterpoint::{PageBlocks, check_page_blocks as check};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::answer;

/// Checks the Page Blocks `blocks_json`: `null` when every Panel Block is a
/// listed kind with arguments within its bounds, else the first refusal
/// (`InvalidPanelBlock` with the Block's position), or why the text isn't
/// Page Blocks.
#[wasm_bindgen]
pub fn check_page_blocks(blocks_json: &str) -> String {
    answer::<()>(PageBlocks::from_json(blocks_json).and_then(|p| check(&p)))
}
