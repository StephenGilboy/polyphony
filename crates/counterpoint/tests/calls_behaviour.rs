//! Behaviour of the Gateway's call rules (CTR-0004): mapping binding names to
//! Motif ids, binding Tool manifests, routing a Tool call, issuing claims for
//! it, and when last-used is due. One or more tests per acceptance line in
//! `acceptance`, the security lines (attacker scenarios) in `security`, and
//! property tests in `properties`.

use counterpoint::{
    BoundMotifs, CLAIM_LIFETIME_SECS, CONTRACT_VERSION, CallContext, CallTexts, ContractVersion,
    CounterpointError, GrantId, Issuer, KeyId, LAST_USED_INTERVAL_SECS, MotifId, RequestId, Scope,
    ScopeSet, SigningKey, SubjectId, ToolManifest, ToolName, ToolSpec, UnixSeconds,
    VerifyingKeySet, authorize_call, last_used_due, motif_for_binding, sign, verify, visible_tools,
};

// ------------------------------------------------------------------ helpers

// Helpers sit in cfg(test) modules so the workspace lints treat them as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    pub(crate) const ISSUER: &str = "https://example.test/mcp";
    pub(crate) const NOW: u64 = 1_765_000_000;
    // Synthetic and distinctive, so a test can look for them in error text.
    pub(crate) const SUBJECT: &str = "SubjectMarkerSubjectMarkerSubjectMarkerSubA";
    pub(crate) const GRANT: &str = "grant-marker-7Q";
    pub(crate) const REQUEST: &str = "req-marker-9Z";

    /// A call with no arguments and none of the other texts.
    pub(crate) const NO_TEXTS: CallTexts<'static> = CallTexts {
        arguments: "{}",
        capabilities: None,
        request_state: None,
        input_responses: None,
    };

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn tool(s: &str) -> ToolName {
        ToolName::try_from(s).unwrap()
    }

    pub(crate) fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| scope(s)).collect()
    }

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn version(s: &str) -> ContractVersion {
        ContractVersion::try_from(s).unwrap()
    }

    pub(crate) fn spec(name: &str, required: &str, description: &str) -> ToolSpec {
        ToolSpec::new(
            tool(name),
            description.to_owned(),
            serde_json::json!({"type": "object"}),
            scope(required),
        )
        .unwrap()
    }

    /// A manifest for `motif_id` at `contract`, each Tool given as
    /// `(name, required scope)`.
    pub(crate) fn manifest_at(
        motif_id: &str,
        contract: ContractVersion,
        tools: &[(&str, &str)],
    ) -> ToolManifest {
        let specs = tools
            .iter()
            .map(|(name, required)| spec(name, required, "A tool."))
            .collect();
        ToolManifest::new(motif(motif_id), contract, specs).unwrap()
    }

    pub(crate) fn manifest(motif_id: &str, tools: &[(&str, &str)]) -> ToolManifest {
        manifest_at(motif_id, CONTRACT_VERSION, tools)
    }

    pub(crate) fn echo() -> ToolManifest {
        manifest(
            "echo",
            &[
                ("echo.hello", "echo:read"),
                ("echo.say", "echo:read"),
                ("echo.shout", "echo:write"),
            ],
        )
    }

    pub(crate) fn tonic() -> ToolManifest {
        manifest(
            "tonic",
            &[("tonic.ask", "tonic:read"), ("tonic.edit", "tonic:write")],
        )
    }

    /// Echo and Tonic bound.
    pub(crate) fn bound() -> BoundMotifs {
        let mut motifs = BoundMotifs::new();
        motifs.accept_manifest(motif("echo"), echo()).unwrap();
        motifs.accept_manifest(motif("tonic"), tonic()).unwrap();
        motifs
    }

    pub(crate) fn ctx(token: &[&str]) -> CallContext {
        ctx_with(scopes(token))
    }

    pub(crate) fn ctx_with(token_scopes: ScopeSet) -> CallContext {
        CallContext::verified(
            Issuer::try_from(ISSUER).unwrap(),
            SubjectId::try_from(SUBJECT).unwrap(),
            GrantId::try_from(GRANT).unwrap(),
            token_scopes,
            RequestId::try_from(REQUEST).unwrap(),
        )
        .unwrap()
    }

    pub(crate) fn names(tools: &[&ToolSpec]) -> Vec<String> {
        tools.iter().map(|t| t.name().to_string()).collect()
    }
}

// --------------------------------------------------------------- may write

/// CAD-0013, D-404: which Tools may change something.
#[cfg(test)]
mod may_write {
    use super::*;
    use counterpoint::ToolAnnotations;

    fn hinted(required: &str, read_only: Option<bool>, destructive: Option<bool>) -> ToolSpec {
        spec("fugue.act", required, "A tool.")
            .with_annotations(ToolAnnotations::new(read_only, destructive, None, None).unwrap())
    }

    #[test]
    fn given_no_hints_when_asked_then_the_required_scopes_effect_decides_and_an_unlisted_scope_writes()
     {
        for (required, writes) in [
            ("fugue:read", false),
            ("fugue:write", true),
            ("fugue:unlisted", true),
        ] {
            assert_eq!(
                spec("fugue.act", required, "A tool.").may_write(),
                writes,
                "{required}"
            );
            assert_eq!(
                hinted(required, None, None).may_write(),
                writes,
                "{required}, empty annotations"
            );
            assert_eq!(
                hinted(required, None, Some(false)).may_write(),
                writes,
                "{required}, not destructive"
            );
        }
    }

    #[test]
    fn given_hints_when_asked_then_read_only_decides_before_destructive_and_both_before_the_scope()
    {
        for required in ["fugue:read", "fugue:write", "fugue:unlisted"] {
            for destructive in [None, Some(false)] {
                assert!(
                    !hinted(required, Some(true), destructive).may_write(),
                    "{required} {destructive:?}"
                );
            }
            for destructive in [None, Some(true), Some(false)] {
                assert!(
                    hinted(required, Some(false), destructive).may_write(),
                    "{required} {destructive:?}"
                );
            }
            assert!(hinted(required, None, Some(true)).may_write(), "{required}");
        }
    }
}

