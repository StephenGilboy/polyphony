//! When reader data goes (D-118): the retention schedule, the duplicate-key
//! window and the drop-count window. "Past" a period is strictly after it.

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::FugueConfig;
use crate::ids::{Day, UnixSeconds};
use crate::moderation::Disposition;

/// The facts about one stored Response.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct RetentionFacts {
    /// Its Disposition.
    pub disposition: Disposition,
    /// Whether it is featured now.
    pub featured: bool,
    /// The day it arrived.
    pub arrived: Day,
    /// The day the Owner handled it, if they did.
    pub handled: Option<Day>,
}

/// Keep or purge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Retention {
    /// Keep it.
    Keep,
    /// Purge it.
    Purge,
}

/// Dropped is always purged; otherwise a featured Response is kept; a handled
/// one is purged past `handled_days` from when it was handled; Held and
/// Collected are purged past `held_days` or `collected_days` from arrival.
pub fn retention(facts: &RetentionFacts, today: Day, config: &FugueConfig) -> Retention {
    let r = config.retention();
    let past = |from: Day, days: u32| today.0.saturating_sub(from.0) > days;
    let purge = match (facts.disposition, facts.featured, facts.handled) {
        (Disposition::Dropped, _, _) => true,
        (_, true, _) => false,
        (_, false, Some(handled)) => past(handled, r.handled_days),
        (Disposition::Held, false, None) => past(facts.arrived, r.held_days),
        (Disposition::Collected, false, None) => past(facts.arrived, r.collected_days),
    };
    if purge {
        Retention::Purge
    } else {
        Retention::Keep
    }
}

/// Whether a duplicate key stored at `stored_at` is past its window.
pub fn duplicate_key_expired(
    stored_at: UnixSeconds,
    now: UnixSeconds,
    config: &FugueConfig,
) -> bool {
    let window = config.retention().duplicate_key_hours.saturating_mul(3_600);
    now.get().saturating_sub(stored_at.get()) > window
}

/// Whether a drop counted on `day` is past the drop-count window.
pub fn drop_count_expired(day: Day, today: Day, config: &FugueConfig) -> bool {
    today.0.saturating_sub(day.0) > config.retention().drop_count_days
}
