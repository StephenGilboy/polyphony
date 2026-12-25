//! D-451 through the exports that take what published Lessons use: the sites
//! they link to, read again as the core reads them (REP-0021 PR 2a).
#![cfg(not(target_arch = "wasm32"))]

use repertoire_core::limits::MAX_USED_SITES;
use repertoire_wasm::{framed_proposal, propose};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

/// The sample config with these Evidence hosts.
fn config(hosts: &[&str]) -> String {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_default();
    v["evidence_hosts"] = json!(hosts);
    v.to_string()
}

/// A stored Proposal with one link to `host`, from when the config named it.
fn stored(host: &str) -> String {
    let proposal = json!({
        "title": "Baseline first",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["ci"],
        "basis": "measured",
        "evidence": [{ "link": format!("https://{host}/a") }],
        "source_label": "Example project",
        "happened": "2026-12"
    });
    let context = json!({
        "tool_names": [],
        "client_name": null,
        "client_id": "client-1",
        "random": "00000000000000ff",
        "today": "2026-12-25",
        "environment": "local"
    });
    let out = propose(
        &config(&[host]),
        &proposal.to_string(),
        "[]",
        "[]",
        &context.to_string(),
    );
    let out: Value = serde_json::from_str(&out).unwrap_or_default();
    out["value"]["stored"]
        .as_str()
        .unwrap_or_else(|| unreachable!("proposed: {out}"))
        .to_owned()
}

fn framed(host: &str, used: &str) -> Value {
    let out = framed_proposal(CONFIG, &stored(host), "[]", used, "local");
    serde_json::from_str(&out).unwrap_or_default()
}

fn text(host: &str, sites: &[&str]) -> String {
    let used = json!({ "themes": [], "labels": [], "sites": sites }).to_string();
    let out = framed(host, &used);
    out["value"]["text"]
        .as_str()
        .unwrap_or_else(|| unreachable!("framed: {out}"))
        .to_owned()
}

#[test]
fn given_a_link_to_a_site_nothing_names_then_it_is_marked_with_the_close_one() {
    assert!(
        text("githib.com", &["docs.example.net"])
            .ends_with("\nNew site: githib.com (close to: github.com)")
    );
}

#[test]
fn given_a_site_in_use_in_either_spelling_then_it_is_not_marked() {
    for used in ["docs.example.net", "www.docs.example.net"] {
        assert!(!text("www.docs.example.net", &[used]).contains("New site"));
    }
}

#[test]
fn security_given_sites_not_as_the_core_reads_them_then_refused_by_place_with_nothing_from_them() {
    let error = |used: &str| framed("github.com", used)["error"].clone();
    for bad in [
        r#"{"themes":[],"labels":[]}"#,
        r#"{"themes":[],"labels":[],"sites":null}"#,
        r#"{"themes":[],"labels":[],"sites":[1]}"#,
        r#"{"themes":[],"labels":[],"sites":[],"hosts":[]}"#,
    ] {
        assert_eq!(
            error(bad),
            json!({ "type": "InvalidWire", "detail": { "argument": "used" } }),
            "{bad}"
        );
    }
    let sites = |list: &Value| json!({ "themes": [], "labels": [], "sites": list }).to_string();
    for bad in [
        "zqmark",
        "https://zqmark.org",
        "zqmark.org/a",
        "Zqmark.org",
        "",
    ] {
        assert_eq!(
            error(&sites(&json!(["example.org", bad]))),
            json!({ "type": "StoredInvalid", "detail": { "argument": "used", "index": 1 } }),
            "{bad}"
        );
    }
}

#[test]
fn given_the_most_sites_the_longest_each_then_read_and_one_more_is_too_large() {
    // 253 characters, the longest a host may be.
    let tail = format!(
        "{}.{}.{}.org",
        "a".repeat(63),
        "b".repeat(63),
        "c".repeat(63)
    );
    let sites: Vec<String> = (0..=MAX_USED_SITES)
        .map(|i| format!("{i:0>57}.{tail}"))
        .collect();
    assert_eq!(sites[0].len(), 253);
    let used = |n: usize| json!({ "themes": [], "labels": [], "sites": sites[..n] }).to_string();
    assert_eq!(
        framed("github.com", &used(MAX_USED_SITES))["ok"],
        json!(true)
    );
    let short: Vec<String> = (0..=MAX_USED_SITES).map(|i| format!("s{i}.org")).collect();
    let used = json!({ "themes": [], "labels": [], "sites": short }).to_string();
    assert_eq!(
        framed("github.com", &used)["error"],
        json!({ "type": "TooLarge", "detail": { "argument": "used" } })
    );
}
