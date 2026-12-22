//! The Panel rules (CTR-0009) across WASM: a Page's Panel Blocks checked
//! against the closed list, a Page planned for a Viewer, a Copy's key, a
//! Panel's answer checked against its kind, and a Panel's outcome.
//! The Blocks come as JSON text, read with Counterpoint's own
//! `PageBlocks::from_json` (size, shape, no repeated key, Block cap), so a
//! caller holding a Page's text passes the text and no key is lost to a
//! parse in TypeScript.
//!
//! A Viewer is named by its tier only, never by a Scope list: the Scope set
//! is built here, in Rust (D-382), and v1 builds the public Viewer only.

use counterpoint::{
    CopyKey, CounterpointError, MotifId, PageBlocks, PagePlan, PanelAnswerCheck, PanelBlockRefusal,
    PanelOutcome, PanelOutcomeInput, PanelPolicy, PanelPolicyFields, PanelRead, PanelVocabulary,
    Registry, ToolResult, Viewer, ViewerTier, check_page_blocks as check,
    check_panel_answer as check_answer, copy_key_of, plan_page as plan,
    plan_page_source as plan_source,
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
        let (live, registry) = held(live, registry_json)?;
        plan(&page, &v, &live, &registry)
    })())
}

/// The live Motifs and the registry snapshot, as every planning export
/// takes them.
fn held(
    live: Vec<String>,
    registry_json: &str,
) -> Result<(Vec<MotifId>, Registry), CounterpointError> {
    let live = live
        .into_iter()
        .map(MotifId::try_from)
        .collect::<Result<Vec<_>, _>>()?;
    let registry = serde_json::from_str(registry_json)
        .map_err(|_| CounterpointError::MalformedHealthValue("registry"))?;
    Ok((live, registry))
}

/// Plans the read of the page source `kind` with the arguments `args_json`
/// for the Viewer of tier `tier_name`, with `live` and `registry_json` as
/// [`plan_page`] takes them: the read, or `null` for a source that is
/// hidden, unknown or malformed, all alike.
#[wasm_bindgen]
pub fn plan_page_source(
    tier_name: &str,
    kind: &str,
    args_json: &str,
    live: Vec<String>,
    registry_json: &str,
) -> String {
    answer::<Option<PanelRead>>((|| {
        let v = viewer(tier_name)?;
        let (live, registry) = held(live, registry_json)?;
        Ok(plan_source(kind, args_json, &v, &live, &registry))
    })())
}

/// The key of the Copy for a Panel of kind `kind` with the arguments
/// `args_json`, seen by tier `tier_name`: `null` for a kind that reads
/// nothing and for any tier but `public`.
#[wasm_bindgen]
pub fn copy_key(kind: &str, args_json: &str, tier_name: &str) -> String {
    answer::<Option<CopyKey>>(tier(tier_name).and_then(|t| copy_key_of(kind, args_json, t)))
}

/// Checks the Tool result `result_json` as the answer of a Panel of kind
/// `kind` (listed byte for byte, else `InvalidPanel`): `{"accepted": ...}`
/// with the answer cut to the kind's `show` count, or `{"refused": code}`.
/// A result that isn't a Tool result is `MalformedPanelValue`.
#[wasm_bindgen]
pub fn check_panel_answer(kind: &str, result_json: &str) -> String {
    answer::<PanelAnswerCheck>((|| {
        let k = PanelVocabulary::shipped()?
            .kind(kind)
            .ok_or(CounterpointError::InvalidPanel {
                why: PanelBlockRefusal::UnknownKind,
            })?;
        let result: ToolResult = serde_json::from_str(result_json)
            .map_err(|_| CounterpointError::MalformedPanelValue("tool result"))?;
        Ok(check_answer(k, &result).into())
    })())
}

/// A Panel's outcome for the inputs `input_json` (a `PanelOutcomeInput`)
/// under the Panel policy `policy_json` (`InvalidPanelPolicy` for a zero
/// or inverted time).
#[wasm_bindgen]
pub fn panel_outcome(input_json: &str, policy_json: &str) -> String {
    answer::<PanelOutcome>((|| {
        let input: PanelOutcomeInput = serde_json::from_str(input_json)
            .map_err(|_| CounterpointError::MalformedPanelValue("panel outcome input"))?;
        let fields: PanelPolicyFields = serde_json::from_str(policy_json)
            .map_err(|_| CounterpointError::MalformedPanelValue("panel policy"))?;
        Ok(input.outcome(&PanelPolicy::new(fields)?))
    })())
}
