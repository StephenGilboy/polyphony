//! The Panel rules (CTR-0009) across WASM: a Page's Panel Blocks checked
//! against the closed list, a Page planned for a Viewer, and a Copy's key.
//! The Blocks come as JSON text, read with Counterpoint's own
//! `PageBlocks::from_json` (size, shape, no repeated key, Block cap), so a
//! caller holding a Page's text passes the text and no key is lost to a
//! parse in TypeScript.
//!
//! A Viewer is named by its tier only, never by a Scope list: the Scope set
//! is built here, in Rust (D-382), and v1 builds the public Viewer only.

use counterpoint::{
    CopyKey, CounterpointError, MotifId, PageBlocks, PagePlan, Registry, Viewer, ViewerTier,
    check_page_blocks as check, copy_key_of, plan_page as plan,
};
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

/// A tier's name: `public` or `owner`, else `InvalidViewerTier`.
fn tier(name: &str) -> Result<ViewerTier, CounterpointError> {
    match name {
        "public" => Ok(ViewerTier::Public),
        "owner" => Ok(ViewerTier::Owner),
        _ => Err(CounterpointError::InvalidViewerTier),
    }
}

/// The Viewer for a tier name. v1 builds the public Viewer only; the
/// Owner's comes with OVT-0013, from Fermata's answer, never from a name.
fn viewer(name: &str) -> Result<Viewer, CounterpointError> {
    match tier(name)? {
        ViewerTier::Public => Ok(Viewer::public()),
        ViewerTier::Owner => Err(CounterpointError::InvalidViewerTier),
    }
}

/// Plans the Page Blocks `blocks_json` for the Viewer of tier `tier_name`
/// (`public` only in v1), given the live Motifs (`live`, each a Motif id; a
/// malformed one is refused, never skipped, D-379) and the registry
/// snapshot `registry_json`.
#[wasm_bindgen]
pub fn plan_page(
    tier_name: &str,
    blocks_json: &str,
    live: Vec<String>,
    registry_json: &str,
) -> String {
    answer::<PagePlan>((|| {
        let v = viewer(tier_name)?;
        let page = PageBlocks::from_json(blocks_json)?;
        let live = live
            .into_iter()
            .map(MotifId::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        let registry: Registry = serde_json::from_str(registry_json)
            .map_err(|_| CounterpointError::MalformedHealthValue("registry"))?;
        plan(&page, &v, &live, &registry)
    })())
}

/// The key of the Copy for a Panel of kind `kind` with the arguments
/// `args_json`, seen by tier `tier_name`: `null` for a kind that reads
/// nothing and for any tier but `public`.
#[wasm_bindgen]
pub fn copy_key(kind: &str, args_json: &str, tier_name: &str) -> String {
    answer::<Option<CopyKey>>(tier(tier_name).and_then(|t| copy_key_of(kind, args_json, t)))
}
