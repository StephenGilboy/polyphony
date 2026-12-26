//! REP-0002 PR 1a: stored Lessons read back without the config.
//!
//! A Record (published or withdrawn) is stored as the exact bytes
//! `Record::to_bytes` writes, and only `read_record` turns those bytes back
//! into a Record: config-free, nets not re-run, any other spelling refused,
//! and a published Lesson whose text no longer matches its hash refused.

use counterpoint::Sha256Digest;
use proptest::prelude::*;
use repertoire_core::{
    Audience, Date, Environment, FlagInput, GroupId, LessonId, NetInput, Proposal, Record,
    RepertoireConfig, Rule, WithdrawalReason, check_config, check_proposal, deployable,
    limits::{
        MAX_APPLIES_WHEN_CHARS, MAX_DESCRIBED_CHARS, MAX_EVIDENCE, MAX_RECORD_BYTES,
        MAX_SUPERSEDES, MAX_THEMES, MAX_TITLE_CHARS, MAX_URL_BYTES, MAX_WHAT_HAPPENED_CHARS,
        MAX_WHAT_WE_LEARNED_CHARS,
    },
    publish, read_record, withdraw,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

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
        "happened": "2026-12",
        "supersedes": [{"id": "L-0000000001", "kind": "narrows"}],
        "synthetic": true
    })
}

fn proposal(v: &Value) -> Proposal {
    check_proposal(v.to_string().as_bytes(), &config(), &NetInput::default())
        .unwrap_or_else(|e| unreachable!("valid proposal: {e:?}"))
}

fn date(s: &str) -> Date {
    Date::parse(s).unwrap_or_else(|_| unreachable!("valid date"))
}

fn published(v: &Value, audience: Audience) -> Record {
    let c = config();
    let p = proposal(v);
    let (_, hash) = p.approval(audience);
    let flags = FlagInput {
        made_by: repertoire_core::MadeBy::Import,
        config: &c,
        published: &[],
        security_confirmed: true,
        labels: repertoire_core::LabelsInUse::default(),
        source_confirmed: false,
        sites: repertoire_core::SitesInUse::default(),
        sites_confirmed: &[],
    };
    Record::Published(
        publish(
            &p,
            audience,
            &hash,
            LessonId::from_random(42),
            date("2026-12-19"),
            flags,
        )
        .unwrap_or_else(|_| unreachable!("confirmed")),
    )
}

fn withdrawn(v: &Value) -> Record {
    let Record::Published(l) = published(v, Audience::Public) else {
        unreachable!("published")
    };
    Record::Withdrawn(withdraw(l, WithdrawalReason::Mistaken, date("2026-12-20")))
}

fn rules(bytes: &[u8]) -> Vec<Rule> {
    match read_record(bytes) {
        Ok(r) => unreachable!("expected a refusal, read {r:?}"),
        Err(e) => e.into_iter().map(|e| e.rule).collect(),
    }
}

fn text(r: &Record) -> String {
    String::from_utf8(r.to_bytes()).unwrap_or_else(|_| unreachable!("UTF-8"))
}

fn audiences() -> Vec<Audience> {
    vec![
        Audience::Public,
        Audience::Owner,
        Audience::Group(GroupId::from_random(7)),
        Audience::Person(GroupId::from_random(9)),
    ]
}

// ------------------------------------------------------------ round trips

#[test]
fn a_published_lesson_reads_back_as_itself_for_every_audience() {
    for audience in audiences() {
        let r = published(&sample(), audience);
        let bytes = r.to_bytes();
        let back = read_record(&bytes).unwrap_or_else(|e| unreachable!("{e:?}"));
        assert_eq!(back, r);
        assert_eq!(back.to_bytes(), bytes);
    }
}

#[test]
fn a_tombstone_reads_back_as_itself() {
    let r = withdrawn(&sample());
    let bytes = r.to_bytes();
    let back = read_record(&bytes).unwrap_or_else(|e| unreachable!("{e:?}"));
    assert_eq!(back, r);
    assert!(!text(&r).contains("Measure the gate"));
}

