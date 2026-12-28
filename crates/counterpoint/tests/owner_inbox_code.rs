//! What an Owner code can't do by itself (FER-0019, D-441): a new
//! authenticator or new backup codes also take a code from the Owner's inbox.

/// The names every test here shares.
#[cfg(test)]
mod common {
    use counterpoint::{HeldRequest, LockdownState, UnixSeconds};

    pub const T: u64 = 1_800_000_000;
    pub const FP: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    pub const OTHER_FP: &str = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    pub fn at(secs: u64) -> UnixSeconds {
        UnixSeconds::try_from(secs).unwrap()
    }

    pub fn held() -> HeldRequest {
        HeldRequest {
            created_at: at(T),
            used: false,
            tries: 0,
            mark: 0,
            fingerprint: FP.to_owned(),
        }
    }

    pub fn on(mark: u64) -> LockdownState {
        LockdownState::On { since: at(T), mark }
    }

    pub fn off(mark: u64) -> LockdownState {
        LockdownState::Off { since: at(T), mark }
    }
}

#[cfg(test)]
mod acceptance {
    use super::common::{FP, T, at, held, off, on};
    use counterpoint::{
        ConfirmationKind, HeldRequest, HeldRequestState, InboxTry, LockdownState, OwnerCodeUse,
        OwnerProof, display_inbox_code, held_request_state, inbox_try, needs_inbox,
        normalise_inbox_code,
    };

    #[test]
    fn given_a_use_of_an_owner_code_then_the_list_says_whether_it_needs_the_inbox() {
        for (code_use, proof) in [
            (
                OwnerCodeUse::NewAuthenticator,
                Some(OwnerProof::Authenticator),
            ),
            (OwnerCodeUse::NewBackupCodes, Some(OwnerProof::BackupCodes)),
            (OwnerCodeUse::OwnerStep, None),
            (OwnerCodeUse::ReleaseGrant, None),
            (OwnerCodeUse::SwitchLockdown, None),
            (OwnerCodeUse::ConfirmAuthenticator, None),
            (OwnerCodeUse::Confirm(ConfirmationKind::LessonsReview), None),
        ] {
            assert_eq!(needs_inbox(code_use), proof, "{code_use:?}");
        }
    }

    #[test]
    fn given_each_uses_json_name_then_it_is_read_back_as_that_use() {
        for code_use in [
            OwnerCodeUse::NewAuthenticator,
            OwnerCodeUse::NewBackupCodes,
            OwnerCodeUse::OwnerStep,
            OwnerCodeUse::ReleaseGrant,
            OwnerCodeUse::SwitchLockdown,
            OwnerCodeUse::ConfirmAuthenticator,
        ] {
            let json = serde_json::to_value(code_use).unwrap();
            assert_eq!(
                OwnerCodeUse::from_names(json.as_str().unwrap(), None),
                Ok(code_use)
            );
        }
        let confirm = OwnerCodeUse::Confirm(ConfirmationKind::LessonsReview);
        assert_eq!(
            serde_json::to_value(confirm).unwrap(),
            serde_json::json!({ "confirm": "lessons_review" })
        );
        assert_eq!(
            OwnerCodeUse::from_names("confirm", Some("lessons_review")),
            Ok(confirm)
        );
    }

    #[test]
    fn given_a_held_request_then_it_is_open_for_ten_minutes() {
        for (now, state) in [
            (T, HeldRequestState::Open),
            (T + 599, HeldRequestState::Open),
            (T + 600, HeldRequestState::Expired),
            // Another Worker's clock may be a little ahead of this one's.
            (T - 5, HeldRequestState::Open),
            (T - 6, HeldRequestState::Expired),
        ] {
            assert_eq!(
                held_request_state(&held(), Some(FP), &LockdownState::Never, at(now)),
                state,
                "{now}"
            );
        }
    }

    #[test]
    fn given_a_request_made_during_lockdown_then_it_works_while_it_is_on_and_after() {
        let during = HeldRequest { mark: 3, ..held() };
        for lockdown in [on(3), off(3)] {
            assert_eq!(
                held_request_state(&during, Some(FP), &lockdown, at(T + 60)),
                HeldRequestState::Open
            );
        }
    }

    #[test]
    fn given_wrong_codes_then_each_says_how_many_tries_are_left_and_the_fifth_may_be_right() {
        for left in 1..=4 {
            assert_eq!(inbox_try(5 - left, false), InboxTry::Wrong { left });
        }
        assert_eq!(inbox_try(5, false), InboxTry::End);
        for tries in 1..=5 {
            assert_eq!(inbox_try(tries, true), InboxTry::Make);
        }
    }

