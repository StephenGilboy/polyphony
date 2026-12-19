//! What a sender sees of their own Responses (FUG-0005, D-377): the
//! listing window's start for the shell's select, and the core's view of
//! the rows it selected. The rows carry no Disposition.

use fugue_core::{MyResponseRow, MyResponses, PostSlug, PublicAnswer, Withdrawn};
use schemars::JsonSchema;
use serde::Deserialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, seconds, shape, wire};
use crate::wire_limits::{fit, items};

/// One of the sender's stored Responses, as the shell selected it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MyResponseWire {
    /// The Response's reference (its id).
    pub reference: String,
    /// The Post it answers.
    pub post: String,
    /// When it arrived, Unix seconds.
    pub arrived: u64,
    /// Whether the Owner has handled it.
    pub handled: bool,
}

/// The first second a Response may have arrived at and still be listed at
/// `now`; the shell selects only rows at or after it.
#[wasm_bindgen]
pub fn listing_since(now: f64, config: &Config) -> String {
    answer((|| -> Result<u64, BindingError> {
        Ok(fugue_core::listing_since(seconds(now, "now")?, config.get()?).get())
    })())
}

/// The sender's listed Responses at `now`: inside the listing window only,
/// newest first, each received or seen, in the public frame (D-119).
#[wasm_bindgen]
pub fn my_responses(rows: &str, now: f64, config: &Config) -> String {
    answer((|| -> Result<PublicAnswer<MyResponses>, BindingError> {
        fit("my_responses", "rows", rows)?;
        let rows: Vec<MyResponseWire> = wire(rows, "rows")?;
        items("my_responses", "rows", rows.len())?;
        let rows = rows
            .into_iter()
            .map(|r| {
                Ok(MyResponseRow {
                    post: PostSlug::try_from(r.post.as_str()).map_err(|_| shape("rows.post"))?,
                    arrived: seconds(r.arrived as f64, "rows.arrived")?,
                    reference: r.reference,
                    handled: r.handled,
                })
            })
            .collect::<Result<Vec<_>, BindingError>>()?;
        Ok(fugue_core::my_responses(
            &rows,
            seconds(now, "now")?,
            config.get()?,
        ))
    })())
}

/// `fugue.withdraw`'s answer: the same fixed wording whatever the reference
/// named, in the public frame (D-119).
#[wasm_bindgen]
pub fn withdrawn(config: &Config) -> String {
    answer(
        config
            .get()
            .map(|c| -> PublicAnswer<Withdrawn> { fugue_core::withdrawn(c.frame()) }),
    )
}
