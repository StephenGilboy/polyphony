//! REP-0002 PR 1b: stored Proposals and Sketches read back without the
//! config.
//!
//! A Stored Proposal is a Proposal with its reference, the client that
//! proposed it and the day, written by `StoredProposal::to_bytes` and read
//! back only by `read_stored_proposal`; a Sketch is written by
//! `Sketch::to_bytes` and read back only by `read_sketch`. Both readers are
//! config-free, don't re-run the nets, and refuse any other spelling.

use proptest::prelude::*;
use repertoire_core::{
    ClientLabel, Date, Environment, NetInput, Proposal, ProposalRef, RepertoireConfig, Rule,
    Sketch, SketchRef, StoredProposal, check_config, check_proposal, check_sketch, deployable,
    limits::{
        MAX_APPLIES_WHEN_CHARS, MAX_CLIENT_NAME_CHARS, MAX_DESCRIBED_CHARS, MAX_EVIDENCE,
        MAX_REVIEW_NOTE_CHARS, MAX_SHELF_NAME_CHARS, MAX_SKETCH_BYTES, MAX_SKETCH_TITLE_CHARS,
        MAX_STORED_PROPOSAL_BYTES, MAX_STORED_SKETCH_BYTES, MAX_TITLE_CHARS,
        MAX_WHAT_HAPPENED_CHARS, MAX_WHAT_WE_LEARNED_CHARS,
    },
    read_sketch, read_stored_proposal,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

fn config() -> RepertoireConfig {
    check_config(CONFIG.as_bytes()).unwrap_or_else(|e| unreachable!("sample config: {e:?}"))
}

fn date(s: &str) -> Date {
    Date::parse(s).unwrap_or_else(|_| unreachable!("valid date"))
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
        "happened": "2026-12",
        "review_note": "Seen twice this week.",
        "from_sketch": "S-0000000003",
        "synthetic": true
    })
}

fn proposal(v: &Value) -> Proposal {
    check_proposal(v.to_string().as_bytes(), &config(), &NetInput::default())
        .unwrap_or_else(|e| unreachable!("valid proposal: {e:?}"))
}

fn named(name: &str) -> ClientLabel {
    ClientLabel::from_name(Some(name), "client-1", &NetInput::default())
}

fn stored(v: &Value, client: ClientLabel) -> StoredProposal {
    StoredProposal::new(
        proposal(v),
        ProposalRef::from_random(77),
        client,
        date("2026-12-19"),
    )
}

fn sketch(v: &Value, client: ClientLabel) -> Sketch {
    let draft = check_sketch(v.to_string().as_bytes(), &config(), &NetInput::default())
        .unwrap_or_else(|e| unreachable!("valid sketch: {e:?}"));
    Sketch::new(
        draft,
        SketchRef::from_random(12),
        date("2026-12-18"),
        client,
    )
}

fn sketch_sample() -> Value {
    json!({
        "shelf": "polyphony",
        "title": "Gate timings",
        "text": "Affected-only runs take about a minute.\nFull runs about forty.",
        "themes": ["ci"],
        "synthetic": true
    })
}

fn utf8(b: Vec<u8>) -> String {
    String::from_utf8(b).unwrap_or_else(|_| unreachable!("UTF-8"))
}

fn proposal_rules(bytes: &[u8]) -> Vec<Rule> {
    match read_stored_proposal(bytes) {
        Ok(r) => unreachable!("expected a refusal, read {r:?}"),
        Err(e) => e.into_iter().map(|e| e.rule).collect(),
    }
}

fn sketch_rules(bytes: &[u8]) -> Vec<Rule> {
    match read_sketch(bytes) {
        Ok(r) => unreachable!("expected a refusal, read {r:?}"),
        Err(e) => e.into_iter().map(|e| e.rule).collect(),
    }
}

fn clients() -> Vec<ClientLabel> {
    vec![
        named("Claude Code"),
        ClientLabel::from_name(None, "client-1", &NetInput::default()),
        ClientLabel::from_name(None, "not a plain id!", &NetInput::default()),
    ]
}

/// `n` characters of four bytes each, a space every eight.
fn wide(n: usize) -> String {
    (0..n)
        .map(|i| {
            if i % 8 == 7 && i + 1 < n {
                ' '
            } else {
                '\u{1D11E}'
            }
        })
        .collect()
}

// --------------------------------------------------------- Stored Proposal

#[test]
fn a_stored_proposal_reads_back_as_itself_for_every_client_label() {
    for client in clients() {
        let s = stored(&sample(), client);
        let bytes = s.to_bytes();
        let back = read_stored_proposal(&bytes).unwrap_or_else(|e| unreachable!("{e:?}"));
        assert_eq!(back, s);
        assert_eq!(back.to_bytes(), bytes);
        assert_eq!(back.reference(), ProposalRef::from_random(77));
        assert_eq!(back.proposed(), date("2026-12-19"));
        assert_eq!(back.client(), s.client());
    }
}

