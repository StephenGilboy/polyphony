//! REP-0001 PR 3: Proposals, publishing, Withdrawal, Audiences and views.

use std::collections::BTreeSet;

use proptest::prelude::*;
use repertoire_core::{
    Audience, Date, Environment, FlagInput, GroupId, LessonId, Lookup, NetInput, Proposal, Record,
    RepertoireConfig, Rule, SupersedeKind, View, Viewer, WithdrawalReason, check_config,
    check_proposal, deployable, lookup, publish, view, visible, withdraw,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");
const MARK: &str = "qzv7Kx2mWp9a";

fn config() -> RepertoireConfig {
    check_config(CONFIG.as_bytes()).unwrap_or_else(|e| unreachable!("sample config: {e:?}"))
}

fn sample() -> Value {
    json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.\nWe cut steps without a baseline.",
        "what_we_learned": "Record a baseline first, then run `local-gate.sh --last` after.",
        "applies_when": "when a check is about to be removed or sped up",
        "themes": ["ci", "testing"],
        "basis": "measured",
        "evidence": [{"link": "https://github.com/example/repo/pull/1"}, {"described": "A private run log."}],
        "source_label": "Example project",
        "happened": "2026-12"
    })
}

fn check(v: &Value) -> Result<Proposal, Vec<(String, Rule)>> {
    check_proposal(v.to_string().as_bytes(), &config(), &NetInput::default())
        .map_err(|e| e.into_iter().map(|e| (e.path, e.rule)).collect())
}

fn proposal(v: &Value) -> Proposal {
    check(v).unwrap_or_else(|e| unreachable!("valid proposal: {e:?}"))
}

fn with(key: &str, value: Value) -> Value {
    let mut v = sample();
    v[key] = value;
    v
}

fn no_flags() -> FlagInput<'static> {
    static CONFIG_ONCE: std::sync::OnceLock<RepertoireConfig> = std::sync::OnceLock::new();
    FlagInput {
        made_by: repertoire_core::MadeBy::Import,
        config: CONFIG_ONCE.get_or_init(config),
        published: &[],
        security_confirmed: true,
        labels: repertoire_core::LabelsInUse::default(),
        source_confirmed: false,
        sites: repertoire_core::SitesInUse::default(),
        sites_confirmed: &[],
    }
}

fn date(s: &str) -> Date {
    Date::parse(s).unwrap_or_else(|_| unreachable!("valid date"))
}

fn group(n: u64) -> GroupId {
    GroupId::from_random(n)
}

/// Publishes `v` under `audience` with id `n`, the Owner confirming the
/// exact text.
fn lesson(v: &Value, audience: Audience, n: u64) -> Record {
    let p = proposal(v);
    let (_, hash) = p.approval(audience);
    Record::Published(
        publish(
            &p,
            audience,
            &hash,
            LessonId::from_random(n),
            date("2026-12-16"),
            no_flags(),
        )
        .unwrap_or_else(|_| unreachable!("confirmed")),
    )
}

fn superseding(n: u64, kind: &str) -> Value {
    with(
        "supersedes",
        json!([{"id": LessonId::from_random(n).to_string(), "kind": kind}]),
    )
}

fn visitor(groups: &[GroupId]) -> Viewer {
    Viewer::Visitor {
        groups: groups.iter().copied().collect::<BTreeSet<_>>(),
    }
}

mod proposals {
    use super::*;

    #[test]
    fn a_proposal_inside_every_limit_is_accepted_with_the_owner_audience_by_default() {
        let p = proposal(&sample());
        assert_eq!(p.text().audience, Audience::Owner);
        assert_eq!(p.text().themes.len(), 2);
    }

