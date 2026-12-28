//! REP-0001 PR 5: the shareable net (D-347; security 3, the shareable
//! half of acceptance 10, the Evidence permalink line and the look-alike
//! line of D-366).

use proptest::prelude::*;
use repertoire_core::{
    NetInput, Rule, check_config, check_proposal, shareable_link, shareable_net,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");
const PII: &str = include_str!("../../arpeggio-core/tests/fixtures/pii_vectors.json");
const CREDENTIALS: &str = include_str!("fixtures/credential_vectors.json");
const MARK: &str = "qzv7Kx2mWp9a";
const SHA: &str = "0123456789abcdef0123456789abcdef01234567";

fn sample() -> Value {
    json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["ci"],
        "basis": "measured",
        "evidence": [{"described": "A private run log."}],
        "source_label": "Example project",
        "happened": "2026-12"
    })
}

fn refusals(v: &Value) -> Vec<(String, Rule)> {
    let config = check_config(CONFIG.as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
    check_proposal(v.to_string().as_bytes(), &config, &NetInput::default())
        .err()
        .unwrap_or_default()
        .into_iter()
        .map(|e| (e.path, e.rule))
        .collect()
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

fn built(case: &Value) -> String {
    case["parts"]
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .map(|p| match p.as_str() {
                    Some(s) => s.to_owned(),
                    None => p["repeat"]
                        .as_str()
                        .unwrap_or_default()
                        .repeat(usize::try_from(p["times"].as_u64().unwrap_or(0)).unwrap_or(0)),
                })
                .collect()
        })
        .unwrap_or_default()
}

