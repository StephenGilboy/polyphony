//! What Fermata keeps about a Visitor and for how long (D-39, D-329): one
//! table, read by the privacy page (as the committed JSON) and by the daily
//! job that deletes what has expired (FER-0010, FU-645). The periods are
//! D-39's, already public in a DECIDED entry, so committing them is not a
//! D-06 problem.

use serde::Serialize;

/// What a row's period counts from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RetentionFrom {
    /// The moment the record was made.
    Created,
    /// The moment the record was written (an Audit log entry).
    Written,
    /// The moment the Grant it belongs to ended.
    GrantEnded,
    /// The moment the Visitor's last Grant ended.
    LastGrantEnded,
}

/// One kind of record, what it holds, and how long it is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct RetentionRule {
    /// The record kind, a stable snake_case name.
    pub record: &'static str,
    /// What it holds, in plain words.
    pub holds: &'static str,
    /// How long it is kept, in whole hours.
    pub keep_hours: u64,
    /// What the period counts from.
    pub counts_from: RetentionFrom,
}

const DAY: u64 = 24;

/// D-39's table, one row per record kind.
pub const RETENTION: &[RetentionRule] = &[
    RetentionRule {
        record: "sign_in_link",
        holds: "a Sign-in link's hashed token, its expiry and whether it was used",
        keep_hours: DAY,
        counts_from: RetentionFrom::Created,
    },
    RetentionRule {
        record: "email",
        holds: "the email address a Visitor signed in with",
        keep_hours: 90 * DAY,
        counts_from: RetentionFrom::LastGrantEnded,
    },
    RetentionRule {
        record: "subject_id",
        holds: "the SubjectId made from that email",
        keep_hours: 90 * DAY,
        counts_from: RetentionFrom::LastGrantEnded,
    },
    RetentionRule {
        record: "last_used",
        holds: "when each Grant was last used",
        keep_hours: 90 * DAY,
        counts_from: RetentionFrom::LastGrantEnded,
    },
    RetentionRule {
        record: "audit_log",
        holds: "Audit log entries: when a Grant was made, refreshed or ended, with its SubjectId and Scopes",
        keep_hours: 365 * DAY,
        counts_from: RetentionFrom::Written,
    },
    RetentionRule {
        record: "pending_owner_grant",
        holds: "a Pending owner grant, waiting for the Owner to confirm it",
        keep_hours: DAY,
        counts_from: RetentionFrom::GrantEnded,
    },
];

/// The table as the committed JSON (`crates/counterpoint/data/retention.json`): pretty, with a final newline.
#[must_use]
pub fn retention_json() -> String {
    let mut json = serde_json::to_string_pretty(RETENTION).unwrap_or_default();
    json.push('\n');
    json
}