#[test]
fn a_minimal_proposal_reads_back() {
    let mut v = sample();
    for k in ["review_note", "from_sketch", "synthetic"] {
        v.as_object_mut().map(|o| o.remove(k));
    }
    let s = stored(&v, named("Claude Code"));
    assert!(read_stored_proposal(&s.to_bytes()).is_ok());
}

#[test]
fn a_stored_proposal_needs_no_config() {
    let s = utf8(stored(&sample(), named("Claude Code")).to_bytes())
        .replace("\"Example project\"", "\"Retired project\"")
        .replace("https://github.com/", "https://retired.example/");
    assert!(read_stored_proposal(s.as_bytes()).is_ok(), "{s}");
}

#[test]
fn a_synthetic_stored_proposal_is_refused_in_production() {
    let back = read_stored_proposal(&stored(&sample(), named("Claude Code")).to_bytes())
        .unwrap_or_else(|e| unreachable!("{e:?}"));
    assert_eq!(
        deployable(&back, Environment::Production),
        Err(Rule::SyntheticInDeployed)
    );
}

#[test]
fn a_proposal_at_every_cap_reads_back_under_the_stored_cap() {
    let mut v = sample();
    v["title"] = json!(wide(MAX_TITLE_CHARS));
    v["what_happened"] = json!(wide(MAX_WHAT_HAPPENED_CHARS));
    v["what_we_learned"] = json!(wide(MAX_WHAT_WE_LEARNED_CHARS));
    v["applies_when"] = json!(wide(MAX_APPLIES_WHEN_CHARS));
    v["review_note"] = json!(wide(MAX_REVIEW_NOTE_CHARS));
    v["evidence"] = json!(
        (0..MAX_EVIDENCE)
            .map(|_| json!({"described": wide(MAX_DESCRIBED_CHARS)}))
            .collect::<Vec<_>>()
    );
    v["themes"] = json!(["ci", "merging", "testing"]);
    let s = stored(&v, named(&wide(MAX_CLIENT_NAME_CHARS)));
    let bytes = s.to_bytes();
    assert!(
        bytes.len() <= MAX_STORED_PROPOSAL_BYTES,
        "{} > {MAX_STORED_PROPOSAL_BYTES}",
        bytes.len()
    );
    assert_eq!(read_stored_proposal(&bytes).ok(), Some(s));
}

#[test]
fn another_spelling_of_a_stored_proposal_is_refused() {
    let s = utf8(stored(&sample(), named("Claude Code")).to_bytes());
    let sorted = {
        let v: Value = serde_json::from_str(&s).unwrap_or_else(|_| unreachable!("json"));
        serde_json::to_string(&v).unwrap_or_default()
    };
    for other in [sorted, s.replacen(',', ", ", 1), format!(" {s}")] {
        assert_ne!(other, s);
        assert_eq!(proposal_rules(other.as_bytes()), vec![Rule::NotCanonical]);
    }
}

#[test]
fn stored_proposal_refusals_name_their_rule() {
    let s = utf8(stored(&sample(), named("Claude Code")).to_bytes());
    let cases: Vec<(String, Rule)> = vec![
        (
            s.replacen("\"reference\":\"P-", "\"reference\":\"L-", 1),
            Rule::InvalidId,
        ),
        (s.replacen("2026-12-19", "2026-13-01", 1), Rule::InvalidDate),
        (
            s.replacen("\"kind\":\"name\"", "\"kind\":\"nickname\"", 1),
            Rule::WrongType,
        ),
        (
            s.replacen("Claude Code", &"x".repeat(MAX_CLIENT_NAME_CHARS + 1), 1),
            Rule::TooLong,
        ),
        (
            s.replacen("Seen twice", "Seen\\u0007twice", 1),
            Rule::RefusedCharacter,
        ),
        (
            s.replacen("\"proposed\"", "\"extra\":1,\"proposed\"", 1),
            Rule::UnknownField,
        ),
        (
            s.replacen("\"synthetic\":true", "\"synthetic\":\"yes\"", 1),
            Rule::WrongType,
        ),
    ];
    for (bad, rule) in cases {
        assert_ne!(bad, s);
        assert!(
            proposal_rules(bad.as_bytes()).contains(&rule),
            "{rule:?} for {bad}"
        );
    }
    let over = format!("\"{}\"", "a".repeat(MAX_STORED_PROPOSAL_BYTES));
    assert_eq!(proposal_rules(over.as_bytes()), vec![Rule::TooLarge]);
}

