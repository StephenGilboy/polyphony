//! D-451 through the exports that take what published Lessons use: the sites
//! they link to, read again as the core reads them (REP-0021 PR 2a), and
//! the sites the Owner confirms before a Lesson is published (PR 2b) or
//! widened, the list's marks (PR 2c), and which new ones `propose` takes
//! (PR 3).
#![cfg(not(target_arch = "wasm32"))]

use repertoire_core::limits::{MAX_EVIDENCE, MAX_USED_LABELS, MAX_USED_SITES};
use repertoire_wasm::{
    approval, approval_form, audience_change, framed_proposal, proposal_summary, propose, publish,
    rewiden,
};
use serde_json::{Value, json};

/// The Owner's own import, with no agent's Proposal beside it, as an
/// `OriginWire`.
const IMPORTED: &str = r#"{"made_by":"import","agents":[]}"#;

const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

const NOTHING: &str = r#"{"themes":[],"labels":[],"sites":[]}"#;

/// The sample config with these Evidence hosts.
fn config(hosts: &[&str]) -> String {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_default();
    v["evidence_hosts"] = json!(hosts);
    v.to_string()
}

/// What `propose` answers for a Proposal with one link to `host`, beside what
/// is `used`.
fn proposed(config: &str, host: &str, label: &str, used: &str) -> Value {
    let proposal = json!({
        "title": "Baseline first",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["ci"],
        "basis": "measured",
        "evidence": [{ "link": format!("https://{host}/a") }],
        "source_label": label,
        "happened": "2026-12"
    });
    let context = json!({
        "tool_names": ["repertoire.approve"],
        "client_name": null,
        "client_id": "client-1",
        "random": "00000000000000ff",
        "today": "2026-12-25",
        "environment": "local",
        "made_by": "import"
    });
    let out = propose(
        config,
        &proposal.to_string(),
        "[]",
        used,
        &context.to_string(),
    );
    serde_json::from_str(&out).unwrap_or_default()
}

