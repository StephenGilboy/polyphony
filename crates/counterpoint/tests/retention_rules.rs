//! Behaviour of the retention rules (FER-0010, D-39): when each record is
//! due, when a Subject may go, and that Forget me never erases the Owner.
//! The run and Forget me in Fermata only read rows, ask these, and delete
//! by key, so these tests are where "nothing is deleted early" is pinned.

#[cfg(test)]
mod retention_rules {
    use counterpoint::{
        ForgetAllowed, GrantSpan, MAX_GRANT_SECS, OwnerSubject, RetentionRecord, SubjectId,
        SubjectRetention, UnixSeconds, forget_allowed, lapsed_grant_cutoff, retention_cutoff,
        subject_candidate_cutoff, subject_forgettable, subject_live_grant_cutoff,
    };
    use proptest::prelude::*;

    const HOUR: u64 = 60 * 60;
    const DAY: u64 = 24 * HOUR;
    const NOW: u64 = 1_900_000_000;

    // Synthetic SubjectIds, never anyone's.
    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    fn t(secs: u64) -> UnixSeconds {
        UnixSeconds::try_from(secs).unwrap()
    }

    fn visitor() -> SubjectId {
        SubjectId::try_from(VISITOR).unwrap()
    }

    fn owner() -> OwnerSubject {
        OwnerSubject::try_from(OWNER).unwrap()
    }

    fn span(granted: u64, ended: Option<u64>) -> GrantSpan {
        GrantSpan {
            granted_at: t(granted),
            ended_at: ended.map(t),
        }
    }

    fn judge(created: u64, grants: &[GrantSpan]) -> SubjectRetention {
        subject_forgettable(&visitor(), Some(&owner()), t(created), grants, t(NOW))
    }

    #[test]
    fn given_a_sign_in_link_then_it_is_due_24_hours_after_it_was_made() {
        let cutoff = retention_cutoff(RetentionRecord::SignInLink, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - DAY);
    }

    #[test]
    fn given_a_grants_session_then_it_is_due_24_hours_after_it_started() {
        let cutoff = retention_cutoff(RetentionRecord::GrantsSession, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - DAY);
    }

    #[test]
    fn given_an_owner_session_then_it_is_due_24_hours_after_it_started() {
        let cutoff = retention_cutoff(RetentionRecord::OwnerSession, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - DAY);
        // Long past its life by then, so the run never ends a live one.
        const { assert!(DAY > counterpoint::OWNER_SESSION_SECS) };
    }

    #[test]
    fn given_an_owner_confirmation_then_it_is_due_24_hours_after_it_was_opened() {
        let cutoff = retention_cutoff(RetentionRecord::OwnerConfirmation, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - DAY);
        // Long past its ten minutes by then, so the run never ends a live one.
        const { assert!(DAY > counterpoint::PENDING_LIFETIME_SECS) };
    }

    #[test]
    fn given_a_held_owner_request_then_it_is_due_24_hours_after_it_was_asked() {
        let cutoff = retention_cutoff(RetentionRecord::OwnerHeldRequest, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - DAY);
    }

    #[test]
    fn given_an_ended_pending_owner_grant_or_a_retired_token_then_it_is_due_24_hours_after_its_end()
    {
        for r in [
            RetentionRecord::PendingOwnerGrant,
            RetentionRecord::RetiredRefreshToken,
        ] {
            assert_eq!(
                retention_cutoff(r, t(NOW)).unwrap().get(),
                NOW - DAY,
                "{r:?}"
            );
        }
    }

    #[test]
    fn given_a_retired_token_of_a_grant_with_no_end_entry_then_it_is_due_24_hours_after_the_grant_lapses()
     {
        let cutoff = lapsed_grant_cutoff(RetentionRecord::RetiredRefreshToken, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - DAY - MAX_GRANT_SECS);
        for r in [
            RetentionRecord::SignInLink,
            RetentionRecord::AuditLog,
            RetentionRecord::Email,
            RetentionRecord::GrantsSession,
        ] {
            assert_eq!(lapsed_grant_cutoff(r, t(NOW)), None, "{r:?}");
        }
        assert_eq!(
            lapsed_grant_cutoff(RetentionRecord::RetiredRefreshToken, t(DAY)).map(|c| c.get()),
            Some(0)
        );
    }

