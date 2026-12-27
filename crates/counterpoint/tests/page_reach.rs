//! Security tests for the Reach `Page` (FUG-0019, D-463): a Scope that only a
//! page call of Cadence's carries, one alone, for the chat Subject on the
//! page Grant. No token, no Grant, no chat call and no claims for a verified
//! Subject, the Owner included, can hold one, and no list shows its Tools.

#[cfg(test)]
mod helpers {
    use counterpoint::{
        BoundMotifs, CONTRACT_VERSION, CallContext, CallDigest, ClaimsFields, CounterpointError,
        GrantId, Issuer, MotifId, NamedCall, OwnerSubject, Reach, RequestId, SCOPE_POLICY, Scope,
        ScopeClaims, ScopeSet, Subject, SubjectId, ToolManifest, ToolName, UnixSeconds,
    };

    // Synthetic SubjectIds, never anyone's.
    pub(crate) const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    pub(crate) const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";
    pub(crate) const PREVIEW: &str = "fugue:preview";
    pub(crate) const NOW: u64 = 1_765_000_000;

    pub(crate) fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| scope(s)).collect()
    }

    pub(crate) fn tool(s: &str) -> ToolName {
        ToolName::try_from(s).unwrap()
    }

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn owner() -> OwnerSubject {
        OwnerSubject::try_from(OWNER).unwrap()
    }

    /// The Owner, a Visitor and the chat Subject.
    pub(crate) fn everyone() -> [Subject; 3] {
        let id = |s| Subject::Verified(SubjectId::try_from(s).unwrap());
        [id(OWNER), id(VISITOR), Subject::chat()]
    }

    /// The table's Scopes of a page call, and all its others.
    pub(crate) fn pages_and_others() -> (Vec<&'static str>, Vec<&'static str>) {
        let names = |page: bool| {
            let rows = SCOPE_POLICY.iter();
            rows.filter(|(_, reach, _)| (*reach == Reach::Page) == page)
                .map(|(s, _, _)| *s)
                .collect()
        };
        (names(true), names(false))
    }

    pub(crate) fn not_grantable<T>(s: &str) -> Result<T, CounterpointError> {
        Err(CounterpointError::ScopesNotGrantable(scope(s)))
    }

    fn issuer() -> Issuer {
        Issuer::try_from("https://example.test/mcp").unwrap()
    }

    fn request() -> RequestId {
        RequestId::try_from("req-1").unwrap()
    }

    pub(crate) fn token(held: ScopeSet) -> Result<CallContext, CounterpointError> {
        let subject = SubjectId::try_from(OWNER).unwrap();
        let grant = GrantId::try_from("page").unwrap();
        CallContext::verified(issuer(), subject, grant, held, request())
    }

    pub(crate) fn chat(held: ScopeSet) -> Result<CallContext, CounterpointError> {
        let grant = GrantId::try_from("page").unwrap();
        CallContext::chat(issuer(), grant, held, request())
    }

    pub(crate) fn page(s: &str) -> Result<CallContext, CounterpointError> {
        CallContext::page_scope(issuer(), scope(s), request())
    }

    /// Claims for a call to the Motif of the first Scope of `held`.
    pub(crate) fn claims(
        subject: &Subject,
        grant: &str,
        held: ScopeSet,
    ) -> Result<ScopeClaims, CounterpointError> {
        let audience: MotifId = held.iter().next().unwrap().motif().clone();
        ScopeClaims::new(ClaimsFields {
            issuer: issuer(),
            call: NamedCall {
                sha256: CallDigest::try_from("0".repeat(64)).unwrap(),
                tool: tool(&format!("{audience}.shared_draft")),
            },
            audience,
            subject: subject.clone(),
            grant: GrantId::try_from(grant).unwrap(),
            scopes: held,
            issued_at: secs(NOW),
            expires_at: secs(NOW + 30),
            request: request(),
        })
    }

    /// Fugue with a Tool of each Reach. The page's names a view.
    pub(crate) fn fugue() -> ToolManifest {
        ToolManifest::from_json(
            &serde_json::json!({
                "motif": "fugue",
                "contract": CONTRACT_VERSION.to_string(),
                "tools": [
                    {"name": "fugue.read", "description": "A tool.",
                     "input_schema": {"type": "object"}, "required_scope": "fugue:read"},
                    {"name": "fugue.edit", "description": "A tool.",
                     "input_schema": {"type": "object"}, "required_scope": "fugue:write"},
                    {"name": "fugue.shared_draft", "description": "A tool.",
                     "input_schema": {"type": "object"}, "required_scope": PREVIEW,
                     "ui": {"view": "ui://fugue/draft"}},
                ],
                "views": [{"uri": "ui://fugue/draft", "sha256": "0".repeat(64)}],
            })
            .to_string(),
        )
        .unwrap()
    }

    pub(crate) fn bound() -> BoundMotifs {
        let mut motifs = BoundMotifs::new();
        let id = MotifId::try_from("fugue").unwrap();
        motifs.accept_manifest(id, fugue()).unwrap();
        motifs
    }
}

