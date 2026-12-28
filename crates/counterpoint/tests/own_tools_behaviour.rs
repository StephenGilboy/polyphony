//! Behaviour of Cadence's own Tools (CAD-0008, D-61, D-433): the manifest
//! for the reserved Motif `cadence`, which of its Tools a caller sees, and
//! the check on a call to one. Acceptance in `acceptance`, attacker
//! scenarios in `security`, property tests in `properties`.

use counterpoint::{
    BoundMotifs, CONTRACT_VERSION, CallContext, CallGate, CounterpointError, GrantId, HealthPolicy,
    HealthPolicyFields, IsolateBreakers, Issuer, LockdownGate, MotifId, OwnTools, Registry,
    RequestId, ScopeSet, SubjectId, ToolName, ToolSpec, UnixSeconds,
};

#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    pub(crate) const NOW: u64 = 1_765_000_000;
    pub(crate) const MAX_AGE: u64 = 60;

    pub(crate) fn tool(s: &str) -> ToolName {
        ToolName::try_from(s).unwrap()
    }

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn scopes(s: &str) -> ScopeSet {
        ScopeSet::parse_oauth_string(s).unwrap()
    }

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn policy() -> HealthPolicy {
        HealthPolicy::new(HealthPolicyFields {
            open_after_failures: 3,
            close_after_successes: 2,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 3,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: MAX_AGE,
        })
        .unwrap()
    }

    /// A manifest text for `motif`, one Tool per (name, required Scope).
    pub(crate) fn manifest(motif: &str, contract: &str, tools: &[(&str, &str)]) -> String {
        let tools: Vec<serde_json::Value> = tools
            .iter()
            .map(|(name, scope)| {
                serde_json::json!({"name": name, "description": "Status.",
                    "input_schema": {"type": "object", "additionalProperties": false},
                    "required_scope": scope})
            })
            .collect();
        serde_json::json!({"motif": motif, "contract": contract, "tools": tools}).to_string()
    }

    pub(crate) fn contract() -> String {
        CONTRACT_VERSION.to_string()
    }

    /// The manifest CAD-0008 gives Cadence: one Tool, for `cadence:read`.
    pub(crate) fn status_only() -> OwnTools {
        OwnTools::from_json(&manifest(
            "cadence",
            &contract(),
            &[("cadence.motifs", "cadence:read")],
        ))
        .unwrap()
    }

    pub(crate) fn ctx(held: &str) -> CallContext {
        CallContext::verified(
            Issuer::try_from("https://example.test/mcp").unwrap(),
            SubjectId::try_from("SubjectMarkerSubjectMarkerSubjectMarkerSubA").unwrap(),
            GrantId::try_from("grant-1").unwrap(),
            scopes(held),
            RequestId::try_from("req-1").unwrap(),
        )
        .unwrap()
    }

    /// `own`'s answer for `name`, with a snapshot read `age` seconds ago,
    /// or none.
    pub(crate) fn call<'a>(
        own: &'a OwnTools,
        held: &str,
        name: &str,
        lockdown: LockdownGate,
        age: Option<u64>,
    ) -> Result<Option<&'a ToolSpec>, CounterpointError> {
        let registry = Registry::new();
        let gate = CallGate {
            lockdown,
            snapshot: age.map(|age| (&registry, secs(NOW - age))),
            breakers: &IsolateBreakers::default(),
        };
        own.check_call(&gate, &ctx(held), &tool(name), secs(NOW), &policy())
    }

    pub(crate) fn names(tools: &[&ToolSpec]) -> Vec<String> {
        tools.iter().map(|t| t.name().as_str().to_owned()).collect()
    }
}

/// CAD-0008's acceptance lines.
#[cfg(test)]
mod acceptance {
    use super::*;

    // "Cadence's own Tool manifest, for the reserved Motif cadence, is
    // built in code and passes the same Counterpoint checks as any Motif's"
    #[test]
    fn given_a_manifest_for_cadence_when_read_then_its_tools_are_cadences_own() {
        let own = status_only();
        assert_eq!(
            names(&own.visible(&scopes("cadence:read"))),
            ["cadence.motifs"]
        );
    }

    #[test]
    fn given_a_manifest_any_motif_would_be_refused_for_when_read_as_cadences_then_refused_the_same()
    {
        for (tools, refused) in [
            (
                vec![("echo.say", "echo:read")],
                CounterpointError::ToolOutsideMotif {
                    tool: tool("echo.say"),
                    motif: motif("cadence"),
                },
            ),
            (
                vec![
                    ("cadence.motifs", "cadence:read"),
                    ("cadence.motifs", "cadence:read"),
                ],
                CounterpointError::DuplicateTool(tool("cadence.motifs")),
            ),
        ] {
            assert_eq!(
                OwnTools::from_json(&manifest("cadence", &contract(), &tools)),
                Err(refused)
            );
        }
        assert!(matches!(
            OwnTools::from_json("{"),
            Err(CounterpointError::MalformedManifest { .. })
        ));
    }

