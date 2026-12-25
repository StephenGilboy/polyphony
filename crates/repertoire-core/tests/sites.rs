#![allow(missing_docs)]
//! Evidence sites grow from published Lessons (REP-0021 PR 2a, D-451): which
//! sites are known, which known ones a new site is close to, and the marks
//! `framed_proposal` puts under a link to a new one.

use proptest::prelude::*;
use repertoire_core::limits::MAX_CLOSE_SITES;
use repertoire_core::{
    ClientLabel, Date, Host, HttpsUrl, NetInput, ProposalRef, RepertoireConfig, Site,
    StoredProposal, check_config, check_proposal, close_sites, framed_proposal, known_sites,
    new_sites,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

fn config(hosts: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["evidence_hosts"] = json!(hosts);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

fn site(host: &str) -> Site {
    Site::check(host).unwrap_or_else(|_| unreachable!("a host: {host}"))
}

fn sites(hosts: &[&str]) -> Vec<Site> {
    hosts.iter().map(|h| site(h)).collect()
}

fn names(sites: &[Site]) -> Vec<&str> {
    sites.iter().map(Site::as_str).collect()
}

/// Whether two sites are close, which must not depend on which is new.
fn close(a: &str, b: &str) -> bool {
    let one_way = |x: &str, y: &str| !close_sites(&site(x), &[site(y)]).is_empty();
    assert_eq!(one_way(a, b), one_way(b, a), "{a} and {b}");
    one_way(a, b)
}

/// A stored Proposal with this Evidence, from when the config named every
/// host its links have.
fn stored(evidence: &Value) -> StoredProposal {
    let hosts: std::collections::BTreeSet<String> = evidence
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| HttpsUrl::check(e["link"].as_str()?).ok())
        .map(|u| u.host().to_owned())
        .collect();
    let hosts: Vec<&str> = hosts.iter().map(String::as_str).collect();
    let v = json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["testing"],
        "basis": "measured",
        "evidence": evidence,
        "source_label": "Example project",
        "happened": "2026-12",
        "supersedes": [],
    });
    let nets = NetInput { tool_names: &[] };
    let proposal = check_proposal(v.to_string().as_bytes(), &config(&hosts), &nets)
        .unwrap_or_else(|e| unreachable!("{e:?}"));
    StoredProposal::new(
        proposal,
        ProposalRef::from_random(1),
        ClientLabel::from_name(None, "c_9", &nets),
        Date::parse("2026-12-25").unwrap_or_else(|_| unreachable!("a day")),
    )
}

fn framed(evidence: &Value, hosts: &[&str], used: &[&str]) -> String {
    let p = stored(evidence);
    framed_proposal(&config(hosts), &p, &[], &[], &[], &sites(used))
}

// ------------------------------------------------------------- one site

#[test]
fn a_name_with_www_in_front_is_the_same_site() {
    assert_eq!(site("www.example.org"), site("example.org"));
    assert_eq!(site("www.example.org").as_str(), "example.org");
}

#[test]
fn only_one_www_is_dropped_and_never_down_to_a_bare_ending() {
    assert_eq!(site("www.www.example.org").as_str(), "www.example.org");
    assert_eq!(site("www.org").as_str(), "www.org");
    assert_eq!(site("www2.example.org").as_str(), "www2.example.org");
}

#[test]
fn a_subdomain_is_a_site_of_its_own() {
    assert_ne!(site("docs.example.org"), site("example.org"));
}

#[test]
fn what_is_not_a_host_is_not_a_site() {
    for bad in ["", "example", "Example.org", "example.org/a", "10.0.0.1"] {
        assert!(Site::check(bad).is_err(), "{bad}");
    }
}

#[test]
fn the_known_sites_are_those_in_use_then_the_configs_each_once() {
    let known = known_sites(
        &config(&["www.github.com", "example.org", "docs.rs"]),
        &sites(&["example.com", "www.example.org", "example.com"]),
    );
    assert_eq!(
        names(&known),
        ["example.com", "example.org", "github.com", "docs.rs"]
    );
}

#[test]
fn an_empty_library_and_no_starting_sites_know_nothing() {
    assert!(known_sites(&config(&[]), &[]).is_empty());
}

// ------------------------------------------------------------- closeness