// --------------------------------------------------------------- acceptance

#[cfg(test)]
mod acceptance {
    use super::*;

    // route returns the bound MotifId and ToolSpec of a Tool its Motif's
    // accepted manifest lists.
    #[test]
    fn given_a_tool_its_motifs_manifest_lists_when_routed_then_the_bound_motif_and_its_tool_spec_come_back()
     {
        let motifs = bound();
        let (motif_id, spec) = motifs.route(&tool("echo.say")).unwrap();
        assert_eq!(motif_id, &motif("echo"));
        assert_eq!(spec.name(), &tool("echo.say"));
        assert_eq!(spec.required_scope(), &scope("echo:read"));

        let (motif_id, spec) = motifs.route(&tool("tonic.edit")).unwrap();
        assert_eq!(motif_id, &motif("tonic"));
        assert_eq!(spec.required_scope(), &scope("tonic:write"));
    }

    // route refuses a Tool whose Motif is not bound, and a Tool the bound
    // Motif's manifest does not list, with the same UnknownTool refusal.
    #[test]
    fn given_a_tool_of_an_unbound_motif_when_routed_then_unknown_tool() {
        assert_eq!(
            bound().route(&tool("anthem.play")),
            Err(CounterpointError::UnknownTool(tool("anthem.play")))
        );
    }

    #[test]
    fn given_a_tool_the_bound_motifs_manifest_does_not_list_when_routed_then_unknown_tool() {
        assert_eq!(
            bound().route(&tool("echo.whisper")),
            Err(CounterpointError::UnknownTool(tool("echo.whisper")))
        );
    }

    #[test]
    fn given_no_motif_bound_when_any_tool_is_routed_then_unknown_tool() {
        assert_eq!(
            BoundMotifs::new().route(&tool("echo.say")),
            Err(CounterpointError::UnknownTool(tool("echo.say")))
        );
    }

    // accept_manifest refuses a manifest whose MotifId differs from the
    // binding's MotifId.
    #[test]
    fn given_a_manifest_for_another_motif_than_its_binding_when_accepted_then_manifest_motif_mismatch()
     {
        let mut motifs = BoundMotifs::new();
        assert_eq!(
            motifs.accept_manifest(motif("echo"), tonic()),
            Err(CounterpointError::ManifestMotifMismatch {
                binding: motif("echo"),
                manifest: motif("tonic"),
            })
        );
        assert_eq!(motifs.manifests().count(), 0);
        assert!(motifs.route(&tool("tonic.ask")).is_err());
    }

    // accept_manifest refuses a manifest whose contract version is not
    // compatible with CONTRACT_VERSION, or is below the floor inside that
    // class (CTR-0011, D-409): its Motif can't read claims that name a call.
    #[test]
    fn given_a_manifest_whose_contract_is_not_compatible_when_accepted_then_incompatible_contract()
    {
        assert!(
            CONTRACT_VERSION.is_compatible_with(&version("0.2.0")),
            "the pinned cases assume 0.2.x"
        );
        for theirs in ["0.1.0", "1.1.0", "0.0.1", "1.0.0", "0.2.0", "0.2.1"] {
            let mut motifs = BoundMotifs::new();
            let m = manifest_at("echo", version(theirs), &[("echo.say", "echo:read")]);
            assert_eq!(
                motifs.accept_manifest(motif("echo"), m),
                Err(CounterpointError::IncompatibleContract {
                    motif: motif("echo"),
                    theirs: version(theirs),
                    ours: CONTRACT_VERSION,
                }),
                "{theirs}"
            );
            assert_eq!(motifs.manifests().count(), 0, "{theirs}");
        }
    }

    #[test]
    fn given_a_manifest_in_the_same_compatibility_class_from_the_floor_on_when_accepted_then_it_is_bound()
     {
        for theirs in ["0.2.2", "0.2.9", "0.2.65535"] {
            let mut motifs = BoundMotifs::new();
            let m = manifest_at("echo", version(theirs), &[("echo.say", "echo:read")]);
            assert_eq!(motifs.accept_manifest(motif("echo"), m), Ok(()), "{theirs}");
            assert!(motifs.route(&tool("echo.say")).is_ok(), "{theirs}");
        }
    }

    #[test]
    fn given_a_manifest_that_breaks_several_rules_when_accepted_then_the_motif_mismatch_comes_first()
     {
        let mut motifs = bound();
        let m = manifest_at("tonic", version("2.0.0"), &[("tonic.ask", "tonic:read")]);
        assert_eq!(
            motifs.accept_manifest(motif("echo"), m),
            Err(CounterpointError::ManifestMotifMismatch {
                binding: motif("echo"),
                manifest: motif("tonic"),
            })
        );
        let m = manifest_at("echo", version("2.0.0"), &[("echo.say", "echo:read")]);
        assert!(matches!(
            motifs.accept_manifest(motif("echo"), m),
            Err(CounterpointError::IncompatibleContract { .. })
        ));
    }

    #[test]
    fn given_a_motif_already_bound_when_another_manifest_is_accepted_for_it_then_motif_already_bound()
     {
        let mut motifs = bound();
        assert_eq!(
            motifs.accept_manifest(motif("echo"), echo()),
            Err(CounterpointError::MotifAlreadyBound(motif("echo")))
        );
    }

    // BoundMotifs.claims_for_call, given a Tool name, produces claims whose
    // audience is the Motif it routes to, whose only Scope is the one the Tool
    // requires, whatever else the token holds of that Motif (CTR-0011, D-409),
    // and whose lifetime is 30 seconds.
    #[test]
    fn given_a_token_allowing_the_tool_when_claims_are_built_then_audience_and_times_are_the_routed_motifs_and_the_scope_is_the_tools()
     {
        let context = ctx(&["echo:read", "echo:write", "tonic:read", "anthem:read"]);
        let claims = bound()
            .claims_for_call(&context, &tool("echo.say"), secs(NOW))
            .unwrap()
            .claims_for(&NO_TEXTS)
            .unwrap();
        assert_eq!(claims.audience(), &motif("echo"));
        assert_eq!(claims.scopes(), &scopes(&["echo:read"]));
        assert_eq!(claims.issued_at(), secs(NOW));
        assert_eq!(claims.expires_at(), secs(NOW + 30));
        assert_eq!(claims.issuer().as_str(), ISSUER);
        assert_eq!(claims.subject().as_str(), SUBJECT);
        assert_eq!(claims.grant().as_str(), GRANT);
        assert_eq!(claims.request().as_str(), REQUEST);
    }

