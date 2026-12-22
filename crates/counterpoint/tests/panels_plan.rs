//! CTR-0009 PR 2: planning a Page for a Viewer, and a Copy's key.
//! Acceptance 2, 3, 4, 10 and "copy_key is derived from the Panel kind,
//! its checked arguments and the Viewer tier, and nothing else"; security 2
//! and 6 (the property forms of security 1 and 2 are in
//! `panels_plan_properties.rs`).

#[cfg(test)]
pub(crate) mod support {
    use counterpoint::{
        CONTRACT_VERSION, HealthEvent, HealthPolicy, HealthPolicyFields, ManifestDigest, MotifId,
        MotifState, OwnerAction, OwnerVia, PageBlock, PageBlocks, PagePlace, ProbeOutcome, Reason,
        Registry, Scope, ScopeSet, ToolManifest, UnixSeconds,
    };
    use serde_json::{Value, json};

    pub(crate) const NOW: u64 = 1_800_000_000;

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| Scope::try_from(*s).unwrap()).collect()
    }

    fn policy() -> HealthPolicy {
        HealthPolicy::new(HealthPolicyFields {
            open_after_failures: 1,
            close_after_successes: 1,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 3,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: 60,
        })
        .unwrap()
    }

    fn accepted(id: &MotifId) -> HealthEvent {
        let manifest = ToolManifest::from_json(&format!(
            r#"{{"motif":"{id}","contract":"{CONTRACT_VERSION}","tools":[]}}"#
        ))
        .unwrap();
        HealthEvent::Probe(ProbeOutcome::Accepted {
            digest: ManifestDigest::of(&manifest),
            latency_ms: 3,
        })
    }

    /// A registry holding each Motif in the given state (Online, Offline as
    /// first seen, or Disabled by the Owner).
    pub(crate) fn registry(motifs: &[(&str, MotifState)]) -> Registry {
        let p = policy();
        let now = UnixSeconds::try_from(NOW).unwrap();
        let mut r = Registry::new();
        for (m, state) in motifs {
            let id = motif(m);
            let event = match state {
                MotifState::Disabled => HealthEvent::Owner {
                    action: OwnerAction::Disable,
                    via: OwnerVia::Tool,
                },
                MotifState::Offline => {
                    HealthEvent::Probe(ProbeOutcome::Failed(Reason::ProbeTimeout))
                }
                _ => accepted(&id),
            };
            r = r.apply(&id, &event, now, &p).unwrap().0;
            if *state == MotifState::Online {
                // First sight is Offline; an accepted probe gives Degraded,
                // the next Online.
                r = r.apply(&id, &event, now, &p).unwrap().0;
            }
            assert_eq!(r.motif(&id).unwrap().state(), *state, "{m}");
        }
        r
    }

    /// The Motifs of the shipped kinds, both live and Online.
    pub(crate) fn all_live() -> Vec<MotifId> {
        vec![motif("fugue"), motif("tonic")]
    }

    pub(crate) fn online() -> Registry {
        registry(&[("fugue", MotifState::Online), ("tonic", MotifState::Online)])
    }

    pub(crate) fn panel(kind: &str, args: Value) -> PageBlock {
        PageBlock::Panel {
            kind: kind.to_owned(),
            args,
        }
    }

    pub(crate) fn read(slug: &str) -> PageBlock {
        panel("fugue.read", json!({ "slug": slug }))
    }

    pub(crate) fn page(place: PagePlace, blocks: Vec<PageBlock>) -> PageBlocks {
        PageBlocks { place, blocks }
    }
}

#[cfg(test)]
mod panels_plan {
    use counterpoint::{
        COPY_KEY_PREFIX, CounterpointError, MAX_PAGE_BLOCKS, MotifState, PageBlock, PagePlace,
        PagePlan, PanelVocabulary, PlanItem, Registry, Viewer, ViewerTier, copy_key, copy_key_of,
        plan_page, plan_page_source,
    };
    use serde_json::{Value, json};

    use super::support::*;

    fn plan(blocks: Vec<PageBlock>, place: PagePlace) -> PagePlan {
        plan_page(
            &page(place, blocks),
            &Viewer::public(),
            &all_live(),
            &online(),
        )
        .unwrap()
    }

    fn kinds_of(p: &PagePlan) -> Vec<String> {
        match p {
            PagePlan::Page { items } => items
                .iter()
                .map(|i| match i {
                    PlanItem::Own { own } => format!("own {own}"),
                    PlanItem::Panel { section, kind, .. } => format!("{section} {kind}"),
                })
                .collect(),
            other => vec![format!("{other:?}")],
        }
    }

