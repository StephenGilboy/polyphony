//! The retention schedule (D-99, D-448). The periods are constants: they are
//! policy published in the privacy note, not abuse limits.
//!
//! It is written twice: [`deletion_day`] for one Message, and
//! [`retention_cutoffs`] for SQL, which compares plain columns so that a
//! Message with damaged text still goes. A property test holds them together.

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::{Day, Days, MINUTES_PER_DAY, Minute};

/// Days a handled Message is kept after it was handled.
pub const HANDLED_KEEP_DAYS: Days = Days(180);
/// Days a Message not handled is kept after it arrived (one year).
pub const UNHANDLED_KEEP_DAYS: Days = Days(365);
/// Days a Message is kept after it became Spam.
pub const SPAM_KEEP_DAYS: Days = Days(30);

/// The periods, as the privacy page reads them (`data/retention.json`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct RetentionPeriods {
    /// [`SPAM_KEEP_DAYS`].
    pub spam_days: Days,
    /// [`HANDLED_KEEP_DAYS`].
    pub handled_days: Days,
    /// [`UNHANDLED_KEEP_DAYS`].
    pub unhandled_days: Days,
}

/// The schedule's periods.
pub const RETENTION_PERIODS: RetentionPeriods = RetentionPeriods {
    spam_days: SPAM_KEEP_DAYS,
    handled_days: HANDLED_KEEP_DAYS,
    unhandled_days: UNHANDLED_KEEP_DAYS,
};

/// The minutes a Message's deletion date is counted from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MessageDates {
    /// When it arrived.
    pub arrived: Minute,
    /// When the Owner last made it handled, kept when it is taken back.
    pub handled: Option<Minute>,
    /// Whether it is handled now.
    pub is_handled: bool,
    /// Since when its Priority in effect has been Spam; `None` when it isn't,
    /// or when that was never recorded.
    pub spam: Option<Minute>,
}

/// The first day on which a Message whose `keep` days run from `since` is due:
/// the day after the last whole day it is kept.
fn day_after(since: Minute, keep: Days) -> Day {
    Day(since.day().0.saturating_add(keep.0).saturating_add(1))
}

/// The day a Message is due to be deleted: 30 days after it became Spam, but
/// never later than its ordinary date (D-448). That is 180 days after it was
/// handled; or, when it isn't handled now, a year after it arrived, and not
/// before 180 days after it was last handled.
pub fn deletion_day(m: MessageDates) -> Day {
    let handled = m.handled.map(|h| day_after(h, HANDLED_KEEP_DAYS));
    let year = day_after(m.arrived, UNHANDLED_KEEP_DAYS);
    let ordinary = match handled {
        Some(due) if m.is_handled => due,
        Some(due) => due.max(year),
        None => year,
    };
    m.spam
        .map_or(ordinary, |s| ordinary.min(day_after(s, SPAM_KEEP_DAYS)))
}

/// What is due on one day, as minutes to compare a column with: a time
/// *before* the cutoff is due.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub struct RetentionCutoffs {
    /// For the minute a Message became Spam. Also the oldest arrival a
    /// sender's own list shows (D-447).
    pub spam: Minute,
    /// For the minute a Message was last handled.
    pub handled: Minute,
    /// For the minute a Message arrived, or a Mark was changed.
    pub unhandled: Minute,
}

/// The cutoffs on `today`. A day too early for a period gives 0: nothing is due.
pub fn retention_cutoffs(today: Day) -> RetentionCutoffs {
    let cutoff = |keep: Days| Minute(u64::from(today.0.saturating_sub(keep.0)) * MINUTES_PER_DAY);
    RetentionCutoffs {
        spam: cutoff(SPAM_KEEP_DAYS),
        handled: cutoff(HANDLED_KEEP_DAYS),
        unhandled: cutoff(UNHANDLED_KEEP_DAYS),
    }
}
