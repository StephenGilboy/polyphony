//! What Fermata keeps about a Visitor and for how long (D-39, D-329): one
//! table, read by the privacy page (as the committed JSON) and by the
//! scheduled retention run that deletes what has expired (FER-0010, FU-645),
//! and the rules that run and Forget me follow. The periods are D-39's,
//! already public in a DECIDED entry, so committing them is not a D-06
//! problem.
//!
//! Every `now - period` Fermata needs is worked out here, so no shell does
//! time arithmetic on a retention period.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::ids::SubjectId;
use crate::lifetime::{MAX_GRANT_SECS, SubjectKind, subject_kind};
use crate::policy::OwnerSubject;

/// The kinds of record Fermata keeps about a Visitor: a closed list, so the
/// retention run (FER-0010) matches every one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RetentionRecord {
    /// A Sign-in link and the sign-in request it carries.
    SignInLink,
    /// The email address a Visitor signed in with.
    Email,
    /// The SubjectId made from that email.
    SubjectId,
    /// When each Grant was last used.
    LastUsed,
    /// An Audit log entry.
    AuditLog,
    /// A Pending owner grant.
    PendingOwnerGrant,
    /// A Grants session: the page a Sign-in link opens to see and revoke
    /// Grants (FU-701).
    GrantsSession,
    /// An Owner session: the Owner signed in to their own pages (FER-0013).
    OwnerSession,
    /// An Owner confirmation: one thing the Owner was about to confirm on
    /// their own pages (FER-0013). It goes with its session if that goes first.
    OwnerConfirmation,
    /// A Held owner request: a new authenticator or new backup codes, waiting
    /// for the code mailed to the Owner (FER-0019).
    OwnerHeldRequest,
    /// A refresh token the OAuth library replaced, kept to catch its reuse
    /// (D-357, FU-726).
    RetiredRefreshToken,
}

impl TryFrom<&str> for RetentionRecord {
    type Error = CounterpointError;

    /// A record kind by its JSON name (`sign_in_link`, ...); any other name
    /// is refused, echoing at most `MAX_ECHO_CHARS` characters.
    fn try_from(name: &str) -> Result<Self, Self::Error> {
        use RetentionRecord as R;
        match name {
            "sign_in_link" => Ok(R::SignInLink),
            "email" => Ok(R::Email),
            "subject_id" => Ok(R::SubjectId),
            "last_used" => Ok(R::LastUsed),
            "audit_log" => Ok(R::AuditLog),
            "pending_owner_grant" => Ok(R::PendingOwnerGrant),
            "grants_session" => Ok(R::GrantsSession),
            "owner_session" => Ok(R::OwnerSession),
            "owner_confirmation" => Ok(R::OwnerConfirmation),
            "owner_held_request" => Ok(R::OwnerHeldRequest),
            "retired_refresh_token" => Ok(R::RetiredRefreshToken),
            _ => Err(CounterpointError::invalid_name("RetentionRecord", name)),
        }
    }
}

/// What a row's period counts from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RetentionFrom {
    /// The moment the record was made.
    Created,
    /// The moment the record was written (an Audit log entry).
    Written,
    /// The moment the record's own Grant ended: for a Pending owner grant,
    /// the moment it was released, denied or expired.
    GrantEnded,
    /// The moment the Visitor's last Grant ended.
    LastGrantEnded,
}

/// One kind of record, what it holds, and how long it is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct RetentionRule {
    /// The record kind (a stable snake_case name in the JSON).
    pub record: RetentionRecord,
    /// What it holds, in plain words.
    pub holds: &'static str,
    /// How long it is kept, in whole hours.
    pub keep_hours: u64,
    /// What the period counts from.
    pub counts_from: RetentionFrom,
}

const DAY: u64 = 24;

/// A calendar year as Fermata's Audit log guard counts it (`unixepoch('now',
/// '-1 year')`): 366 days across 29 February. D-245: the job's rule may
/// never be shorter than the guard's, or its DELETE is refused.
const CALENDAR_YEAR_HOURS: u64 = 366 * DAY;