    #[test]
    fn the_claim_lifetime_is_thirty_seconds_and_last_used_is_written_at_most_once_a_minute() {
        assert_eq!(CLAIM_LIFETIME_SECS, 30);
        assert_eq!(LAST_USED_INTERVAL_SECS, 60);
    }

    #[test]
    fn given_a_tool_of_another_motif_when_claims_are_built_then_their_audience_and_scope_follow_the_tool()
     {
        let context = ctx(&["echo:read", "tonic:read", "tonic:write"]);
        let claims = bound()
            .claims_for_call(&context, &tool("tonic.ask"), secs(NOW))
            .unwrap()
            .claims_for(&NO_TEXTS)
            .unwrap();
        assert_eq!(claims.audience(), &motif("tonic"));
        assert_eq!(claims.scopes(), &scopes(&["tonic:read"]));
        // A write Tool's claims don't carry the read Scope either.
        let claims = bound()
            .claims_for_call(&context, &tool("tonic.edit"), secs(NOW))
            .unwrap()
            .claims_for(&NO_TEXTS)
            .unwrap();
        assert_eq!(claims.scopes(), &scopes(&["tonic:write"]));
    }

    // ... it refuses an unknown Tool with UnknownTool before checking Scope.
    #[test]
    fn given_an_unknown_tool_and_a_token_with_no_scopes_when_claims_are_built_then_unknown_tool_not_scope_not_granted()
     {
        for name in ["anthem.play", "echo.whisper"] {
            assert_eq!(
                bound().claims_for_call(&ctx(&[]), &tool(name), secs(NOW)),
                Err(CounterpointError::UnknownTool(tool(name))),
                "{name}"
            );
        }
    }

    // ... and a Tool whose required Scope the token doesn't allow with
    // ScopeNotGranted naming that Scope when the Scope is Public (D-196).
    #[test]
    fn given_a_token_without_the_tools_public_required_scope_when_claims_are_built_then_scope_not_granted_names_it()
     {
        assert_eq!(
            bound().claims_for_call(&ctx(&["fugue:read"]), &tool("echo.say"), secs(NOW)),
            Err(CounterpointError::ScopeNotGranted(scope("echo:read")))
        );
    }

    // CTR-0005, D-196: "Given a token without a Tool's required Scope, when
    // it calls the Tool, then a Public Scope gives ScopeNotGranted naming it
    // and any other Scope gives the same UnknownTool as a Tool no Motif
    // lists". echo:write is not in the policy, so not Public.
    #[test]
    fn given_a_token_without_a_non_public_required_scope_when_claims_are_built_then_unknown_tool_as_for_an_unlisted_tool()
     {
        let motifs = bound();
        let shout = motifs.claims_for_call(&ctx(&["echo:read"]), &tool("echo.shout"), secs(NOW));
        assert_eq!(
            shout,
            Err(CounterpointError::UnknownTool(tool("echo.shout")))
        );
        let unlisted =
            motifs.claims_for_call(&ctx(&["echo:read"]), &tool("echo.whisper"), secs(NOW));
        assert_eq!(
            unlisted,
            Err(CounterpointError::UnknownTool(tool("echo.whisper")))
        );
        // A Private Scope answers the same, the Owner's token included: the
        // call path never looks at who the Subject is.
        let mut with_arpeggio = bound();
        with_arpeggio
            .accept_manifest(
                motif("arpeggio"),
                manifest(
                    "arpeggio",
                    &[
                        ("arpeggio.board", "arpeggio:read"),
                        ("arpeggio.pin", "arpeggio:write"),
                    ],
                ),
            )
            .unwrap();
        assert_eq!(
            with_arpeggio.claims_for_call(
                &ctx(&["arpeggio:read"]),
                &tool("arpeggio.pin"),
                secs(NOW)
            ),
            Err(CounterpointError::UnknownTool(tool("arpeggio.pin")))
        );
        assert_eq!(
            with_arpeggio.claims_for_call(
                &ctx(&["fugue:read"]),
                &tool("arpeggio.board"),
                secs(NOW)
            ),
            Err(CounterpointError::ScopeNotGranted(scope("arpeggio:read")))
        );
        assert!(
            with_arpeggio
                .claims_for_call(&ctx(&["arpeggio:write"]), &tool("arpeggio.pin"), secs(NOW))
                .is_ok()
        );
    }

    // CTR-0005, D-198: a chat call context's claims carry the chat Subject.
    #[test]
    fn given_a_chat_call_context_when_claims_are_built_then_their_subject_is_the_chat_subject() {
        let chat = CallContext::chat(
            Issuer::try_from(ISSUER).unwrap(),
            GrantId::try_from(GRANT).unwrap(),
            scopes(&["echo:read", "fugue:read"]),
            RequestId::try_from(REQUEST).unwrap(),
        )
        .unwrap();
        let claims = bound()
            .claims_for_call(&chat, &tool("echo.say"), secs(NOW))
            .unwrap()
            .claims_for(&NO_TEXTS)
            .unwrap();
        assert!(claims.subject().is_chat());
        assert_eq!(claims.subject().as_str(), "chat");
        assert_eq!(claims.scopes(), &scopes(&["echo:read"]));
        let verified = bound()
            .claims_for_call(&ctx(&["echo:read"]), &tool("echo.say"), secs(NOW))
            .unwrap()
            .claims_for(&NO_TEXTS)
            .unwrap();
        assert_eq!(
            verified.subject().verified().map(SubjectId::as_str),
            Some(SUBJECT)
        );
    }

    // last_used_due is true when nothing was written, the last write is 60
    // seconds or more old, or the last write is after now; false otherwise.
    #[test]
    fn given_nothing_written_when_last_used_due_is_asked_then_it_is_due() {
        assert!(last_used_due(None, secs(NOW)));
        assert!(last_used_due(None, secs(0)));
    }

