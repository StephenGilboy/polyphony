//! REP-0014 PR 2: the Owner sees which Themes are new. The Approval form,
//! the widening form and the framed Proposal mark a Theme that is on no
//! published Lesson and in no config, with the close ones, and one that no
//! public Lesson has yet.

use proptest::prelude::*;
use repertoire_core::{
    Audience, ClientLabel, Date, FlagInput, LessonId, NetInput, ProposalRef, Record,
    RepertoireConfig, StoredProposal, Theme, ThemesInUse, approval_form, check_config,
    check_proposal, framed_proposal, publish, widen_form,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

const LIMIT: &str = "\nThe security check can miss a new Theme that is only another word, or another spelling, for a security topic. That is for the Owner to judge.";

fn config(themes: &[&str], security: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["themes"] = json!(themes);
    v["security_themes"] = json!(security);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

/// The config the forms are made with: `testing` is a starting Theme.
fn ours() -> RepertoireConfig {
    config(&["testing", "guards"], &["guards"])
}

fn themes(names: &[&str]) -> Vec<Theme> {
    names
        .iter()
        .map(|n| Theme::check(n).unwrap_or_else(|_| unreachable!("a slug")))
        .collect()
}

/// A stored Proposal with `names` as its Themes.
fn stored(names: &[&str], audience: &str, n: u64) -> StoredProposal {
    let v = json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": names,
        "basis": "measured",
        "evidence": [],
        "source_label": "Example project",
        "happened": "2026-09",
        "audience": audience
    });
    let p = check_proposal(v.to_string().as_bytes(), &ours(), &NetInput::default())
        .unwrap_or_else(|e| unreachable!("valid proposal: {e:?}"));
    StoredProposal::new(
        p,
        ProposalRef::from_random(n),
        ClientLabel::from_name(Some("Claude Code"), "client-1", &NetInput::default()),
        day(),
    )
}

fn day() -> Date {
    Date::parse("2026-12-22").unwrap_or_else(|_| unreachable!("a day"))
}

fn message(list: &[&StoredProposal], in_use: ThemesInUse) -> String {
    approval_form(&ours(), list, &[], in_use)
        .unwrap_or_else(|e| unreachable!("a form: {e:?}"))
        .message
}

#[test]
fn given_only_configured_themes_then_the_form_marks_nothing() {
    let m = message(
        &[&stored(&["testing"], "public", 1)],
        ThemesInUse::default(),
    );
    assert!(!m.contains("New Theme"));
    assert!(!m.contains("Not on any public Lesson"));
    assert!(!m.contains(LIMIT));
}

#[test]
fn given_a_new_theme_then_the_form_marks_it_under_the_themes_with_the_close_ones() {
    let used = themes(&["flakytests", "hosting"]);
    let m = message(
        &[&stored(&["testing", "flaky-tests"], "public", 1)],
        ThemesInUse {
            all: &used,
            public: &used,
        },
    );
    assert!(
        m.contains(&format!(
            "\nThemes: testing, flaky-tests\nNew Theme: flaky-tests (close to: flakytests, testing). Publishing this Lesson adds it to the list.{LIMIT}\nSource: "
        )),
        "{m}"
    );
}

#[test]
fn given_a_new_theme_with_nothing_close_then_the_form_says_so() {
    let m = message(
        &[&stored(&["deploys"], "public", 1)],
        ThemesInUse::default(),
    );
    assert!(m.contains(
        "\nNew Theme: deploys (none spelled alike). Publishing this Lesson adds it to the list."
    ));
}

#[test]
fn given_a_new_theme_that_looks_like_a_listed_one_then_the_form_names_that_one() {
    let used = themes(&["hosting", "caching", "deploys"]);
    let in_use = ThemesInUse {
        all: &used,
        public: &used,
    };
    for (new, listed) in [
        ("testlng", "testing"),
        ("tesitng", "testing"),
        ("tsting", "testing"),
        ("test1ng", "testing"),
        ("h0sting", "hosting"),
        ("host1ng", "hosting"),
        ("cach1ng", "caching"),
        ("depl0ys", "deploys"),
    ] {
        let m = message(&[&stored(&[new], "public", 1)], in_use);
        let line = format!("\nNew Theme: {new} (close to: {listed}). ");
        assert!(m.contains(&line), "{line} in {m}");
    }
}

#[test]
fn given_an_empty_library_then_close_new_themes_in_one_form_name_each_other() {
    let list = [
        stored(&["flaky-tests"], "public", 1),
        stored(&["test-flakes"], "public", 2),
        stored(&["flaky-tests"], "public", 3),
        stored(&["hosting"], "public", 4),
    ];
    let bare = config(&["hosting"], &[]);
    let refs: Vec<&StoredProposal> = list.iter().collect();
    let m = approval_form(&bare, &refs, &[], ThemesInUse::default())
        .unwrap_or_else(|e| unreachable!("a form: {e:?}"))
        .message;
    for line in [
        "\nNew Theme: flaky-tests (also new on Proposal 3, Proposal 2 as test-flakes). ",
        "\nNew Theme: test-flakes (also new on Proposal 1 as flaky-tests, Proposal 3 as flaky-tests). ",
        "\nNew Theme: flaky-tests (also new on Proposal 1, Proposal 2 as test-flakes). ",
    ] {
        assert!(m.contains(line), "{line} in {m}");
    }
    assert_eq!(m.matches("\nNew Theme: ").count(), 3);
}