/// D-39's table, one row per record kind.
pub const RETENTION: &[RetentionRule] = &[
    RetentionRule {
        record: RetentionRecord::SignInLink,
        holds: "a Sign-in link: its hashed token, the email address it was sent to, when it was made and whether it was used, and the sign-in request it carries (the authorization request's query and a hash of the asking browser's cookie)",
        keep_hours: DAY,
        counts_from: RetentionFrom::Created,
    },
    RetentionRule {
        record: RetentionRecord::Email,
        holds: "the email address a Visitor signed in with",
        keep_hours: 90 * DAY,
        counts_from: RetentionFrom::LastGrantEnded,
    },
    RetentionRule {
        record: RetentionRecord::SubjectId,
        holds: "the SubjectId made from that email",
        keep_hours: 90 * DAY,
        counts_from: RetentionFrom::LastGrantEnded,
    },
    RetentionRule {
        record: RetentionRecord::LastUsed,
        holds: "when each Grant was last used",
        keep_hours: 90 * DAY,
        counts_from: RetentionFrom::LastGrantEnded,
    },
    RetentionRule {
        record: RetentionRecord::AuditLog,
        holds: "Audit log entries: when a Grant was made, refreshed or ended, with its SubjectId and Scopes",
        keep_hours: CALENDAR_YEAR_HOURS,
        counts_from: RetentionFrom::Written,
    },
    RetentionRule {
        record: RetentionRecord::PendingOwnerGrant,
        holds: "a Pending owner grant waiting for the Owner to confirm it: the client's id and name, its redirect host, the Scopes asked for, the authorization request's query, a hash of the asking browser's cookie and the Owner's SubjectId",
        keep_hours: DAY,
        counts_from: RetentionFrom::GrantEnded,
    },
    RetentionRule {
        record: RetentionRecord::GrantsSession,
        holds: "a Grants page session, opened from a Sign-in link to see and revoke Grants: a keyed hash of the session's id, its SubjectId, when it started and whether the Owner's second step made it",
        keep_hours: DAY,
        counts_from: RetentionFrom::Created,
    },
    RetentionRule {
        record: RetentionRecord::OwnerSession,
        holds: "the Owner's session on their own pages, which no Visitor has: a keyed hash of the session's id, the Owner's SubjectId, when it started, when it was last used and the number of the latest Lockdown at its start",
        keep_hours: DAY,
        counts_from: RetentionFrom::Created,
    },
    RetentionRule {
        record: RetentionRecord::OwnerConfirmation,
        holds: "one thing the Owner was about to confirm on their own pages, which no Visitor has: a keyed hash of its reference and of the session's id, what kind it is, a hash of exactly what, how many of each, and when it was opened, confirmed and used",
        keep_hours: DAY,
        counts_from: RetentionFrom::Created,
    },
    RetentionRule {
        record: RetentionRecord::OwnerHeldRequest,
        holds: "one thing the Owner asked for that waits for a mailed code, which no Visitor has: a keyed hash of that code and of the session's id, the Owner's SubjectId, whether it is a new authenticator or new backup codes and which kind of code asked, a fingerprint of the site's own sign-in secret, how many mails and tries, and when it was asked and ended",
        keep_hours: DAY,
        counts_from: RetentionFrom::Created,
    },
    RetentionRule {
        record: RetentionRecord::RetiredRefreshToken,
        holds: "a hash of each refresh token that was replaced, with its Grant's id and when it was replaced, so an old token used again is noticed and ends the Grant",
        keep_hours: DAY,
        counts_from: RetentionFrom::GrantEnded,
    },
];

const HOUR_SECS: u64 = 60 * 60;

/// The rule for a record kind. Every kind has exactly one row (the drift
/// test checks the table names each once).
fn rule(record: RetentionRecord) -> Option<&'static RetentionRule> {
    RETENTION.iter().find(|r| r.record == record)
}

/// `now` less a whole number of hours, never before the epoch.
fn back(now: UnixSeconds, hours: u64) -> UnixSeconds {
    let secs = now.get().saturating_sub(hours.saturating_mul(HOUR_SECS));
    // Smaller than `now`, which is in range.
    UnixSeconds::try_from(secs).unwrap_or(now)
}

/// For a record whose period counts from its own time (when it was made,
/// written, or its own Grant ended): the newest such time that is due at
/// `now`. A record whose time is at or before the cutoff may be deleted.
/// `None` for the records that go with their Subject (email, SubjectId,
/// last-used), which [`subject_forgettable`] decides.
#[must_use]
pub fn retention_cutoff(record: RetentionRecord, now: UnixSeconds) -> Option<UnixSeconds> {
    let r = rule(record)?;
    match r.counts_from {
        RetentionFrom::Created | RetentionFrom::Written | RetentionFrom::GrantEnded => {
            Some(back(now, r.keep_hours))
        }
        RetentionFrom::LastGrantEnded => None,
    }
}

