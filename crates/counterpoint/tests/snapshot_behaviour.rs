//! Behaviour of the registry snapshot rules (CAD-0007, D-60, D-392): when an
//! isolate's snapshot is fresh, stale or unusable and when a read is due
//! (`snapshot_use`), the routing table built from the snapshot's manifests
//! (`BoundMotifs::from_snapshot`), and the call check's answer with no
//! snapshot. Acceptance lines in `acceptance`, attacker scenarios in
//! `security`, property tests in `properties`.

use std::collections::BTreeMap;

use counterpoint::{
    BoundMotifs, CONTRACT_VERSION, CallContext, CallGate, CounterpointError, GrantId, HealthEvent,
    HealthPolicy, HealthPolicyFields, IsolateBreakers, Issuer, LockdownGate, ManifestDigest,
    MotifId, ProbeOutcome, Registry, RequestId, ScopeSet, SnapshotFreshness, SnapshotUse,
    SubjectId, ToolManifest, ToolName, UnixSeconds, snapshot_use,
};

// ------------------------------------------------------------------ helpers

#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    pub(crate) const NOW: u64 = 1_765_000_000;
    /// The test policy's fresh time and maximum age, in seconds.
    pub(crate) const FRESH: u64 = 10;
    pub(crate) const MAX_AGE: u64 = 60;

    pub(crate) fn policy() -> HealthPolicy {
        HealthPolicy::new(HealthPolicyFields {
            open_after_failures: 3,
            close_after_successes: 2,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 3,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: FRESH,
            snapshot_max_age_secs: MAX_AGE,
        })
        .unwrap()
    }

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn tool(s: &str) -> ToolName {
        ToolName::try_from(s).unwrap()
    }

    /// The manifest text for `motif_id` with one Tool `<motif>.<name>` needing `scope`.
    pub(crate) fn text(motif_id: &str, name: &str, scope: &str) -> String {
        format!(
            r#"{{"motif":"{motif_id}","contract":"{CONTRACT_VERSION}","tools":[{{"name":"{motif_id}.{name}","description":"A Tool.","input_schema":{{"type":"object"}},"required_scope":"{scope}"}}]}}"#
        )
    }

    pub(crate) fn digest(text: &str) -> ManifestDigest {
        ManifestDigest::of(&ToolManifest::from_json(text).unwrap())
    }

    /// A registry in which each `(motif, text)` had `text` accepted once (Degraded, so routable).
    pub(crate) fn registry_with(accepted: &[(&str, &str)]) -> Registry {
        let p = policy();
        let mut r = Registry::new();
        for (m, t) in accepted {
            let e = HealthEvent::Probe(ProbeOutcome::Accepted {
                digest: digest(t),
                latency_ms: 10,
            });
            r = r.apply(&motif(m), &e, secs(NOW), &p).unwrap().0;
        }
        r
    }

    pub(crate) fn manifests(pairs: &[(&str, &str)]) -> BTreeMap<MotifId, String> {
        pairs
            .iter()
            .map(|(m, t)| (motif(m), (*t).to_string()))
            .collect()
    }

    pub(crate) fn ids(list: &[&str]) -> Vec<MotifId> {
        list.iter().map(|m| motif(m)).collect()
    }

    pub(crate) fn ctx(token: &str) -> CallContext {
        CallContext::verified(
            Issuer::try_from("https://example.test/mcp").unwrap(),
            SubjectId::try_from("SubjectMarkerSubjectMarkerSubjectMarkerSubA").unwrap(),
            GrantId::try_from("grant-marker-7Q").unwrap(),
            ScopeSet::parse_oauth_string(token).unwrap(),
            RequestId::try_from("req-marker-9Z").unwrap(),
        )
        .unwrap()
    }

    pub(crate) fn used(read_at: Option<u64>, attempt: Option<u64>, now: u64) -> SnapshotUse {
        snapshot_use(read_at.map(secs), attempt.map(secs), secs(now), &policy())
    }
}

// --------------------------------------------------------------- acceptance

#[cfg(test)]
mod acceptance {
    use super::*;

    #[test]
    fn given_a_snapshot_read_within_the_fresh_time_when_asked_then_it_is_fresh_and_no_read_is_due()
    {
        for age in [0, FRESH - 1] {
            let u = used(Some(NOW), Some(NOW), NOW + age);
            assert_eq!(u.freshness, SnapshotFreshness::Fresh, "age {age}");
            assert!(!u.read_due, "age {age}");
        }
    }

    #[test]
    fn given_a_snapshot_past_the_fresh_time_when_asked_then_it_is_stale_and_a_read_is_due() {
        for age in [FRESH, MAX_AGE] {
            let u = used(Some(NOW), Some(NOW), NOW + age);
            assert_eq!(u.freshness, SnapshotFreshness::Stale, "age {age}");
            assert!(u.read_due, "age {age}");
        }
    }