#[test]
fn a_synthetic_tombstone_stays_synthetic_and_is_refused_in_production() {
    let r = withdrawn(&sample());
    assert!(text(&r).contains("\"synthetic\":true"));
    let back = read_record(&r.to_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
    assert_eq!(
        deployable(&back, Environment::Production),
        Err(Rule::SyntheticInDeployed)
    );
    assert_eq!(deployable(&back, Environment::Staging), Ok(()));
}

#[test]
fn a_synthetic_lesson_is_refused_in_production_after_reading_back() {
    let r = published(&sample(), Audience::Public);
    let back = read_record(&r.to_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
    assert_eq!(
        deployable(&back, Environment::Production),
        Err(Rule::SyntheticInDeployed)
    );
}

#[test]
fn reading_needs_no_config_a_theme_since_removed_still_reads() {
    // "merging" is in today's sample vocabulary; the reader never looks.
    let mut v = sample();
    v["themes"] = json!(["merging"]);
    let r = published(&v, Audience::Public);
    let stored = text(&r).replace("\"merging\"", "\"retired-theme\"");
    // Re-hash the edited text so only the Theme's vocabulary membership
    // differs: the reader must accept it.
    let stored = rehash(&stored);
    let back = read_record(stored.as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
    assert!(text(&back).contains("retired-theme"));
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn every_published_lesson_reads_back_as_itself(
        title in "[A-Z][a-z]{2,12}( [a-z]{2,10}){0,6}",
        learned in "[A-Z][a-z]{2,12}( [a-z]{2,10}){0,20}",
        basis in prop::sample::select(vec!["measured", "observed", "judgement"]),
        themes in prop::sample::subsequence(vec!["ci", "merging", "testing"], 1..=MAX_THEMES),
        audience in prop::sample::select(audiences()),
        withdraw_it in any::<bool>(),
    ) {
        let mut v = sample();
        v["title"] = json!(title);
        v["what_we_learned"] = json!(learned);
        v["basis"] = json!(basis);
        v["themes"] = json!(themes);
        let r = published(&v, audience);
        let r = if withdraw_it {
            let Record::Published(l) = r else { unreachable!("published") };
            Record::Withdrawn(withdraw(l, WithdrawalReason::Privacy, date("2027-01-02")))
        } else {
            r
        };
        let bytes = r.to_bytes();
        let back = read_record(&bytes);
        prop_assert_eq!(back.as_ref().ok(), Some(&r));
        prop_assert_eq!(back.map(|b| b.to_bytes()).ok(), Some(bytes));
    }

    #[test]
    fn no_bytes_make_the_reader_panic(bytes in prop::collection::vec(any::<u8>(), 0..512)) {
        let _ = read_record(&bytes);
    }
}

// ------------------------------------------------------- the worst case

/// Replaces the stored `hash` with the hash of the stored `text`, so a
/// hand-built or edited record is consistent.
fn rehash(stored: &str) -> String {
    let start = stored
        .find("\"text\":")
        .unwrap_or_else(|| unreachable!("text"))
        + 7;
    let end = stored
        .find(",\"published\":")
        .unwrap_or_else(|| unreachable!("published"));
    let hash = Sha256Digest::of(&stored.as_bytes()[start..end]);
    let at = stored
        .find("\"hash\":\"")
        .unwrap_or_else(|| unreachable!("hash"))
        + 8;
    format!("{}{}{}", &stored[..at], hash.as_str(), &stored[at + 64..])
}

/// `n` characters of four bytes each, with a space every eight so no net
/// or text rule sees one long run.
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

fn long_url() -> String {
    let base = "https://github.com/";
    format!("{base}{}", "a".repeat(MAX_URL_BYTES - base.len()))
}

#[test]
fn a_lesson_at_every_cap_reads_back_under_the_stored_cap() {
    let evidence: Vec<String> = (0..MAX_EVIDENCE)
        .map(|i| {
            if i % 2 == 0 {
                format!("{{\"link\":\"{}\"}}", long_url())
            } else {
                format!("{{\"described\":\"{}\"}}", wide(MAX_DESCRIBED_CHARS))
            }
        })
        .collect();
    let supersedes: Vec<String> = (0..MAX_SUPERSEDES)
        .map(|i| {
            format!(
                "{{\"id\":\"{}\",\"kind\":\"contradicts\"}}",
                LessonId::from_random(1000 + i as u64)
            )
        })
        .collect();
    let text = format!(
        concat!(
            "{{\"title\":\"{}\",\"what_happened\":\"{}\",\"what_we_learned\":\"{}\",",
            "\"applies_when\":\"{}\",\"themes\":[\"ci\",\"merging\",\"testing\"],",
            "\"basis\":\"judgement\",\"evidence\":[{}],\"source_label\":\"Example project\",",
            "\"happened\":\"2026-12\",\"supersedes\":[{}],\"audience\":\"{}\"}}"
        ),
        wide(MAX_TITLE_CHARS),
        wide(MAX_WHAT_HAPPENED_CHARS),
        wide(MAX_WHAT_WE_LEARNED_CHARS),
        wide(MAX_APPLIES_WHEN_CHARS),
        evidence.join(","),
        supersedes.join(","),
        Audience::Person(GroupId::from_random(3)),
    );
    let stored = rehash(&format!(
        "{{\"state\":\"published\",\"id\":\"{}\",\"text\":{text},\"published\":\"2026-12-19\",\"hash\":\"{}\",\"security_change\":true,\"synthetic\":true}}",
        LessonId::from_random(5),
        "0".repeat(64),
    ));
    assert!(
        stored.len() <= MAX_RECORD_BYTES,
        "{} > {MAX_RECORD_BYTES}",
        stored.len()
    );
    let back = read_record(stored.as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
    assert_eq!(back.to_bytes(), stored.as_bytes());
}

// ---------------------------------------------------------- refusals

#[test]
fn another_spelling_of_the_same_record_is_refused() {
    let s = text(&published(&sample(), Audience::Public));
    let reordered = {
        let v: Value = serde_json::from_str(&s).unwrap_or_else(|_| unreachable!("json"));
        serde_json::to_string(&v).unwrap_or_default() // serde_json sorts keys
    };
    let spaced = s.replacen(',', ", ", 1);
    let escaped = s.replacen("Measure", "\\u004deasure", 1);
    let pretty = format!("{s}\n");
    for other in [reordered, spaced, escaped, pretty] {
        assert_ne!(other, s);
        assert_eq!(rules(other.as_bytes()), vec![Rule::NotCanonical], "{other}");
    }
}

#[test]
fn a_lesson_whose_text_or_audience_no_longer_matches_its_hash_is_refused() {
    let s = text(&published(&sample(), Audience::Owner));
    let title = s.replacen("Measure the gate", "Measure the gates", 1);
    let audience = s.replacen("\"audience\":\"owner\"", "\"audience\":\"public\"", 1);
    for edited in [title, audience] {
        assert_ne!(edited, s);
        assert_eq!(rules(edited.as_bytes()), vec![Rule::HashMismatch]);
    }
}

#[test]
fn an_edit_with_a_recomputed_hash_reads_back() {
    // The hash is unkeyed: it catches inconsistent edits, not a writer who
    // recomputes it (B23, plan Risks).
    let s = text(&published(&sample(), Audience::Owner));
    let edited = rehash(&s.replacen("Measure the gate", "Measure the gates", 1));
    assert!(read_record(edited.as_bytes()).is_ok());
}

#[test]
fn unknown_missing_and_duplicate_keys_are_refused() {
    let s = text(&published(&sample(), Audience::Public));
    let unknown = s.replacen("\"security_change\"", "\"extra\":1,\"security_change\"", 1);
    assert!(rules(unknown.as_bytes()).contains(&Rule::UnknownField));
    let missing = s.replacen("\"published\":\"2026-12-19\",", "", 1);
    assert!(rules(missing.as_bytes()).contains(&Rule::MissingField));
    let duplicate = s.replacen(
        "\"published\":\"2026-12-19\"",
        "\"published\":\"2026-12-19\",\"published\":\"2026-12-19\"",
        1,
    );
    assert_eq!(rules(duplicate.as_bytes()), vec![Rule::DuplicateKey]);
}

#[test]
fn a_tombstone_carrying_text_is_refused() {
    let s = text(&withdrawn(&sample()));
    let with_text = s.replacen(
        "\"state\":\"withdrawn\",",
        "\"state\":\"withdrawn\",\"text\":{\"title\":\"Hidden\"},",
        1,
    );
    assert!(rules(with_text.as_bytes()).contains(&Rule::UnknownField));
}

#[test]
fn bad_values_are_refused_by_their_own_rule() {
    let s = text(&published(&sample(), Audience::Public));
    let cases: Vec<(String, Rule)> = vec![
        (s.replacen("2026-12-19", "2026-02-30", 1), Rule::InvalidDate),
        (
            s.replacen("\"state\":\"published\"", "\"state\":\"draft\"", 1),
            Rule::WrongType,
        ),
        (
            s.replacen("\"basis\":\"measured\"", "\"basis\":\"hunch\"", 1),
            Rule::WrongType,
        ),
        (
            s.replacen("Measure the gate", &"x".repeat(MAX_TITLE_CHARS + 1), 1),
            Rule::TooLong,
        ),
        (
            s.replacen("Measure the gate", "Measure\\u0007the gate", 1),
            Rule::RefusedCharacter,
        ),
        (
            s.replacen("\"security_change\":false", "\"security_change\":0", 1),
            Rule::WrongType,
        ),
        (s.replacen("\"id\":\"L-", "\"id\":\"X-", 1), Rule::InvalidId),
    ];
    for (bad, rule) in cases {
        assert_ne!(bad, s);
        assert!(rules(bad.as_bytes()).contains(&rule), "{rule:?} for {bad}");
    }
}

#[test]
fn a_record_over_the_stored_cap_is_refused_before_it_is_read() {
    let over = format!("\"{}\"", "a".repeat(MAX_RECORD_BYTES));
    assert_eq!(rules(over.as_bytes()), vec![Rule::TooLarge]);
}

#[test]
fn errors_never_echo_the_stored_text() {
    let s = text(&published(&sample(), Audience::Public));
    let bad = s.replacen("Measure the gate", "Qz7private Measure\\u0007", 1);
    let errors = read_record(bad.as_bytes()).err().unwrap_or_default();
    assert!(!errors.is_empty());
    let shown = format!("{errors:?}");
    assert!(!shown.contains("Qz7private"));
}