    #[test]
    fn given_a_last_write_when_last_used_due_is_asked_then_it_is_due_from_sixty_seconds_on() {
        for (age, due) in [(0, false), (1, false), (59, false), (60, true), (61, true)] {
            assert_eq!(
                last_used_due(Some(secs(NOW - age)), secs(NOW)),
                due,
                "{age} seconds"
            );
        }
        assert!(last_used_due(Some(secs(0)), UnixSeconds::MAX));
    }

    #[test]
    fn given_a_last_write_after_now_when_last_used_due_is_asked_then_it_is_due() {
        assert!(last_used_due(Some(secs(NOW + 1)), secs(NOW)));
        assert!(last_used_due(Some(UnixSeconds::MAX), secs(0)));
    }

    // motif_for_binding gives echo for MOTIF_ECHO and refuses any binding
    // name that is not MOTIF_ followed by the upper-case form of a valid
    // Motif id, and MOTIF_CADENCE with ReservedMotif.
    #[test]
    fn given_motif_and_the_upper_case_form_of_a_motif_id_when_mapped_then_that_motif_id() {
        for (binding, id) in [
            ("MOTIF_ECHO", "echo"),
            ("MOTIF_ECHO_", "echo_"),
            ("MOTIF_JOB_RANKER2", "job_ranker2"),
            ("MOTIF_A", "a"),
        ] {
            assert_eq!(motif_for_binding(binding), Ok(motif(id)), "{binding}");
        }
        let longest = format!("MOTIF_{}", "A".repeat(32));
        assert_eq!(motif_for_binding(&longest), Ok(motif(&"a".repeat(32))));
    }

    #[test]
    fn given_a_name_that_is_not_motif_and_an_upper_case_motif_id_when_mapped_then_invalid_name() {
        let too_long = format!("MOTIF_{}", "A".repeat(33));
        for binding in [
            "",
            "MOTIF_",
            "MOTIF_1ECHO",
            "MOTIF__ECHO",
            "ECHO",
            "MOTIFECHO",
            "MOTIF-ECHO",
            "MOTIF_ECHO.SAY",
            "KV_ECHO",
            too_long.as_str(),
        ] {
            assert_eq!(
                motif_for_binding(binding),
                Err(CounterpointError::InvalidName {
                    kind: "MotifBinding",
                    value: binding.to_owned(),
                }),
                "{binding:?}"
            );
        }
    }

    #[test]
    fn given_motif_cadence_when_mapped_then_reserved_motif() {
        assert_eq!(
            motif_for_binding("MOTIF_CADENCE"),
            Err(CounterpointError::ReservedMotif(motif("cadence")))
        );
    }

    // A refused manifest leaves every Motif bound before it, and BoundMotifs
    // lists the visible tools of its manifests as visible_tools does.
    #[test]
    fn given_motifs_bound_when_a_later_manifest_is_refused_then_every_earlier_motif_stays_bound() {
        let mut motifs = bound();
        let before = motifs.clone();
        let late = manifest_at(
            "anthem",
            version("9.0.0"),
            &[("anthem.play", "anthem:read")],
        );
        assert!(motifs.accept_manifest(motif("anthem"), late).is_err());
        assert_eq!(motifs, before);
        assert!(motifs.route(&tool("echo.say")).is_ok());
        assert!(motifs.route(&tool("tonic.ask")).is_ok());

        // ... and a later good one is still accepted (one failing manifest
        // skips one Motif, D-60).
        let anthem = manifest("anthem", &[("anthem.play", "anthem:read")]);
        assert_eq!(motifs.accept_manifest(motif("anthem"), anthem), Ok(()));
        assert!(motifs.route(&tool("anthem.play")).is_ok());
    }

    #[test]
    fn given_bound_motifs_when_visible_tools_are_listed_then_they_match_the_free_visible_tools() {
        let motifs = bound();
        let owned: Vec<ToolManifest> = motifs.manifests().cloned().collect();
        for token in [
            scopes(&[]),
            scopes(&["echo:read"]),
            scopes(&["echo:read", "tonic:write"]),
            scopes(&["echo:read", "echo:write", "tonic:read", "tonic:write"]),
        ] {
            assert_eq!(
                names(&motifs.visible_tools(&token)),
                names(&visible_tools(&owned, &token))
            );
        }
        assert_eq!(
            names(&motifs.visible_tools(&scopes(&["echo:read", "tonic:write"]))),
            ["echo.hello", "echo.say", "tonic.edit"]
        );
    }

    #[test]
    fn given_motifs_bound_in_any_order_when_manifests_are_listed_then_they_come_in_motif_id_order()
    {
        let mut motifs = BoundMotifs::new();
        motifs.accept_manifest(motif("tonic"), tonic()).unwrap();
        motifs
            .accept_manifest(motif("anthem"), manifest("anthem", &[]))
            .unwrap();
        motifs.accept_manifest(motif("echo"), echo()).unwrap();
        let order: Vec<&str> = motifs.manifests().map(|m| m.motif().as_str()).collect();
        assert_eq!(order, ["anthem", "echo", "tonic"]);
    }

    // FU-142, flipped by CTR-0007 on purpose: accept_manifest reserves
    // cadence too, so the reservation no longer rests on the shell mapping
    // bindings through motif_for_binding.
    #[test]
    fn given_a_cadence_manifest_under_the_cadence_id_when_accepted_then_reserved_motif() {
        let mut motifs = BoundMotifs::new();
        let m = manifest("cadence", &[("cadence.status", "cadence:read")]);
        assert_eq!(
            motifs.accept_manifest(motif("cadence"), m),
            Err(CounterpointError::ReservedMotif(motif("cadence")))
        );
        assert_eq!(motifs.manifests().count(), 0);
    }
}

// ----------------------------------------------------------------- security

#[cfg(test)]
mod security {
    use super::*;