    #[test]
    fn a_proposal_with_every_field_at_its_limit_in_escaped_emoji_is_read() {
        use repertoire_core::limits::*;
        let e = |n: usize| "\u{1F600}".repeat(n);
        let mut v = sample();
        v["title"] = json!(e(MAX_TITLE_CHARS));
        v["what_happened"] = json!(e(MAX_WHAT_HAPPENED_CHARS));
        v["what_we_learned"] = json!(e(MAX_WHAT_WE_LEARNED_CHARS));
        v["applies_when"] = json!(e(MAX_APPLIES_WHEN_CHARS));
        v["review_note"] = json!(e(MAX_REVIEW_NOTE_CHARS));
        v["evidence"] = json!(
            (0..MAX_EVIDENCE)
                .map(|_| json!({"described": e(MAX_DESCRIBED_CHARS)}))
                .collect::<Vec<_>>()
        );
        v["supersedes"] = json!(
            (0..MAX_SUPERSEDES as u64)
                .map(|n| json!({"id": LessonId::from_random(n).to_string(), "kind": "contradicts"}))
                .collect::<Vec<_>>()
        );
        v["themes"] = json!(["ci", "merging", "testing"]);
        // Every emoji written as an escaped surrogate pair, as Python's
        // json.dumps does by default.
        let escaped = v.to_string().replace('\u{1F600}', "\\ud83d\\ude00");
        assert!(escaped.len() > 40_000);
        let r = check_proposal(escaped.as_bytes(), &config(), &NetInput::default());
        assert!(r.is_ok(), "{r:?}");
    }

    #[test]
    fn each_field_over_its_limit_or_missing_is_refused_by_name() {
        let r = check(&with("title", json!("a".repeat(101))))
            .err()
            .unwrap_or_default();
        assert_eq!(r, vec![("$.title".into(), Rule::TooLong)]);
        for key in [
            "title",
            "what_happened",
            "what_we_learned",
            "applies_when",
            "themes",
            "basis",
            "evidence",
            "source_label",
            "happened",
        ] {
            let mut v = sample();
            if let Some(o) = v.as_object_mut() {
                o.remove(key);
            }
            assert_eq!(
                check(&v).err().unwrap_or_default(),
                vec![(format!("$.{key}"), Rule::MissingField)],
                "{key}"
            );
        }
        assert_eq!(
            check(&with("what_happened", json!("  ")))
                .err()
                .unwrap_or_default(),
            vec![("$.what_happened".into(), Rule::Empty)]
        );
    }

    #[test]
    fn themes_must_be_one_to_three_distinct_slugs() {
        assert_eq!(
            check(&with("themes", json!([]))).err().unwrap_or_default()[0].1,
            Rule::TooFew
        );
        assert_eq!(
            check(&with(
                "themes",
                json!(["ci", "testing", "merging", "security-checks"])
            ))
            .err()
            .unwrap_or_default()[0]
                .1,
            Rule::TooMany
        );
        assert_eq!(
            check(&with("themes", json!(["ci", "ci"])))
                .err()
                .unwrap_or_default(),
            vec![("$.themes[1]".into(), Rule::DuplicateEntry)]
        );
        assert_eq!(
            check(&with("themes", json!(["Gardening"])))
                .err()
                .unwrap_or_default(),
            vec![("$.themes[0]".into(), Rule::NotASlug)]
        );
    }

    #[test]
    fn an_evidence_link_that_is_not_plain_https_is_refused_and_a_new_site_is_not() {
        assert!(
            check(&with(
                "evidence",
                json!([{"link": "https://docs.example.net/x"}])
            ))
            .is_ok()
        );
        for bad in [
            "http://github.com/x",
            "https://user@github.com/x",
            "https://github.com:8443/x",
            "https://10.0.0.1/x",
            "javascript:alert(1)",
        ] {
            let r = check(&with("evidence", json!([{"link": bad}])))
                .err()
                .unwrap_or_default();
            assert_eq!(
                r,
                vec![("$.evidence[0].link".into(), Rule::InvalidLink)],
                "{bad}"
            );
        }
        let r = check(&with(
            "evidence",
            json!([{"link": "https://github.com/x", "described": "both"}]),
        ))
        .err()
        .unwrap_or_default();
        assert_eq!(r, vec![("$.evidence[0]".into(), Rule::OneOf)]);
    }