/// A stored Proposal with one link to `host`, from when the config named it.
fn stored(host: &str) -> String {
    let out = proposed(&config(&[host]), host, "Example project", NOTHING);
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

// ------------------------------------------------- confirming (PR 2b)

/// A `LabelsWire` with these sites in use and on public Lessons.
fn in_use(used: &[&str], public: &[&str]) -> String {
    json!({ "used": [], "public": [], "used_sites": used, "public_sites": public }).to_string()
}

/// A site confirmed in a new site's box.
fn new(site: &str) -> Value {
    json!({ "site": site, "kind": "new" })
}

fn approved(host: &str, audience: &str, labels: &str) -> Value {
    let out = approval(CONFIG, &stored(host), audience, "[]", labels, "local");
    serde_json::from_str(&out).unwrap_or_default()
}

fn published(host: &str, labels: &str, sites: &Value) -> Value {
    published_as(host, "public", labels, sites)
}

fn published_as(host: &str, audience: &str, labels: &str, sites: &Value) -> Value {
    let hash = &approved(host, audience, &in_use(&[], &[]))["value"]["hash"];
    let context = json!({
        "tool_names": [],
        "client_name": null,
        "client_id": "client-1",
        "random": "00000000000000ff",
        "today": "2026-12-25",
        "environment": "local",
        "made_by": "import"
    });
    let confirmed = json!({ "hash": hash, "security": false, "source": false, "sites": sites });
    let out = publish(
        CONFIG,
        &stored(host),
        audience,
        &confirmed.to_string(),
        "[]",
        labels,
        &context.to_string(),
    );
    serde_json::from_str(&out).unwrap_or_default()
}

#[test]
fn security_given_a_new_site_then_publish_refuses_without_its_name() {
    let refused = json!({
        "type": "Refused",
        "detail": {
            "argument": "confirmed",
            "problems": [{ "path": "$", "rule": "site_unconfirmed" }]
        }
    });
    let docs = &["docs.example.net"][..];
    for labels in [in_use(&[], &[]), in_use(docs, &[])] {
        for sites in [json!([]), json!([new("example.net")])] {
            assert_eq!(
                published("docs.example.net", &labels, &sites)["error"],
                refused
            );
        }
        assert_eq!(
            published(
                "docs.example.net",
                &labels,
                &json!([new("docs.example.net")])
            )["ok"],
            true
        );
    }
    assert_eq!(
        published("docs.example.net", &in_use(docs, docs), &json!([]))["ok"],
        true
    );
    // A tick that said only "not public" covers the site while it is known.
    let ticked = json!([{ "site": "docs.example.net", "kind": "not_public" }]);
    assert_eq!(
        published("docs.example.net", &in_use(docs, &[]), &ticked)["ok"],
        true
    );
    assert_eq!(
        published("docs.example.net", &in_use(&[], &[]), &ticked)["error"],
        refused
    );
}

#[test]
fn given_a_form_for_a_new_site_then_its_item_names_the_site_and_its_box() {
    let form = |used: &str| -> Value {
        let list = json!([stored("docs.example.net")]).to_string();
        let out = approval_form(CONFIG, &list, "[]", used, used, IMPORTED, "local");
        serde_json::from_str::<Value>(&out).unwrap_or_default()["value"]["items"][0].clone()
    };
    assert_eq!(
        form(r#"{"themes":[],"labels":[],"sites":[]}"#)["sites"],
        json!([{ "site": "docs.example.net", "field": "site_1", "kind": "new" }])
    );
    let known = form(r#"{"themes":[],"labels":[],"sites":["docs.example.net"]}"#);
    assert_eq!(known["publish"], "publish_1");
    assert_eq!(known.get("sites"), None);
}

#[test]
fn security_given_confirmed_sites_out_of_shape_then_refused_with_nothing_from_them() {
    let error =
        |sites: &Value| published("docs.example.net", &in_use(&[], &[]), sites)["error"].clone();
    let six: Vec<String> = (0..=MAX_EVIDENCE).map(|i| format!("s{i}.org")).collect();
    let six: Vec<Value> = six.iter().map(|s| new(s)).collect();
    for bad in [
        json!(null),
        json!("docs.example.net"),
        json!([1]),
        json!(["docs.example.net"]),
        json!([["docs.example.net", "new"]]),
        json!([{ "site": "docs.example.net" }]),
        json!([{ "site": "docs.example.net", "kind": "zqmark" }]),
        json!([{ "site": "docs.example.net", "kind": "new", "field": "site_1" }]),
        json!([new("docs.example.net"), new("https://zqmark.org")]),
        json!([new("Docs.example.net")]),
        json!(six),
    ] {
        assert_eq!(
            error(&bad),
            json!({ "type": "InvalidWire", "detail": { "argument": "confirmed" } }),
            "{bad}"
        );
    }
}

/// The stored Record of a Lesson of the Owner's with one link to `host`.
fn owners(host: &str) -> String {
    let out = published_as(host, "owner", &in_use(&[], &[]), &json!([new(host)]));
    out["value"]["stored_record"]
        .as_str()
        .unwrap_or_else(|| unreachable!("published: {out}"))
        .to_owned()
}

/// `public` as an `InUseWire` with these sites.
fn sites_in_use(sites: &[&str]) -> String {
    json!({ "themes": [], "labels": [], "sites": sites }).to_string()
}

fn widen_form(record: &str, public: &str) -> Value {
    let out = audience_change(CONFIG, record, "public", public, "local");
    serde_json::from_str::<Value>(&out).unwrap_or_default()["value"]["form"].clone()
}

fn widened(record: &str, public: &str, sites: &Value) -> Value {
    let hash = &widen_form(record, &sites_in_use(&[]))["hash"];
    let confirmed = json!({ "hash": hash, "sites": sites }).to_string();
    let out = rewiden(CONFIG, record, "public", &confirmed, public, "local");
    serde_json::from_str(&out).unwrap_or_default()
}

#[test]
fn security_given_a_site_nothing_public_shows_then_rewiden_refuses_without_its_name() {
    let docs = "docs.example.net";
    let l = owners(docs);
    let nothing = sites_in_use(&[]);
    assert_eq!(
        widen_form(&l, &nothing)["sites"],
        json!([{ "site": docs, "field": "site_1", "kind": "not_public" }])
    );
    for sites in [json!([]), json!([new("example.net")])] {
        assert_eq!(
            widened(&l, &nothing, &sites)["error"],
            json!({
                "type": "Refused",
                "detail": {
                    "argument": "confirmed",
                    "problems": [{ "path": "$", "rule": "site_unconfirmed" }]
                }
            })
        );
    }
    for kind in ["new", "not_public"] {
        let ticked = json!([{ "site": docs, "kind": kind }]);
        assert_eq!(widened(&l, &nothing, &ticked)["ok"], true, "{kind}");
    }
    // Once a public Lesson links to it, no box and no tick.
    let public = sites_in_use(&[docs]);
    assert_eq!(widen_form(&l, &public).get("sites"), None);
    assert_eq!(widened(&l, &public, &json!([]))["ok"], true);
}

#[test]
fn security_given_a_widening_confirmed_out_of_shape_then_refused_with_nothing_from_it() {
    let l = owners("docs.example.net");
    let six: Vec<Value> = (0..=MAX_EVIDENCE)
        .map(|i| new(&format!("s{i}.org")))
        .collect();
    for bad in [
        json!(null),
        json!([["docs.example.net", "new"]]),
        json!([{ "site": "docs.example.net" }]),
        json!([{ "site": "docs.example.net", "kind": "zqmark" }]),
        json!([new("https://zqmark.org")]),
        json!(six),
    ] {
        assert_eq!(
            widened(&l, &sites_in_use(&[]), &bad)["error"],
            json!({ "type": "InvalidWire", "detail": { "argument": "confirmed" } }),
            "{bad}"
        );
    }
    let out = rewiden(
        CONFIG,
        &l,
        "public",
        &json!(["0".repeat(64), []]).to_string(),
        &sites_in_use(&[]),
        "local",
    );
    assert!(out.contains("InvalidWire"), "{out}");
}

#[test]
fn security_given_a_link_to_a_new_site_then_the_summary_gives_its_place_and_close_ones_only() {
    let summary = |sites: &[&str]| {
        let used = sites_in_use(sites);
        let host = stored("githib.com");
        proposal_summary(CONFIG, &host, "[]", "[]", &used, "[]", "local")
    };
    let new_sites = |out: &str| {
        serde_json::from_str::<Value>(out).unwrap_or_default()["value"]["new_sites"].clone()
    };
    let out = summary(&["docs.example.net"]);
    assert_eq!(
        new_sites(&out),
        json!([{ "position": 1, "close_to": ["github.com"] }])
    );
    assert!(!out.contains("githib"), "{out}");
    assert_eq!(new_sites(&summary(&["www.githib.com"])), json!([]));
}

#[test]
fn security_given_sites_in_labels_not_as_the_core_reads_them_then_refused_by_place() {
    let error = |labels: &str| approved("github.com", "public", labels)["error"].clone();
    for bad in [
        r#"{"used":[],"public":[]}"#,
        r#"{"used":[],"public":[],"used_sites":[]}"#,
        r#"{"used":[],"public":[],"used_sites":[],"public_sites":null}"#,
    ] {
        assert_eq!(
            error(bad),
            json!({ "type": "InvalidWire", "detail": { "argument": "labels" } }),
            "{bad}"
        );
    }
    let tampered =
        json!({ "type": "StoredInvalid", "detail": { "argument": "labels", "index": 1 } });
    let bad = &["example.org", "zqmark"][..];
    assert_eq!(error(&in_use(bad, &[])), tampered);
    assert_eq!(error(&in_use(&[], bad)), tampered);
    let many: Vec<String> = (0..=MAX_USED_SITES).map(|i| format!("s{i}.org")).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    assert_eq!(
        error(&in_use(&[], &many)),
        json!({ "type": "TooLarge", "detail": { "argument": "labels" } })
    );
}

#[test]
fn given_the_most_labels_and_sites_the_longest_each_then_labels_are_read() {
    let label = |i: usize| format!("{i:0>3}{}", "\u{1F600}".repeat(57));
    let labels: Vec<String> = (0..MAX_USED_LABELS).map(label).collect();
    let tail = format!("{0}.{0}.{0}.org", "a".repeat(63));
    let sites: Vec<String> = (0..MAX_USED_SITES)
        .map(|i| format!("{i:0>57}.{tail}"))
        .collect();
    let all =
        json!({ "used": labels, "public": labels, "used_sites": sites, "public_sites": sites });
    assert_eq!(
        approved("github.com", "public", &all.to_string())["ok"],
        true
    );
    // Five confirmed names, the longest each.
    let five: Vec<Value> = sites[..MAX_EVIDENCE]
        .iter()
        .map(|s| json!({ "site": s, "kind": "not_public" }))
        .collect();
    assert_eq!(
        published("github.com", &in_use(&[], &[]), &json!(five))["ok"],
        true
    );
}

// ------------------------------------------------------------ PR 3: propose

/// The sample config with no `evidence_hosts` at all.
fn no_hosts() -> String {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_default();
    if let Some(o) = v.as_object_mut() {
        o.remove("evidence_hosts");
    }
    v.to_string()
}

fn refused(rules: &[(&str, &str)]) -> Value {
    let problems: Vec<Value> = rules
        .iter()
        .map(|(path, rule)| json!({ "path": path, "rule": rule }))
        .collect();
    json!({ "type": "Refused", "detail": { "argument": "proposal", "problems": problems } })
}

#[test]
fn given_a_site_nothing_names_then_propose_takes_it_also_with_no_starting_sites() {
    for config in [CONFIG.to_owned(), config(&[]), no_hosts()] {
        let out = proposed(&config, "docs.example.net", "Example project", NOTHING);
        assert_eq!(out["ok"], true, "{out}");
    }
}

#[test]
fn security_given_a_new_site_out_of_shape_or_refused_by_a_net_then_named_by_its_place_only() {
    for (host, rule) in [
        ("xn--githb-n4a.com", "site_shape"),
        ("wiki.corp", "site_shape"),
        ("repertoire.approve", "tool_name"),
        ("projectplaceholder.org", "private_term"),
    ] {
        let out = proposed(CONFIG, host, "Example project", NOTHING);
        assert_eq!(out["error"], refused(&[("$.evidence[0].link", rule)]));
    }
    let used = sites_in_use(&["wiki.corp"]);
    let out = proposed(CONFIG, "wiki.corp", "Example project", &used);
    assert_eq!(out["ok"], true, "on a Lesson already");
}

#[test]
fn given_a_label_and_a_site_both_out_of_shape_then_both_are_named() {
    let out = proposed(CONFIG, "wiki.corp", "Harbor (map)", NOTHING);
    assert_eq!(
        out["error"],
        refused(&[
            ("$.source_label", "label_shape"),
            ("$.evidence[0].link", "site_shape"),
        ])
    );
}

#[test]
fn security_given_sites_in_use_not_as_the_core_reads_them_then_propose_refuses_by_place() {
    let used = sites_in_use(&["github.com", "zqmark"]);
    let out = proposed(CONFIG, "github.com", "Example project", &used);
    assert_eq!(
        out["error"],
        json!({ "type": "StoredInvalid", "detail": { "argument": "used", "index": 1 } })
    );
}