    #[test]
    fn given_an_inbox_code_then_case_spaces_and_the_dash_dont_matter() {
        assert_eq!(display_inbox_code("ABCD2345").as_deref(), Some("ABCD-2345"));
        for typed in ["ABCD-2345", "abcd2345", " ab cd-23 45 "] {
            assert_eq!(
                normalise_inbox_code(typed).as_deref(),
                Some("ABCD2345"),
                "{typed}"
            );
        }
    }
}

#[cfg(test)]
mod security {
    use super::common::{FP, OTHER_FP, T, at, held, off, on};
    use counterpoint::{
        HeldRequest, HeldRequestState, InboxTry, LockdownState, OwnerCodeKind, OwnerCodeUse,
        OwnerProof, RequestBegan, display_inbox_code, held_request_state, inbox_try,
        normalise_inbox_code, owner_code_kind,
    };

    #[test]
    fn given_an_unknown_use_or_purpose_then_it_is_refused() {
        for (name, kind) in [
            ("", None),
            ("new_passkey", None),
            ("NewAuthenticator", None),
            ("confirm", None),
            ("confirm", Some("motif_approval")),
            // Only a Confirmation has a kind.
            ("owner_step", Some("lessons_review")),
        ] {
            assert!(
                OwnerCodeUse::from_names(name, kind).is_err(),
                "{name} {kind:?}"
            );
        }
        for name in ["", "passkey", "Authenticator", "owner_session", "grant"] {
            assert!(OwnerProof::try_from(name).is_err(), "{name}");
        }
        for proof in [OwnerProof::Authenticator, OwnerProof::BackupCodes] {
            let json = serde_json::to_value(proof).unwrap();
            assert_eq!(OwnerProof::try_from(json.as_str().unwrap()), Ok(proof));
        }
    }

    #[test]
    fn given_an_unknown_kind_of_step_that_began_a_request_then_it_is_refused() {
        for name in [
            "",
            "passkey",
            "Backup",
            "TOTP",
            "backup ",
            "backup_codes",
            "session",
        ] {
            assert!(RequestBegan::try_from(name).is_err(), "{name}");
        }
        for (began, name) in [
            (RequestBegan::Totp, "totp"),
            (RequestBegan::Backup, "backup"),
        ] {
            assert_eq!(serde_json::to_value(began).unwrap(), name);
            assert_eq!(RequestBegan::try_from(name), Ok(began));
        }
    }

    #[test]
    fn given_a_lockdown_pressed_since_then_the_request_is_over_also_once_it_is_off() {
        let before = HeldRequest { mark: 2, ..held() };
        for (request, lockdown) in [
            (held(), on(1)),
            (held(), off(1)),
            (before.clone(), on(3)),
            (before.clone(), off(3)),
            // A mark from no press there ever was, and rows that can't be read.
            (before, LockdownState::Never),
            (held(), LockdownState::Unknown),
        ] {
            assert_eq!(
                held_request_state(&request, Some(FP), &lockdown, at(T + 1)),
                HeldRequestState::LockedSince
            );
        }
    }

    #[test]
    fn given_another_deploy_secret_in_force_or_none_then_the_request_is_over() {
        for deploy in [Some(OTHER_FP), None, Some("")] {
            assert_eq!(
                held_request_state(&held(), deploy, &LockdownState::Never, at(T + 1)),
                HeldRequestState::Outranked
            );
        }
        // A fingerprint that isn't one matches nothing, itself included.
        let broken = HeldRequest {
            fingerprint: String::new(),
            ..held()
        };
        assert_eq!(
            held_request_state(&broken, Some(""), &LockdownState::Never, at(T + 1)),
            HeldRequestState::Outranked
        );
    }

    #[test]
    fn given_a_used_request_or_five_tries_then_it_is_over() {
        let used = HeldRequest {
            used: true,
            ..held()
        };
        assert_eq!(
            held_request_state(&used, Some(FP), &LockdownState::Never, at(T + 1)),
            HeldRequestState::Used
        );
        for (tries, state) in [
            (4, HeldRequestState::Open),
            (5, HeldRequestState::NoTriesLeft),
            (u8::MAX, HeldRequestState::NoTriesLeft),
        ] {
            let request = HeldRequest { tries, ..held() };
            assert_eq!(
                held_request_state(&request, Some(FP), &LockdownState::Never, at(T + 1)),
                state
            );
        }
    }