#[cfg(test)]
mod security {
    use super::helpers::*;
    use counterpoint::{
        CallTexts, CounterpointError, Effect, Reach, SCOPE_POLICY, ScopeSet, check_held_scopes,
        grant_scopes, grantable_scopes, resolve_view, scope_policy, split_scope_request,
        visible_tools,
    };
    use proptest::prelude::*;

    // "Given a token, the public chat, or claims for the Owner, then none of
    // them can carry fugue:preview": the policy.
    #[test]
    fn given_a_page_scope_then_it_is_in_no_set_that_is_offered_granted_or_held() {
        assert_eq!(
            scope_policy(&scope(PREVIEW)),
            Some((Reach::Page, Effect::Read))
        );
        let (pages, others) = pages_and_others();
        assert_eq!(pages, [PREVIEW]);
        assert_eq!(ScopeSet::page(), scopes(&pages));
        for page in pages {
            let s = scope(page);
            assert!(s.is_page() && !s.is_public() && !s.is_private(), "{page}");
            for set in [
                ScopeSet::public(),
                ScopeSet::chat_model(),
                ScopeSet::owner_agents(),
            ] {
                assert!(!set.allows(&s), "{page}");
            }
            for who in everyone() {
                for o in [None, Some(&owner())] {
                    assert!(!grantable_scopes(&who, o).allows(&s), "{page}");
                    let held = scopes(&["fugue:read", page]);
                    assert_eq!(check_held_scopes(&held, &who, o), not_grantable(page));
                }
            }
        }
        for other in others {
            assert!(!scope(other).is_page(), "{other}");
        }
    }

    // An app asks for it by name, with the Owner at the sign-in: the request
    // is read, and the Grant leaves the Scope out.
    #[test]
    fn given_the_owner_grants_a_request_for_a_page_scope_then_the_grant_lacks_it() {
        let asked = split_scope_request(Some("fugue:preview fugue:write offline_access")).unwrap();
        let [owner_subject, ..] = everyone();
        assert_eq!(
            grant_scopes(&asked.scopes, &owner_subject, Some(&owner())),
            scopes(&["fugue:write"])
        );
        // A default request doesn't bring it either.
        assert!(
            !split_scope_request(None)
                .unwrap()
                .scopes
                .allows(&scope(PREVIEW))
        );
    }

    // The contexts: a token's and the chat's refuse it, whatever is beside it.
    #[test]
    fn given_a_page_scope_beside_any_other_when_a_token_or_chat_context_is_built_then_refused() {
        let (_, others) = pages_and_others();
        assert_eq!(
            token(scopes(&[PREVIEW])).map(|_| ()),
            not_grantable(PREVIEW)
        );
        assert_eq!(chat(scopes(&[PREVIEW])).map(|_| ()), not_grantable(PREVIEW));
        for other in others {
            let held = scopes(&[PREVIEW, other]);
            assert_eq!(token(held.clone()).map(|_| ()), not_grantable(PREVIEW));
            assert!(chat(held).is_err(), "{other}");
            // Without it the token's context is what it was.
            assert_eq!(
                token(scopes(&[other])).unwrap().token_scopes(),
                &scopes(&[other])
            );
        }
    }

    // The one way in takes page Scopes only, and fixes all the rest.
    #[test]
    fn given_page_scope_when_built_then_the_chat_subject_the_page_grant_and_that_scope_alone() {
        let ctx = page(PREVIEW).unwrap();
        assert!(ctx.subject().is_chat());
        assert_eq!(ctx.grant().as_str(), "page");
        assert_eq!(ctx.token_scopes(), &scopes(&[PREVIEW]));
        let (_, others) = pages_and_others();
        for other in others
            .into_iter()
            .chain(["fugue:previews", "tonic:preview"])
        {
            assert_eq!(page(other).map(|_| ()), not_grantable(other), "{other}");
        }
    }