    // ---- acceptance 2: what plan_page keeps, and the reads it returns

    #[test]
    fn given_listed_visible_live_panels_then_each_is_kept_with_its_read() {
        let p = plan(
            vec![
                PageBlock::Own,
                panel("site.mcp_url", json!({})),
                panel("tonic.profile", json!({})),
                panel("fugue.latest", json!({})),
                read("hello-world"),
                panel("site.chat", json!({})),
            ],
            PagePlace::Home,
        );
        let wire = serde_json::to_value(&p).unwrap();
        assert_eq!(
            wire,
            json!({"type": "page", "items": [
                {"type": "own", "own": 0},
                {"type": "panel", "section": 1, "kind": "site.mcp_url", "args": {}, "read": null},
                {"type": "panel", "section": 2, "kind": "tonic.profile", "args": {}, "read": {"tool": "tonic.profile", "args": {}}},
                {"type": "panel", "section": 3, "kind": "fugue.latest", "args": {}, "read": {"tool": "fugue.latest", "args": {}}},
                {"type": "panel", "section": 4, "kind": "fugue.read", "args": {"slug": "hello-world"}, "read": {"tool": "fugue.read", "args": {"slug": "hello-world"}}},
                {"type": "panel", "section": 5, "kind": "site.chat", "args": {}, "read": null},
            ]})
        );
    }

    #[test]
    fn given_an_unknown_kind_or_bad_arguments_then_the_panel_is_skipped_not_refused() {
        let p = plan(
            vec![
                PageBlock::Own,
                panel("Tonic.profile", json!({})),
                panel("fugue.write", json!({})),
                panel("fugue.read", json!({})),
                panel("fugue.read", json!({"slug": "Hello"})),
                panel("fugue.latest", json!({"tool": "fugue.write"})),
                panel("tonic.profile", json!([])),
                panel("fugue.page", json!({"slot": "home"})),
                PageBlock::Own,
            ],
            PagePlace::Path,
        );
        assert_eq!(kinds_of(&p), ["own 0", "own 1"]);
    }

    #[test]
    fn given_a_panel_the_viewer_cant_see_then_it_is_dropped_and_no_read_is_returned() {
        let viewer = Viewer::public().narrowed(&scopes(&["tonic:read"]));
        let p = plan_page(
            &page(
                PagePlace::Home,
                vec![
                    panel("tonic.profile", json!({})),
                    read("a"),
                    panel("fugue.latest", json!({})),
                ],
            ),
            &viewer,
            &all_live(),
            &online(),
        )
        .unwrap();
        assert_eq!(kinds_of(&p), ["1 tonic.profile"]);
    }

    #[test]
    fn given_site_kinds_then_they_are_kept_for_any_viewer_with_nothing_live() {
        let nobody = Viewer::public().narrowed(&scopes(&[]));
        let p = plan_page(
            &page(
                PagePlace::Home,
                vec![
                    panel("site.mcp_url", json!({})),
                    panel("site.chat", json!({})),
                ],
            ),
            &nobody,
            &[],
            &Registry::new(),
        )
        .unwrap();
        assert_eq!(kinds_of(&p), ["1 site.mcp_url", "2 site.chat"]);
    }

    // ---- acceptance 3: numbering from what is left

    #[test]
    fn given_dropped_panels_between_kept_ones_then_sections_number_from_one_with_no_gap() {
        let p = plan(
            vec![
                panel("nope.kind", json!({})),
                PageBlock::Own,
                panel("tonic.profile", json!({})),
                panel("fugue.read", json!({"slug": 7})),
                PageBlock::Own,
                panel("unknown.thing", json!({})),
                read("b"),
                PageBlock::Own,
            ],
            PagePlace::Path,
        );
        assert_eq!(
            kinds_of(&p),
            ["own 0", "1 tonic.profile", "own 1", "2 fugue.read", "own 2"]
        );
    }

    #[test]
    fn given_own_blocks_then_their_ordinals_never_move_whatever_the_panels() {
        let with = plan(
            vec![read("a"), PageBlock::Own, read("b"), PageBlock::Own],
            PagePlace::Path,
        );
        let without = plan(vec![PageBlock::Own, PageBlock::Own], PagePlace::Path);
        let owns = |p: &PagePlan| match p {
            PagePlan::Page { items } => items
                .iter()
                .filter_map(|i| match i {
                    PlanItem::Own { own } => Some(*own),
                    PlanItem::Panel { .. } => None,
                })
                .collect::<Vec<_>>(),
            _ => vec![],
        };
        assert_eq!(owns(&with), [0, 1]);
        assert_eq!(owns(&with), owns(&without));
    }

