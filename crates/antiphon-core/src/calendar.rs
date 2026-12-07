//! Days and minutes: whole UTC days and minutes since 1970-01-01, passed in
//! by the shell (the core reads no clock), and the durations between them.
//! An instant ([`Day`], [`Minute`]) and a duration ([`Days`], [`Minutes`])
//! are different types, so one can't be passed for the other.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Minutes in a day.
pub const MINUTES_PER_DAY: u64 = 1_440;

/// A whole UTC day: days since 1970-01-01.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
pub struct Day(pub u32);

/// A UTC minute: minutes since 1970-01-01 00:00.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
pub struct Minute(pub u64);

/// A number of whole days: a duration, not a [`Day`].
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(transparent)]
pub struct Days(pub u32);

/// A number of minutes: a duration, not a [`Minute`].
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(transparent)]
pub struct Minutes(pub u64);

impl Day {
    /// The days from `earlier` to this day, or `None` when `earlier` is
    /// after it.
    pub fn since(self, earlier: Day) -> Option<Days> {
        self.0.checked_sub(earlier.0).map(Days)
    }
}

impl Minute {
    /// The minutes from `earlier` to this minute, or `None` when `earlier`
    /// is after it.
    pub fn since(self, earlier: Minute) -> Option<Minutes> {
        self.0.checked_sub(earlier.0).map(Minutes)
    }

    /// The day this minute falls on.
    pub fn day(self) -> Day {
        Day(u32::try_from(self.0 / MINUTES_PER_DAY).unwrap_or(u32::MAX))
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's
/// `days_from_civil`), for years from 1970.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 {
                29
            } else {
                28
            }
        }
    }
}

/// A `YYYY-MM-DD` date from 1970-01-01 to 9999-12-31 as a [`Day`], or `None`.
pub(crate) fn parse_date(s: &str) -> Option<Day> {
    let b = s.as_bytes();
    if b.len() != 10 || b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') {
        return None;
    }
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let part = s.get(r)?;
        part.bytes()
            .all(|c| c.is_ascii_digit())
            .then(|| part.parse().ok())?
    };
    let (y, m, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    if y < 1970 || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return None;
    }
    u32::try_from(days_from_civil(y, m, d)).ok().map(Day)
}