    // The claims: of every Subject, Grant and Scope beside it, one passes.
    #[test]
    fn given_claims_with_a_page_scope_then_only_the_chat_subject_on_the_page_grant_with_it_alone() {
        let beside: [&[&str]; 4] = [
            &[PREVIEW],
            &[PREVIEW, "fugue:read"],
            &[PREVIEW, "fugue:read_private"],
            &[PREVIEW, "fugue:write"],
        ];
        for who in everyone() {
            for grant in ["page", "chat", "grant-1", "Page", "page-"] {
                for held in beside {
                    let made = claims(&who, grant, scopes(held));
                    if who.is_chat() && grant == "page" && held.len() == 1 {
                        let json = serde_json::to_string(&made.unwrap()).unwrap();
                        assert!(json.contains(PREVIEW));
                    } else {
                        assert_eq!(made, not_grantable(PREVIEW), "{who:?} {grant} {held:?}");
                    }
                }
            }
        }
        // The page read's own claims, with a Public Scope, still pass.
        let [_, _, chat] = everyone();
        assert!(claims(&chat, "page", scopes(&["fugue:read"])).is_ok());
    }

    // The page Grant opens the claims for a page Scope only: any other Scope
    // that isn't Public stays refused there, alone too (D-198).
    #[test]
    fn given_the_chat_subject_on_the_page_grant_then_no_other_scope_that_is_not_public_passes() {
        let [_, _, chat] = everyone();
        let (_, others) = pages_and_others();
        for other in others.into_iter().chain(["fugue:previews", "tonic:admin"]) {
            let made = claims(&chat, "page", scopes(&[other]));
            if scope(other).is_public() {
                assert!(made.is_ok(), "{other}");
            } else {
                assert_eq!(made, not_grantable(other), "{other}");
            }
        }
    }

    // "Given any app, the Owner's agents and the chat included, then the Tool
    // that opens a link is not listed for it, and calling it is refused as an
    // unknown Tool is"
    #[test]
    fn given_a_tool_of_a_page_scope_then_no_scope_set_lists_it_or_its_view() {
        let (pages, others) = pages_and_others();
        let everything: ScopeSet = pages.iter().chain(&others).map(|s| scope(s)).collect();
        for held in [everything, scopes(&[PREVIEW])] {
            let bound = bound();
            let manifests = [fugue()];
            let listed = [bound.visible_tools(&held), visible_tools(&manifests, &held)].concat();
            assert!(
                listed
                    .iter()
                    .all(|t| t.name() != &tool("fugue.shared_draft"))
            );
            assert_eq!(
                resolve_view(&manifests, &held, "ui://fugue/draft"),
                Err(CounterpointError::UnknownView)
            );
        }
    }

    #[test]
    fn given_a_token_or_the_chat_when_the_pages_tool_is_called_then_answered_as_an_unknown_tool() {
        let owners = grantable_scopes(&everyone()[0], Some(&owner()));
        for ctx in [token(owners), chat(ScopeSet::public())] {
            let ctx = ctx.unwrap();
            for name in ["fugue.shared_draft", "fugue.nothing_here"] {
                assert_eq!(
                    bound().claims_for_call(&ctx, &tool(name), secs(NOW)),
                    Err(CounterpointError::UnknownTool(tool(name)))
                );
            }
        }
    }

    // The page's call: its Tool and no other. Lockdown and availability are in
    // `health_parity.rs`.
    #[test]
    fn given_a_page_scope_context_then_it_calls_its_tool_and_no_other() {
        let ctx = page(PREVIEW).unwrap();
        let call = |name| bound().claims_for_call(&ctx, &tool(name), secs(NOW));
        let texts = CallTexts {
            arguments: "{}",
            capabilities: None,
            request_state: None,
            input_responses: None,
        };
        let claims = call("fugue.shared_draft")
            .unwrap()
            .claims_for(&texts)
            .unwrap();
        assert!(claims.subject().is_chat());
        assert_eq!(claims.grant().as_str(), "page");
        assert_eq!(claims.scopes(), &scopes(&[PREVIEW]));
        assert_eq!(
            call("fugue.read"),
            Err(CounterpointError::ScopeNotGranted(scope("fugue:read")))
        );
        assert_eq!(
            call("fugue.edit"),
            Err(CounterpointError::UnknownTool(tool("fugue.edit")))
        );
    }

    proptest! {
        // Any part of the table, asked for by anyone or held by a token.
        #[test]
        fn no_grant_and_no_token_context_ever_holds_a_page_scope(
            rows in proptest::sample::subsequence(SCOPE_POLICY, 0..=SCOPE_POLICY.len()),
            who in 0..3_usize,
            configured in any::<bool>(),
        ) {
            let asked: ScopeSet = rows.iter().map(|(s, _, _)| scope(s)).collect();
            let has_page = asked.iter().any(|s| s.is_page());
            let o = owner();
            let granted = grant_scopes(&asked, &everyone()[who], configured.then_some(&o));
            prop_assert!(granted.iter().all(|s| !s.is_page()));
            prop_assert!(token(granted).is_ok());
            prop_assert_eq!(token(asked.clone()).is_ok(), !has_page);
            prop_assert!(!(has_page && chat(asked).is_ok()));
        }
    }
}