    // "...it lists...": a caller sees an own Tool by Scope alone.
    #[test]
    fn given_callers_with_and_without_the_scope_when_listed_then_only_the_holder_sees_the_tool() {
        let own = status_only();
        assert_eq!(
            names(&own.visible(&scopes("cadence:read tonic:read"))),
            ["cadence.motifs"]
        );
        for held in ["", "tonic:read", "cadence:read_private"] {
            assert!(own.visible(&scopes(held)).is_empty(), "{held}");
        }
    }

    // Cadence is up if it answers: no Motif's state or breaker is asked, so
    // an empty registry is enough.
    #[test]
    fn given_the_scope_and_a_usable_snapshot_when_called_then_allowed_with_the_tools_own_spec() {
        let own = status_only();
        for age in [0, 30, MAX_AGE] {
            let allowed = call(
                &own,
                "cadence:read",
                "cadence.motifs",
                LockdownGate::Open,
                Some(age),
            );
            assert_eq!(
                allowed
                    .unwrap()
                    .map(|t| t.name().as_str())
                    .unwrap_or_default(),
                "cadence.motifs",
                "{age}"
            );
        }
    }

    // A Motif's Tool is left to `BoundMotifs::check_call`, which holds the
    // rules for it, Lockdown and a missing snapshot included.
    #[test]
    fn given_a_motifs_tool_when_checked_as_an_own_tool_then_it_is_left_to_the_bound_motifs() {
        let own = status_only();
        for lockdown in [LockdownGate::Open, LockdownGate::LockedDown] {
            for age in [None, Some(0), Some(500)] {
                for name in ["tonic.ask", "cadence_x.motifs", "site.motifs"] {
                    assert_eq!(
                        call(&own, "cadence:read tonic:read", name, lockdown, age),
                        Ok(None),
                        "{name}"
                    );
                }
            }
        }
    }
}

/// CAD-0008's security lines, and attacker scenarios beside them.
#[cfg(test)]
mod security {
    use super::*;

    // "Given any token, the Owner's included, when it calls
    // cadence.disable_motif, then it is an unknown Tool"; "cadence.enable_motif
    // or any other unlisted cadence Tool"
    #[test]
    fn given_any_token_when_an_unlisted_cadence_tool_is_called_then_it_is_unknown() {
        let own = status_only();
        for held in [
            "",
            "cadence:read",
            "cadence:read cadence:read_private",
            "cadence:write",
        ] {
            for name in [
                "cadence.disable_motif",
                "cadence.enable_motif",
                "cadence.anything",
            ] {
                assert_eq!(
                    call(&own, held, name, LockdownGate::Open, Some(0)),
                    Err(CounterpointError::UnknownTool(tool(name))),
                    "{held} {name}"
                );
            }
        }
    }

    // `BoundMotifs::check_call`'s order: Lockdown, no snapshot, unknown
    // Tool, Scope, then a snapshot too old to use.
    #[test]
    fn given_several_reasons_to_refuse_when_called_then_the_first_in_the_call_checks_order_wins() {
        let own = status_only();
        let old = MAX_AGE + 1;
        let open = LockdownGate::Open;
        let locked = LockdownGate::LockedDown;
        let unlisted = "cadence.disable_motif";
        let status = "cadence.motifs";

        for age in [None, Some(0), Some(old)] {
            for (held, name) in [("", status), ("cadence:read", status), ("", unlisted)] {
                assert_eq!(
                    call(&own, held, name, locked, age),
                    Err(CounterpointError::LockedDown)
                );
            }
        }
        for (held, name) in [("", status), ("cadence:read", status), ("", unlisted)] {
            assert_eq!(
                call(&own, held, name, open, None),
                Err(CounterpointError::RegistryUnavailable)
            );
        }
        assert_eq!(
            call(&own, "cadence:read", unlisted, open, Some(old)),
            Err(CounterpointError::UnknownTool(tool(unlisted)))
        );
        assert_eq!(
            call(&own, "cadence:read", status, open, Some(old)),
            Err(CounterpointError::RegistryUnavailable)
        );
    }

    // A caller without the Scope learns nothing about Cadence's state: one
    // answer, however old the snapshot is. `cadence:read` is Public, so the
    // answer names it and a client can ask for it: "Given a Grant made
    // before this story ... refused with 403 insufficient_scope naming
    // cadence:read" (Cadence maps it to the 403).
    #[test]
    fn given_no_scope_when_called_then_the_answer_is_the_same_whatever_the_snapshots_age() {
        let own = status_only();
        for age in [0, 30, 61, 5_000] {
            assert_eq!(
                call(
                    &own,
                    "tonic:read",
                    "cadence.motifs",
                    LockdownGate::Open,
                    Some(age)
                ),
                Err(CounterpointError::ScopeNotGranted(
                    counterpoint::Scope::try_from("cadence:read").unwrap()
                )),
                "{age}"
            );
        }
    }