    #[test]
    fn a_source_label_outside_the_config_is_taken_as_long_as_it_is_a_line() {
        assert!(check(&with("source_label", json!("Other"))).is_ok());
        for bad in ["", "two\nlines", &"x".repeat(61)] {
            assert!(check(&with("source_label", json!(bad))).is_err(), "{bad}");
        }
    }

    #[test]
    fn supersede_links_are_ids_with_a_kind_and_never_repeat() {
        let id = LessonId::from_random(7).to_string();
        assert!(check(&with("supersedes", json!([{"id": id, "kind": "narrows"}]))).is_ok());
        assert_eq!(
            check(&with(
                "supersedes",
                json!([{"id": id, "kind": "narrows"}, {"id": id, "kind": "replaces"}])
            ))
            .err()
            .unwrap_or_default(),
            vec![("$.supersedes[1]".into(), Rule::DuplicateEntry)]
        );
        assert_eq!(
            check(&with(
                "supersedes",
                json!([{"id": "L-1", "kind": "narrows"}])
            ))
            .err()
            .unwrap_or_default(),
            vec![("$.supersedes[0].id".into(), Rule::InvalidId)]
        );
    }

    #[test]
    fn months_and_dates_must_exist() {
        assert_eq!(
            check(&with("happened", json!("2026-13")))
                .err()
                .unwrap_or_default()[0]
                .1,
            Rule::InvalidDate
        );
        assert!(Date::parse("2028-02-29").is_ok());
        assert_eq!(Date::parse("2026-02-29"), Err(Rule::InvalidDate));
        assert_eq!(Date::parse("2026-1-01"), Err(Rule::InvalidDate));
    }

    #[test]
    fn no_refusal_echoes_a_value_or_an_unknown_key() {
        let mut v = with("title", json!(format!("{MARK}\n")));
        v[MARK] = json!(MARK);
        v["evidence"] = json!([{"link": format!("https://{MARK}.test/")}]);
        let r = check_proposal(v.to_string().as_bytes(), &config(), &NetInput::default())
            .err()
            .unwrap_or_default();
        assert!(r.len() >= 3);
        for e in r {
            let shown = format!(
                "{e} {e:?} {}",
                serde_json::to_string(&e).unwrap_or_default()
            );
            assert!(!shown.contains(MARK), "{shown}");
        }
    }

    #[test]
    fn a_synthetic_proposal_is_refused_for_production() {
        let p = proposal(&with("synthetic", json!(true)));
        assert_eq!(
            deployable(&p, Environment::Production),
            Err(Rule::SyntheticInDeployed)
        );
        assert_eq!(
            deployable(&proposal(&sample()), Environment::Production),
            Ok(())
        );
    }
}

mod publishing {
    use super::*;

    #[test]
    fn the_owner_confirms_the_exact_text_and_audience() {
        let p = proposal(&sample());
        let (_, hash) = p.approval(Audience::Public);
        assert!(
            publish(
                &p,
                Audience::Public,
                &hash,
                LessonId::from_random(1),
                date("2026-12-16"),
                no_flags(),
            )
            .is_ok()
        );
        assert_eq!(
            publish(
                &p,
                Audience::Owner,
                &hash,
                LessonId::from_random(1),
                date("2026-12-16"),
                no_flags(),
            )
            .err(),
            Some(Rule::HashMismatch)
        );
    }

    #[test]
    fn a_supersede_link_the_owner_did_not_see_does_not_publish() {
        let seen = proposal(&superseding(9, "narrows"));
        let (_, hash) = seen.approval(Audience::Public);
        for changed in [
            superseding(9, "contradicts"),
            superseding(10, "narrows"),
            sample(),
        ] {
            let p = proposal(&changed);
            assert_eq!(
                publish(
                    &p,
                    Audience::Public,
                    &hash,
                    LessonId::from_random(1),
                    date("2026-12-16"),
                    no_flags(),
                )
                .err(),
                Some(Rule::HashMismatch)
            );
        }
    }

