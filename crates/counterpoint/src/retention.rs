//! What Fermata keeps about a Visitor and for how long (D-39, D-329): one
//! table, read by the privacy page (as the committed JSON) and by the daily
//! job that deletes what has expired (FER-0010, FU-645). The periods are
//! D-39's, already public in a DECIDED entry, so committing them is not a
//! D-06 problem.

use serde::Serialize;

/// The kinds of record Fermata keeps about a Visitor: a closed list, so the
/// retention job (FER-0010) matches every one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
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
];

/// The table as the committed JSON (`crates/counterpoint/data/retention.json`): pretty, with a final newline.
#[must_use]
pub fn retention_json() -> String {
    // Serialising fixed strings, numbers and unit variants can't fail; the
    // crate denies `expect`, and the drift test fails on an empty render.
    let mut json = serde_json::to_string_pretty(RETENTION).unwrap_or_default();
    json.push('\n');
    json
}