    // D-196, with a Scope the policy lists as neither: a Tool whose Scope
    // isn't Public answers as one that doesn't exist.
    #[test]
    fn given_an_own_tool_behind_a_private_scope_when_a_visitor_calls_it_then_it_is_unknown() {
        let own = OwnTools::from_json(&manifest(
            "cadence",
            &contract(),
            &[("cadence.secret", "cadence:read_private")],
        ))
        .unwrap();
        assert_eq!(
            call(
                &own,
                "cadence:read",
                "cadence.secret",
                LockdownGate::Open,
                Some(0)
            ),
            Err(CounterpointError::UnknownTool(tool("cadence.secret")))
        );
    }

    // A clock that ran backwards: a snapshot read after now isn't usable.
    #[test]
    fn given_a_snapshot_read_after_now_when_called_then_the_registry_is_unavailable() {
        let own = status_only();
        let registry = Registry::new();
        let gate = CallGate {
            lockdown: LockdownGate::Open,
            snapshot: Some((&registry, secs(NOW + 1))),
            breakers: &IsolateBreakers::default(),
        };
        assert_eq!(
            own.check_call(
                &gate,
                &ctx("cadence:read"),
                &tool("cadence.motifs"),
                secs(NOW),
                &policy()
            ),
            Err(CounterpointError::RegistryUnavailable)
        );
    }

    // Another Motif's manifest is never Cadence's own, `site` included.
    #[test]
    fn given_a_manifest_for_another_motif_when_read_as_cadences_then_refused() {
        for other in ["echo", "site", "cadence_x"] {
            let text = manifest(other, &contract(), &[]);
            assert_eq!(
                OwnTools::from_json(&text),
                Err(CounterpointError::ManifestMotifMismatch {
                    binding: motif("cadence"),
                    manifest: motif(other),
                }),
                "{other}"
            );
        }
    }

    #[test]
    fn given_an_incompatible_contract_when_read_then_refused() {
        let text = manifest("cadence", "9.0.0", &[("cadence.motifs", "cadence:read")]);
        assert!(matches!(
            OwnTools::from_json(&text),
            Err(CounterpointError::IncompatibleContract { .. })
        ));
    }

    // CTR-0011: Cadence's own manifest is held to the floor a Motif's is.
    #[test]
    fn given_a_contract_below_the_named_call_floor_when_read_then_refused() {
        for (version, accepted) in [
            ("0.2.0", false),
            ("0.2.1", false),
            ("0.2.2", true),
            ("0.2.10", true),
        ] {
            let text = manifest("cadence", version, &[("cadence.motifs", "cadence:read")]);
            let read = OwnTools::from_json(&text);
            if accepted {
                assert!(read.is_ok(), "{version}");
            } else {
                assert!(
                    matches!(read, Err(CounterpointError::IncompatibleContract { .. })),
                    "{version}"
                );
            }
        }
    }

    // "Given a Motif bound under the name cadence, when Cadence starts,
    // then the binding is refused and Cadence's own Tools are unaffected"
    #[test]
    fn given_cadences_own_manifest_when_offered_as_a_bound_motif_then_refused() {
        let text = manifest(
            "cadence",
            &contract(),
            &[("cadence.motifs", "cadence:read")],
        );
        let mut bound = BoundMotifs::new();
        assert_eq!(
            bound.accept_manifest(
                motif("cadence"),
                counterpoint::ToolManifest::from_json(&text).unwrap()
            ),
            Err(CounterpointError::ReservedMotif(motif("cadence")))
        );
        assert_eq!(bound.manifests().count(), 0);
    }
}

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    fn held() -> impl Strategy<Value = String> {
        proptest::sample::subsequence(
            vec![
                "cadence:read",
                "cadence:read_private",
                "cadence:write",
                "tonic:read",
            ],
            0..=4,
        )
        .prop_map(|s| s.join(" "))
    }

    proptest! {
        // "cadence.motifs is Cadence's only own Tool": whatever name and
        // Scopes, only it is ever allowed, and only with cadence:read. A
        // Tool is allowed exactly when it is listed.
        #[test]
        fn only_the_listed_tool_is_ever_allowed_and_only_with_its_scope(
            name in prop_oneof![Just("motifs".to_owned()), "[a-z][a-z0-9_]{0,12}"],
            held in held(),
        ) {
            let own = status_only();
            let full = format!("cadence.{name}");
            let allowed = call(&own, &held, &full, LockdownGate::Open, Some(0)).is_ok();
            let holds = scopes(&held).allows(&counterpoint::Scope::try_from("cadence:read").unwrap());
            prop_assert_eq!(allowed, name == "motifs" && holds);
            prop_assert_eq!(allowed, names(&own.visible(&scopes(&held))).contains(&full));
        }
    }
}
