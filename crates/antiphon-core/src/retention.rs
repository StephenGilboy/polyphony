//! The retention schedule (D-99). The periods are constants: they are
//! policy published in the privacy note, not abuse limits.

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::{Day, Days};

/// Days a handled Message is kept after it was handled.
pub const HANDLED_KEEP_DAYS: Days = Days(180);
/// Days a Message not handled is kept after it arrived (one year).
pub const UNHANDLED_KEEP_DAYS: Days = Days(365);
/// Days a Message stored as spam is kept after it arrived.
pub const SPAM_KEEP_DAYS: Days = Days(30);

/// Keep or delete.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Retention {
    /// Keep it.
    Keep,
    /// Delete it, with its Triage result and Notification records.
    Delete,
}

/// The retention decision for one Message on `today`: Spam past 30 days
/// from arrival (Spam wins over handled), handled past 180 days from being
/// handled, otherwise past 365 days from arrival.
pub fn retention(spam: bool, arrived: Day, handled: Option<Day>, today: Day) -> Retention {
    let past = |since: Day, keep: Days| today.since(since).is_some_and(|d| d > keep);
    let delete = if spam {
        past(arrived, SPAM_KEEP_DAYS)
    } else if let Some(h) = handled {
        past(h, HANDLED_KEEP_DAYS)
    } else {
        past(arrived, UNHANDLED_KEEP_DAYS)
    };
    if delete {
        Retention::Delete
    } else {
        Retention::Keep
    }
}