    #[test]
    fn the_review_note_is_not_part_of_the_approved_text() {
        let a = proposal(&sample()).approval(Audience::Public).1;
        let b = proposal(&with("review_note", json!("Please check the numbers.")))
            .approval(Audience::Public)
            .1;
        assert_eq!(a, b);
    }

    #[test]
    fn withdrawal_keeps_the_id_audience_and_reason_and_drops_the_text() {
        let Record::Published(l) = lesson(&sample(), Audience::Public, 1) else {
            unreachable!()
        };
        let w = withdraw(l, WithdrawalReason::Privacy, date("2026-12-20"));
        let shown = serde_json::to_string(&w).unwrap_or_default();
        assert!(!shown.contains("Measure the gate"), "{shown}");
        assert_eq!(w.reason(), WithdrawalReason::Privacy);
        let tomb = Record::Withdrawn(w);
        assert_eq!(tomb.audience(), &Audience::Public);
        match view(&Viewer::Chat, &tomb, &[]) {
            Some(View::Withdrawn { reason, .. }) => assert_eq!(reason, WithdrawalReason::Privacy),
            other => unreachable!("{other:?}"),
        }
    }
}

/// The Owner's security tick (REP-0002 PR 3c, REP-0005): when the flag
/// `publish` computes is set, nothing is published without the tick,
/// whatever an earlier Approval showed.
mod security_tick {
    use super::*;
    use repertoire_core::security_change;

    /// The sample config with `merging` also a security Theme.
    fn merging_is_security() -> RepertoireConfig {
        let mut c: Value = serde_json::from_str(CONFIG).unwrap_or_default();
        c["security_themes"] = json!(["merging", "security-checks"]);
        check_config(c.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
    }

    fn flags<'a>(
        config: &'a RepertoireConfig,
        published: &'a [&'a Record],
        security_confirmed: bool,
    ) -> FlagInput<'a> {
        FlagInput {
            made_by: repertoire_core::MadeBy::Import,
            config,
            published,
            security_confirmed,
            labels: repertoire_core::LabelsInUse::default(),
            source_confirmed: false,
            sites: repertoire_core::SitesInUse::default(),
            sites_confirmed: &[],
        }
    }

    /// Publishes `p` to the public with the exact hash.
    fn publish_with(p: &Proposal, flags: FlagInput<'_>) -> Result<repertoire_core::Lesson, Rule> {
        let (_, hash) = p.approval(Audience::Public);
        publish(
            p,
            Audience::Public,
            &hash,
            LessonId::from_random(7),
            date("2026-12-19"),
            flags,
        )
    }

    fn merging() -> Proposal {
        proposal(&with("themes", json!(["ci", "merging"])))
    }

    #[test]
    fn the_sample_is_not_flagged_so_these_cases_turn_on_one_input_each() {
        let c = config();
        for p in [proposal(&sample()), merging()] {
            assert!(!security_change(p.text(), &c, &[]));
        }
    }

    #[test]
    fn a_proposal_flagged_only_by_a_security_theme_needs_the_tick() {
        let c = config();
        let p = proposal(&with("themes", json!(["ci", "security-checks"])));
        assert!(security_change(p.text(), &c, &[]));
        assert_eq!(
            publish_with(&p, flags(&c, &[], false)).err(),
            Some(Rule::SecurityUnconfirmed)
        );
        let l = publish_with(&p, flags(&c, &[], true)).unwrap_or_else(|e| unreachable!("{e:?}"));
        assert!(l.security_change());
    }

    #[test]
    fn a_proposal_flagged_only_by_contradicting_a_flagged_lesson_needs_the_tick() {
        let c = config();
        let flagged = lesson(
            &with("themes", json!(["security-checks"])),
            Audience::Public,
            3,
        );
        assert!(flagged.security_change());
        let unflagged = lesson(&sample(), Audience::Public, 3);
        assert!(!unflagged.security_change());
        let p = proposal(&superseding(3, "contradicts"));
        assert_eq!(
            publish_with(&p, flags(&c, &[&flagged], false)).err(),
            Some(Rule::SecurityUnconfirmed)
        );
        let l = publish_with(&p, flags(&c, &[&flagged], true))
            .unwrap_or_else(|e| unreachable!("{e:?}"));
        assert!(l.security_change());
        // The same link to an unflagged Lesson needs no tick.
        let l = publish_with(&p, flags(&c, &[&unflagged], false))
            .unwrap_or_else(|e| unreachable!("{e:?}"));
        assert!(!l.security_change());
    }

    #[test]
    fn a_security_theme_added_after_the_approval_is_enforced_at_publish() {
        let p = merging();
        // At the Approval the flag is off, so the form shows no tick.
        assert!(!security_change(p.text(), &config(), &[]));
        // The Owner makes `merging` a security Theme before publishing.
        let later = merging_is_security();
        assert_eq!(
            publish_with(&p, flags(&later, &[], false)).err(),
            Some(Rule::SecurityUnconfirmed)
        );
        let l =
            publish_with(&p, flags(&later, &[], true)).unwrap_or_else(|e| unreachable!("{e:?}"));
        assert!(l.security_change());
    }

    #[test]
    fn a_tick_given_with_no_flag_publishes_the_lesson_unflagged() {
        let c = config();
        let l = publish_with(&proposal(&sample()), flags(&c, &[], true))
            .unwrap_or_else(|e| unreachable!("{e:?}"));
        assert!(!l.security_change());
    }

    #[test]
    fn a_wrong_hash_is_refused_as_a_hash_mismatch_before_the_tick_is_asked() {
        let c = config();
        let p = proposal(&with("themes", json!(["security-checks"])));
        let (_, other) = proposal(&sample()).approval(Audience::Public);
        for tick in [false, true] {
            assert_eq!(
                publish(
                    &p,
                    Audience::Public,
                    &other,
                    LessonId::from_random(7),
                    date("2026-12-19"),
                    flags(&c, &[], tick),
                )
                .err(),
                Some(Rule::HashMismatch)
            );
        }
    }
}