    // ---- acceptance 4: NotFound and SpineOnly

    #[test]
    fn given_a_path_page_with_nothing_left_then_it_is_not_found() {
        assert_eq!(plan(vec![], PagePlace::Path), PagePlan::NotFound);
        assert_eq!(
            plan(vec![panel("nope.kind", json!({}))], PagePlace::Path),
            PagePlan::NotFound
        );
        let p = plan_page(
            &page(PagePlace::Path, vec![read("a")]),
            &Viewer::public(),
            &[],
            &online(),
        )
        .unwrap();
        assert_eq!(p, PagePlan::NotFound);
    }

    #[test]
    fn given_the_home_slot_with_nothing_left_then_it_plans_as_the_spine_only_home() {
        assert_eq!(plan(vec![], PagePlace::Home), PagePlan::SpineOnly);
        let p = plan_page(
            &page(PagePlace::Home, vec![panel("tonic.profile", json!({}))]),
            &Viewer::public(),
            &[],
            &Registry::new(),
        )
        .unwrap();
        assert_eq!(p, PagePlan::SpineOnly);
    }

    #[test]
    fn given_a_path_page_with_only_a_site_panel_then_it_is_a_page() {
        assert_eq!(
            kinds_of(&plan(vec![panel("site.chat", json!({}))], PagePlace::Path)),
            ["1 site.chat"]
        );
    }

    #[test]
    fn given_a_page_over_the_block_cap_then_it_is_refused() {
        let blocks = vec![PageBlock::Own; MAX_PAGE_BLOCKS + 1];
        assert_eq!(
            plan_page(
                &page(PagePlace::Home, blocks),
                &Viewer::public(),
                &all_live(),
                &online()
            ),
            Err(CounterpointError::TooManyPageBlocks {
                count: MAX_PAGE_BLOCKS + 1
            })
        );
        let at_cap = vec![PageBlock::Own; MAX_PAGE_BLOCKS];
        assert!(
            plan_page(
                &page(PagePlace::Home, at_cap),
                &Viewer::public(),
                &all_live(),
                &online()
            )
            .is_ok()
        );
    }

    // ---- acceptance 10: Offline and Disabled are kept; not live or not in the registry dropped

    #[test]
    fn given_an_offline_or_disabled_motif_then_its_panels_are_kept_for_the_outcome() {
        for state in [MotifState::Offline, MotifState::Disabled] {
            let r = registry(&[("fugue", state), ("tonic", MotifState::Online)]);
            let p = plan_page(
                &page(
                    PagePlace::Home,
                    vec![read("a"), panel("tonic.profile", json!({}))],
                ),
                &Viewer::public(),
                &all_live(),
                &r,
            )
            .unwrap();
            assert_eq!(
                kinds_of(&p),
                ["1 fugue.read", "2 tonic.profile"],
                "{state:?}"
            );
        }
    }

    #[test]
    fn given_a_motif_the_registry_doesnt_hold_then_its_panels_are_dropped() {
        let r = registry(&[("tonic", MotifState::Online)]);
        let p = plan_page(
            &page(
                PagePlace::Home,
                vec![read("a"), panel("tonic.profile", json!({}))],
            ),
            &Viewer::public(),
            &all_live(),
            &r,
        )
        .unwrap();
        assert_eq!(kinds_of(&p), ["1 tonic.profile"]);
    }

    // ---- security 2: not live is dropped the same way as not visible

    #[test]
    fn given_a_motif_that_isnt_live_then_its_panel_is_dropped_the_same_way_as_a_hidden_one() {
        let blocks = vec![PageBlock::Own, read("a"), panel("tonic.profile", json!({}))];
        let not_live = plan_page(
            &page(PagePlace::Home, blocks.clone()),
            &Viewer::public(),
            &[motif("tonic")],
            &online(),
        )
        .unwrap();
        let hidden = plan_page(
            &page(PagePlace::Home, blocks.clone()),
            &Viewer::public().narrowed(&scopes(&["tonic:read"])),
            &all_live(),
            &online(),
        )
        .unwrap();
        let never_written = plan(
            vec![PageBlock::Own, panel("tonic.profile", json!({}))],
            PagePlace::Home,
        );
        assert_eq!(not_live, never_written);
        assert_eq!(hidden, never_written);
    }

    // ---- security 6: a Scope made Owner-only drops the Panel before any Copy key