    #[test]
    fn given_an_audit_entry_then_it_is_due_a_366_day_year_after_it_was_written() {
        // D-245's guard refuses deletes newer than SQLite's '-1 year', which
        // is at most 366 days: the run's cutoff is never newer than that.
        let cutoff = retention_cutoff(RetentionRecord::AuditLog, t(NOW)).unwrap();
        assert_eq!(cutoff.get(), NOW - 366 * DAY);
    }

    #[test]
    fn given_a_record_that_goes_with_its_subject_then_it_has_no_cutoff_of_its_own() {
        for r in [
            RetentionRecord::Email,
            RetentionRecord::SubjectId,
            RetentionRecord::LastUsed,
        ] {
            assert_eq!(retention_cutoff(r, t(NOW)), None, "{r:?}");
        }
    }

    #[test]
    fn given_a_time_before_any_period_then_the_cutoff_is_the_epoch_not_a_wrap() {
        let cutoff = retention_cutoff(RetentionRecord::AuditLog, t(5)).unwrap();
        assert_eq!(cutoff.get(), 0);
    }

    #[test]
    fn given_a_visitor_with_no_grants_then_they_go_90_days_after_they_were_made() {
        assert_eq!(judge(NOW - 90 * DAY, &[]), SubjectRetention::Forget);
        assert_eq!(judge(NOW - 90 * DAY + 1, &[]), SubjectRetention::Keep);
    }

    #[test]
    fn given_a_visitor_whose_last_grant_ended_more_than_90_days_ago_then_they_go() {
        // Made 120 days ago and revoked 119 days ago (wave 0's build note).
        let g = span(NOW - 120 * DAY, Some(NOW - 119 * DAY));
        assert_eq!(judge(NOW - 121 * DAY, &[g]), SubjectRetention::Forget);
    }

    #[test]
    fn given_a_grant_that_ended_less_than_90_days_ago_then_the_visitor_is_kept() {
        let g = span(NOW - 100 * DAY, Some(NOW - 89 * DAY));
        assert_eq!(judge(NOW - 121 * DAY, &[g]), SubjectRetention::Keep);
    }

    #[test]
    fn given_a_grant_with_no_end_entry_then_it_ends_by_the_longest_grant_lifetime() {
        // `expired` is written lazily: a lapsed Grant counts as ended at
        // granted_at + MAX_GRANT_SECS.
        let lapsed = span(NOW - 90 * DAY - MAX_GRANT_SECS, None);
        assert_eq!(judge(NOW - 200 * DAY, &[lapsed]), SubjectRetention::Forget);
        let live = span(NOW - 89 * DAY, None);
        assert_eq!(judge(NOW - 200 * DAY, &[live]), SubjectRetention::Keep);
    }

    #[test]
    fn given_an_end_entry_written_late_then_the_grant_still_ends_by_the_longest_lifetime() {
        let late = span(NOW - 300 * DAY, Some(NOW - DAY));
        assert_eq!(judge(NOW - 300 * DAY, &[late]), SubjectRetention::Forget);
    }

    #[test]
    fn given_a_mix_of_grants_then_the_newest_end_decides() {
        let old = span(NOW - 300 * DAY, Some(NOW - 299 * DAY));
        let recent = span(NOW - 30 * DAY, Some(NOW - 29 * DAY));
        assert_eq!(
            judge(NOW - 300 * DAY, &[old, recent]),
            SubjectRetention::Keep
        );
        assert_eq!(judge(NOW - 300 * DAY, &[old]), SubjectRetention::Forget);
    }

    #[test]
    fn security_given_the_configured_owner_then_the_run_never_forgets_them() {
        let o = SubjectId::try_from(OWNER).unwrap();
        let ancient = span(1, Some(2));
        assert_eq!(
            subject_forgettable(&o, Some(&owner()), t(1), &[ancient], t(NOW)),
            SubjectRetention::Keep
        );
    }