#[test]
fn security_a_look_alike_of_a_known_site_is_close_to_it() {
    for (new, known) in [
        ("githib.com", "github.com"),
        ("github.io", "github.com"),
        ("mygithub.com", "github.com"),
        ("docs.github.com", "github.com"),
        ("github.com.example.org", "github.com"),
        ("cloudflare-docs.com", "developers.cloudflare.com"),
        ("cloudflare.com.example.org", "developers.cloudflare.com"),
        ("cloudflare.example.org", "developers.cloudflare.com"),
        ("github-login.com", "docs.github.com"),
        ("shop.example.co.uk", "example.org"),
        ("ncsc-login.com", "ncsc.gov.uk"),
        ("example-login.org", "example.com.au"),
        ("go-login.dev", "pkg.go.dev"),
        ("w3-login.org", "drafts.w3.org"),
        // `gov` is part of the ending only under a country's.
        ("gov-login.org", "data.gov.info"),
        // Digits read as letters, also inside a longer word.
        ("g1thub.com", "github.com"),
        ("myg1thub.com", "github.com"),
        // One wrong letter, also where a Theme's word would lose its ending.
        ("goagle.com", "google.com"),
        ("apacke.org", "apache.org"),
        ("modejs.org", "nodejs.org"),
        ("orakle.com", "docs.oracle.com"),
        // The same with a word beside it.
        ("goagle-login.com", "google.com"),
        // A dropped letter leaves five.
        ("githb.com", "github.com"),
        // A slip in a short word of a longer name.
        ("rust-lamg.org", "doc.rust-lang.org"),
        ("rustlamg.org", "rust-lang.org"),
        // A main label of two words, whole or written as one.
        ("rust-lang-docs.org", "doc.rust-lang.org"),
        ("therustlang.org", "doc.rust-lang.org"),
    ] {
        assert!(close(new, known), "{new} beside {known}");
    }
}

#[test]
fn sites_that_share_only_a_common_word_or_an_ending_are_not_close() {
    for (a, b) in [
        ("docs.example.org", "docs.sample.net"),
        ("docs.example.org", "docs.go.dev"),
        ("one.co.uk", "two.co.uk"),
        ("one.com.au", "two.com.au"),
        ("one.gov.uk", "two.gov.uk"),
        ("example.org", "sample.org"),
    ] {
        assert!(!close(a, b), "{a} beside {b}");
    }
}

/// What the rule misses, listed in the plan. The mark is a hint beside the
/// site's own name, which the Owner still reads.
#[test]
fn the_known_misses_stay_the_ones_the_plan_lists() {
    for (new, known) in [
        // A slip in a name under six letters.
        ("rnust.org", "rust.org"),
        ("rediz.io", "redis.io"),
        // A slip inside a longer word.
        ("mygithib.com", "github.com"),
        // A main name under five letters written into a longer word.
        ("ietflogin.org", "ietf.org"),
        // Two letters that look like one.
        ("exarnple.org", "example.org"),
        // A country's own second-level ending the rule doesn't list.
        ("nic-login.com", "nic.go.jp"),
        ("sat-login.com", "sat.gob.mx"),
        // A slipped name with a hyphen, as a subdomain of another site.
        ("rust-lamg.org.sample.net", "rust-lang.org"),
    ] {
        assert!(!close(new, known), "{new} beside {known}");
    }
    // The same endings make unrelated sites close.
    assert!(close("one.go.jp", "two.go.jp"));
    assert!(close("one.gob.mx", "two.gob.mx"));
}

#[test]
fn close_sites_come_best_first_and_at_most_three() {
    let known = sites(&[
        "mygithub.com",
        "github-status.com",
        "sample.net",
        "github.io",
        "gist.github.com",
    ]);
    let close: Vec<&str> = close_sites(&site("github.com"), &known)
        .into_iter()
        .map(Site::as_str)
        .collect();
    // The same words, then those holding all of them in the order given;
    // the one that only has the letters is fourth, and left out.
    assert_eq!(close, ["github.io", "github-status.com", "gist.github.com"]);
    assert_eq!(close.len(), MAX_CLOSE_SITES);
}

#[test]
fn new_sites_have_their_place_among_all_the_evidence() {
    let p = stored(&json!([
        {"link": "https://example.org/a"},
        {"described": "A log line."},
        {"link": "https://www.docs.example.net/b"},
    ]));
    let new = new_sites(&p.proposal().text().evidence, &sites(&["example.org"]));
    let [one] = &new[..] else {
        unreachable!("one new site: {new:?}")
    };
    assert_eq!((one.position, one.site.as_str()), (3, "docs.example.net"));
    assert_eq!(names(&one.close_to), ["example.org"]);
}

// ------------------------------------------------- the marks in the text

#[test]
fn security_the_framed_proposal_marks_each_new_site_under_its_own_link() {
    let text = framed(
        &json!([
            {"link": "https://github.com/a/b"},
            {"link": "https://githib.com/a/b?c=d#e"},
            {"described": "A log line."},
            {"link": "https://www.docs.sample.net"},
        ]),
        &["github.com"],
        &[],
    );
    assert!(
        text.ends_with(
            "\nEvidence (https link):\n  github.com/a/b\
             \nEvidence (https link):\n  githib.com/a/b?c=d#e\
             \nNew site: githib.com (close to: github.com)\
             \nEvidence:\n  A log line.\
             \nEvidence (https link):\n  docs.sample.net\
             \nNew site: docs.sample.net (none found spelled alike)"
        ),
        "{text}"
    );
}

