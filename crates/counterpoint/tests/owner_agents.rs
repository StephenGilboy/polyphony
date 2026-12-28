//! The agents' Scopes (FER-0017, FER-0025, FER-0026, D-345, D-461, D-464): the
//! one set an agent app gets, exact membership of it, which Scopes can publish,
//! and which of those ask the Owner first. Security scenarios first (D-35).

#[cfg(test)]
mod owner_agents {
    use counterpoint::{
        Effect, OwnerSubject, PageKind, Reach, SCOPE_POLICY, Scope, ScopeSet, Subject, SubjectId,
        check_held_scopes, is_owner_agents, scope_policy,
    };
    use proptest::prelude::*;

    // Synthetic SubjectIds, never anyone's.
    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    const AGENTS: &[&str] = &[
        "fugue:read",
        "fugue:read_private",
        "fugue:write",
        "repertoire:propose",
        "repertoire:read",
        "repertoire:shelf",
        "tonic:read",
    ];

    /// The publishing Scopes the agents' set may hold (D-464), each with the
    /// source that lists the Tools of its Motif that ask the Owner first
    /// (D-462). Pinned here: a new one is a decision, and its Motif's question
    /// is on production before it goes in.
    const ASKS_FIRST: &[(&str, &str)] = &[(
        "fugue:write",
        include_str!("../../fugue-core/src/question.rs"),
    )];

    /// The write Scopes that can publish in the Owner's name.
    const PUBLISHES: &[&str] = &[
        "antiphon:write",
        "arpeggio:write",
        "fugue:write",
        "repertoire:confirmed",
        "repertoire:curate",
        "repertoire:review",
        "tonic:write",
    ];
    /// The write Scopes that can't publish by themselves, Public or Private.
    const WRITES_ONLY: &[&str] = &[
        "antiphon:send",
        "fugue:respond",
        "repertoire:join",
        "repertoire:propose",
        "repertoire:shelf",
    ];

    fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    fn scopes(list: &[&str]) -> ScopeSet {
        list.iter().map(|s| scope(s)).collect()
    }

    // ------------------------------------------------------------- security

    /// The Tools named in the list `const ASKS` of a Motif's source, or none
    /// when it has no such list.
    fn tools_that_ask(source: &str) -> Vec<&str> {
        let Some((_, after)) = source.split_once("\nconst ASKS: ") else {
            return Vec::new();
        };
        let list = after.split_once("];").map_or("", |(list, _)| list);
        list.split('"').skip(1).step_by(2).collect()
    }

    #[test]
    fn every_scope_in_the_agents_set_that_can_publish_asks_the_owner_first_and_that_is_fugue_write_alone()
     {
        let publishing: Vec<String> = ScopeSet::owner_agents()
            .iter()
            .filter(|s| PUBLISHES.contains(&s.as_str()))
            .map(|s| s.as_str().to_owned())
            .collect();
        assert_eq!(publishing, ["fugue:write"]);
        for s in &publishing {
            assert!(ScopeSet::asks_first().allows(&scope(s)), "{s}");
        }
    }

    #[test]
    fn the_scopes_that_ask_first_are_pinned_publish_and_belong_to_a_motif_with_tools_that_ask() {
        let pinned: Vec<&str> = ASKS_FIRST.iter().map(|(s, _)| *s).collect();
        assert_eq!(ScopeSet::asks_first(), scopes(&pinned));
        for (name, source) in ASKS_FIRST {
            assert!(PUBLISHES.contains(name), "{name}");
            let motif = name.split(':').next().unwrap();
            let tools = tools_that_ask(source);
            assert!(!tools.is_empty(), "{motif} has no Tool that asks");
            for tool in tools {
                assert!(tool.starts_with(&format!("{motif}.")), "{tool}");
            }
        }
    }

    #[test]
    fn a_motif_without_a_list_of_tools_that_ask_is_found_out() {
        for source in [
            "",
            "const DOES_NOT_ASK: [&str; 1] = [\"a.b\"];",
            "\nconst ASKS: [&str; 0] = [];",
        ] {
            assert!(tools_that_ask(source).is_empty(), "{source}");
        }
    }

    #[test]
    fn the_agents_set_never_holds_curate_the_profile_or_visitors_messages() {
        let set = ScopeSet::owner_agents();
        for name in [
            "repertoire:curate",
            "tonic:write",
            "antiphon:read_private",
            "antiphon:write",
        ] {
            assert!(!set.allows(&scope(name)), "{name}");
        }
    }