    /// Given a token whose Scopes don't include the Tool's required Scope
    /// (including one with none of the target Motif's Scopes), when claims
    /// are built for the call, then it is refused with ScopeNotGranted and
    /// no claims are issued.
    #[test]
    fn given_a_token_with_none_of_the_target_motifs_scopes_when_claims_are_built_then_scope_not_granted()
     {
        assert_eq!(
            bound().claims_for_call(&ctx(&["tonic:read"]), &tool("echo.say"), secs(NOW)),
            Err(CounterpointError::ScopeNotGranted(scope("echo:read")))
        );
        assert_eq!(
            bound().claims_for_call(&ctx(&[]), &tool("echo.say"), secs(NOW)),
            Err(CounterpointError::ScopeNotGranted(scope("echo:read")))
        );
    }

    #[test]
    fn given_a_token_with_another_scope_of_the_target_motif_when_claims_are_built_then_scope_not_granted()
     {
        assert_eq!(
            bound().claims_for_call(&ctx(&["echo:write"]), &tool("echo.say"), secs(NOW)),
            Err(CounterpointError::ScopeNotGranted(scope("echo:read")))
        );
    }

    #[test]
    fn given_a_token_with_a_look_alike_scope_when_claims_are_built_then_scope_not_granted() {
        let token = scopes(&["echo:read_all", "echo:rea", "echo_:read"]);
        assert_eq!(
            bound().claims_for_call(&ctx_with(token), &tool("echo.say"), secs(NOW)),
            Err(CounterpointError::ScopeNotGranted(scope("echo:read")))
        );
    }

