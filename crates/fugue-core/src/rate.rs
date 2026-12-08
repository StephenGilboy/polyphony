//! Limits on how much a sender, a hashed IP and everyone may send (D-113).
//! The shell counts rows by sender key and IP key; these say what the counts
//! mean. The refusal wording is fixed, whichever limit was reached.

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::FugueConfig;
use crate::error::{FugueError, Rule};
use crate::sender::Sender;

/// The one wording for any sender or IP limit reached.
pub const SLOW_DOWN_MESSAGE: &str = "That's a lot in a short time; please try again later.";
/// The wording when the day's stored Responses are at the cap (D-113).
pub const INBOX_FULL_MESSAGE: &str = "The inbox is full today; please try again tomorrow.";

/// What a limit check says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LimitAnswer {
    /// Go on.
    Allowed,
    /// A sender or IP limit is reached: [`SLOW_DOWN_MESSAGE`].
    SlowDown,
    /// The day's stored Responses are at the cap: [`INBOX_FULL_MESSAGE`].
    Full,
}

impl LimitAnswer {
    /// The fixed wording a reader sees, if refused.
    pub fn message(self) -> Option<&'static str> {
        match self {
            Self::Allowed => None,
            Self::SlowDown => Some(SLOW_DOWN_MESSAGE),
            Self::Full => Some(INBOX_FULL_MESSAGE),
        }
    }
}

/// A sender's Response counts, as the shell counted them before this one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct SenderCounts {
    /// To this Post in the last hour.
    pub post_hour: u64,
    /// To this Post in the last day.
    pub post_day: u64,
    /// To any Post in the last hour.
    pub all_hour: u64,
    /// To any Post in the last day.
    pub all_day: u64,
    /// The hashed IP's, in the last hour: required for chat senders, refused
    /// for verified ones.
    pub ip_hour: Option<u64>,
    /// The hashed IP's, in the last day: as `ip_hour`.
    pub ip_day: Option<u64>,
}

/// A Response against the limits. The global cap is checked first (it is the
/// same for everyone, so tells a sender nothing about themselves), then every
/// count against its limit: at or over is `SlowDown`. IP counts missing for a
/// chat sender, or given for a verified one, are the shell's fault
/// (`counts_mismatch`).
pub fn check_response_limits(
    sender: &Sender,
    counts: &SenderCounts,
    stored_today: u64,
    config: &FugueConfig,
) -> Result<LimitAnswer, FugueError> {
    let l = config.limits();
    // Both IP counts or neither: one alone is a mismatch for any sender.
    let both = match (counts.ip_hour, counts.ip_day) {
        (Some(hour), Some(day)) => Some((hour, day)),
        (None, None) => None,
        _ => return Err(FugueError::new("$", Rule::CountsMismatch)),
    };
    let ip = ip_counts(sender, both)?;
    if stored_today >= l.daily_stored_cap {
        return Ok(LimitAnswer::Full);
    }
    let mut over = counts.post_hour >= l.post_per_hour
        || counts.post_day >= l.post_per_day
        || counts.all_hour >= l.total_per_hour
        || counts.all_day >= l.total_per_day;
    if let Some((hour, day)) = ip {
        over = over || hour >= l.ip_per_hour || day >= l.ip_per_day;
    }
    Ok(if over {
        LimitAnswer::SlowDown
    } else {
        LimitAnswer::Allowed
    })
}

/// The IP counts, which a chat sender must have and a verified one must not.
fn ip_counts<T>(sender: &Sender, ip: Option<T>) -> Result<Option<T>, FugueError> {
    match (sender, ip) {
        (Sender::Chat { .. }, Some(ip)) => Ok(Some(ip)),
        (Sender::Verified(_), None) => Ok(None),
        _ => Err(FugueError::new("$", Rule::CountsMismatch)),
    }
}

/// A Reaction or Vote against the per-hour limit, by sender key and, for chat
/// senders, by IP key.
pub fn check_tally_limits(
    sender: &Sender,
    hour_count: u64,
    ip_hour: Option<u64>,
    config: &FugueConfig,
) -> Result<LimitAnswer, FugueError> {
    let limit = config.limits().tally_per_hour;
    let ip = ip_counts(sender, ip_hour)?;
    let over = hour_count >= limit || ip.is_some_and(|n| n >= limit);
    Ok(if over {
        LimitAnswer::SlowDown
    } else {
        LimitAnswer::Allowed
    })
}