mod audiences {
    use super::*;

    #[test]
    fn who_sees_what() {
        let (g, h) = (group(1), group(2));
        let member = visitor(&[g]);
        let cases = [
            (Viewer::Chat, Audience::Public, true),
            (Viewer::Chat, Audience::Group(g), false),
            (Viewer::Chat, Audience::Person(g), false),
            (Viewer::Chat, Audience::Owner, false),
            (member.clone(), Audience::Public, true),
            (member.clone(), Audience::Group(g), true),
            (member.clone(), Audience::Person(g), true),
            (member.clone(), Audience::Group(h), false),
            (member.clone(), Audience::Owner, false),
            (visitor(&[]), Audience::Group(g), false),
            (Viewer::Owner, Audience::Owner, true),
            (Viewer::Owner, Audience::Group(h), true),
        ];
        for (viewer, audience, want) in cases {
            assert_eq!(visible(&viewer, &audience), want, "{viewer:?} {audience}");
        }
    }

    #[test]
    fn audiences_read_and_print_one_way() {
        for s in [
            "public",
            "owner",
            "group:G-0000000001",
            "person:G-zzzzzzzzzz",
        ] {
            assert_eq!(Audience::parse(s).map(|a| a.to_string()), Ok(s.to_owned()));
        }
        assert_eq!(
            check(&with("audience", json!("everyone")))
                .err()
                .unwrap_or_default(),
            vec![("$.audience".into(), Rule::InvalidAudience)]
        );
    }

    #[test]
    fn a_hidden_lesson_answers_exactly_as_a_missing_one() {
        let hidden = lesson(&sample(), Audience::Owner, 1);
        let records = [&hidden];
        assert_eq!(
            lookup(&Viewer::Chat, hidden.id(), &records),
            Lookup::NotFound
        );
        assert_eq!(
            lookup(&Viewer::Chat, LessonId::from_random(2), &records),
            Lookup::NotFound
        );
        assert!(matches!(
            lookup(&Viewer::Owner, hidden.id(), &records),
            Lookup::Found(_)
        ));
    }