    #[test]
    fn given_the_candidate_cutoff_then_it_is_the_subject_period_back_from_now() {
        let cutoff = subject_candidate_cutoff(t(NOW)).get();
        assert_eq!(cutoff, NOW - 90 * DAY);
        // A Grant made exactly at the cutoff and ended at once is due now,
        // which is why candidates are those with no `granted` entry after
        // it, not at or after it.
        let g = span(cutoff, Some(cutoff));
        assert_eq!(judge(cutoff, &[g]), SubjectRetention::Forget);
    }

    #[test]
    fn given_the_live_grant_cutoff_then_it_is_the_longest_grant_lifetime_before_the_candidate_cutoff()
     {
        assert_eq!(
            subject_live_grant_cutoff(t(NOW)).get(),
            NOW - 90 * DAY - MAX_GRANT_SECS
        );
        assert_eq!(subject_live_grant_cutoff(t(DAY)).get(), 0);
    }

    #[test]
    fn security_given_the_owner_then_forget_me_is_refused() {
        let o = SubjectId::try_from(OWNER).unwrap();
        assert_eq!(
            forget_allowed(&o, Some(&owner())),
            ForgetAllowed::OwnerRefused
        );
        assert_eq!(
            forget_allowed(&visitor(), Some(&owner())),
            ForgetAllowed::Allowed
        );
        assert_eq!(forget_allowed(&visitor(), None), ForgetAllowed::Allowed);
    }

    proptest! {
        #[test]
        fn security_a_subject_with_any_grant_ending_within_90_days_is_never_forgotten(
            created in 0..NOW,
            granted in (NOW - 400 * DAY)..NOW,
            ended in proptest::option::of(0..(2 * MAX_GRANT_SECS)),
            others in proptest::collection::vec((0..NOW, proptest::option::of(0..NOW)), 0..5),
        ) {
            let g = span(granted, ended.map(|e| (granted + e).min(NOW)));
            let end = g.ended_at.map_or(granted + MAX_GRANT_SECS, |e| e.get().min(granted + MAX_GRANT_SECS));
            prop_assume!(end > NOW - 90 * DAY);
            let mut grants: Vec<GrantSpan> = others.into_iter().map(|(a, b)| span(a, b)).collect();
            grants.push(g);
            prop_assert_eq!(judge(created, &grants), SubjectRetention::Keep);
        }

        #[test]
        fn the_run_s_candidate_filter_lets_through_exactly_the_due_visitors(
            created in (NOW - 400 * DAY)..NOW,
            grants in proptest::collection::vec(
                ((NOW - 400 * DAY)..NOW, proptest::option::of(0..(200 * DAY))),
                0..4,
            ),
        ) {
            // The filter as Fermata's SQL writes it (PR 2): made at or before
            // the candidate cutoff, and no Grant granted after the live-Grant
            // cutoff without an end entry at or before the candidate cutoff.
            let c = subject_candidate_cutoff(t(NOW)).get();
            let l = subject_live_grant_cutoff(t(NOW)).get();
            let spans: Vec<GrantSpan> = grants
                .iter()
                .map(|&(g, e)| span(g, e.map(|e| (g + e).min(NOW))))
                .collect();
            let blocked = spans.iter().any(|g| {
                g.granted_at.get() > l && g.ended_at.is_none_or(|e| e.get() > c)
            });
            let candidate = created <= c && !blocked;
            prop_assert_eq!(candidate, judge(created, &spans) == SubjectRetention::Forget);
        }

        #[test]
        fn a_candidate_cutoff_never_leaves_out_a_due_subject(
            created in 0..NOW,
            granted in (NOW - 90 * DAY + 1)..NOW,
            ended in proptest::option::of(0..(90 * DAY)),
        ) {
            // A Subject left out has a `granted` entry after the cutoff;
            // such a Subject is never due, whenever that Grant ended.
            prop_assert!(granted > subject_candidate_cutoff(t(NOW)).get());
            let g = span(granted, ended.map(|e| (granted + e).min(NOW)));
            prop_assert_eq!(judge(created, &[g]), SubjectRetention::Keep);
        }
    }
}