/// For a record that counts from its own Grant's end (a Pending owner grant,
/// a retired refresh token): a Grant whose `granted` entry is at or before
/// this time has lapsed by the longest Grant lifetime at least the record's
/// period ago, so the record is due even with no end entry. `None` for
/// every other record.
#[must_use]
pub fn lapsed_grant_cutoff(record: RetentionRecord, now: UnixSeconds) -> Option<UnixSeconds> {
    let r = rule(record)?;
    match r.counts_from {
        RetentionFrom::GrantEnded => {
            let secs = back(now, r.keep_hours).get().saturating_sub(MAX_GRANT_SECS);
            UnixSeconds::try_from(secs).ok()
        }
        _ => None,
    }
}

/// How long a Subject is kept after its last Grant ended.
fn subject_keep_hours() -> u64 {
    rule(RetentionRecord::Email).map_or(u64::MAX, |r| r.keep_hours)
}

/// The run's Subject candidates are those with no `granted` entry after
/// this time (one exactly at it may still be due). A Subject granted more
/// recently can't be due yet: its last Grant ends after it was granted. So the filter leaves out no Subject
/// that is due, and every Subject it lets through is still judged by
/// [`subject_forgettable`].
#[must_use]
pub fn subject_candidate_cutoff(now: UnixSeconds) -> UnixSeconds {
    back(now, subject_keep_hours())
}

/// With [`subject_candidate_cutoff`] `c`, this makes the run's candidate
/// filter exact: a Subject with a Grant granted after this time that has
/// no end entry at or before `c` can't be due (that Grant ends after `c`).
/// Any other Grant ended at or before `c`. So a Subject made at or before
/// `c` with no such Grant is due, and no due Subject is left out.
#[must_use]
pub fn subject_live_grant_cutoff(now: UnixSeconds) -> UnixSeconds {
    let c = subject_candidate_cutoff(now).get();
    // Smaller than `now`, which is in range.
    UnixSeconds::try_from(c.saturating_sub(MAX_GRANT_SECS)).unwrap_or(now)
}

/// One Grant of a Subject, as its Audit entries show it: when it was
/// granted, and when its end entry (`revoked` or `expired`) was written, if
/// there is one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GrantSpan {
    /// When the `granted` entry was written.
    pub granted_at: UnixSeconds,
    /// When its end entry was written, if it has one.
    pub ended_at: Option<UnixSeconds>,
}

impl GrantSpan {
    /// When the Grant ended: the earlier of its end entry and the longest
    /// any Grant can last, so neither an `expired` entry written late nor a
    /// lifetime configured shorter today can make a live Grant look ended.
    fn end(self) -> u64 {
        let longest = self.granted_at.get().saturating_add(MAX_GRANT_SECS);
        self.ended_at.map_or(longest, |e| e.get().min(longest))
    }
}

/// Whether the scheduled retention run may delete a Subject's email,
/// `subjects` row and last-used rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum SubjectRetention {
    /// Still within its period, or the configured Owner.
    Keep,
    /// Its last Grant ended (or, with none, it was made) long enough ago.
    Forget,
}

/// Whether `subject`, made at `created_at` with `grants`, is due at `now`.
/// Its last end is the newest of `created_at` and each Grant's end; it is
/// due once its period (the email row's) has passed since then. The
/// configured Owner is always kept.
#[must_use]
pub fn subject_forgettable(
    subject: &SubjectId,
    owner: Option<&OwnerSubject>,
    created_at: UnixSeconds,
    grants: &[GrantSpan],
    now: UnixSeconds,
) -> SubjectRetention {
    if subject_kind(subject, owner) == SubjectKind::Owner {
        return SubjectRetention::Keep;
    }
    let last_end = grants
        .iter()
        .map(|g| g.end())
        .fold(created_at.get(), u64::max);
    if last_end <= back(now, subject_keep_hours()).get() {
        SubjectRetention::Forget
    } else {
        SubjectRetention::Keep
    }
}

/// Whether Forget me may erase a Subject.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum ForgetAllowed {
    /// A Visitor: Forget me goes ahead.
    Allowed,
    /// The configured Owner, who is not erased this way.
    OwnerRefused,
}

/// Whether Forget me may erase `subject`: never the configured Owner.
#[must_use]
pub fn forget_allowed(subject: &SubjectId, owner: Option<&OwnerSubject>) -> ForgetAllowed {
    match subject_kind(subject, owner) {
        SubjectKind::Owner => ForgetAllowed::OwnerRefused,
        SubjectKind::Visitor => ForgetAllowed::Allowed,
    }
}

/// The table as the committed JSON (`crates/counterpoint/data/retention.json`): pretty, with a final newline.
#[must_use]
pub fn retention_json() -> String {
    // Serialising fixed strings, numbers and unit variants can't fail; the
    // crate denies `expect`, and the drift test fails on an empty render.
    let mut json = serde_json::to_string_pretty(RETENTION).unwrap_or_default();
    json.push('\n');
    json
}
