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
