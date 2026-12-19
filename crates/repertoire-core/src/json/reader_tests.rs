//! The reader's refusals, and the rule that no refusal echoes the input.
//!
//! Each case plants a marker (a 12-character string no rule could make up)
//! in a key or a value, and checks that no error's `Display`, `Debug` or
//! serialised form holds it.

use proptest::prelude::*;

use super::{J, array, int, object, parsed, read, string, word};
use crate::error::{Problems, RepertoireError, Rule};
use crate::limits::{MAX_DEPTH, MAX_PROBLEMS};

const MARK: &str = "qzv7Kx2mWp9a";
const KNOWN: &[&str] = &["title", "evidence", "link", "kind"];
const CAP: usize = 4_096;

fn rules(e: &[RepertoireError]) -> Vec<Rule> {
    e.iter().map(|e| e.rule).collect()
}

fn assert_no_echo(errors: &[RepertoireError], mark: &str) {
    assert!(!errors.is_empty(), "expected a refusal");
    for e in errors {
        let shown = [
            e.to_string(),
            format!("{e:?}"),
            serde_json::to_string(e).unwrap_or_default(),
        ];
        for s in shown {
            assert!(!s.contains(mark), "error echoes the input: {s}");
        }
    }
}

fn refused(json: &str) -> Vec<RepertoireError> {
    match read(json.as_bytes(), CAP, KNOWN) {
        Ok(v) => panic!("accepted: {v:?}"),
        Err(e) => e,
    }
}

#[test]
fn a_clean_object_is_read() {
    let v = read(
        br#"{"title": "A", "evidence": [{"link": "x"}]}"#,
        CAP,
        KNOWN,
    );
    assert!(v.is_ok());
}

#[test]
fn input_over_the_byte_cap_is_refused_before_it_is_parsed() {
    let e = read(&[b'{'; 20], 10, KNOWN).err().unwrap_or_default();
    assert_eq!(rules(&e), vec![Rule::TooLarge]);
}

#[test]
fn input_that_is_not_utf8_is_refused() {
    let e = read(&[b'"', 0xff, b'"'], CAP, KNOWN)
        .err()
        .unwrap_or_default();
    assert_eq!(rules(&e), vec![Rule::InvalidUtf8]);
}

#[test]
fn input_nested_past_the_cap_is_refused() {
    let json = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
    assert_eq!(rules(&refused(&json)), vec![Rule::TooDeep]);
}