    #[test]
    fn given_a_snapshot_past_the_maximum_age_or_none_when_asked_then_it_is_unusable_and_a_read_is_due()
     {
        let old = used(Some(NOW), Some(NOW), NOW + MAX_AGE + 1);
        assert_eq!(old.freshness, SnapshotFreshness::Unusable);
        assert!(old.read_due);
        let none = used(None, None, NOW);
        assert_eq!(none.freshness, SnapshotFreshness::Unusable);
        assert!(none.read_due);
    }

    // A failed read keeps the old snapshot; the next read waits a fresh period.
    #[test]
    fn given_a_failed_read_within_the_fresh_time_when_asked_then_no_read_is_due_until_it_passes() {
        let failed_at = NOW + 20;
        let soon = used(Some(NOW), Some(failed_at), failed_at + FRESH - 1);
        assert_eq!(soon.freshness, SnapshotFreshness::Stale);
        assert!(!soon.read_due);
        let later = used(Some(NOW), Some(failed_at), failed_at + FRESH);
        assert!(later.read_due);
        let never_read = used(None, Some(NOW), NOW + 1);
        assert_eq!(never_read.freshness, SnapshotFreshness::Unusable);
        assert!(!never_read.read_due);
    }

    #[test]
    fn given_accepted_manifests_when_the_routing_table_is_built_then_each_bound_motif_routes() {
        let (echo, tonic) = (
            text("echo", "say", "echo:read"),
            text("tonic", "ask", "tonic:read"),
        );
        let r = registry_with(&[("echo", &echo), ("tonic", &tonic)]);
        let m = manifests(&[("echo", &echo), ("tonic", &tonic)]);
        let (bound, left_out) = BoundMotifs::from_snapshot(&r, &m, &ids(&["echo", "tonic"]));
        assert!(left_out.is_empty());
        assert!(bound.route(&tool("echo.say")).is_ok());
        assert!(bound.route(&tool("tonic.ask")).is_ok());
    }

    #[test]
    fn given_a_motif_the_env_doesnt_bind_when_the_routing_table_is_built_then_it_is_ignored() {
        let echo = text("echo", "say", "echo:read");
        let r = registry_with(&[("echo", &echo)]);
        let (bound, left_out) =
            BoundMotifs::from_snapshot(&r, &manifests(&[("echo", &echo)]), &ids(&["tonic"]));
        assert!(left_out.is_empty());
        assert_eq!(
            bound.route(&tool("echo.say")).err(),
            Some(CounterpointError::UnknownTool(tool("echo.say")))
        );
    }

    // D-392: nothing names a never-accepted Motif's Tools, so it is unknown and not reported.
    #[test]
    fn given_a_bound_motif_with_no_accepted_manifest_when_built_then_its_tools_are_unknown() {
        let r = Registry::new();
        let (bound, left_out) = BoundMotifs::from_snapshot(&r, &BTreeMap::new(), &ids(&["echo"]));
        assert!(left_out.is_empty());
        assert!(bound.route(&tool("echo.say")).is_err());
    }

    #[test]
    fn given_a_digest_but_no_stored_text_when_built_then_the_motif_is_left_out_and_named() {
        let echo = text("echo", "say", "echo:read");
        let r = registry_with(&[("echo", &echo)]);
        let (bound, left_out) = BoundMotifs::from_snapshot(&r, &BTreeMap::new(), &ids(&["echo"]));
        assert_eq!(left_out, ids(&["echo"]));
        assert!(bound.route(&tool("echo.say")).is_err());
    }

    // D-392: with no snapshot there is nothing to route against, so one 503 for every name and token.
    #[test]
    fn given_no_snapshot_when_any_tool_is_called_then_registry_unavailable_right_after_lockdown() {
        let echo = text("echo", "say", "echo:read");
        let r = registry_with(&[("echo", &echo)]);
        let (bound, _) =
            BoundMotifs::from_snapshot(&r, &manifests(&[("echo", &echo)]), &ids(&["echo"]));
        let breakers = IsolateBreakers::default();
        let none = CallGate {
            lockdown: LockdownGate::Open,
            snapshot: None,
            breakers: &breakers,
        };
        for (name, token) in [
            ("echo.say", "echo:read"),
            ("echo.say", "tonic:read"),
            ("tonic.ask", ""),
            ("vault.secret", "vault:read"),
        ] {
            assert_eq!(
                bound.check_call(&none, &ctx(token), &tool(name), secs(NOW), &policy()),
                Err(CounterpointError::RegistryUnavailable),
                "{name} with {token:?}"
            );
        }
        let locked = CallGate {
            lockdown: LockdownGate::LockedDown,
            ..none
        };
        assert_eq!(
            bound.check_call(
                &locked,
                &ctx("echo:read"),
                &tool("echo.say"),
                secs(NOW),
                &policy()
            ),
            Err(CounterpointError::LockedDown)
        );
    }
}

// ----------------------------------------------------------------- security

#[cfg(test)]
mod security {
    use super::*;