    #[test]
    fn given_a_kind_no_longer_visible_to_the_public_tier_then_no_copy_key_is_ever_made_for_it() {
        // The public Viewer without fugue:read stands for fugue:read made
        // Owner-only: the plan holds no Fugue Panel, so nothing reaches
        // copy_key, whose only inputs are the plan's kept Panels.
        let viewer = Viewer::public().narrowed(&scopes(&["tonic:read"]));
        let p = plan_page(
            &page(
                PagePlace::Path,
                vec![read("a"), panel("fugue.latest", json!({}))],
            ),
            &viewer,
            &all_live(),
            &online(),
        )
        .unwrap();
        assert_eq!(p, PagePlan::NotFound);
    }

    // ---- CAD-0011: a page source is planned on its own, never on a Page

    fn source(kind: &str, args: &str) -> Option<Value> {
        plan_page_source(kind, args, &Viewer::public(), &all_live(), &online())
            .map(|r| serde_json::to_value(r).unwrap())
    }

    #[test]
    fn given_a_source_kind_with_arguments_in_bounds_then_its_read_is_returned() {
        assert_eq!(
            source("fugue.page", r#"{"slug":"about"}"#),
            Some(json!({"tool": "fugue.page", "args": {"slug": "about"}}))
        );
        assert_eq!(
            source("fugue.page", r#"{"slot":"home"}"#),
            Some(json!({"tool": "fugue.page", "args": {"slot": "home"}}))
        );
    }

    #[test]
    fn given_a_kind_that_is_no_source_or_arguments_out_of_bounds_then_there_is_no_read() {
        let long = format!(r#"{{"slug":"{}"}}"#, "a".repeat(65));
        let huge = format!(r#"{{"slug":"{}"}}"#, "a".repeat(70_000));
        for (kind, args) in [
            ("fugue.read", r#"{"slug":"about"}"#),
            ("fugue.latest", "{}"),
            ("tonic.profile", "{}"),
            ("site.chat", "{}"),
            ("Fugue.page", r#"{"slug":"about"}"#),
            ("fugue.pages", r#"{"slug":"about"}"#),
            ("fugue.publish_page", r#"{"slug":"about"}"#),
            ("", "{}"),
            ("fugue.page", r#"{"slug":"About"}"#),
            ("fugue.page", r#"{"slug":"../drafts"}"#),
            ("fugue.page", r#"{"slug":7}"#),
            ("fugue.page", r#"{"slug":"a","slug":"b"}"#),
            ("fugue.page", r#"{"slug":"a","draft":true}"#),
            ("fugue.page", r#"{"slug":"a"} {}"#),
            ("fugue.page", "[]"),
            ("fugue.page", "{"),
            ("fugue.page", ""),
            ("fugue.page", long.as_str()),
            ("fugue.page", huge.as_str()),
        ] {
            assert_eq!(source(kind, args), None, "{kind} {:.40}", args);
        }
    }

    #[test]
    fn given_a_source_the_viewer_cant_see_or_whose_motif_isnt_live_or_registered_then_there_is_no_read()
     {
        let about = r#"{"slug":"about"}"#;
        let blind = Viewer::public().narrowed(&scopes(&["tonic:read"]));
        let public = Viewer::public();
        for (viewer, live, registry) in [
            (&blind, all_live(), online()),
            (&public, vec![motif("tonic")], online()),
            (&public, all_live(), Registry::new()),
        ] {
            assert_eq!(
                plan_page_source("fugue.page", about, viewer, &live, &registry),
                None
            );
        }
        // Its state is the caller's to report: Disabled still plans (D-384).
        let disabled = registry(&[("fugue", MotifState::Disabled)]);
        assert!(plan_page_source("fugue.page", about, &public, &all_live(), &disabled).is_some());
    }

    // ---- the Viewer

    #[test]
    fn given_the_public_viewer_then_it_holds_the_public_scope_set_and_narrowing_never_widens() {
        let v = Viewer::public();
        assert_eq!(v.tier(), ViewerTier::Public);
        assert_eq!(v.scopes(), &counterpoint::ScopeSet::public());
        let wider = scopes(&["tonic:read", "fugue:read_private", "fugue:write"]);
        let n = v.narrowed(&wider);
        assert_eq!(n.scopes(), &scopes(&["tonic:read"]));
        assert_eq!(n.tier(), ViewerTier::Public);
    }

    // ---- copy_key: kind, checked arguments and tier, nothing else

    fn key(kind: &str, args: Value, tier: ViewerTier) -> Option<String> {
        let v = PanelVocabulary::shipped().unwrap();
        let k = v.kind(kind).unwrap();
        copy_key(k, &k.check_args(&args).unwrap(), tier).map(|c| c.as_str().to_owned())
    }

    #[test]
    fn given_the_same_kind_arguments_and_tier_then_the_key_is_the_same_and_pinned() {
        let a = key("fugue.read", json!({"slug": "hello"}), ViewerTier::Public).unwrap();
        assert_eq!(
            a,
            key("fugue.read", json!({"slug": "hello"}), ViewerTier::Public).unwrap()
        );
        // The canonical text is {"args":{"slug":"hello"},"kind":"fugue.read","tier":"public"}.
        let digest = counterpoint::Sha256Digest::of(
            br#"{"args":{"slug":"hello"},"kind":"fugue.read","tier":"public"}"#,
        );
        assert_eq!(a, format!("{COPY_KEY_PREFIX}{}", digest.as_str()));
        assert_eq!(COPY_KEY_PREFIX, "panel-copy:v1:");
    }

    #[test]
    fn given_any_one_input_changed_then_the_key_differs() {
        let base = key("fugue.read", json!({"slug": "hello"}), ViewerTier::Public).unwrap();
        assert_ne!(
            base,
            key("fugue.read", json!({"slug": "hello-2"}), ViewerTier::Public).unwrap()
        );
        assert_ne!(
            key("fugue.latest", json!({}), ViewerTier::Public).unwrap(),
            key("tonic.profile", json!({}), ViewerTier::Public).unwrap()
        );
    }

    #[test]
    fn given_the_owner_tier_or_a_site_kind_then_there_is_no_key() {
        assert_eq!(
            key("fugue.read", json!({"slug": "hello"}), ViewerTier::Owner),
            None
        );
        assert_eq!(key("site.chat", json!({}), ViewerTier::Public), None);
        assert_eq!(key("site.mcp_url", json!({}), ViewerTier::Owner), None);
    }

    #[test]
    fn given_a_panel_as_text_then_copy_key_of_checks_it_exactly_like_a_page_does() {
        use counterpoint::PanelBlockRefusal as R;
        let ok = copy_key_of("fugue.read", r#"{"slug":"hello"}"#, ViewerTier::Public).unwrap();
        assert_eq!(
            ok.map(|k| k.as_str().to_owned()),
            key("fugue.read", json!({"slug": "hello"}), ViewerTier::Public)
        );
        // Whitespace and member order in the text don't change the key.
        assert_eq!(
            copy_key_of("fugue.read", "{ \"slug\" : \"hello\" }", ViewerTier::Public).unwrap(),
            copy_key_of("fugue.read", r#"{"slug":"hello"}"#, ViewerTier::Public).unwrap()
        );
        let refused = |why| Err(CounterpointError::InvalidPanel { why });
        assert_eq!(
            copy_key_of("Fugue.read", "{}", ViewerTier::Public),
            refused(R::UnknownKind)
        );
        assert_eq!(
            copy_key_of("fugue.read", "{}", ViewerTier::Public),
            refused(R::MissingArg)
        );
        assert_eq!(
            copy_key_of("fugue.read", r#"{"slug":"Hello"}"#, ViewerTier::Public),
            refused(R::ArgOutsideCharset)
        );
        assert_eq!(
            copy_key_of("fugue.latest", r#"{"tool":"x"}"#, ViewerTier::Public),
            refused(R::UnknownArg)
        );
        assert_eq!(
            copy_key_of(
                "fugue.read",
                r#"{"slug":"a","slug":"b"}"#,
                ViewerTier::Public
            ),
            refused(R::ArgsNotObject)
        );
        assert_eq!(
            copy_key_of("fugue.read", "[]", ViewerTier::Public),
            refused(R::ArgsNotObject)
        );
        assert_eq!(
            copy_key_of("fugue.read", "{} {}", ViewerTier::Public),
            refused(R::ArgsNotObject)
        );
        assert_eq!(
            copy_key_of("fugue.read", "", ViewerTier::Public),
            refused(R::ArgsNotObject)
        );
        let huge = format!(
            r#"{{"slug":"{}"}}"#,
            "a".repeat(counterpoint::MAX_PAGE_BLOCKS_BYTES)
        );
        assert_eq!(
            copy_key_of("fugue.read", &huge, ViewerTier::Public),
            Err(CounterpointError::PageBlocksTooLarge { len: huge.len() })
        );
    }

    #[test]
    fn given_a_refusal_then_it_never_echoes_the_text() {
        let e = copy_key_of("secret.kind", r#"{"slug":"secret"}"#, ViewerTier::Public).unwrap_err();
        assert!(!format!("{e:?} {e}").contains("secret"));
    }
}