#[test]
fn malformed_json_is_refused_without_echoing_it() {
    let e = refused(&format!(r#"{{"title": "{MARK}""#));
    assert_eq!(rules(&e), vec![Rule::MalformedJson]);
    assert_no_echo(&e, MARK);
}

#[test]
fn reserved_keys_are_refused_at_any_depth() {
    for k in ["__proto__", "constructor", "prototype"] {
        let e = refused(&format!(r#"{{"evidence": [{{"{k}": 1}}]}}"#));
        assert_eq!(rules(&e), vec![Rule::ReservedKey], "{k}");
        assert_eq!(e[0].path, "$.evidence[0].#0");
    }
}

#[test]
fn a_duplicate_known_key_is_named() {
    let e = refused(r#"{"title": "a", "title": "b"}"#);
    assert_eq!(rules(&e), vec![Rule::DuplicateKey]);
    assert_eq!(e[0].path, "$.title");
}

#[test]
fn a_duplicate_unknown_key_is_refused_by_position_only() {
    let e = refused(&format!(r#"{{"{MARK}": 1, "{MARK}": 2}}"#));
    assert_eq!(rules(&e), vec![Rule::DuplicateKey]);
    assert_eq!(e[0].path, "$.#1");
    assert_no_echo(&e, MARK);
}

#[test]
fn a_refused_character_in_a_value_is_refused_without_echoing_it() {
    let e = refused(&format!(r#"{{"title": "{MARK}\u202e"}}"#));
    assert_eq!(rules(&e), vec![Rule::RefusedCharacter]);
    assert_eq!(e[0].path, "$.title");
    assert_no_echo(&e, MARK);
}

#[test]
fn a_refused_character_in_an_unknown_key_is_refused_by_position_only() {
    let e = refused(&format!(r#"{{"title": "a", "{MARK}\u200b": "b"}}"#));
    assert_eq!(rules(&e), vec![Rule::RefusedCharacter]);
    assert_eq!(e[0].path, "$.#1");
    assert_no_echo(&e, MARK);
}

#[test]
fn a_problem_nested_under_an_unknown_key_never_names_that_key() {
    let reserved = refused(&format!(r#"{{"{MARK}": {{"__proto__": 1}}}}"#));
    assert_eq!(rules(&reserved), vec![Rule::ReservedKey]);
    assert_eq!(reserved[0].path, "$.#0.#0");
    assert_no_echo(&reserved, MARK);

    let character = refused(&format!(r#"{{"{MARK}": {{"title": "\u0007"}}}}"#));
    assert_eq!(rules(&character), vec![Rule::RefusedCharacter]);
    assert_eq!(character[0].path, "$.#0.title");
    assert_no_echo(&character, MARK);
}

#[test]
fn newlines_and_tabs_pass_the_reader_for_the_field_checks_to_decide() {
    assert!(read(br#"{"title": "a\nb\tc"}"#, CAP, KNOWN).is_ok());
}

fn walk(json: &str, f: impl FnOnce(&mut Problems, &J)) -> Vec<RepertoireError> {
    let v = read(json.as_bytes(), CAP, KNOWN).unwrap_or(J::Null);
    let mut p = Problems::new();
    f(&mut p, &v);
    p.into_vec()
}

#[test]
fn an_unknown_field_is_refused_by_position_only() {
    let e = walk(&format!(r#"{{"title": "a", "{MARK}": 1}}"#), |p, v| {
        let _ = object(p, v, "$", &["title"], &[]);
    });
    assert_eq!(rules(&e), vec![Rule::UnknownField]);
    assert_eq!(e[0].path, "$.#1");
    assert_no_echo(&e, MARK);
}

#[test]
fn an_unknown_field_is_refused_by_position_even_when_another_shape_knows_it() {
    let e = walk(r#"{"title": "a", "link": 1}"#, |p, v| {
        let _ = object(p, v, "$", &["title"], &[]);
    });
    assert_eq!(rules(&e), vec![Rule::UnknownField]);
    assert_eq!(e[0].path, "$.#1");
}

#[test]
fn a_missing_field_is_named() {
    let e = walk(r#"{}"#, |p, v| {
        let _ = object(p, v, "$", &["title"], &[]);
    });
    assert_eq!(rules(&e), vec![Rule::MissingField]);
    assert_eq!(e[0].path, "$.title");
}

#[test]
fn a_wrong_type_never_echoes_the_value() {
    let e = walk(&format!(r#"{{"title": ["{MARK}"]}}"#), |p, v| {
        if let J::Obj(pairs) = v {
            let _ = int(p, &pairs[0].1, "$.title", 0, 10);
        }
    });
    assert_eq!(rules(&e), vec![Rule::WrongType]);
    let e = walk(&format!(r#"{{"kind": "{MARK}"}}"#), |p, v| {
        if let J::Obj(pairs) = v {
            let _ = word(p, &pairs[0].1, "$.kind", &["extends", "contradicts"]);
        }
    });
    assert_eq!(rules(&e), vec![Rule::WrongType]);
    assert_no_echo(&e, MARK);
}

#[test]
fn numbers_out_of_range_or_not_whole_never_echo_the_number() {
    let big = "918273645546";
    let e = walk(&format!(r#"{{"title": {big}}}"#), |p, v| {
        if let J::Obj(pairs) = v {
            let _ = int(p, &pairs[0].1, "$.title", 0, 10);
        }
    });
    assert_eq!(rules(&e), vec![Rule::OutOfRange]);
    assert_no_echo(&e, big);
    for text in ["918273.5", "-0", "9.18273e5", "18446744073709551616918"] {
        let e = walk(&format!(r#"{{"title": {text}}}"#), |p, v| {
            if let J::Obj(pairs) = v {
                let _ = int(p, &pairs[0].1, "$.title", 0, 10);
            }
        });
        assert_eq!(rules(&e), vec![Rule::NotAnInteger], "{text}");
        assert_no_echo(&e, text);
    }
}

#[test]
fn a_list_over_its_cap_is_refused_before_its_items_are_read() {
    let e = walk(r#"[1, 2, 3]"#, |p, v| {
        let _ = array(p, v, "$", 2);
    });
    assert_eq!(rules(&e), vec![Rule::TooMany]);
}

#[test]
fn a_string_is_read() {
    let e = walk(r#""a""#, |p, v| {
        assert_eq!(string(p, v, "$"), Some("a"));
    });
    assert!(e.is_empty());
}

#[test]
fn problems_stop_at_the_cap_with_too_many_problems() {
    let mut p = Problems::new();
    for _ in 0..MAX_PROBLEMS + 10 {
        p.push(RepertoireError::new("$", Rule::WrongType));
    }
    let e = p.into_vec();
    assert_eq!(e.len(), MAX_PROBLEMS);
    assert_eq!(e.last().map(|e| e.rule), Some(Rule::TooManyProblems));
}

proptest! {
    #[test]
    fn the_reader_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..256)) {
        let _ = read(&bytes, CAP, KNOWN);
    }

    #[test]
    fn no_refusal_echoes_a_key_or_a_value(
        mark in "[a-z][a-zA-Z0-9]{11}",
        bad in prop::sample::select(vec!["\\u0000", "\\u200b", "\\u202e", "\\u0007"]),
        shape in 0..4usize,
    ) {
        let json = match shape {
            0 => format!(r#"{{"{mark}": "{bad}"}}"#),
            1 => format!(r#"{{"title": "{mark}{bad}"}}"#),
            2 => format!(r#"{{"{mark}{bad}": 1}}"#),
            _ => format!(r#"{{"{mark}": 1, "{mark}": 2, "evidence": ["{mark}{bad}"]}}"#),
        };
        let e = read(json.as_bytes(), CAP, KNOWN).err().unwrap_or_default();
        prop_assert!(!e.is_empty());
        for err in &e {
            let shown = format!("{err} {err:?} {}", serde_json::to_string(err).unwrap_or_default());
            prop_assert!(!shown.contains(&mark), "{}", shown);
        }
    }
}

#[test]
fn a_wrong_type_string_or_bool_never_echoes_the_value() {
    let e = walk(&format!(r#"{{"title": "{MARK}"}}"#), |p, v| {
        if let J::Obj(pairs) = v {
            let _ = int(p, &pairs[0].1, "$.title", 0, 10);
        }
    });
    assert_eq!(rules(&e), vec![Rule::WrongType]);
    assert_no_echo(&e, MARK);
    let e = walk(r#"{"title": true}"#, |p, v| {
        if let J::Obj(pairs) = v {
            let _ = string(p, &pairs[0].1, "$.title");
        }
    });
    assert_eq!(rules(&e), vec![Rule::WrongType]);
    assert_no_echo(&e, "true");
}

#[test]
fn a_parsed_value_is_refused_by_the_parser_rule_without_echoing_it() {
    let e = walk(&format!(r#"{{"title": "{MARK}"}}"#), |p, v| {
        if let J::Obj(pairs) = v {
            let got: Option<u8> = parsed(p, &pairs[0].1, "$.title", |_| Err(Rule::OutOfRange));
            assert_eq!(got, None);
        }
    });
    assert_eq!(rules(&e), vec![Rule::OutOfRange]);
    assert_no_echo(&e, MARK);
    let e = walk(r#"{"title": "7"}"#, |p, v| {
        if let J::Obj(pairs) = v {
            let got = parsed(p, &pairs[0].1, "$.title", |s| {
                s.parse::<u8>().map_err(|_| Rule::WrongType)
            });
            assert_eq!(got, Some(7));
        }
    });
    assert!(e.is_empty());
}

#[test]
fn a_known_field_is_found_by_name() {
    let v = read(br#"{"title": "a"}"#, CAP, KNOWN).unwrap_or(J::Null);
    let mut p = Problems::new();
    let obj = object(&mut p, &v, "$", &["title"], &[]);
    assert_eq!(
        obj.and_then(|o| o.get("title")),
        Some(&J::Str("a".to_owned()))
    );
    assert!(p.is_empty());
}

#[test]
fn each_rule_shows_the_same_name_it_serialises_to() {
    for rule in [
        Rule::TooLarge,
        Rule::InvalidUtf8,
        Rule::TooDeep,
        Rule::MalformedJson,
        Rule::ReservedKey,
        Rule::DuplicateKey,
        Rule::RefusedCharacter,
        Rule::UnknownField,
        Rule::MissingField,
        Rule::WrongType,
        Rule::TooMany,
        Rule::OutOfRange,
        Rule::NotAnInteger,
        Rule::TooManyProblems,
        Rule::Empty,
        Rule::TooLong,
        Rule::TooFew,
        Rule::RawHtml,
        Rule::CodeBlock,
        Rule::InlineCode,
        Rule::UnclosedCode,
        Rule::MarkdownLink,
        Rule::MarkdownBlock,
        Rule::InvalidId,
        Rule::NotASlug,
        Rule::NotAHost,
        Rule::NotInVocabulary,
        Rule::DuplicateEntry,
        Rule::SyntheticInDeployed,
        Rule::InvalidAudience,
        Rule::InvalidDate,
        Rule::InvalidLink,
        Rule::HostNotAllowed,
        Rule::OneOf,
        Rule::HashMismatch,
        Rule::SecurityUnconfirmed,
        Rule::LinkOutsideEvidence,
        Rule::EncodedRun,
        Rule::RoleMarker,
        Rule::ChatTemplate,
        Rule::InstructionPhrase,
        Rule::PersonaSwitch,
        Rule::ToolCallShape,
        Rule::ToolName,
        Rule::EmailAddress,
        Rule::PhoneNumber,
        Rule::IpAddress,
        Rule::Uuid,
        Rule::HexId,
        Rule::CredentialShape,
        Rule::LongOpaqueRun,
        Rule::PrivateTerm,
        Rule::NotCanonical,
    ] {
        assert_eq!(
            serde_json::to_string(&rule).unwrap_or_default(),
            format!("\"{rule}\"")
        );
    }
}