    // A stored text that isn't the one the registry judged never routes.
    #[test]
    fn given_stored_text_whose_digest_differs_from_the_registrys_when_built_then_it_is_left_out() {
        let judged = text("echo", "say", "echo:read");
        let swapped = text("echo", "drop", "echo:read");
        let r = registry_with(&[("echo", &judged)]);
        let (bound, left_out) =
            BoundMotifs::from_snapshot(&r, &manifests(&[("echo", &swapped)]), &ids(&["echo"]));
        assert_eq!(left_out, ids(&["echo"]));
        assert!(bound.route(&tool("echo.drop")).is_err());
        assert!(bound.route(&tool("echo.say")).is_err());
    }

    // A manifest judged before the floor (CTR-0011, D-409) can still be in
    // the registry when a newer Cadence reads it.
    #[test]
    fn given_a_stored_manifest_from_below_the_floor_when_built_then_that_motif_alone_is_left_out() {
        let current = CONTRACT_VERSION.to_string();
        let old = text("echo", "say", "echo:read").replace(&current, "0.2.1");
        let tonic = text("tonic", "ask", "tonic:read");
        let pairs = [("echo", old.as_str()), ("tonic", tonic.as_str())];
        let (bound, left_out) = BoundMotifs::from_snapshot(
            &registry_with(&pairs),
            &manifests(&pairs),
            &ids(&["echo", "tonic"]),
        );
        assert_eq!(left_out, ids(&["echo"]));
        assert!(bound.route(&tool("echo.say")).is_err());
        assert!(bound.route(&tool("tonic.ask")).is_ok());
    }

    #[test]
    fn given_stored_text_that_isnt_a_manifest_or_names_another_motif_when_built_then_it_is_left_out()
     {
        let tonic = text("tonic", "ask", "tonic:read");
        let r = registry_with(&[("echo", &tonic)]);
        for stored in ["not json", tonic.as_str()] {
            let (bound, left_out) =
                BoundMotifs::from_snapshot(&r, &manifests(&[("echo", stored)]), &ids(&["echo"]));
            assert_eq!(left_out, ids(&["echo"]), "{stored}");
            assert!(bound.route(&tool("tonic.ask")).is_err());
        }
    }

    #[test]
    fn given_the_reserved_motif_when_built_then_it_never_routes() {
        let cadence = text("cadence", "motifs", "cadence:read");
        let r = Registry::new();
        let (bound, _) = BoundMotifs::from_snapshot(
            &r,
            &manifests(&[("cadence", &cadence)]),
            &ids(&["cadence"]),
        );
        assert!(bound.route(&tool("cadence.motifs")).is_err());
    }

    // A clock that runs backwards, or a read stamped in the future, is never fresh.
    #[test]
    fn given_a_snapshot_read_after_now_when_asked_then_it_is_unusable() {
        let u = used(Some(NOW + 5), Some(NOW + 5), NOW);
        assert_eq!(u.freshness, SnapshotFreshness::Unusable);
    }

    #[test]
    fn given_an_attempt_stamped_after_now_when_asked_then_a_read_is_due() {
        assert!(used(Some(NOW), Some(NOW + 500), NOW + FRESH).read_due);
    }
}

// --------------------------------------------------------------- properties

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        // The call check's age rule and snapshot_use never disagree.
        #[test]
        fn the_call_check_refuses_exactly_the_snapshots_snapshot_use_calls_unusable(
            read_offset in 0u64..200, now_offset in 0u64..200,
        ) {
            let echo = text("echo", "say", "echo:read");
            let r = registry_with(&[("echo", &echo)]);
            let (bound, _) = BoundMotifs::from_snapshot(&r, &manifests(&[("echo", &echo)]), &ids(&["echo"]));
            let breakers = IsolateBreakers::default();
            let read_at = secs(NOW + read_offset);
            let now = secs(NOW + now_offset);
            let gate = CallGate { lockdown: LockdownGate::Open, snapshot: Some((&r, read_at)), breakers: &breakers };
            let checked = bound.check_call(&gate, &ctx("echo:read"), &tool("echo.say"), now, &policy());
            let unusable = snapshot_use(Some(read_at), None, now, &policy()).freshness == SnapshotFreshness::Unusable;
            prop_assert_eq!(checked == Err(CounterpointError::RegistryUnavailable), unusable);
        }

        // Fresh never asks for a read; a read is never due within a fresh period of the last attempt.
        #[test]
        fn a_read_is_due_only_when_not_fresh_and_no_attempt_in_the_last_fresh_period(
            read in proptest::option::of(0u64..200), attempt in proptest::option::of(0u64..200), now in 0u64..200,
        ) {
            let u = used(read.map(|r| NOW + r), attempt.map(|a| NOW + a), NOW + now);
            let recent = attempt.is_some_and(|a| a <= now && now - a < FRESH);
            prop_assert_eq!(u.read_due, u.freshness != SnapshotFreshness::Fresh && !recent);
        }
    }
}