    #[test]
    fn given_a_try_that_was_not_counted_or_is_past_the_limit_then_the_right_code_makes_nothing() {
        for tries in [0, 6, u8::MAX] {
            assert_eq!(inbox_try(tries, true), InboxTry::End);
        }
    }

    #[test]
    fn given_another_kind_of_code_then_it_is_no_inbox_code_and_an_inbox_code_is_no_owner_code() {
        for typed in [
            "",
            "123456",
            "ABCD-EFGH-JKLM-NPQR",
            "ABCD234",
            "ABCD23456",
            "ABCD0189",
            "ＡBCD2345",
            "ABCD\t2345",
            "ABCD2345é",
        ] {
            assert_eq!(normalise_inbox_code(typed), None, "{typed:?}");
            assert_eq!(display_inbox_code(typed), None, "{typed:?}");
        }
        assert_eq!(owner_code_kind("ABCD-2345"), OwnerCodeKind::Malformed);
        assert_eq!(owner_code_kind("22223333"), OwnerCodeKind::Malformed);
    }
}

#[cfg(test)]
mod properties {
    use super::common::{FP, T, at, held};
    use counterpoint::{
        HeldRequest, HeldRequestState, InboxTry, LockdownState, MAX_INBOX_TRIES,
        PENDING_LIFETIME_SECS, display_inbox_code, held_request_state, inbox_try,
        normalise_inbox_code,
    };
    use proptest::prelude::*;

    /// What can happen to one request.
    #[derive(Clone, Copy, Debug)]
    enum Event {
        Type { right: bool },
        Press,
        Clear,
        Wait(u64),
    }

    fn event() -> impl Strategy<Value = Event> {
        prop_oneof![
            any::<bool>().prop_map(|right| Event::Type { right }),
            Just(Event::Press),
            Just(Event::Clear),
            (0u64..700).prop_map(Event::Wait),
        ]
    }

    proptest! {
        #[test]
        fn no_order_of_events_uses_a_request_twice_late_after_five_tries_or_across_a_press(
            events in proptest::collection::vec(event(), 0..40),
        ) {
            let mut request: HeldRequest = held();
            let (mut now, mut presses, mut locked) = (T, 0u64, false);
            let (mut made, mut typed) = (0, 0u8);
            for e in events {
                let lockdown = match (presses, locked) {
                    (0, _) => LockdownState::Never,
                    (mark, true) => LockdownState::On { since: at(T), mark },
                    (mark, false) => LockdownState::Off { since: at(T), mark },
                };
                match e {
                    Event::Press if !locked => { presses += 1; locked = true; }
                    Event::Press => {}
                    Event::Clear => locked = false,
                    Event::Wait(secs) => now += secs,
                    Event::Type { right } => {
                        if held_request_state(&request, Some(FP), &lockdown, at(now)) != HeldRequestState::Open {
                            continue;
                        }
                        typed += 1;
                        request.tries += 1;
                        match inbox_try(request.tries, right) {
                            InboxTry::Make => {
                                prop_assert!(right);
                                made += 1;
                                request.used = true;
                                prop_assert_eq!(presses, 0);
                                prop_assert!(now - T < PENDING_LIFETIME_SECS);
                            }
                            InboxTry::End => { prop_assert!(!right); request.used = true; }
                            InboxTry::Wrong { left } => prop_assert_eq!(left, MAX_INBOX_TRIES - request.tries),
                        }
                    }
                }
            }
            prop_assert!(made <= 1);
            prop_assert!(typed <= MAX_INBOX_TRIES);
        }

        #[test]
        fn an_inbox_code_reads_back_as_itself_however_it_is_shown(code in "[A-Z2-7]{8}") {
            let shown = display_inbox_code(&code).unwrap();
            prop_assert_eq!(shown.len(), 9);
            prop_assert_eq!(normalise_inbox_code(&shown), Some(code.clone()));
            prop_assert_eq!(normalise_inbox_code(&shown.to_lowercase()), Some(code));
        }

        #[test]
        fn whatever_is_typed_only_eight_characters_of_the_alphabet_come_out(typed in any::<String>()) {
            if let Some(code) = normalise_inbox_code(&typed) {
                prop_assert_eq!(code.len(), 8);
                prop_assert!(code.bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b)));
            }
        }
    }
}
