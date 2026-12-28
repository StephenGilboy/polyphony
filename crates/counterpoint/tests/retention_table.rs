//! The retention table (D-39, D-329, OVT-0009): what Fermata keeps and for
//! how long, as data. The privacy page reads the committed JSON
//! `crates/counterpoint/data/retention.json`; FER-0010's scheduled retention
//! run reads the same table (FU-645).
//!
//! The drift test compares the rendered table with the committed file byte
//! for byte. To refresh it after changing the table, run
//!
//! ```text
//! COUNTERPOINT_WRITE_RETENTION=1 cargo test -p counterpoint --test retention_table
//! ```
//!
//! which writes it and still fails, so the change is reviewed and committed;
//! it is refused when `CI` is set.

#[cfg(test)]
mod retention_table {
    use std::collections::HashSet;
    use std::fs;
    use std::path::PathBuf;

    use counterpoint::{RETENTION, RetentionFrom, RetentionRecord, retention_json};

    const HOUR: u64 = 1;
    const DAY: u64 = 24 * HOUR;

    fn committed_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("data")
            .join("retention.json")
    }

    #[test]
    fn given_d39_then_the_table_holds_exactly_its_rows() {
        let rows: Vec<(RetentionRecord, u64, RetentionFrom)> = RETENTION
            .iter()
            .map(|r| (r.record, r.keep_hours, r.counts_from))
            .collect();
        assert_eq!(
            rows,
            vec![
                (RetentionRecord::SignInLink, DAY, RetentionFrom::Created),
                (
                    RetentionRecord::Email,
                    90 * DAY,
                    RetentionFrom::LastGrantEnded
                ),
                (
                    RetentionRecord::SubjectId,
                    90 * DAY,
                    RetentionFrom::LastGrantEnded
                ),
                (
                    RetentionRecord::LastUsed,
                    90 * DAY,
                    RetentionFrom::LastGrantEnded
                ),
                (RetentionRecord::AuditLog, 366 * DAY, RetentionFrom::Written),
                (
                    RetentionRecord::PendingOwnerGrant,
                    DAY,
                    RetentionFrom::GrantEnded
                ),
                (RetentionRecord::GrantsSession, DAY, RetentionFrom::Created),
                (RetentionRecord::OwnerSession, DAY, RetentionFrom::Created),
                (
                    RetentionRecord::OwnerConfirmation,
                    DAY,
                    RetentionFrom::Created
                ),
                (
                    RetentionRecord::OwnerHeldRequest,
                    DAY,
                    RetentionFrom::Created
                ),
                (
                    RetentionRecord::RetiredRefreshToken,
                    DAY,
                    RetentionFrom::GrantEnded
                ),
            ]
        );
    }

    #[test]
    fn given_each_row_then_its_json_name_reads_back_as_its_kind_and_no_other_name_does() {
        for row in RETENTION {
            let name = serde_json::to_value(row.record).unwrap();
            let name = name.as_str().unwrap();
            assert_eq!(RetentionRecord::try_from(name), Ok(row.record), "{name}");
        }
        for name in ["", "SignInLink", "sign_in_link ", "audit"] {
            assert!(RetentionRecord::try_from(name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn given_the_table_then_every_row_is_named_once_and_says_what_it_holds() {
        let mut seen = HashSet::new();
        for row in RETENTION {
            assert!(seen.insert(row.record), "{:?} is listed twice", row.record);
            assert!(
                !row.holds.trim().is_empty(),
                "{:?} says nothing",
                row.record
            );
            assert!(row.keep_hours > 0, "{:?} keeps nothing", row.record);
        }
    }

    #[test]
    fn given_the_committed_json_then_it_is_the_table_rendered() {
        let rendered = retention_json();
        let path = committed_path();
        let committed = fs::read_to_string(&path).ok();
        if committed.as_deref() == Some(rendered.as_str()) {
            return;
        }
        let write = std::env::var_os("COUNTERPOINT_WRITE_RETENTION").is_some();
        let ci = std::env::var_os("CI").is_some();
        assert!(!(write && ci), "retention write mode is refused in CI");
        if write {
            fs::write(&path, &rendered).unwrap();
            panic!("rewrote {}; review and commit it", path.display());
        }
        panic!(
            "{} differs from the table; to refresh: COUNTERPOINT_WRITE_RETENTION=1 cargo test -p counterpoint --test retention_table",
            path.display()
        );
    }

    #[test]
    fn given_the_json_then_every_row_has_exactly_the_four_fields() {
        let value: serde_json::Value = serde_json::from_str(&retention_json()).unwrap();
        let rows = value.as_array().unwrap();
        assert_eq!(rows.len(), RETENTION.len());
        for row in rows {
            let keys: Vec<&str> = row
                .as_object()
                .unwrap()
                .keys()
                .map(String::as_str)
                .collect();
            assert_eq!(keys, vec!["counts_from", "holds", "keep_hours", "record"]);
        }
    }

    #[test]
    fn given_fermatas_audit_log_guard_then_the_tables_period_is_never_shorter_than_a_calendar_year()
    {
        // D-245: Fermata refuses to delete an Audit log entry younger than
        // `unixepoch('now', '-1 year')`, which is 366 days across 29 February.
        // A shorter period would have the retention job's DELETE aborted.
        let audit = RETENTION
            .iter()
            .find(|r| r.record == RetentionRecord::AuditLog)
            .map(|r| r.keep_hours);
        assert_eq!(audit, Some(366 * DAY));
    }

    #[test]
    fn given_what_fermata_stores_then_each_rows_holds_names_it() {
        // D-329: the page never says less than is collected.
        let holds = |record: RetentionRecord| {
            RETENTION
                .iter()
                .find(|r| r.record == record)
                .map(|r| r.holds)
                .unwrap_or_default()
        };
        let link = holds(RetentionRecord::SignInLink);
        for word in ["email address", "made", "used", "query", "browser"] {
            assert!(
                link.contains(word),
                "the Sign-in link row doesn't name its {word}"
            );
        }
        assert!(
            !link.contains("expiry"),
            "a link's period counts from its creation (D-245)"
        );
        let pending = holds(RetentionRecord::PendingOwnerGrant);
        for word in [
            "client",
            "redirect host",
            "Scopes",
            "query",
            "browser",
            "SubjectId",
        ] {
            assert!(
                pending.contains(word),
                "the Pending owner grant row doesn't name its {word}"
            );
        }
    }
}