#[test]
fn every_shared_email_and_phone_vector_fares_as_labelled() {
    let v: Value = serde_json::from_str(PII).unwrap_or_default();
    let mut failures = Vec::new();
    for (kind, rule) in [("email", Rule::EmailAddress), ("phone", Rule::PhoneNumber)] {
        let refuse = strings(&v[kind]["refuse"]);
        assert!(!refuse.is_empty());
        for s in refuse {
            if shareable_net(&s, &[]) != Err(rule) {
                failures.push(format!("{kind} refuse {s:?}: {:?}", shareable_net(&s, &[])));
            }
        }
        for s in strings(&v[kind]["pass"]) {
            if shareable_net(&s, &[]).is_err() {
                failures.push(format!("{kind} pass {s:?}: {:?}", shareable_net(&s, &[])));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn every_credential_vector_fares_as_labelled() {
    let v: Value = serde_json::from_str(CREDENTIALS).unwrap_or_default();
    let refuse = v["refuse"].as_array().cloned().unwrap_or_default();
    let pass = v["pass"].as_array().cloned().unwrap_or_default();
    assert!(refuse.len() >= 10 && pass.len() >= 6);
    let mut failures = Vec::new();
    for case in refuse {
        let got = shareable_net(&built(&case), &[]).err().map(|r| r.as_str());
        if got != case["rule"].as_str() {
            failures.push(format!("{}: got {got:?}", case["id"]));
        }
    }
    for case in pass {
        if let Err(rule) = shareable_net(&built(&case), &[]) {
            failures.push(format!("{}: refused {rule:?}", case["id"]));
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn a_long_kebab_name_is_refused_as_an_opaque_run_a_known_false_positive() {
    let name = "keep-the-local-gate-under-ten-minutes-please";
    assert_eq!(shareable_net(name, &[]), Err(Rule::LongOpaqueRun));
    assert_eq!(
        shareable_net("keep the local gate under ten minutes", &[]),
        Ok(())
    );
}

#[test]
fn machine_addresses_and_ids_are_refused() {
    for (s, rule) in [
        ("the host 192.0.2.10 answered", Rule::IpAddress),
        ("try 2001:db8::1 instead", Rule::IpAddress),
        ("the full form 2001:db8:0:0:0:0:0:1", Rule::IpAddress),
        ("run 123e4567-e89b-12d3-a456-426614174000", Rule::Uuid),
        ("id 0123456789abcdef0123456789abcdef", Rule::HexId),
    ] {
        assert_eq!(shareable_net(s, &[]), Err(rule), "{s}");
    }
}

#[test]
fn full_width_digits_and_dots_do_not_hide_an_address_or_an_id() {
    for (s, rule) in [
        (
            "host \u{ff11}\u{ff19}\u{ff12}.\u{ff10}.\u{ff12}.\u{ff11}\u{ff10} ran",
            Rule::IpAddress,
        ),
        ("host 192\u{ff0e}0\u{ff0e}2\u{ff0e}10 ran", Rule::IpAddress),
        ("try 2001\u{ff1a}db8\u{ff1a}\u{ff1a}1", Rule::IpAddress),
        ("id \u{ff10}123456789abcdef0123456789abcdef", Rule::HexId),
        (
            "run \u{ff11}23e4567-e89b-12d3-a456-426614174000",
            Rule::Uuid,
        ),
    ] {
        assert_eq!(shareable_net(s, &[]), Err(rule), "{s}");
    }
}

#[test]
fn known_false_positives_are_pinned() {
    // A version pinned with `@` in a link path reads as an email address,
    // and a Rust path through a crate named with digits reads as IPv6.
    assert_eq!(
        shareable_link("https://github.com/a/b/tree/pkg@1.2.0", &[]),
        Err(Rule::EmailAddress)
    );
    assert_eq!(
        shareable_net("the ed25519:: prefix", &[]),
        Err(Rule::IpAddress)
    );
}

#[test]
fn everyday_numbers_and_paths_pass() {
    for s in [
        "version 1.2.3 then 1.2.3.4.5",
        "at 12:30 or 10:00:00",
        "call std::fmt::Display",
        "add a::b or dead::beef",
        "31 hex digits deadbeefcafebabefeedfacedecafba",
        "Node 26.14.0 and pnpm 12.26.0",
        "port 8787 on the local host",
    ] {
        assert_eq!(shareable_net(s, &[]), Ok(()), "{s}");
    }
}

#[test]
fn a_private_term_is_refused_as_a_whole_word_through_look_alikes() {
    let terms = ["Project Placeholder"];
    for s in [
        "we found it in project placeholder last week",
        "PROJECT PLACEHOLDER.",
        "Pr\u{043e}ject Placeh\u{043e}lder",
        "\u{ff30}roject Placeholder",
        "see project_placeholder/notes",
        "Project-Placeholder",
    ] {
        assert_eq!(shareable_net(s, &terms), Err(Rule::PrivateTerm), "{s}");
    }
    for s in [
        "Project Placeholders",
        "xProject Placeholder",
        "a placeholder project",
    ] {
        assert_eq!(shareable_net(s, &terms), Ok(()), "{s}");
    }
}

#[test]
fn the_configured_private_terms_are_checked_in_every_text_field() {
    for (key, path) in [
        ("title", "$.title"),
        ("what_happened", "$.what_happened"),
        ("what_we_learned", "$.what_we_learned"),
        ("applies_when", "$.applies_when"),
        ("review_note", "$.review_note"),
    ] {
        let mut v = sample();
        v[key] = json!("when Project Placeholder ships");
        assert_eq!(
            refusals(&v),
            vec![(path.into(), Rule::PrivateTerm)],
            "{key}"
        );
    }
    let mut v = sample();
    v["evidence"] = json!([{"described": "A log from Project Placeholder."}]);
    assert_eq!(
        refusals(&v),
        vec![("$.evidence[0].described".into(), Rule::PrivateTerm)]
    );
}

#[test]
fn a_commit_permalink_in_evidence_passes_but_the_same_sha_in_a_text_is_refused() {
    let link = format!("https://github.com/example/repo/commit/{SHA}");
    assert_eq!(shareable_link(&link, &[]), Ok(()));
    let mut v = sample();
    v["evidence"] = json!([{ "link": link }]);
    assert_eq!(refusals(&v), Vec::new());
    v["what_we_learned"] = json!(format!("Commit {SHA} fixed it."));
    // The injection net's encoded-run rule fires on it too.
    assert!(refusals(&v).contains(&("$.what_we_learned".into(), Rule::HexId)));
}

#[test]
fn an_evidence_link_holding_a_private_term_or_a_token_is_refused() {
    let mut v = sample();
    v["evidence"] = json!([
        {"described": "A private run log."},
        {"link": "https://github.com/example/project-placeholder"}
    ]);
    assert_eq!(
        refusals(&v),
        vec![("$.evidence[1].link".into(), Rule::PrivateTerm)]
    );
    let token = ["gh", "p_", &"xQ7".repeat(12)].concat();
    assert_eq!(
        shareable_link(&format!("https://github.com/example/repo?t={token}"), &[]),
        Err(Rule::CredentialShape)
    );
}

#[test]
fn percent_encoding_does_not_hide_a_term_an_email_or_a_token_in_a_link() {
    let terms = ["Project Placeholder"];
    for url in [
        "https://github.com/a/Project%20Placeholder",
        "https://github.com/a/project%2Dplaceholder",
        "https://github.com/a/Pr%D0%BEject_Placeholder",
        "https://github.com/a/Project%2520Placeholder",
    ] {
        assert_eq!(shareable_link(url, &terms), Err(Rule::PrivateTerm), "{url}");
    }
    for url in [
        "https://github.com/a/b?author=x@y.example",
        "https://github.com/a/b?author=x%40y.example",
    ] {
        assert_eq!(shareable_link(url, &[]), Err(Rule::EmailAddress), "{url}");
    }
    let token = ["gh", "p%5F", &"xQ7".repeat(12)].concat();
    assert_eq!(
        shareable_link(&format!("https://github.com/a?t={token}"), &[]),
        Err(Rule::CredentialShape)
    );
    for url in [
        "https://github.com/@someone",
        "https://github.com/a/b/blob/main/My%20Notes.md",
        "https://example.org/%ZZ%4",
    ] {
        assert_eq!(shareable_link(url, &terms), Ok(()), "{url}");
    }
}

#[test]
fn a_letter_shown_as_a_symbol_does_not_hide_an_email_address() {
    let address = "writer@⒠xample.com";
    assert_eq!(
        shareable_net(&format!("Ask {address} first"), &[]),
        Err(Rule::EmailAddress)
    );
    assert_eq!(
        shareable_link(&format!("https://example.com/?by={address}"), &[]),
        Err(Rule::EmailAddress)
    );
}

#[test]
fn a_look_alike_beside_an_address_or_id_does_not_hide_it() {
    let id = "０ｂ".repeat(20);
    for beside in ["ᶦ", "Ꝏ", "²", "𝐱"] {
        for (value, rule) in [
            ("１０.２０.３０.４０", Rule::IpAddress),
            // With a mark in it.
            ("10.20\u{301}.30.40", Rule::IpAddress),
            ("２００１:ｄｂ８::１", Rule::IpAddress),
            (id.as_str(), Rule::HexId),
        ] {
            for text in [format!("{beside}{value}"), format!("{value}{beside}")] {
                assert_eq!(shareable_net(&text, &[]), Err(rule), "{text}");
            }
        }
    }
}

/// The flag ends the id, and the other symbol is one of its letters.
#[test]
fn a_flag_beside_an_id_with_a_letter_shown_as_a_symbol_does_not_hide_it() {
    let id = format!("🇬🇧{}⒜{}", "0b".repeat(10), "1c".repeat(10));
    assert_eq!(shareable_net(&id, &[]), Err(Rule::HexId));
}

#[test]
fn a_refusal_never_echoes_the_value() {
    let config = check_config(CONFIG.as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
    let mut v = sample();
    v["what_happened"] = json!(format!("mail {MARK}@example.com or 192.0.2.{}", 7));
    v["title"] = json!(format!("Project Placeholder {MARK}"));
    let errors = check_proposal(v.to_string().as_bytes(), &config, &NetInput::default())
        .err()
        .unwrap_or_default();
    assert_eq!(errors.len(), 2);
    for e in errors {
        assert!(!format!("{e} {e:?}").contains(MARK));
        assert!(!format!("{e} {e:?}").to_lowercase().contains("placeholder"));
    }
}

proptest! {
    #[test]
    fn the_nets_never_panic(s in "\\PC{0,300}", t in "\\PC{0,20}") {
        let _ = shareable_net(&s, &[t.as_str()]);
        let _ = shareable_link(&s, &[t.as_str()]);
        let _ = shareable_link(&format!("https://github.com/{s}%"), &[]);
    }
}