#[test]
fn a_site_on_a_published_lesson_or_in_the_config_is_not_marked() {
    let link = json!([{"link": "https://www.docs.example.org/a"}]);
    assert!(framed(&link, &[], &[]).contains("\nNew site: docs.example.org ("));
    assert!(!framed(&link, &[], &["docs.example.org"]).contains("New site"));
    assert!(!framed(&link, &["docs.example.org"], &[]).contains("New site"));
    // Its parent being known is not enough: each subdomain is its own site.
    assert!(
        framed(&link, &["example.org"], &[])
            .contains("\nNew site: docs.example.org (close to: example.org)")
    );
}

#[test]
fn the_mark_a_model_reads_asks_for_no_box() {
    let text = framed(&json!([{"link": "https://docs.example.org"}]), &[], &[]);
    assert!(!text.contains("box") && !text.contains("tick"), "{text}");
}

#[test]
fn a_known_site_that_would_read_as_a_link_is_not_named_and_takes_no_place() {
    let text = framed(
        &json!([{"link": "https://www-example-docs.org"}]),
        &[
            "www.www.example.org",
            "example.org",
            "example.net",
            "example.com",
        ],
        &[],
    );
    assert!(
        text.ends_with("(close to: example.org, example.net, example.com)"),
        "{text}"
    );
}

const HOST: &str = "[a-z0-9]([a-z0-9-]{0,6}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,6}[a-z0-9])?){0,3}\\.[a-z][a-z0-9]{0,5}";

proptest! {
    #[test]
    fn any_links_host_is_a_site(host in HOST, rest in "([/?#][a-z0-9/?#.@:-]{0,12})?") {
        let link = HttpsUrl::check(&format!("https://{host}{rest}"))
            .map_err(|r| TestCaseError::fail(format!("{r:?}")))?;
        prop_assert_eq!(Site::of_link(&link), site(&host));
        let named = Host::check(&host).map_err(|r| TestCaseError::fail(format!("{r:?}")))?;
        prop_assert_eq!(Site::of(&named), site(&host));
    }

    #[test]
    fn close_sites_are_known_ones_and_the_same_either_way_round(
        a in HOST,
        others in prop::collection::vec(HOST, 0..8),
    ) {
        let others: Vec<Site> = others.iter().map(|h| site(h)).collect();
        let near = close_sites(&site(&a), &others);
        prop_assert!(near.len() <= MAX_CLOSE_SITES);
        prop_assert!(near.iter().all(|s| others.contains(s)));
        for o in &others {
            close(&a, o.as_str());
        }
    }

    /// One letter added, dropped, changed or swapped with its neighbour, in
    /// a name of six letters or more, with or without a hyphen.
    #[test]
    fn security_one_slip_in_a_known_sites_name_is_close(
        main in "[a-z]{6,10}|[a-z]{2,5}-[a-z]{4,6}",
        sub in "([a-z]{1,8}\\.)?",
        at in any::<prop::sample::Index>(),
        letter in prop::char::ranges(vec!['a'..='z', '0'..='9'].into()),
        kind in 0..4,
    ) {
        let mut slipped: Vec<char> = main.chars().collect();
        let i = at.index(slipped.len());
        match kind {
            0 => slipped.insert(i, letter),
            1 => drop(slipped.remove(i)),
            2 => slipped[i] = letter,
            _ => slipped.swap(i, (i + 1) % main.len()),
        }
        // The last letter's neighbour is the one before it, not the first.
        prop_assume!(kind != 3 || i + 1 < main.len());
        let new = format!("{}.com", slipped.iter().collect::<String>());
        prop_assume!(Site::check(&new).is_ok());
        let known = format!("{sub}{main}.org");
        prop_assert!(close(&new, &known), "{} beside {}", new, known);
    }

    /// A known site with words added at either end is always close to it.
    #[test]
    fn security_a_known_sites_name_with_words_around_it_is_close(
        main in "[a-z]{3,10}", word in "[a-z]{1,8}", sub in "[a-z]{1,8}",
    ) {
        let known = format!("{sub}.{main}.org");
        for new in [
            format!("{main}-{word}.com"),
            format!("{word}-{main}.com"),
            format!("{main}.org.{word}.net"),
            format!("{main}.{word}.net"),
        ] {
            prop_assert!(close(&new, &known), "{} beside {}", new, known);
        }
    }
}
