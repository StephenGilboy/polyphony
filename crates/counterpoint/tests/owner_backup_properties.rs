//! Property tests for Counterpoint's backup code rules (FER-0008, D-36),
//! each named for the rule it holds over every input.

#[cfg(test)]
mod properties {
    use counterpoint::{
        BACKUP_CODE_CHARS, BackupDecision, BackupFound, MAX_FAILED_CODES, OwnerCodeKind,
        accept_backup, accept_code, code_well_formed, display_backup_code, normalise_backup_code,
        owner_code_kind,
    };
    use proptest::prelude::*;

    fn found() -> impl Strategy<Value = BackupFound> {
        prop_oneof![
            Just(BackupFound::Unspent),
            Just(BackupFound::Spent),
            Just(BackupFound::Unknown)
        ]
    }

    proptest! {
        #[test]
        fn every_code_from_the_alphabet_shows_and_normalises_back_to_itself(code in "[A-Z2-7]{16}") {
            let c = normalise_backup_code(&code).unwrap();
            prop_assert_eq!(c.as_str(), code.as_str());
            prop_assert_eq!(normalise_backup_code(&display_backup_code(&c)), Some(c));
        }

        #[test]
        fn a_normalised_code_is_always_sixteen_upper_case_base32_characters(typed in any::<String>()) {
            if let Some(c) = normalise_backup_code(&typed) {
                prop_assert_eq!(c.as_str().len(), BACKUP_CODE_CHARS);
                prop_assert!(c.as_str().bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b)));
            }
        }

        #[test]
        fn the_two_kinds_never_overlap(typed in any::<String>()) {
            let kind = owner_code_kind(&typed);
            prop_assert_eq!(kind == OwnerCodeKind::Totp, code_well_formed(&typed));
            if code_well_formed(&typed) {
                prop_assert!(normalise_backup_code(&typed).is_none());
            }
        }

        #[test]
        fn a_backup_code_meets_the_same_lockout_edges_as_a_totp_code(f in found(), failed in 0u8..=u8::MAX) {
            let backup = accept_backup(f, failed);
            let totp = accept_code(None, None, failed);
            prop_assert_eq!(backup == BackupDecision::Locked, failed >= MAX_FAILED_CODES);
            if f != BackupFound::Unspent {
                prop_assert_eq!(matches!(backup, BackupDecision::Deny { .. }), totp == counterpoint::CodeDecision::Deny);
            }
        }

        #[test]
        fn only_an_unspent_code_under_the_limit_releases(f in found(), failed in 0u8..=u8::MAX) {
            let released = accept_backup(f, failed) == BackupDecision::Release;
            prop_assert_eq!(released, f == BackupFound::Unspent && failed < MAX_FAILED_CODES);
        }
    }
}
