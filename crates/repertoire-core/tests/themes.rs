//! REP-0014: the Themes a caller is shown come from published Lessons. The
//! Worker counts them; the core puts the config's after them, each once.

use proptest::prelude::*;
use repertoire_core::{RepertoireConfig, Theme, check_config, known_themes};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

fn config(themes: &[&str], security: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["themes"] = json!(themes);
    v["security_themes"] = json!(security);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

fn themes(names: &[&str]) -> Vec<Theme> {
    names
        .iter()
        .map(|n| Theme::check(n).unwrap_or_else(|_| unreachable!("a slug")))
        .collect()
}

fn names(list: &[Theme]) -> Vec<&str> {
    list.iter().map(Theme::as_str).collect()
}

#[test]
fn given_themes_in_use_then_they_come_first_in_their_order_and_the_configs_follow_each_once() {
    let c = config(&["ci", "merging", "authn", "testing"], &["authn"]);
    let used = themes(&["testing", "flaky-checks", "ci"]);
    assert_eq!(
        names(&known_themes(&c, &used)),
        ["testing", "flaky-checks", "ci", "merging", "authn"]
    );
}

#[test]
fn given_no_themes_in_use_then_the_configs_come_back_in_their_order() {
    let c = config(&["testing", "ci"], &["ci"]);
    assert_eq!(names(&known_themes(&c, &[])), ["testing", "ci"]);
}

#[test]
fn given_a_theme_only_security_themes_names_then_it_is_listed_last_like_any_other() {
    let c = config(&["ci"], &["payments", "ci"]);
    assert_eq!(names(&known_themes(&c, &[])), ["ci", "payments"]);
    let used = themes(&["payments"]);
    assert_eq!(names(&known_themes(&c, &used)), ["payments", "ci"]);
}

#[test]
fn given_no_configured_themes_and_none_in_use_then_the_list_is_empty() {
    assert_eq!(names(&known_themes(&config(&[], &[]), &[])), [""; 0]);
}

#[test]
fn given_a_theme_in_use_twice_then_it_is_listed_once_where_it_first_stood() {
    let c = config(&["ci"], &[]);
    let used = themes(&["b", "a", "b"]);
    assert_eq!(names(&known_themes(&c, &used)), ["b", "a", "ci"]);
}

proptest! {
    /// Nothing is lost, invented or repeated, and what is in use keeps its order.
    #[test]
    fn known_themes_are_exactly_those_in_use_and_the_configs(
        used in prop::collection::vec("[a-e]{1,2}", 0..12),
        configured in prop::collection::btree_set("[a-e]{1,2}", 1..8),
    ) {
        let configured: Vec<&str> = configured.iter().map(String::as_str).collect();
        let c = config(&configured, &configured[..1]);
        let used: Vec<&str> = used.iter().map(String::as_str).collect();
        let got = known_themes(&c, &themes(&used));
        let mut expected: Vec<&str> = Vec::new();
        for t in used.iter().chain(&configured) {
            if !expected.contains(t) {
                expected.push(t);
            }
        }
        prop_assert_eq!(names(&got), expected);
    }
}

/// REP-0014 PR 2: which Themes are close, and what a new one is marked with.
mod new_ones {
    use super::{names, themes};
    use proptest::prelude::*;
    use repertoire_core::limits::MAX_CLOSE_THEMES;
    use repertoire_core::{Theme, close_themes, new_themes};

    fn close<'a>(theme: &str, others: &'a [Theme]) -> Vec<&'a str> {
        close_themes(&themes(&[theme])[0], others)
            .into_iter()
            .map(Theme::as_str)
            .collect()
    }

    /// Whether each is close to the other; closeness never depends on which
    /// of the two is new.
    fn pair(a: &str, b: &str) -> bool {
        let (ab, ba) = (
            !close(a, &themes(&[b])).is_empty(),
            !close(b, &themes(&[a])).is_empty(),
        );
        assert_eq!(ab, ba, "{a}/{b} is close one way only");
        ab
    }

    #[test]
    fn given_two_spellings_of_one_topic_then_they_are_close() {
        for (a, b) in [
            ("policy", "policies"),
            ("dependency", "dependencies"),
            ("retry", "retries"),
            ("retry", "retried"),
            ("library", "libraries"),
            ("cache", "caching"),
            ("release", "releasing"),
            ("deploys", "deployment"),
            ("config", "configuration"),
            ("test", "testing"),
            ("run", "running"),
            ("flaky-tests", "test-flakes"),
            ("flakytests", "flaky-tests"),
            ("flaky-tests", "flaky-test"),
            ("cookie", "cookies"),
            ("payments", "payments-flow"),
            ("authentication", "authentcation"),
            ("authentication", "authenticatoin"),
        ] {
            assert!(pair(a, b), "{a}/{b}");
        }
    }

    /// The Owner reads the form for these: a Theme that looks like a listed
    /// one must never be called "none found spelled alike".
    #[test]
    fn given_a_misspelling_or_look_alike_of_a_listed_theme_then_it_is_close() {
        for (a, b) in [
            // The slip is in the ending, or the cut-down word is short.
            ("testlng", "testing"),
            ("tesitng", "testing"),
            ("tsting", "testing"),
            ("test1ng", "testing"),
            ("testung", "testing"),
            ("t3sting", "testing"),
            ("h0sting", "hosting"),
            ("host1ng", "hosting"),
            ("h0st1ng", "hosting"),
            ("cach1ng", "caching"),
            ("depl0ys", "deploys"),
            // Short words, by look-alikes only.
            ("t0ken", "tokens"),
            ("h0st", "hosting"),
            ("ru1es", "rules"),
            ("te5ts", "tests"),
            // In one word of several.
            ("testlng-notes", "testing"),
            ("slow-h0sting", "hosting-costs"),
        ] {
            assert!(pair(a, b), "{a}/{b}");
        }
    }

    #[test]
    fn given_two_topics_with_like_spellings_then_they_are_not_close() {
        for (a, b) in [
            ("ci", "cd"),
            ("hosting", "testing"),
            ("testing", "typing"),
            ("merging", "messaging"),
            ("release", "relations"),
            ("rules", "roles"),
            ("caching", "hashing"),
            ("logging", "login"),
            ("v10", "v100"),
            ("ci-cost", "ci-speed"),
            ("model", "modal"),
            // One letter apart, both with their ending: two topics.
            ("hosting", "posting"),
            ("hosting", "costing"),
            ("testing", "nesting"),
            ("linting", "listing"),
            ("linting", "linking"),
            ("parsing", "passing"),
            ("batching", "matching"),
            ("patches", "batches"),
            ("locking", "mocking"),
            ("scoping", "scoring"),
            // Digits that are numbers, not letters.
            ("v1", "vi"),
            ("s3", "s5"),
            ("ipv4", "ipv6"),
            ("ip10", "ip100"),
        ] {
            assert!(!pair(a, b), "{a}/{b}");
        }
    }

    /// Known limits of a rule about spelling, pinned so nobody thinks they work.
    #[test]
    fn accepted_misses_and_false_alarms() {
        for (a, b) in [
            ("embed", "embeddings"),
            ("alias", "aliases"),
            ("docs", "documentation"),
            ("ci", "continuous-integration"),
            // A wrong letter in a short word: the same as `hosting`/`posting`.
            ("tedting", "testing"),
            ("tokan", "token"),
        ] {
            assert!(!pair(a, b), "now caught: {a}/{b}");
        }
        for (a, b) in [
            ("content", "context"),
            ("state", "stats"),
            ("roles", "rolling"),
            ("review", "preview"),
            ("tracing", "tracking"),
            ("caching", "catching"),
            ("sending", "spending"),
            ("blocking", "locking"),
        ] {
            assert!(pair(a, b), "no longer marked: {a}/{b}");
        }
    }

    #[test]
    fn given_many_close_themes_then_the_best_three_come_first_and_equals_keep_their_order() {
        let others = themes(&[
            "load-tests",
            "test-data",
            "flaky",
            "ci",
            "flakytests",
            "test-flakes",
        ]);
        // The same letters, then one inside the other, then a shared word.
        assert_eq!(
            close("flaky-tests", &others),
            ["flakytests", "flaky", "load-tests"]
        );
        assert_eq!(close("flaky-tests", &others).len(), MAX_CLOSE_THEMES);
    }

    /// Written as one word, a Theme is compared whole and never by how it
    /// starts, so a real respelling goes before a Theme it only begins with.
    #[test]
    fn given_joined_words_then_only_the_whole_counts_as_the_same_theme() {
        let others = themes(&["context", "contextlimit"]);
        assert_eq!(
            close("context-limits", &others),
            ["contextlimit", "context"]
        );
    }

    #[test]
    fn given_a_known_theme_then_it_is_not_new() {
        let known = themes(&["testing", "ci"]);
        assert!(new_themes(&themes(&["ci", "testing"]), &known, &[(1, &known)]).is_empty());
    }

    #[test]
    fn given_new_themes_then_each_has_its_place_its_close_known_ones_and_nothing_it_shares_with_none()
     {
        let known = themes(&["testing", "ci"]);
        let new = new_themes::<u8>(&themes(&["ci", "flaky-tests", "deploys"]), &known, &[]);
        assert_eq!(new.len(), 2);
        assert_eq!((new[0].position, new[0].theme.as_str()), (2, "flaky-tests"));
        assert_eq!(names(&new[0].close_to), ["testing"]);
        assert_eq!((new[1].position, new[1].theme.as_str()), (3, "deploys"));
        assert!(new[1].close_to.is_empty() && new[1].also_new_on.is_empty());
        assert_eq!(new[1].also_new_on_more, 0);
    }

    /// The first import into an empty Library: no list to be close to, so
    /// the Proposals point at each other.
    #[test]
    fn given_no_known_themes_then_close_new_ones_beside_each_other_point_at_each_other() {
        let all = [
            themes(&["flaky-tests"]),
            themes(&["test-flakes"]),
            themes(&["flaky-test"]),
            themes(&["hosting"]),
        ];
        for own in 0..3 {
            let beside: Vec<_> = (0..4)
                .filter(|i| *i != own)
                .map(|i| (i, &all[i][..]))
                .collect();
            let new = new_themes(&all[own], &[], &beside);
            let mut on: Vec<usize> = new[0].also_new_on.iter().map(|(i, _)| *i).collect();
            on.sort_unstable();
            assert_eq!(on, (0..3).filter(|i| *i != own).collect::<Vec<_>>());
        }
    }

    #[test]
    fn given_a_theme_beside_that_is_known_then_it_is_not_said_to_be_also_new() {
        let known = themes(&["testing"]);
        let beside = themes(&["testing"]);
        let new = new_themes(&themes(&["flaky-tests"]), &known, &[(1, &beside)]);
        assert_eq!(names(&new[0].close_to), ["testing"]);
        assert!(new[0].also_new_on.is_empty());
    }

    #[test]
    fn given_more_than_three_beside_then_the_closest_three_are_named_and_the_rest_counted() {
        let shared = themes(&["load-tests"]);
        let same = themes(&["hosting", "flaky-tests"]);
        let beside: Vec<(usize, &[Theme])> = vec![
            (1, &shared),
            (2, &shared),
            (3, &shared),
            (4, &shared),
            (5, &same),
        ];
        let new = new_themes(&themes(&["flaky-tests"]), &[], &beside);
        let on: Vec<(usize, &str)> = new[0]
            .also_new_on
            .iter()
            .map(|(i, t)| (*i, t.as_str()))
            .collect();
        assert_eq!(
            on,
            [(5, "flaky-tests"), (1, "load-tests"), (2, "load-tests")]
        );
        assert_eq!(new[0].also_new_on_more, 2);
    }

    proptest! {
        /// Only Themes it was given, each once, at most three, for any slug.
        #[test]
        fn close_themes_answers_only_what_it_was_given(
            theme in "[a-z0-9]([a-z0-9-]{0,12}[a-z0-9])?",
            others in prop::collection::btree_set("[a-z0-9]([a-z0-9-]{0,12}[a-z0-9])?", 0..12),
        ) {
            let others: Vec<&str> = others.iter().map(String::as_str).collect();
            let list = themes(&others);
            let got = close(&theme, &list);
            prop_assert!(got.len() <= MAX_CLOSE_THEMES);
            prop_assert!(got.iter().all(|t| others.contains(t)));
            let mut once = got.clone();
            once.dedup();
            prop_assert_eq!(once, got);
        }

        /// A Theme is always close to itself, however odd its spelling.
        #[test]
        fn a_theme_is_close_to_itself(theme in "[a-z0-9]([a-z0-9-]{0,12}[a-z0-9])?") {
            let list = themes(&[&theme]);
            prop_assert_eq!(close(&theme, &list), vec![theme.as_str()]);
        }
    }
}
