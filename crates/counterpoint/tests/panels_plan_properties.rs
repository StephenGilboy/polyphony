//! CTR-0009 PR 2, security 1, 2 and 6 as properties: over generated Pages
//! (within `MAX_PAGE_BLOCKS`), Viewers, live lists and registries, a Panel
//! the Viewer can't see, whose Motif isn't live or isn't in the registry,
//! or that isn't a listed kind with arguments in bounds, plans exactly as
//! the same Page with that Block never written. A kept Panel always changes
//! the plan, so the equality is never vacuous.

#[cfg(test)]
mod panels_plan_properties {
    use counterpoint::{
        CONTRACT_VERSION, HealthEvent, HealthPolicy, HealthPolicyFields, ManifestDigest, MotifId,
        MotifState, OwnerAction, OwnerVia, PageBlock, PageBlocks, PagePlace, PagePlan,
        PanelVocabulary, PlanItem, ProbeOutcome, Reason, Registry, Scope, ScopeSet, ToolManifest,
        UnixSeconds, Viewer, plan_page, plan_page_source,
    };
    use proptest::prelude::*;
    use serde_json::json;

    fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| Scope::try_from(*s).unwrap()).collect()
    }

    /// A registry holding each Motif in the given state (as in
    /// `panels_plan.rs`: Online after two accepted probes, Offline as first
    /// seen after a failed one, Disabled by the Owner).
    fn registry(motifs: &[(&str, MotifState)]) -> Registry {
        let p = HealthPolicy::new(HealthPolicyFields {
            open_after_failures: 1,
            close_after_successes: 1,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 3,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: 60,
        })
        .unwrap();
        let now = UnixSeconds::try_from(1_800_000_000).unwrap();
        let mut r = Registry::new();
        for (m, state) in motifs {
            let id = motif(m);
            let manifest = ToolManifest::from_json(&format!(
                r#"{{"motif":"{id}","contract":"{CONTRACT_VERSION}","tools":[]}}"#
            ))
            .unwrap();
            let accepted = HealthEvent::Probe(ProbeOutcome::Accepted {
                digest: ManifestDigest::of(&manifest),
                latency_ms: 3,
            });
            let events = match state {
                MotifState::Disabled => vec![HealthEvent::Owner {
                    action: OwnerAction::Disable,
                    via: OwnerVia::Tool,
                }],
                MotifState::Offline => vec![HealthEvent::Probe(ProbeOutcome::Failed(
                    Reason::ProbeTimeout,
                ))],
                _ => vec![accepted.clone(), accepted],
            };
            for e in &events {
                r = r.apply(&id, e, now, &p).unwrap().0;
            }
            assert_eq!(r.motif(&id).unwrap().state(), *state);
        }
        r
    }

    fn slug() -> impl Strategy<Value = serde_json::Value> {
        prop_oneof![
            "[a-z0-9]{1,8}(-[a-z0-9]{1,8}){0,2}".prop_map(|s| json!(s)),
            "[A-Za-z _-]{0,6}".prop_map(|s| json!(s)),
            Just(json!(7)),
        ]
    }

    fn block() -> impl Strategy<Value = PageBlock> {
        let panel = |kind: &'static str| PageBlock::Panel {
            kind: kind.into(),
            args: json!({}),
        };
        prop_oneof![
            3 => Just(PageBlock::Own),
            1 => Just(panel("site.mcp_url")),
            1 => Just(panel("site.chat")),
            2 => Just(panel("tonic.profile")),
            2 => Just(panel("fugue.latest")),
            3 => slug().prop_map(|s| PageBlock::Panel { kind: "fugue.read".into(), args: json!({"slug": s}) }),
            1 => Just(panel("Tonic.profile")),
            1 => Just(panel("fugue.write")),
            1 => Just(PageBlock::Panel { kind: "fugue.latest".into(), args: json!({"tool": "fugue.write"}) }),
            1 => Just(PageBlock::Panel { kind: "tonic.profile".into(), args: json!([]) }),
        ]
    }

    fn page() -> impl Strategy<Value = PageBlocks> {
        (
            prop_oneof![Just(PagePlace::Home), Just(PagePlace::Path)],
            prop::collection::vec(block(), 0..24),
        )
            .prop_map(|(place, blocks)| PageBlocks { place, blocks })
    }

    fn state() -> impl Strategy<Value = Option<MotifState>> {
        prop_oneof![
            Just(None),
            Just(Some(MotifState::Online)),
            Just(Some(MotifState::Offline)),
            Just(Some(MotifState::Disabled)),
        ]
    }

    #[derive(Debug, Clone)]
    struct World {
        viewer_scopes: Vec<&'static str>,
        live: Vec<MotifId>,
        registry: Registry,
    }

    fn world() -> impl Strategy<Value = World> {
        (
            prop::sample::subsequence(vec!["fugue:read", "tonic:read"], 0..=2),
            prop::sample::subsequence(vec!["fugue", "tonic"], 0..=2),
            state(),
            state(),
        )
            .prop_map(|(viewer_scopes, live, fugue, tonic)| {
                let held: Vec<(&str, MotifState)> = [("fugue", fugue), ("tonic", tonic)]
                    .into_iter()
                    .filter_map(|(m, s)| s.map(|s| (m, s)))
                    .collect();
                World {
                    viewer_scopes,
                    live: live.into_iter().map(motif).collect(),
                    registry: registry(&held),
                }
            })
    }

    fn viewer(w: &World) -> Viewer {
        Viewer::public().narrowed(&scopes(&w.viewer_scopes))
    }

    fn plan(p: &PageBlocks, w: &World) -> PagePlan {
        plan_page(p, &viewer(w), &w.live, &w.registry).unwrap()
    }

    /// The oracle: whether the Block is a Panel this world shows, worked out
    /// here from the world, not from `plan_page`.
    fn shown(b: &PageBlock, w: &World) -> bool {
        let PageBlock::Panel { kind, args } = b else {
            return false;
        };
        let vocab = PanelVocabulary::shipped().unwrap();
        let Some(k) = vocab.kind(kind) else {
            return false;
        };
        if k.check_args(args).is_err() {
            return false;
        }
        let Some(scope) = k.scope() else {
            return true;
        };
        let m = k.motif();
        w.live.contains(m)
            && w.registry.motif(m).is_some()
            && w.viewer_scopes
                .iter()
                .any(|s| Scope::try_from(*s).unwrap() == *scope)
    }

    fn without(p: &PageBlocks, i: usize) -> PageBlocks {
        let mut q = p.clone();
        q.blocks.remove(i);
        q
    }

    fn panels(p: &PagePlan) -> usize {
        match p {
            PagePlan::Page { items } => items
                .iter()
                .filter(|i| matches!(i, PlanItem::Panel { .. }))
                .count(),
            _ => 0,
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(512))]

        /// Security 1 and 2: a Panel not shown plans as never written.
        #[test]
        fn a_panel_not_shown_plans_as_never_written(p in page(), w in world()) {
            let whole = plan(&p, &w);
            for (i, b) in p.blocks.iter().enumerate() {
                if matches!(b, PageBlock::Panel { .. }) && !shown(b, &w) {
                    prop_assert_eq!(&whole, &plan(&without(&p, i), &w), "block {}", i);
                }
            }
        }

        /// A Panel shown is one more Panel in the plan, so the property above
        /// isn't true only because nothing is ever kept.
        #[test]
        fn a_panel_shown_is_in_the_plan(p in page(), w in world()) {
            let whole = plan(&p, &w);
            for (i, b) in p.blocks.iter().enumerate() {
                if shown(b, &w) {
                    prop_assert_eq!(panels(&whole), panels(&plan(&without(&p, i), &w)) + 1);
                }
            }
        }

        /// Security 6: every kept Motif Panel's Scope is one the Viewer holds
        /// and its Motif is live and in the registry, so a kind the public
        /// tier can no longer see never reaches a read or a Copy key.
        #[test]
        fn every_kept_panel_is_visible_and_live(p in page(), w in world()) {
            let vocab = PanelVocabulary::shipped().unwrap();
            let v = viewer(&w);
            if let PagePlan::Page { items } = plan(&p, &w) {
                for item in items {
                    if let PlanItem::Panel { kind, read, .. } = item {
                        let k = vocab.kind(&kind).unwrap();
                        prop_assert_eq!(read.is_some(), k.scope().is_some());
                        if let Some(scope) = k.scope() {
                            prop_assert!(v.scopes().allows(scope));
                            prop_assert!(w.live.contains(k.motif()));
                            prop_assert!(w.registry.motif(k.motif()).is_some());
                        }
                    }
                }
            }
        }

        /// CAD-0011: a source is planned exactly when an ordinary Panel of the
        /// same Motif and Scope would be shown, and no other kind ever is.
        #[test]
        fn a_source_is_planned_exactly_when_its_motifs_panel_would_be_shown(w in world(), slug in "[a-z0-9]{1,8}", b in block()) {
            let args = json!({"slug": slug});
            let ordinary = PageBlock::Panel { kind: "fugue.read".into(), args: args.clone() };
            let planned = plan_page_source("fugue.page", &args.to_string(), &viewer(&w), &w.live, &w.registry);
            prop_assert_eq!(planned.is_some(), shown(&ordinary, &w));
            if let PageBlock::Panel { kind, args } = b {
                prop_assert_eq!(plan_page_source(&kind, &args.to_string(), &viewer(&w), &w.live, &w.registry), None);
            }
        }

        /// Sections are 1..n in order and own ordinals 0..m in order,
        /// whatever was dropped (acceptance 3).
        #[test]
        fn sections_and_ordinals_have_no_gap(p in page(), w in world()) {
            if let PagePlan::Page { items } = plan(&p, &w) {
                let (mut s, mut o) = (0, 0);
                for item in items {
                    match item {
                        PlanItem::Own { own } => { prop_assert_eq!(own, o); o += 1; }
                        PlanItem::Panel { section, .. } => { s += 1; prop_assert_eq!(section, s); }
                    }
                }
            }
        }

        /// Acceptance 4: an empty plan is SpineOnly at home, NotFound on a path.
        #[test]
        fn an_empty_plan_is_spine_only_at_home_and_not_found_on_a_path(p in page(), w in world()) {
            let planned = plan(&p, &w);
            let nothing = !p.blocks.iter().any(|b| matches!(b, PageBlock::Own) || shown(b, &w));
            let expected_empty = match p.place {
                PagePlace::Home => PagePlan::SpineOnly,
                PagePlace::Path => PagePlan::NotFound,
            };
            prop_assert_eq!(nothing, planned == expected_empty);
        }
    }
}