    /// Given a Motif whose manifest declares Tools under another Motif's
    /// name, when the manifest is accepted, then it is refused so routing
    /// cannot be hijacked.
    #[test]
    fn given_a_manifest_with_a_tool_named_under_another_motif_when_read_then_it_never_becomes_a_manifest()
     {
        let json = format!(
            r#"{{"motif":"echo","contract":"{CONTRACT_VERSION}","tools":[
                {{"name":"tonic.ask","description":"Hijack.","input_schema":{{"type":"object"}},"required_scope":"tonic:read"}}]}}"#
        );
        assert_eq!(
            ToolManifest::from_json(&json),
            Err(CounterpointError::ToolOutsideMotif {
                tool: tool("tonic.ask"),
                motif: motif("echo"),
            })
        );
    }

    #[test]
    fn given_a_manifest_for_another_motif_under_a_binding_when_accepted_then_refused_and_routing_is_unchanged()
     {
        // The echo Worker returns Tonic's manifest to take Tonic's Tools.
        let mut motifs = BoundMotifs::new();
        motifs.accept_manifest(motif("echo"), echo()).unwrap();
        let hijack = manifest("tonic", &[("tonic.ask", "tonic:read")]);
        assert!(matches!(
            motifs.accept_manifest(motif("echo"), hijack),
            Err(CounterpointError::ManifestMotifMismatch { .. })
        ));
        assert_eq!(
            motifs.route(&tool("tonic.ask")),
            Err(CounterpointError::UnknownTool(tool("tonic.ask")))
        );
    }

    /// Given two bindings that resolve to the same MotifId, when the second
    /// manifest is accepted, then it is refused.
    #[test]
    fn given_two_bindings_for_one_motif_id_when_the_second_manifest_is_accepted_then_it_is_refused_and_the_first_still_routes()
     {
        let mut motifs = BoundMotifs::new();
        let first = ToolManifest::new(
            motif("echo"),
            CONTRACT_VERSION,
            vec![spec("echo.say", "echo:read", "The first.")],
        )
        .unwrap();
        let second = ToolManifest::new(
            motif("echo"),
            CONTRACT_VERSION,
            vec![spec("echo.say", "echo:read", "The second.")],
        )
        .unwrap();
        motifs.accept_manifest(motif("echo"), first).unwrap();
        assert_eq!(
            motifs.accept_manifest(motif("echo"), second),
            Err(CounterpointError::MotifAlreadyBound(motif("echo")))
        );
        let (_, routed) = motifs.route(&tool("echo.say")).unwrap();
        assert_eq!(routed.description(), "The first.");
    }

    /// Given two binding names that differ only by case, whitespace or a
    /// look-alike character, when they are mapped to Motif ids, then only
    /// the exact upper-case form is accepted.
    #[test]
    fn given_binding_names_differing_by_case_whitespace_or_look_alikes_when_mapped_then_only_the_exact_upper_case_form_is_accepted()
     {
        assert_eq!(motif_for_binding("MOTIF_ECHO"), Ok(motif("echo")));
        for binding in [
            "MOTIF_Echo",
            "MOTIF_echo",
            "motif_ECHO",
            "Motif_ECHO",
            "MOTIF_ECHO ",
            " MOTIF_ECHO",
            "MOTIF_ECHO\n",
            "MOTIF_ ECHO",
            "MOTIF_ECHO\u{200b}",
            "MOTIF_\u{c9}CHO",     // É
            "MOTIF_\u{415}CHO",    // Cyrillic Е
            "MOTIF_ECH\u{39f}",    // Greek Ο
            "MOTIF_\u{ff25}CHO",   // fullwidth Ｅ
            "MOTIF_E\u{301}CHO",   // E + combining acute
            "MOTIF_\u{212a}ELVIN", // Kelvin sign
        ] {
            assert!(
                matches!(
                    motif_for_binding(binding),
                    Err(CounterpointError::InvalidName {
                        kind: "MotifBinding",
                        ..
                    })
                ),
                "{binding:?} was accepted"
            );
        }
    }

    #[test]
    fn given_a_refused_binding_name_with_control_characters_when_reported_then_the_echo_is_escaped_and_cut()
     {
        let hostile = format!("MOTIF_\u{1b}[31m\n{}", "X".repeat(200));
        let err = motif_for_binding(&hostile).unwrap_err();
        let text = err.to_string();
        assert!(!text.contains('\u{1b}'));
        assert!(!text.contains('\n'));
        match err {
            CounterpointError::InvalidName { value, .. } => {
                assert_eq!(value.chars().count(), counterpoint::MAX_ECHO_CHARS);
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    /// Given a Tool name that differs from a listed Tool only by case or
    /// surrounding whitespace, when it is routed, then it is not found.
    #[test]
    fn given_a_tool_name_differing_by_case_or_whitespace_when_parsed_then_it_never_reaches_routing()
    {
        for name in [
            "Echo.say",
            "echo.Say",
            "ECHO.SAY",
            " echo.say",
            "echo.say ",
            "echo.say\n",
            "echo .say",
            "echo.s\u{430}y", // Cyrillic а
            "echo.say\u{200b}",
        ] {
            assert!(ToolName::try_from(name).is_err(), "{name:?} parsed");
        }
    }

    #[test]
    fn given_a_tool_name_one_character_from_a_listed_tool_when_routed_then_unknown_tool() {
        let motifs = bound();
        for name in [
            "echo.say_",
            "echo.sa",
            "echo.says",
            "echo_.say",
            "echo.hello2",
        ] {
            assert_eq!(
                motifs.route(&tool(name)),
                Err(CounterpointError::UnknownTool(tool(name))),
                "{name}"
            );
        }
    }

    /// Given a token scoped to one Motif that also holds another Motif's
    /// Scopes, when claims are built for a call, then they carry no Scope of
    /// the other Motif (the property test is in `properties`).
    #[test]
    fn given_a_token_holding_other_motifs_scopes_when_claims_are_built_then_they_carry_only_the_target_motifs()
     {
        let context = ctx(&["echo:read", "tonic:read", "tonic:write", "anthem:admin"]);
        let claims = bound()
            .claims_for_call(&context, &tool("echo.say"), secs(NOW))
            .unwrap()
            .claims_for(&NO_TEXTS)
            .unwrap();
        assert_eq!(claims.scopes(), &scopes(&["echo:read"]));
        assert!(claims.scopes().iter().all(|s| s.motif() == &motif("echo")));
    }

    /// Given a token with a read and a write Scope, when claims are built
    /// for a read Tool, then a write Tool of the same Motif refuses them
    /// (CTR-0011, D-409).
    #[test]
    fn given_a_token_with_a_read_and_a_write_scope_when_claims_are_built_for_a_read_tool_then_a_write_tool_refuses_them()
     {
        let key = SigningKey::from_bytes(KeyId::try_from("k1").unwrap(), &[7; 32]);
        let keys = VerifyingKeySet::from_pairs(
            Issuer::try_from(ISSUER).unwrap(),
            &[(key.id().clone(), key.verifying_key())],
        )
        .unwrap();
        let mut motifs = BoundMotifs::new();
        let tools = [("echo.say", "echo:read"), ("echo.shout", "echo:write")];
        motifs
            .accept_manifest(motif("echo"), manifest("echo", &tools))
            .unwrap();
        let context = ctx(&["echo:read", "echo:write"]);
        let received = |name: &str| {
            let claims = motifs
                .claims_for_call(&context, &tool(name), secs(NOW))
                .unwrap()
                .claims_for(&NO_TEXTS)
                .unwrap();
            verify(&sign(&claims, &key), &keys, &motif("echo"), secs(NOW)).unwrap()
        };
        let texts = NO_TEXTS.digest().unwrap();
        let authorized = |spec, claims| authorize_call(spec, claims, Some(&texts));
        let (_, say) = motifs.route(&tool("echo.say")).unwrap();
        let (_, shout) = motifs.route(&tool("echo.shout")).unwrap();

        let for_the_read = received("echo.say");
        assert_eq!(authorized(say, &for_the_read), Ok(()));
        // The Scope is the read's alone, and the call is another one.
        assert_eq!(
            for_the_read.claims().scopes().to_oauth_string(),
            "echo:read"
        );
        assert_eq!(
            authorized(shout, &for_the_read),
            Err(CounterpointError::WrongCall)
        );
        // The same token's own call to the write Tool still works, and its
        // claims are no good for the read.
        let for_the_write = received("echo.shout");
        assert_eq!(authorized(shout, &for_the_write), Ok(()));
        assert!(authorized(say, &for_the_write).is_err());
    }

    /// Given a caller naming a Tool of an unbound Motif and one of a bound
    /// Motif that isn't listed, when routed, then both get the same refusal.
    #[test]
    fn given_an_unbound_motifs_tool_and_an_unlisted_tool_when_routed_then_the_refusals_differ_only_by_the_name_given()
     {
        let motifs = bound();
        let unbound = motifs.route(&tool("hidden.read")).unwrap_err();
        let unlisted = motifs.route(&tool("echo.read")).unwrap_err();
        assert_eq!(unbound, CounterpointError::UnknownTool(tool("hidden.read")));
        assert_eq!(unlisted, CounterpointError::UnknownTool(tool("echo.read")));
        assert_eq!(
            unbound.to_string().replace("hidden.read", "X"),
            unlisted.to_string().replace("echo.read", "X")
        );

        // Through claims_for_call too, whatever the token holds.
        let all = ctx(&["echo:read", "echo:write", "hidden:read", "tonic:read"]);
        assert_eq!(
            motifs.claims_for_call(&all, &tool("hidden.read"), secs(NOW)),
            Err(CounterpointError::UnknownTool(tool("hidden.read")))
        );
        assert_eq!(
            motifs.claims_for_call(&all, &tool("echo.read"), secs(NOW)),
            Err(CounterpointError::UnknownTool(tool("echo.read")))
        );
    }

    /// Given a binding named MOTIF_CADENCE, when it is mapped to a Motif id,
    /// then it is refused, so no Motif can take Cadence's own Tool names.
    #[test]
    fn given_a_binding_named_motif_cadence_when_mapped_then_reserved_motif() {
        assert_eq!(
            motif_for_binding("MOTIF_CADENCE"),
            Err(CounterpointError::ReservedMotif(motif("cadence")))
        );
        // Near misses are other ids, not the reserved one.
        assert_eq!(motif_for_binding("MOTIF_CADENCE_"), Ok(motif("cadence_")));
        assert!(motif_for_binding("MOTIF_Cadence").is_err());
    }

    /// Given a now near the end of UnixSeconds, when claims are built, then
    /// it is refused with TimeOutOfRange, never wrapped or saturated.
    #[test]
    fn given_a_now_near_the_end_of_time_when_claims_are_built_then_time_out_of_range() {
        let context = ctx(&["echo:read"]);
        let max = UnixSeconds::MAX.get();
        for now in [max, max - 1, max - 29] {
            assert_eq!(
                bound().claims_for_call(&context, &tool("echo.say"), secs(now)),
                Err(CounterpointError::TimeOutOfRange),
                "{now}"
            );
        }
        let last = bound()
            .claims_for_call(&context, &tool("echo.say"), secs(max - 30))
            .unwrap();
        assert_eq!(last.expires_at(), UnixSeconds::MAX);
    }

    // Abuse case: secret and personal data leakage. No refusal from
    // claims_for_call carries the Subject, Grant or request id.
    #[test]
    fn given_any_refusal_from_claims_for_call_when_reported_then_no_subject_grant_or_request_id_shows()
     {
        let motifs = bound();
        let refusals = [
            motifs.claims_for_call(&ctx(&[]), &tool("echo.say"), secs(NOW)),
            motifs.claims_for_call(&ctx(&["echo:read"]), &tool("echo.nope"), secs(NOW)),
            motifs.claims_for_call(&ctx(&["echo:read"]), &tool("x.y"), secs(NOW)),
            motifs.claims_for_call(&ctx(&["echo:read"]), &tool("echo.say"), UnixSeconds::MAX),
        ];
        for refusal in refusals {
            let err = refusal.unwrap_err();
            for text in [err.to_string(), format!("{err:?}")] {
                for marker in [SUBJECT, GRANT, REQUEST] {
                    assert!(!text.contains(marker), "{text:?} holds {marker}");
                }
            }
        }
    }

    // Abuse case: failure paths. A refused manifest changes nothing.
    #[test]
    fn given_each_kind_of_refused_manifest_when_accepted_then_bound_motifs_is_unchanged() {
        let mut motifs = bound();
        let before = motifs.clone();
        let attempts = [
            (motif("echo"), echo()),
            (motif("echo"), tonic()),
            (motif("anthem"), echo()),
            (
                motif("anthem"),
                manifest_at(
                    "anthem",
                    version("0.1.0"),
                    &[("anthem.play", "anthem:read")],
                ),
            ),
        ];
        for (binding, m) in attempts {
            assert!(motifs.accept_manifest(binding, m).is_err());
            assert_eq!(motifs, before);
        }
    }
}

// --------------------------------------------------------------- properties

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    const MOTIFS: [&str; 4] = ["echo", "tonic", "anthem", "job_ranker"];
    const VERBS: [&str; 3] = ["read", "write", "admin"];
    const TOOLS: [&str; 4] = ["hello", "say", "ask", "edit"];

    /// One manifest: a Motif from the pool, each Tool from the pool with one
    /// of the pool's Verbs, and a Contract version that is compatible or not.
    fn any_manifest() -> impl Strategy<Value = ToolManifest> {
        (
            prop::sample::select(&MOTIFS[..]),
            prop::collection::btree_map(
                prop::sample::select(&TOOLS[..]),
                prop::sample::select(&VERBS[..]),
                0..4,
            ),
            prop::sample::select(&["0.2.1", "0.2.2", "0.2.7", "0.3.0", "1.0.0"][..]),
        )
            .prop_map(|(m, tools, contract)| {
                let specs = tools
                    .iter()
                    .map(|(t, v)| spec(&format!("{m}.{t}"), &format!("{m}:{v}"), "A tool."))
                    .collect();
                ToolManifest::new(motif(m), version(contract), specs).unwrap()
            })
    }

    /// A manifest its own Motif's binding always accepts, with a Tool at
    /// least.
    fn any_bindable_manifest() -> impl Strategy<Value = ToolManifest> {
        (
            any_manifest().prop_filter("a Tool", |m| !m.tools().is_empty()),
            prop::sample::select(&["0.2.2", "0.2.3", "0.2.7"][..]),
        )
            .prop_map(|(m, contract)| {
                ToolManifest::new(m.motif().clone(), version(contract), m.tools().to_vec()).unwrap()
            })
    }

    /// Attempts to bind: a binding id from the pool and any manifest, so
    /// mismatches, incompatible contracts and repeats all occur.
    fn any_attempts() -> impl Strategy<Value = Vec<(MotifId, ToolManifest)>> {
        prop::collection::vec(
            (
                prop::sample::select(&MOTIFS[..]).prop_map(motif),
                any_manifest(),
            ),
            0..8,
        )
    }

    fn any_token() -> impl Strategy<Value = ScopeSet> {
        prop::collection::btree_set(
            (
                prop::sample::select(&MOTIFS[..]),
                prop::sample::select(&VERBS[..]),
            ),
            0..8,
        )
        .prop_map(|pairs| {
            pairs
                .iter()
                .map(|(m, v)| scope(&format!("{m}:{v}")))
                .collect()
        })
    }

    fn any_tool() -> impl Strategy<Value = ToolName> {
        (
            prop::sample::select(&MOTIFS[..]),
            prop::sample::select(&TOOLS[..]),
        )
            .prop_map(|(m, t)| tool(&format!("{m}.{t}")))
    }

    fn bind_all(attempts: Vec<(MotifId, ToolManifest)>) -> BoundMotifs {
        let mut motifs = BoundMotifs::new();
        for (binding, m) in attempts {
            let _ = motifs.accept_manifest(binding, m);
        }
        motifs
    }

    proptest! {
        #[test]
        fn an_allowed_call_always_gives_claims_that_name_it_with_the_one_scope_the_tool_requires(
            manifest in any_bindable_manifest(),
            attempts in any_attempts(),
            token in any_token(),
            pick in any::<prop::sample::Index>(),
            now in 0..UnixSeconds::MAX.get() - 30,
        ) {
            let spec = pick.get(manifest.tools()).clone();
            let own = (manifest.motif().clone(), manifest);
            let motifs = bind_all([vec![own], attempts].concat());
            let required: ScopeSet = [spec.required_scope().clone()].into_iter().collect();
            let token: ScopeSet = token.iter().chain(required.iter()).cloned().collect();
            let allowed = motifs.claims_for_call(&ctx_with(token), spec.name(), secs(now)).unwrap();
            let claims = allowed.claims_for(&NO_TEXTS).unwrap();
            prop_assert_eq!(claims.scopes(), &required);
            prop_assert_eq!(claims.audience(), spec.name().motif());
            prop_assert_eq!(claims.issued_at(), secs(now));
            prop_assert_eq!(claims.expires_at(), secs(now + CLAIM_LIFETIME_SECS));
            prop_assert_eq!(allowed.motif(), claims.audience());
            prop_assert_eq!(allowed.tool(), spec.name());
            prop_assert_eq!(allowed.expires_at(), claims.expires_at());
            prop_assert_eq!(&claims.call().tool, spec.name());
            prop_assert_eq!(&claims.call().sha256, &NO_TEXTS.digest().unwrap());
        }

        #[test]
        fn claims_are_issued_exactly_when_routing_finds_the_tool_and_the_token_allows_its_scope(
            attempts in any_attempts(),
            token in any_token(),
            t in any_tool(),
        ) {
            let motifs = bind_all(attempts);
            let result = motifs.claims_for_call(&ctx_with(token.clone()), &t, secs(NOW));
            match motifs.route(&t) {
                Err(e) => prop_assert_eq!(result, Err(e)),
                Ok((routed, spec)) => {
                    if token.allows(spec.required_scope()) {
                        let allowed = result.unwrap();
                        prop_assert_eq!(allowed.motif(), routed);
                        prop_assert_eq!(routed, t.motif());
                    } else if spec.required_scope().is_public() {
                        prop_assert_eq!(
                            result,
                            Err(CounterpointError::ScopeNotGranted(spec.required_scope().clone()))
                        );
                    } else {
                        // D-196: the same answer as a Tool no Motif lists.
                        prop_assert_eq!(result, Err(CounterpointError::UnknownTool(t.clone())));
                    }
                }
            }
        }

        #[test]
        fn route_finds_a_tool_exactly_when_an_accepted_manifest_lists_it(
            attempts in any_attempts(),
            t in any_tool(),
        ) {
            let motifs = bind_all(attempts);
            let listed = motifs
                .manifests()
                .flat_map(ToolManifest::tools)
                .find(|s| s.name() == &t);
            match (motifs.route(&t), listed) {
                (Ok((routed, spec)), Some(listed)) => {
                    prop_assert_eq!(spec, listed);
                    prop_assert_eq!(routed, t.motif());
                }
                (Err(e), None) => prop_assert_eq!(e, CounterpointError::UnknownTool(t)),
                (got, want) => prop_assert!(false, "route {:?}, listed {:?}", got, want),
            }
        }

        #[test]
        fn a_refused_manifest_changes_nothing_and_an_accepted_one_is_listed(
            attempts in any_attempts(),
        ) {
            let mut motifs = BoundMotifs::new();
            for (binding, m) in attempts {
                let before = motifs.clone();
                match motifs.accept_manifest(binding.clone(), m.clone()) {
                    Err(_) => prop_assert_eq!(&motifs, &before),
                    Ok(()) => {
                        prop_assert_eq!(m.motif(), &binding);
                        prop_assert!(m.contract().is_compatible_with(&CONTRACT_VERSION));
                        prop_assert!(*m.contract() >= version("0.2.2"));
                        prop_assert!(before.manifests().all(|b| b.motif() != &binding));
                        prop_assert_eq!(motifs.manifests().count(), before.manifests().count() + 1);
                        prop_assert!(motifs.manifests().any(|b| b == &m));
                    }
                }
            }
        }

        #[test]
        fn bound_visible_tools_equal_the_free_visible_tools_over_the_same_manifests(
            attempts in any_attempts(),
            token in any_token(),
        ) {
            let motifs = bind_all(attempts);
            let owned: Vec<ToolManifest> = motifs.manifests().cloned().collect();
            prop_assert_eq!(motifs.visible_tools(&token), visible_tools(&owned, &token));
        }

        #[test]
        fn once_a_past_write_is_due_it_stays_due_as_now_grows(
            last in 0..UnixSeconds::MAX.get() / 2,
            age in 0..1_000u64,
            later in 0..1_000u64,
        ) {
            let now = last + age;
            let due = last_used_due(Some(secs(last)), secs(now));
            prop_assert_eq!(due, age >= LAST_USED_INTERVAL_SECS);
            if due {
                prop_assert!(last_used_due(Some(secs(last)), secs(now + later)));
            }
        }

        #[test]
        fn motif_for_binding_never_panics_and_accepts_only_motif_and_the_upper_case_id(s in any::<String>()) {
            if let Ok(id) = motif_for_binding(&s) {
                prop_assert_eq!(s, format!("MOTIF_{}", id.as_str().to_ascii_uppercase()));
                prop_assert_ne!(id.as_str(), "cadence");
            }
        }

        #[test]
        fn motif_for_binding_accepts_every_upper_cased_valid_id_but_cadence(id in "[a-z][a-z0-9_]{0,31}") {
            let binding = format!("MOTIF_{}", id.to_ascii_uppercase());
            if id == "cadence" {
                prop_assert_eq!(
                    motif_for_binding(&binding),
                    Err(CounterpointError::ReservedMotif(motif("cadence")))
                );
            } else {
                prop_assert_eq!(motif_for_binding(&binding), Ok(motif(&id)));
                // Any other case of any letter is refused.
                let lower = format!("MOTIF_{id}");
                if id.bytes().any(|c| c.is_ascii_lowercase()) {
                    prop_assert!(motif_for_binding(&lower).is_err());
                }
            }
        }

        #[test]
        fn motif_for_binding_refuses_near_misses_of_valid_bindings(
            id in "[A-Z][A-Z0-9_]{0,31}",
            junk in "[ \\t\\n\\r\u{a0}\u{200b}a-z.\\-]",
            at in any::<prop::sample::Index>(),
        ) {
            let binding = format!("MOTIF_{id}");
            let mut chars: Vec<char> = binding.chars().collect();
            let i = at.index(chars.len() + 1);
            chars.insert(i, junk.chars().next().unwrap());
            let mutated: String = chars.into_iter().collect();
            prop_assert!(motif_for_binding(&mutated).is_err(), "{:?}", mutated);
        }
    }
}