#[test]
fn given_many_proposals_with_one_new_theme_then_three_are_named_and_the_rest_counted() {
    let list: Vec<StoredProposal> = (1..=10)
        .map(|n| stored(&["deploys"], "public", n))
        .collect();
    let m = message(&list.iter().collect::<Vec<_>>(), ThemesInUse::default());
    assert!(
        m.contains(
            "\nNew Theme: deploys (also new on Proposal 2, Proposal 3, Proposal 4 and 6 more). "
        ),
        "{m}"
    );
}

#[test]
fn given_both_kinds_of_close_theme_then_both_are_said() {
    let list = [
        stored(&["test-flakes"], "public", 1),
        stored(&["flaky-tests"], "public", 2),
    ];
    let m = message(&[&list[0], &list[1]], ThemesInUse::default());
    assert!(
        m.contains(
            "\nNew Theme: test-flakes (close to: testing; also new on Proposal 2 as flaky-tests). "
        ),
        "{m}"
    );
}

#[test]
fn given_a_flagged_proposal_then_its_tick_is_asked_for_and_the_limit_is_not_said() {
    let s = stored(&["guards", "deploys"], "public", 1);
    let form = approval_form(&ours(), &[&s], &[], ThemesInUse::default())
        .unwrap_or_else(|e| unreachable!("a form: {e:?}"));
    assert!(form.items[0].security_change);
    assert!(
        form.message
            .contains("\nNew Theme: deploys (none spelled alike).")
    );
    assert!(!form.message.contains(LIMIT));
}

#[test]
fn given_a_theme_only_non_public_lessons_use_then_the_form_says_so() {
    let used = themes(&["hosting", "deploys"]);
    let public = themes(&["deploys"]);
    let m = message(
        &[&stored(&["testing", "hosting", "deploys"], "owner", 1)],
        ThemesInUse {
            all: &used,
            public: &public,
        },
    );
    assert!(
        m.contains(
            "\nThemes: testing, hosting, deploys\nNot on any public Lesson yet: hosting\nSource: "
        ),
        "{m}"
    );
    assert!(!m.contains("New Theme"));
}

#[test]
fn given_a_theme_known_since_the_form_was_made_then_the_stored_bytes_and_their_hash_are_the_same() {
    let s = stored(&["deploys"], "public", 1);
    let used = themes(&["deploys"]);
    let known = ThemesInUse {
        all: &used,
        public: &used,
    };
    let hash = |t| approval_form(&ours(), &[&s], &[], t).map(|f| f.items[0].stored_sha256.clone());
    assert_eq!(hash(ThemesInUse::default()), hash(known));
}

#[test]
fn given_a_new_theme_then_the_framed_proposal_marks_it_too() {
    let s = stored(&["flaky-tests"], "public", 1);
    let text = framed_proposal(&ours(), &s, &[], &[]);
    assert!(text.contains(&format!(
        "\nThemes: flaky-tests\nNew Theme: flaky-tests (close to: testing). Publishing this Lesson adds it to the list.{LIMIT}\nSource: "
    )), "{text}");
    let known = framed_proposal(&ours(), &s, &[], &themes(&["flaky-tests"]));
    assert!(!known.contains("New Theme"));
}

#[test]
fn given_a_lesson_to_widen_then_the_form_names_its_themes_no_public_lesson_has() {
    let s = stored(&["testing", "hosting", "deploys"], "owner", 1);
    let c = ours();
    let (_, hash) = s.proposal().approval(Audience::Owner);
    let lesson = publish(
        s.proposal(),
        Audience::Owner,
        &hash,
        LessonId::from_random(1),
        day(),
        FlagInput {
            config: &c,
            published: &[],
            security_confirmed: false,
        },
    )
    .unwrap_or_else(|e| unreachable!("published: {e:?}"));
    let record = Record::Published(lesson);
    let widen = |public: &[Theme]| match widen_form(&c, &record, Audience::Public, public) {
        Ok(Some(form)) => form.message,
        other => unreachable!("a form: {other:?}"),
    };
    assert!(widen(&themes(&["deploys"])).contains(
        "\nThemes: testing, hosting, deploys\nNot on any public Lesson yet: hosting\nSource: "
    ));
    assert!(
        widen(&[]).contains("\nNot on any public Lesson yet: hosting, deploys\n"),
        "a configured Theme is listed to everyone already"
    );
    assert!(!widen(&themes(&["deploys", "hosting"])).contains("Not on any public"));
}

proptest! {
    /// The Worker tests at import, without Themes in use, that a Proposal can
    /// be shown in a form, so no mark may break the form's link check later.
    #[test]
    fn no_mark_ever_reads_as_a_link(
        own in "(www|data|mailto|file|tel|[a-z]{1,4})(-(www|data|[a-z0-9]{1,3}))?",
        other in "(www|data|mailto|file|tel|[a-z]{1,4})(-(www|data|[a-z0-9]{1,3}))?",
        used in prop::collection::btree_set("(www|data|file|[a-z]{1,4})(-www)?", 0..4),
    ) {
        let used: Vec<&str> = used.iter().map(String::as_str).collect();
        let used = themes(&used);
        let list = [stored(&[&own], "public", 1), stored(&[&other], "owner", 2)];
        for public in [&used[..], &[]] {
            let in_use = ThemesInUse { all: &used, public };
            prop_assert!(approval_form(&ours(), &[&list[0], &list[1]], &[], in_use).is_ok());
        }
    }
}
