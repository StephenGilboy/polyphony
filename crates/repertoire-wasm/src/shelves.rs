//! The Reading room (REP-0004 `shelve` and `shelf`, D-348): a Sketch is
//! checked by the core's `check_sketch` (both nets) and made only by
//! `Sketch::new`; stored Sketches come back only through `read_sketch`,
//! and every answer carrying them is the core's `render_sketches`, which
//! opens with `SKETCH_FRAMING` and names the client that wrote each one.

use repertoire_core::limits::MAX_STORED_SKETCH_BYTES;
use repertoire_core::{
    ClientLabel, Sketch, SketchRef, check_sketch, deployable, read_sketch, render_sketches,
    sketch_expired as core_sketch_expired,
};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::config::read as read_config;
use crate::envelope::BindingError;
use crate::reading::stored_list;
use crate::wire::{context, day, environment};

/// A new Sketch: the exact bytes to store, and its reference.
#[derive(Debug, Serialize, JsonSchema)]
pub struct AddedSketch {
    /// The bytes `Sketch::to_bytes` wrote, as text; store exactly these.
    pub stored: String,
    /// The Sketch's reference, `S-` and ten base32 characters.
    pub id: SketchRef,
}

/// Sketches as a reader sees them, and the same Sketches as framed text
/// (`SKETCH_FRAMING` first, each naming its client). No Sketches: an empty
/// list and the framing alone.
#[derive(Debug, Serialize, JsonSchema)]
pub struct SketchesAnswer {
    /// Each Sketch, in the order given.
    pub sketches: Vec<Sketch>,
    /// The framed text for a model.
    pub text: String,
}

pub(crate) fn add_sketch(
    config: &str,
    draft: &str,
    context_text: &str,
) -> Result<AddedSketch, BindingError> {
    fit(
        "add_sketch",
        &[
            ("config", config),
            ("draft", draft),
            ("context", context_text),
        ],
    )?;
    let ctx = context(context_text)?;
    let config = read_config(config, ctx.environment)?;
    let nets = ctx.nets();
    let draft = check_sketch(draft.as_bytes(), &config, &nets)
        .map_err(|problems| BindingError::refused("draft", problems))?;
    deployable(&draft, ctx.environment).map_err(|rule| BindingError::rule("draft", rule))?;
    let client = ClientLabel::from_name(ctx.client_name.as_deref(), &ctx.client_id, &nets);
    let sketch = Sketch::new(draft, SketchRef::from_random(ctx.random), ctx.today, client);
    let stored = String::from_utf8(sketch.to_bytes()).map_err(|_| BindingError::Internal)?;
    if stored.is_empty() {
        return Err(BindingError::Internal);
    }
    Ok(AddedSketch {
        stored,
        id: sketch.id(),
    })
}

/// Stored Sketches through `read_sketch`: the same list rules as Records.
fn stored_sketches(
    text: &str,
    env: repertoire_core::Environment,
) -> Result<Vec<Sketch>, BindingError> {
    stored_list(text, "sketches", MAX_STORED_SKETCH_BYTES, env, |b| {
        read_sketch(b).ok().map(|s| (s.id(), s))
    })
}

pub(crate) fn sketches(stored: &str, env: &str) -> Result<SketchesAnswer, BindingError> {
    fit("sketches", &[("sketches", stored), ("environment", env)])?;
    let sketches = stored_sketches(stored, environment(env)?)?;
    let refs: Vec<&Sketch> = sketches.iter().collect();
    let text = render_sketches(&refs);
    Ok(SketchesAnswer { sketches, text })
}

pub(crate) fn sketch_expired(
    last_read: &str,
    today: &str,
    config: &str,
    env: &str,
) -> Result<bool, BindingError> {
    fit(
        "sketch_expired",
        &[
            ("last_read", last_read),
            ("today", today),
            ("config", config),
            ("environment", env),
        ],
    )?;
    let last_read = day(last_read)?;
    let today = day(today)?;
    let config = read_config(config, environment(env)?)?;
    Ok(core_sketch_expired(
        last_read,
        today,
        config.shelf_expiry_days(),
    ))
}