    #[test]
    fn a_withdrawn_lesson_outside_the_audience_answers_as_missing() {
        let Record::Published(l) = lesson(&sample(), Audience::Group(group(1)), 1) else {
            unreachable!()
        };
        let tomb = Record::Withdrawn(withdraw(l, WithdrawalReason::Mistaken, date("2026-12-20")));
        assert_eq!(
            lookup(&visitor(&[group(2)]), tomb.id(), &[&tomb]),
            Lookup::NotFound
        );
        assert!(matches!(
            lookup(&visitor(&[group(1)]), tomb.id(), &[&tomb]),
            Lookup::Found(View::Withdrawn { .. })
        ));
    }

    fn published(l: Lookup) -> repertoire_core::PublishedView {
        match l {
            Lookup::Found(View::Published(v)) => *v,
            other => unreachable!("{other:?}"),
        }
    }

    #[test]
    fn a_lesson_superseded_only_by_a_hidden_one_answers_as_before() {
        let earlier = lesson(&sample(), Audience::Public, 1);
        let later = lesson(&superseding(1, "contradicts"), Audience::Owner, 2);
        let before = lookup(&Viewer::Chat, earlier.id(), &[&earlier]);
        let after = lookup(&Viewer::Chat, earlier.id(), &[&earlier, &later]);
        assert_eq!(before, after);
        let owner = published(lookup(&Viewer::Owner, earlier.id(), &[&earlier, &later]));
        assert_eq!(owner.superseded_by.len(), 1);
        assert_eq!(owner.superseded_by[0].kind, SupersedeKind::Contradicts);
    }

    #[test]
    fn a_visible_lesson_never_shows_a_link_to_a_hidden_one() {
        let hidden = lesson(&sample(), Audience::Owner, 1);
        let shown = lesson(&superseding(1, "replaces"), Audience::Public, 2);
        let v = published(lookup(&Viewer::Chat, shown.id(), &[&hidden, &shown]));
        assert!(v.text.supersedes.is_empty());
        let text = serde_json::to_string(&v).unwrap_or_default();
        assert!(!text.contains(&hidden.id().to_string()), "{text}");
        let owner = published(lookup(&Viewer::Owner, shown.id(), &[&hidden, &shown]));
        assert_eq!(owner.text.supersedes.len(), 1);
    }

    #[test]
    fn a_link_to_a_lesson_not_in_the_set_given_is_left_out() {
        let shown = lesson(&superseding(1, "replaces"), Audience::Public, 2);
        let v = published(lookup(&Viewer::Owner, shown.id(), &[&shown]));
        assert!(v.text.supersedes.is_empty());
    }

    #[test]
    fn a_withdrawn_superseder_still_marks_the_earlier_lesson_for_those_who_see_it() {
        let earlier = lesson(&sample(), Audience::Public, 1);
        let Record::Published(l) = lesson(&superseding(1, "replaces"), Audience::Public, 2) else {
            unreachable!()
        };
        let tomb = Record::Withdrawn(withdraw(l, WithdrawalReason::Duplicate, date("2026-12-20")));
        let v = published(lookup(&Viewer::Chat, earlier.id(), &[&earlier, &tomb]));
        assert_eq!(v.superseded_by.len(), 1);
    }

    proptest! {
        #[test]
        fn lookup_of_a_hidden_lesson_equals_lookup_of_none(n in 0u64..1 << 50, g in 0u64..1 << 50, member in any::<bool>()) {
            let hidden = lesson(&sample(), Audience::Group(group(g)), n);
            let viewer = if member { visitor(&[group(g.wrapping_add(1) & ((1 << 50) - 1))]) } else { Viewer::Chat };
            prop_assert_eq!(lookup(&viewer, hidden.id(), &[&hidden]), lookup(&viewer, hidden.id(), &[]));
        }
    }
}