    #[test]
    fn the_agents_sets_private_scopes_are_the_blogs_two_shelf_and_propose_and_the_rest_are_public_reads()
     {
        let set = ScopeSet::owner_agents();
        for s in set.iter() {
            let want = match s.as_str() {
                "fugue:write" | "repertoire:shelf" | "repertoire:propose" => {
                    (Reach::Private, Effect::Write)
                }
                "fugue:read_private" => (Reach::Private, Effect::Read),
                _ => (Reach::Public, Effect::Read),
            };
            assert_eq!(scope_policy(s), Some(want), "{s}");
        }
    }

    #[test]
    fn only_the_owner_may_hold_the_agents_set() {
        let owner = OwnerSubject::try_from(OWNER).unwrap();
        let who = |s: &str| Subject::Verified(SubjectId::try_from(s).unwrap());
        let set = ScopeSet::owner_agents();
        assert_eq!(check_held_scopes(&set, &who(OWNER), Some(&owner)), Ok(()));
        assert!(check_held_scopes(&set, &who(VISITOR), Some(&owner)).is_err());
        assert!(check_held_scopes(&set, &Subject::chat(), Some(&owner)).is_err());
        assert!(check_held_scopes(&set, &who(OWNER), None).is_err());
    }

    // ----------------------------------------------------------- acceptance

    #[test]
    fn the_agents_set_is_exactly_the_blogs_drafts_shelf_propose_and_the_public_reads() {
        assert_eq!(ScopeSet::owner_agents(), scopes(AGENTS));
    }

    #[test]
    fn every_write_scope_in_the_table_is_placed_as_one_that_publishes_or_one_that_does_not() {
        for (name, _, effect) in SCOPE_POLICY {
            let lists = [PUBLISHES, WRITES_ONLY]
                .iter()
                .filter(|list| list.contains(name))
                .count();
            assert_eq!(lists, usize::from(*effect == Effect::Write), "{name}");
            assert_eq!(
                scopes(&[name]).can_publish(),
                PUBLISHES.contains(name),
                "{name}"
            );
        }
        for name in PUBLISHES.iter().chain(WRITES_ONLY) {
            assert!(scope_policy(&scope(name)).is_some(), "{name}");
        }
    }

    #[test]
    fn every_scope_that_publishes_is_the_owners_and_antiphon_write_alone_is_enough() {
        for name in PUBLISHES {
            let Some((reach, effect)) = scope_policy(&scope(name)) else {
                panic!("{name} is not in the table");
            };
            let owners = matches!(reach, Reach::Private | Reach::Page(PageKind::Owner));
            assert!(owners && effect == Effect::Write, "{name}");
        }
        assert!(scopes(&["antiphon:write", "fugue:read"]).can_publish());
        assert!(!ScopeSet::public().can_publish());
        assert!(!ScopeSet::empty().can_publish());
    }

    // ----------------------------------------------------------- properties

    fn any_set() -> impl Strategy<Value = ScopeSet> {
        proptest::sample::subsequence(SCOPE_POLICY, 0..=SCOPE_POLICY.len())
            .prop_map(|rows| rows.iter().map(|(s, _, _)| scope(s)).collect())
    }

    /// The agents' set with some of its Scopes left out and some others added:
    /// near it far more often than a random set is.
    fn near_set() -> impl Strategy<Value = ScopeSet> {
        (
            proptest::sample::subsequence(AGENTS, 0..=AGENTS.len()),
            proptest::sample::subsequence(SCOPE_POLICY, 0..=2),
        )
            .prop_map(|(kept, added)| {
                let added = added.iter().map(|(s, _, _)| scope(s));
                kept.iter().map(|s| scope(s)).chain(added).collect()
            })
    }

    #[test]
    fn every_strict_subset_and_every_superset_by_one_is_not_the_agents_set() {
        assert!(is_owner_agents(&scopes(AGENTS)));
        // Every bit set is the whole set, so the range stops before it.
        for bits in 0..(1_usize << AGENTS.len()) - 1 {
            let part: ScopeSet = AGENTS
                .iter()
                .enumerate()
                .filter(|(i, _)| bits & (1 << i) != 0)
                .map(|(_, s)| scope(s))
                .collect();
            assert!(!is_owner_agents(&part), "{part:?}");
        }
        for (name, _, _) in SCOPE_POLICY {
            let more: ScopeSet = AGENTS.iter().chain([name]).map(|s| scope(s)).collect();
            assert_eq!(is_owner_agents(&more), AGENTS.contains(name), "{name}");
        }
    }

    proptest! {
        #[test]
        fn a_set_is_the_agents_exactly_when_it_equals_theirs(
            set in prop_oneof![any_set(), near_set()],
        ) {
            prop_assert_eq!(is_owner_agents(&set), set == scopes(AGENTS));
        }

        #[test]
        fn a_set_can_publish_exactly_when_it_holds_a_scope_that_can(set in any_set()) {
            let want = PUBLISHES.iter().any(|s| set.allows(&scope(s)));
            prop_assert_eq!(set.can_publish(), want);
        }
    }
}
