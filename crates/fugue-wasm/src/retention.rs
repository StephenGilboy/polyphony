//! When reader data goes (D-118).

use fugue_core::{
    Disposition, Retention, RetentionFacts, drop_count_expired as core_drop_count_expired,
    duplicate_key_expired as core_duplicate_key_expired, retention as core_retention,
};
use schemars::JsonSchema;
use serde::Deserialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, day, seconds, shape, wire};
use crate::publishing::word;
use crate::wire_limits::fit;

/// The facts about one stored Response.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RetentionFactsWire {
    /// Its Disposition: `dropped`, `held` or `collected`.
    pub disposition: String,
    /// Whether it is featured now.
    pub featured: bool,
    /// The day it arrived (days since 1970-01-01).
    pub arrived: u64,
    /// The day the Owner handled it, if they did.
    #[serde(default)]
    pub handled: Option<u64>,
}

fn day_of(n: u64, path: &str) -> Result<fugue_core::Day, BindingError> {
    u32::try_from(n)
        .map(fugue_core::Day)
        .map_err(|_| shape(path))
}

/// Keep or purge one stored Response, on `today`.
#[wasm_bindgen]
pub fn retention(facts: &str, today: f64, config: &Config) -> String {
    answer((|| -> Result<Retention, BindingError> {
        fit("retention", "facts", facts)?;
        let f: RetentionFactsWire = wire(facts, "facts")?;
        let facts = RetentionFacts {
            disposition: word(
                &[
                    Disposition::Dropped,
                    Disposition::Held,
                    Disposition::Collected,
                ],
                &f.disposition,
                "facts.disposition",
            )?,
            featured: f.featured,
            arrived: day_of(f.arrived, "facts.arrived")?,
            handled: f.handled.map(|h| day_of(h, "facts.handled")).transpose()?,
        };
        Ok(core_retention(&facts, day(today, "today")?, config.get()?))
    })())
}

/// Whether a duplicate key stored at `stored_at` is past its window at `now`.
#[wasm_bindgen]
pub fn duplicate_key_expired(stored_at: f64, now: f64, config: &Config) -> String {
    answer((|| -> Result<bool, BindingError> {
        Ok(core_duplicate_key_expired(
            seconds(stored_at, "stored_at")?,
            seconds(now, "now")?,
            config.get()?,
        ))
    })())
}

/// Whether a drop counted on `day` is past the drop-count window on `today`.
#[wasm_bindgen]
pub fn drop_count_expired(day: f64, today: f64, config: &Config) -> String {
    answer((|| -> Result<bool, BindingError> {
        Ok(core_drop_count_expired(
            self::day_of_number(day, "day")?,
            self::day_of_number(today, "today")?,
            config.get()?,
        ))
    })())
}

fn day_of_number(n: f64, path: &str) -> Result<fugue_core::Day, BindingError> {
    crate::envelope::day(n, path)
}
