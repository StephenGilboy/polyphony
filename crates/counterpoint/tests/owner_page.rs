//! Owner page calls (CAD-0014, D-429): the closed list, the two ways to make
//! a call from it, whether one could be made now, and what a Motif's fixed
//! list opens. Behaviour in `acceptance`, attacker scenarios in `security`.

#[cfg(test)]
mod helpers {
    use counterpoint::{
        BoundMotifs, CONTRACT_VERSION, CallContext, CallGate, CallTexts, ConfirmedCall,
        CounterpointError, GrantId, HealthEvent, HealthPolicy, HealthPolicyFields, IsolateBreakers,
        Issuer, LockdownGate, ManifestDigest, MotifId, OwnerAction, OwnerPageCall, OwnerSubject,
        OwnerVia, ProbeOutcome, Registry, RequestId, Scope, ScopeSet, Sha256Digest, Subject,
        SubjectId, ToolManifest, UnixSeconds,
    };

    // Synthetic SubjectIds, never anyone's.
    pub(crate) const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    pub(crate) const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";
    pub(crate) const NOW: u64 = 1_765_000_000;
    pub(crate) const KIND: &str = "lessons_review";
    pub(crate) const NO_TEXTS: CallTexts<'static> = CallTexts {
        arguments: "{}",
        capabilities: None,
        request_state: None,
        input_responses: None,
    };

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| Scope::try_from(*s).unwrap()).collect()
    }

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn verified(id: &str) -> Subject {
        Subject::Verified(SubjectId::try_from(id).unwrap())
    }

    pub(crate) fn owner() -> OwnerSubject {
        OwnerSubject::try_from(OWNER).unwrap()
    }

    fn issuer() -> Issuer {
        Issuer::try_from("https://example.test/mcp").unwrap()
    }

    fn request() -> RequestId {
        RequestId::try_from("req-1").unwrap()
    }

    pub(crate) fn asked(
        subject: &Subject,
        owner: Option<&OwnerSubject>,
        call: OwnerPageCall,
    ) -> Result<CallContext, CounterpointError> {
        CallContext::owner_page(issuer(), subject, owner, call, request())
    }

    pub(crate) fn carried(
        subject: &Subject,
        owner: Option<&OwnerSubject>,
        answer: &str,
    ) -> Result<ConfirmedCall, CounterpointError> {
        CallContext::carry_out(issuer(), subject, owner, answer, request())
    }

    /// A token's context with every Scope the Owner can be granted.
    pub(crate) fn token() -> CallContext {
        let id = SubjectId::try_from(OWNER).unwrap();
        let held = counterpoint::grantable_scopes(&verified(OWNER), Some(&owner()));
        let grant = GrantId::try_from("owner-page").unwrap();
        CallContext::verified(issuer(), id, grant, held, request()).unwrap()
    }

    pub(crate) fn digest() -> Sha256Digest {
        Sha256Digest::of(b"the list")
    }

    /// Fermata's answer to using a Confirmation.
    pub(crate) fn used() -> String {
        format!(r#"{{"ok":true,"kind":"{KIND}","digest":"{}"}}"#, digest())
    }

    pub(crate) fn fixed(counts: &str) -> String {
        format!(
            r#"{{"fixed":{{"digest":"{}","counts":{counts}}}}}"#,
            digest()
        )
    }

    pub(crate) fn motif() -> MotifId {
        MotifId::try_from("repertoire").unwrap()
    }

    /// Repertoire with these Tools and Scopes.
    pub(crate) fn manifest(tools: &[(String, String)]) -> ToolManifest {
        let tools: Vec<_> = tools
            .iter()
            .map(|(name, scope)| {
                serde_json::json!({"name": name, "description": "A tool.",
                    "input_schema": {"type": "object"}, "required_scope": scope})
            })
            .collect();
        let text = serde_json::json!({"motif": "repertoire",
            "contract": CONTRACT_VERSION.to_string(), "tools": tools});
        ToolManifest::from_json(&text.to_string()).unwrap()
    }

    /// Every Tool of the list under its own Scope, and one of the Owner's
    /// agents'.
    pub(crate) fn listed() -> Vec<(String, String)> {
        let mut tools: Vec<_> = OwnerPageCall::ALL
            .iter()
            .map(|c| {
                (
                    c.tool().unwrap().to_string(),
                    c.scope().unwrap().to_string(),
                )
            })
            .collect();
        tools.push(("repertoire.approve".into(), "repertoire:curate".into()));
        tools
    }

    pub(crate) fn policy() -> HealthPolicy {
        HealthPolicy::new(HealthPolicyFields {
            open_after_failures: 1,
            close_after_successes: 2,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 1,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: 60,
        })
        .unwrap()
    }

    /// What the call check meets: the bound Motifs and all its gate holds.
    pub(crate) struct World {
        pub(crate) motifs: BoundMotifs,
        pub(crate) registry: Registry,
        pub(crate) breakers: IsolateBreakers,
        pub(crate) lockdown: LockdownGate,
        pub(crate) read_at: Option<u64>,
    }

    impl World {
        /// Repertoire is up, with `tools` in its manifest.
        pub(crate) fn with(tools: &[(String, String)]) -> Self {
            let manifest = manifest(tools);
            let event = HealthEvent::Probe(ProbeOutcome::Accepted {
                digest: ManifestDigest::of(&manifest),
                latency_ms: 10,
            });
            let mut motifs = BoundMotifs::new();
            motifs.accept_manifest(motif(), manifest).unwrap();
            let mut world = Self {
                motifs,
                registry: Registry::new(),
                breakers: IsolateBreakers::default(),
                lockdown: LockdownGate::Open,
                read_at: Some(NOW),
            };
            world.event(&event);
            world
        }

        pub(crate) fn event(&mut self, event: &HealthEvent) {
            let next = self.registry.apply(&motif(), event, secs(NOW), &policy());
            self.registry = next.unwrap().0;
        }

        pub(crate) fn disable(&mut self) {
            self.event(&HealthEvent::Owner {
                action: OwnerAction::Disable,
                via: OwnerVia::Tool,
            });
        }

        pub(crate) fn gate(&self) -> CallGate<'_> {
            CallGate {
                lockdown: self.lockdown,
                snapshot: self.read_at.map(|at| (&self.registry, secs(at))),
                breakers: &self.breakers,
            }
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::helpers::*;
    use counterpoint::{
        CallFailure, ConfirmationKind, ConfirmationWanted, CouldCall, HealthEvent, LockdownGate,
        OwnerPageCall, OwnerPageDoes, ProbeOutcome, Reason, confirmation_wanted,
    };

    // The plan's table, word for word.
    #[test]
    fn given_the_closed_list_then_each_call_names_its_tool_its_scope_and_what_it_does() {
        use OwnerPageDoes::{CarriesOut, Opens, Read, Write};
        let list = ConfirmationKind::LessonsReview;
        let table = [
            ("lessons_pile", "review_pile", "review", Read),
            ("lessons_open", "review_open", "review", Read),
            ("lessons_choose", "review_choose", "review", Write),
            ("lessons_choices", "review_choices", "review", Read),
            ("lessons_fix", "review_fix", "review", Opens(list)),
            (
                "lessons_carry_out",
                "review_carry_out",
                "confirmed",
                CarriesOut(list),
            ),
            ("lessons_result", "review_result", "review", Read),
            ("lessons_continue", "review_continue", "review", Write),
        ];
        assert_eq!(OwnerPageCall::ALL.len(), table.len());
        for (call, (name, tool, scope, does)) in OwnerPageCall::ALL.into_iter().zip(table) {
            assert_eq!(OwnerPageCall::try_from(name), Ok(call));
            assert_eq!(call.name(), name);
            assert_eq!(call.tool().unwrap().as_str(), format!("repertoire.{tool}"));
            assert_eq!(
                call.scope().unwrap().as_str(),
                format!("repertoire:{scope}")
            );
            assert_eq!((call.does(), call.writes()), (does, does != Read), "{name}");
            let facts = call.facts().unwrap();
            assert_eq!(facts.motif, motif());
            assert_eq!(Ok(facts.tool), call.tool());
            assert_eq!(facts.writes, call.writes());
            assert_eq!(facts.opens, (does == Opens(list)).then_some(list));
            assert_eq!(
                facts.carries_out,
                (does == CarriesOut(list)).then_some(list)
            );
            assert_eq!(serde_json::to_value(facts.call).unwrap(), name);
        }
        let carries = OwnerPageCall::carrying_out(list);
        assert_eq!(carries, OwnerPageCall::LessonsCarryOut);
    }

    // "then Cadence calls that one Tool with claims for the Owner that carry
    // only the Scope it needs"; "then its claims say so".
    #[test]
    fn given_the_owner_when_a_listed_call_is_made_then_its_claims_are_the_owners_with_one_scope() {
        let world = World::with(&listed());
        for call in OwnerPageCall::ALL {
            if call == OwnerPageCall::LessonsCarryOut {
                continue;
            }
            let ctx = asked(&verified(OWNER), Some(&owner()), call).unwrap();
            let tool = call.tool().unwrap();
            let allowed = world
                .motifs
                .check_call(&world.gate(), &ctx, &tool, secs(NOW), &policy())
                .unwrap();
            let claims = allowed.claims_for(&NO_TEXTS).unwrap();
            assert_eq!(claims.call().tool, tool);
            assert_eq!(claims.subject(), &verified(OWNER));
            assert_eq!(claims.grant().as_str(), "owner-page");
            assert_eq!(claims.scopes(), &scopes(&["repertoire:review"]));
        }
    }

    // "then Cadence uses it once and calls the Tool its kind names, with its
    // digest"
    #[test]
    fn given_a_used_confirmation_then_its_kind_names_the_tool_and_its_digest_is_the_one_argument() {
        let world = World::with(&listed());
        let confirmed = carried(&verified(OWNER), Some(&owner()), &used()).unwrap();
        assert_eq!(confirmed.call, OwnerPageCall::LessonsCarryOut);
        assert_eq!(
            confirmed.arguments,
            format!(r#"{{"digest":"{}"}}"#, digest())
        );
        let ctx = &confirmed.context;
        assert_eq!(ctx.token_scopes(), &scopes(&["repertoire:confirmed"]));
        assert_eq!(ctx.grant().as_str(), "owner-page");
        let tool = confirmed.call.tool().unwrap();
        let allowed = world
            .motifs
            .check_call(&world.gate(), ctx, &tool, secs(NOW), &policy());
        assert_eq!(
            allowed.unwrap().tool().as_str(),
            "repertoire.review_carry_out"
        );
    }

    // "Given a Motif that is Offline, Disabled or slow, then the answer says
    // which"
    #[test]
    fn given_each_state_of_the_motif_then_could_call_says_which() {
        let call = OwnerPageCall::LessonsCarryOut;
        let could = |w: &World| w.motifs.could_call(&w.gate(), call, secs(NOW), &policy());
        let up = || World::with(&listed());
        assert_eq!(could(&up()), CouldCall::Yes);

        let mut world = up();
        world.disable();
        assert_eq!(could(&world), CouldCall::Disabled);

        let mut world = up();
        world.event(&HealthEvent::Probe(ProbeOutcome::Failed(
            Reason::ProbeTimeout,
        )));
        assert_eq!(could(&world), CouldCall::Offline);

        let mut world = up();
        let version = world.registry.version();
        let failed = Some(CallFailure::Transport);
        world.breakers = world
            .breakers
            .step(&motif(), failed, secs(NOW), version, &policy());
        assert_eq!(could(&world), CouldCall::Offline);

        for read_at in [None, Some(NOW - 61), Some(NOW + 1)] {
            let mut world = up();
            world.read_at = read_at;
            assert_eq!(could(&world), CouldCall::Unavailable, "{read_at:?}");
        }

        // Lockdown wins over everything else.
        let mut world = up();
        world.disable();
        world.lockdown = LockdownGate::LockedDown;
        assert_eq!(could(&world), CouldCall::LockedDown);
    }

    // "then Cadence opens it with Fermata from the Motif's own digest and
    // counts"; "then the page is told so with the Motif's reasons"
    #[test]
    fn given_the_motifs_answer_then_it_is_fixed_with_its_digest_and_counts_or_not_fixed() {
        let counts = r#"{"publish":7,"for_everyone":6,"turn_down":2}"#;
        let wanted = confirmation_wanted(KIND, &fixed(counts)).unwrap();
        assert_eq!(
            serde_json::to_value(&wanted).unwrap(),
            serde_json::json!({"outcome": "fixed", "digest": digest(),
                "counts": {"publish": 7, "for_everyone": 6, "turn_down": 2}})
        );
        for text in [r#"{"not_fixed":{}}"#, r#"{"not_fixed":{"why":"changed"}}"#] {
            let wanted = confirmation_wanted(KIND, text);
            assert_eq!(wanted, Ok(ConfirmationWanted::NotFixed), "{text}");
        }
    }
}

#[cfg(test)]
mod security {
    use super::helpers::*;
    use counterpoint::{
        CallFailure, CallTexts, CouldCall, CounterpointError, HealthEvent, LockdownGate,
        OwnerPageCall, PageKind, ProbeOutcome, Reason, SCOPE_POLICY, Scope, Subject,
        confirmation_wanted,
    };
    use proptest::prelude::*;

    fn refused<T>(scope: &str) -> Result<T, CounterpointError> {
        Err(CounterpointError::ScopesNotGrantable(
            Scope::try_from(scope).unwrap(),
        ))
    }

    // "given such a Subject, Counterpoint's two ways to make an Owner page
    // call refuse to make one"
    #[test]
    fn given_anyone_but_the_configured_owner_then_neither_way_makes_an_owner_page_call() {
        let owner = owner();
        let nobodies = [
            (verified(VISITOR), Some(&owner)),
            (Subject::chat(), Some(&owner)),
            (verified(OWNER), None),
            (verified(VISITOR), None),
            (Subject::chat(), None),
        ];
        for (who, configured) in &nobodies {
            for call in OwnerPageCall::ALL {
                let scope = call.scope().unwrap();
                let made = asked(who, *configured, call).map(|_| ());
                assert_eq!(made, refused(scope.as_str()), "{who:?} {call:?}");
            }
            // The answer isn't even read.
            for answer in [used().as_str(), "{}"] {
                let made = carried(who, *configured, answer).map(|_| ());
                assert_eq!(made, refused("repertoire:confirmed"), "{who:?}");
            }
        }
    }

    // "only claims made for a used Confirmation reach it"
    #[test]
    fn given_the_owner_when_carrying_out_is_asked_for_without_a_confirmation_then_refused() {
        let made = asked(
            &verified(OWNER),
            Some(&owner()),
            OwnerPageCall::LessonsCarryOut,
        );
        assert_eq!(made.map(|_| ()), refused("repertoire:confirmed"));

        let world = World::with(&listed());
        let tool = OwnerPageCall::LessonsCarryOut.tool().unwrap();
        let review = asked(
            &verified(OWNER),
            Some(&owner()),
            OwnerPageCall::LessonsContinue,
        );
        // Neither another page call nor a token on a Grant of the same name.
        for ctx in [review.unwrap(), token()] {
            let answer = world
                .motifs
                .check_call(&world.gate(), &ctx, &tool, secs(NOW), &policy());
            assert_eq!(answer, Err(CounterpointError::UnknownTool(tool.clone())));
        }
    }

    // The two kinds of page stay apart, and the list needs no other Scope.
    #[test]
    fn given_the_list_then_it_uses_every_scope_of_the_owners_pages_and_no_other() {
        let mut used: Vec<_> = OwnerPageCall::ALL
            .iter()
            .map(|c| c.scope().unwrap())
            .collect();
        used.sort();
        used.dedup();
        let mut table: Vec<_> = SCOPE_POLICY
            .iter()
            .map(|(s, _, _)| Scope::try_from(*s).unwrap())
            .filter(|s| s.page_kind() == Some(PageKind::Owner))
            .collect();
        table.sort();
        assert_eq!(used, table);
    }

    // "Given a Tool that is not on the list, then it is refused"
    #[test]
    fn given_a_name_that_is_not_on_the_list_then_refused() {
        for name in [
            "",
            "lessons",
            "Lessons_pile",
            "lessons_pile ",
            "repertoire.review_pile",
            "repertoire.approve",
            "LessonsPile",
        ] {
            let got = OwnerPageCall::try_from(name);
            assert!(
                matches!(
                    got,
                    Err(CounterpointError::InvalidName {
                        kind: "OwnerPageCall",
                        ..
                    })
                ),
                "{name}"
            );
        }
    }

    // "Given a refusal, a fault or no answer from Fermata, then ... Cadence
    // calls a Motif only with a digest it received"
    #[test]
    fn given_any_other_answer_than_a_used_confirmations_then_nothing_is_carried_out() {
        let d = digest().to_string();
        let answers = [
            String::new(),
            "null".into(),
            r#"{"ok":false}"#.into(),
            format!(r#"{{"ok":false,"kind":"{KIND}","digest":"{d}"}}"#),
            format!(r#"{{"ok":1,"kind":"{KIND}","digest":"{d}"}}"#),
            format!(r#"{{"kind":"{KIND}","digest":"{d}"}}"#),
            format!(r#"{{"ok":true,"kind":"{KIND}"}}"#),
            format!(r#"{{"ok":true,"digest":"{d}"}}"#),
            format!(r#"{{"ok":true,"kind":"{KIND}","digest":null}}"#),
            format!(
                r#"{{"ok":true,"kind":"{KIND}","digest":"{}"}}"#,
                d.to_uppercase()
            ),
            format!(r#"{{"ok":true,"kind":"{KIND}","digest":"{}"}}"#, &d[1..]),
            format!(r#"{{"ok":true,"kind":"lessons","digest":"{d}"}}"#),
            format!(r#"{{"ok":true,"kind":"{KIND}","digest":"{d}","more":1}}"#),
            format!(r#"{{"ok":true,"kind":"{KIND}","digest":"x","digest":"{d}"}}"#),
            format!(r#"[true,"{KIND}","{d}"]"#),
            format!("{} {{}}", used()),
            format!("{}{}", used(), " ".repeat(256)),
        ];
        for answer in answers {
            let made = carried(&verified(OWNER), Some(&owner()), &answer);
            assert!(made.is_err(), "{answer}");
        }
    }

    // Counts that Fermata would refuse fail here, before it is asked, and so
    // does anything that is neither of the two shapes.
    #[test]
    fn given_a_list_fermata_would_refuse_or_another_shape_then_no_confirmation_is_wanted() {
        let good = r#"{"publish":1,"for_everyone":0,"turn_down":0}"#;
        assert!(confirmation_wanted(KIND, &fixed(good)).is_ok());
        assert!(confirmation_wanted("lessons", &fixed(good)).is_err());
        let bad_counts = [
            r#"{"publish":1000,"for_everyone":0,"turn_down":0}"#,
            r#"{"publish":1,"for_everyone":0,"turn_down":1000}"#,
            r#"{"publish":1,"for_everyone":2,"turn_down":0}"#,
            r#"{"publish":0,"for_everyone":0,"turn_down":0}"#,
            r#"{"publish":1,"for_everyone":0}"#,
            r#"{"publish":1,"for_everyone":0,"turn_down":0,"more":1}"#,
            r#"{"publish":9,"publish":1,"for_everyone":0,"turn_down":0}"#,
            r#"{"publish":-1,"for_everyone":0,"turn_down":0}"#,
            r#"{"publish":1.5,"for_everyone":0,"turn_down":0}"#,
            r#"{"publish":"1","for_everyone":0,"turn_down":0}"#,
            "[1,0,0]",
            "null",
        ];
        for counts in bad_counts {
            assert!(
                confirmation_wanted(KIND, &fixed(counts)).is_err(),
                "{counts}"
            );
        }
        let d = digest();
        let shapes = [
            String::new(),
            "{}".into(),
            "null".into(),
            r#"["not_fixed"]"#.into(),
            r#""not_fixed""#.into(),
            r#"{"not_fixed":null}"#.into(),
            r#"{"not_fixed":true}"#.into(),
            r#"{"not_fixed":{"why":1,"why":2}}"#.into(),
            r#"{"Not_fixed":{}}"#.into(),
            format!(r#"{{"not_fixed":{{}},{}"#, &fixed(good)[1..]),
            format!(r#"{{"not_fixed":{{}},{}"#, r#""not_fixed":{}}"#),
            format!(r#"{{"fixed":{{"digest":"{d}"}}}}"#),
            format!(r#"{{"fixed":{{"digest":"{d}","counts":{good},"more":1}}}}"#),
            format!(r#"{{"fixed":{{"digest":"abc","counts":{good}}}}}"#),
            format!(r#"{{"fixed":["{d}",{good}]}}"#),
            format!(r#"{{"digest":"{d}","counts":{good}}}"#),
            format!("{} 1", fixed(good)),
        ];
        for text in shapes {
            assert!(confirmation_wanted(KIND, &text).is_err(), "{text}");
        }
    }

    // A manifest whose Tool or Scope differs from the list is refused, also
    // when it asks for a Scope everyone holds.
    #[test]
    fn given_a_manifest_that_differs_from_the_list_then_the_call_cant_be_made() {
        for call in OwnerPageCall::ALL {
            let name = call.tool().unwrap().to_string();
            let mut missing = listed();
            missing.retain(|(tool, _)| *tool != name);
            let mut worlds = vec![World::with(&missing)];
            for other in [
                "repertoire:read",
                "repertoire:curate",
                "repertoire:review",
                "repertoire:confirmed",
            ] {
                if other == call.scope().unwrap().as_str() {
                    continue;
                }
                let mut tools = missing.clone();
                tools.push((name.clone(), other.into()));
                worlds.push(World::with(&tools));
            }
            for w in worlds {
                let could = w.motifs.could_call(&w.gate(), call, secs(NOW), &policy());
                assert_eq!(could, CouldCall::Unavailable, "{name}");
                assert!(!allows(&w, call), "{name}");
            }
        }
    }

    /// Whether the call check allows `call`, made the way it must be, and its
    /// claims can be made.
    fn allows(w: &World, call: OwnerPageCall) -> bool {
        let (who, owner) = (verified(OWNER), owner());
        let ctx = match call {
            OwnerPageCall::LessonsCarryOut => {
                carried(&who, Some(&owner), &used()).map(|c| c.context)
            }
            _ => asked(&who, Some(&owner), call),
        };
        let texts: CallTexts<'_> = NO_TEXTS;
        w.motifs
            .check_call(
                &w.gate(),
                &ctx.unwrap(),
                &call.tool().unwrap(),
                secs(NOW),
                &policy(),
            )
            .and_then(|allowed| allowed.claims_for(&texts))
            .is_ok()
    }

    proptest! {
        // could_call never says yes to a call the check would refuse after a
        // code is spent, nor no to one it would allow.
        #[test]
        fn could_call_says_yes_exactly_when_the_call_check_allows(
            at in 0..OwnerPageCall::ALL.len(),
            dropped in proptest::option::of(0..OwnerPageCall::ALL.len()),
            (locked, disabled, offline, broken) in any::<(bool, bool, bool, bool)>(),
            read_at in proptest::option::of(NOW - 90..NOW + 3),
        ) {
            let call = OwnerPageCall::ALL[at];
            let mut tools = listed();
            if let Some(i) = dropped {
                tools.remove(i);
            }
            let mut w = World::with(&tools);
            if offline {
                w.event(&HealthEvent::Probe(ProbeOutcome::Failed(Reason::ProbeTimeout)));
            }
            if disabled {
                w.disable();
            }
            if broken {
                let version = w.registry.version();
                w.breakers = w.breakers.step(&motif(), Some(CallFailure::Transport), secs(NOW), version, &policy());
            }
            if locked {
                w.lockdown = LockdownGate::LockedDown;
            }
            w.read_at = read_at;
            let could = w.motifs.could_call(&w.gate(), call, secs(NOW), &policy());
            prop_assert_eq!(could == CouldCall::Yes, allows(&w, call));
        }

        #[test]
        fn no_text_makes_a_call_or_a_confirmation_but_the_exact_shapes(s in any::<String>()) {
            prop_assert!(carried(&verified(OWNER), Some(&owner()), &s).is_err());
            prop_assert!(confirmation_wanted(KIND, &s).is_err());
            prop_assert!(OwnerPageCall::try_from(s.as_str()).is_err());
        }
    }
}
