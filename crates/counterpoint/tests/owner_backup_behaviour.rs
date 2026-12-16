//! Behaviour tests for Counterpoint's backup code rules (FER-0008, D-36),
//! one per acceptance or security line the rules decide.

#[cfg(test)]
mod behaviour {
    use counterpoint::{
        BACKUP_CODE_CHARS, BACKUP_SET_SIZE, BackupDecision, BackupFound, MAX_FAILED_CODES,
        OwnerCodeKind, accept_backup, display_backup_code, normalise_backup_code, owner_code_kind,
    };

    // A synthetic code for these tests only, never anyone's.
    const CODE: &str = "ABCDEFGHJKLMNPQR";

    fn normal(typed: &str) -> Option<String> {
        normalise_backup_code(typed).map(|c| c.as_str().to_owned())
    }

    #[test]
    fn a_set_is_ten_codes_of_sixteen_characters() {
        assert_eq!(BACKUP_SET_SIZE, 10);
        assert_eq!(BACKUP_CODE_CHARS, 16);
    }

    #[test]
    fn given_an_unspent_code_of_the_live_set_when_entered_then_it_releases() {
        assert_eq!(
            accept_backup(BackupFound::Unspent, 0),
            BackupDecision::Release
        );
        assert_eq!(
            accept_backup(BackupFound::Unspent, MAX_FAILED_CODES - 1),
            BackupDecision::Release
        );
    }

    #[test]
    fn security_given_a_spent_code_when_entered_again_then_it_is_refused_counted_and_marked_for_an_alert()
     {
        assert_eq!(
            accept_backup(BackupFound::Spent, 0),
            BackupDecision::Refuse { spent_reuse: true }
        );
        assert_eq!(
            accept_backup(BackupFound::Spent, MAX_FAILED_CODES - 1),
            BackupDecision::Deny { spent_reuse: true }
        );
    }

    #[test]
    fn security_given_wrong_backup_codes_then_they_count_toward_the_same_lockout_as_totp_codes() {
        assert_eq!(
            accept_backup(BackupFound::Unknown, MAX_FAILED_CODES - 2),
            BackupDecision::Refuse { spent_reuse: false }
        );
        assert_eq!(
            accept_backup(BackupFound::Unknown, MAX_FAILED_CODES - 1),
            BackupDecision::Deny { spent_reuse: false }
        );
        assert_eq!(
            accept_backup(BackupFound::Unspent, MAX_FAILED_CODES),
            BackupDecision::Locked
        );
        assert_eq!(
            accept_backup(BackupFound::Unspent, u8::MAX),
            BackupDecision::Locked
        );
    }

    #[test]
    fn security_given_case_spacing_or_hyphens_then_the_code_normalises_the_same_way_it_was_shown() {
        for typed in [
            "ABCDEFGHJKLMNPQR",
            "abcdefghjklmnpqr",
            "ABCD-EFGH-JKLM-NPQR",
            "abcd efgh jklm npqr",
            " ab-cd efGH--jklmnpqr ",
        ] {
            assert_eq!(normal(typed).as_deref(), Some(CODE), "{typed:?}");
        }
    }

    #[test]
    fn security_given_anything_else_then_nothing_is_accepted() {
        for typed in [
            "",
            "ABCDEFGHJKLMNPQ",
            "ABCDEFGHJKLMNPQRS",
            "ABCDEFGHJKLMNPQ0",
            "ABCDEFGHJKLMNPQ1",
            "ABCDEFGHJKLMNPQ8",
            "ABCDEFGHJKLMNPQ9",
            "ABCD_EFGH_JKLM_NPQR",
            "ABCD\tEFGH\nJKLMNPQR",
            "ABCD\u{00A0}EFGHJKLMNPQR",
            "ＡBCDEFGHJKLMNPQR",
            "ABCD\u{2010}EFGH-JKLM-NPQR",
            "ABCDEFGHJKLMNPQ\0",
        ] {
            assert_eq!(normal(typed), None, "{typed:?}");
        }
    }

    #[test]
    fn a_code_is_shown_in_four_groups_of_four_and_what_is_shown_normalises_to_itself() {
        let code = normalise_backup_code(CODE).unwrap();
        let shown = display_backup_code(&code);
        assert_eq!(shown, "ABCD-EFGH-JKLM-NPQR");
        assert_eq!(normal(&shown).as_deref(), Some(CODE));
    }

    #[test]
    fn six_digits_are_a_totp_code_sixteen_base32_characters_a_backup_code_and_the_rest_malformed() {
        assert_eq!(owner_code_kind("123456"), OwnerCodeKind::Totp);
        assert!(
            matches!(owner_code_kind("abcd-efgh-jklm-npqr"), OwnerCodeKind::Backup(c) if c.as_str() == CODE)
        );
        assert_eq!(owner_code_kind("12345"), OwnerCodeKind::Malformed);
        assert_eq!(owner_code_kind("1234567"), OwnerCodeKind::Malformed);
        assert_eq!(owner_code_kind("not a code"), OwnerCodeKind::Malformed);
    }

    #[test]
    fn security_a_backup_code_never_shows_in_debug_output() {
        let code = normalise_backup_code(CODE).unwrap();
        assert!(!format!("{code:?}").contains("ABCD"));
        assert!(!format!("{:?}", owner_code_kind(CODE)).contains("ABCD"));
    }
}