#[test]
fn a_client_id_label_the_core_could_not_make_is_refused() {
    let s = utf8(
        stored(
            &sample(),
            ClientLabel::from_name(None, "client-1", &NetInput::default()),
        )
        .to_bytes(),
    );
    let bad = s.replacen("\"label\":\"client-1\"", "\"label\":\"client 1!\"", 1);
    assert_ne!(bad, s);
    assert_eq!(proposal_rules(bad.as_bytes()), vec![Rule::InvalidId]);
}

// ----------------------------------------------------------------- Sketch

#[test]
fn a_sketch_reads_back_as_itself_for_every_client_label() {
    for client in clients() {
        let s = sketch(&sketch_sample(), client);
        let bytes = s.to_bytes();
        let back = read_sketch(&bytes).unwrap_or_else(|e| unreachable!("{e:?}"));
        assert_eq!(back, s);
        assert_eq!(back.to_bytes(), bytes);
    }
}

#[test]
fn a_sketch_at_every_cap_reads_back_under_the_stored_cap() {
    let text: String = (0..MAX_SKETCH_BYTES / 4)
        .map(|i| if i % 8 == 7 { ' ' } else { '\u{1D11E}' })
        .collect::<String>()
        .trim_end()
        .to_owned();
    let v = json!({
        "shelf": "a".repeat(MAX_SHELF_NAME_CHARS),
        "title": wide(MAX_SKETCH_TITLE_CHARS),
        "text": text,
        "themes": ["ci", "merging", "testing"],
        "synthetic": true
    });
    let s = sketch(&v, named(&wide(MAX_CLIENT_NAME_CHARS)));
    let bytes = s.to_bytes();
    assert!(
        bytes.len() <= MAX_STORED_SKETCH_BYTES,
        "{} > {MAX_STORED_SKETCH_BYTES}",
        bytes.len()
    );
    assert_eq!(read_sketch(&bytes).ok(), Some(s));
}

#[test]
fn a_synthetic_sketch_is_refused_in_production() {
    let back = read_sketch(&sketch(&sketch_sample(), named("Claude Code")).to_bytes())
        .unwrap_or_else(|e| unreachable!("{e:?}"));
    assert_eq!(
        deployable(&back, Environment::Production),
        Err(Rule::SyntheticInDeployed)
    );
}

#[test]
fn sketch_refusals_name_their_rule() {
    let s = utf8(sketch(&sketch_sample(), named("Claude Code")).to_bytes());
    let big = "\u{1D11E}".repeat(MAX_SKETCH_BYTES / 4 + 1);
    let cases: Vec<(String, Rule)> = vec![
        (s.replacen("\"id\":\"S-", "\"id\":\"P-", 1), Rule::InvalidId),
        (s.replacen("2026-12-18", "2026-12-32", 1), Rule::InvalidDate),
        (s.replacen("polyphony", "Not A Slug", 1), Rule::NotASlug),
        (s.replacen("Affected-only runs", &big, 1), Rule::TooLong),
        (
            s.replacen("\"written\"", "\"extra\":1,\"written\"", 1),
            Rule::UnknownField,
        ),
    ];
    for (bad, rule) in cases {
        assert_ne!(bad, s);
        assert!(
            sketch_rules(bad.as_bytes()).contains(&rule),
            "{rule:?} for {bad}"
        );
    }
    assert_eq!(
        sketch_rules(s.replacen(',', " ,", 1).as_bytes()),
        vec![Rule::NotCanonical]
    );
    let over = format!("\"{}\"", "a".repeat(MAX_STORED_SKETCH_BYTES));
    assert_eq!(sketch_rules(over.as_bytes()), vec![Rule::TooLarge]);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn every_sketch_reads_back_as_itself(
        title in "[A-Z][a-z]{2,12}( [a-z]{2,10}){0,6}",
        text in "[A-Z][a-z]{2,12}( [a-z]{2,10}){0,40}",
        themes in prop::sample::subsequence(vec!["ci", "merging", "testing"], 0..=3),
        client in prop::sample::select(clients()),
    ) {
        let mut v = sketch_sample();
        v["title"] = json!(title);
        v["text"] = json!(text);
        v["themes"] = json!(themes);
        let s = sketch(&v, client);
        prop_assert_eq!(read_sketch(&s.to_bytes()).ok(), Some(s));
    }

    #[test]
    fn no_bytes_make_either_reader_panic(bytes in prop::collection::vec(any::<u8>(), 0..512)) {
        let _ = read_stored_proposal(&bytes);
        let _ = read_sketch(&bytes);
    }
}
