//! D-450 through `propose`: which Source labels a Proposal may carry, given
//! the config's and those on Lessons, and what a refusal says.
#![cfg(not(target_arch = "wasm32"))]

use repertoire_core::limits::MAX_USED_LABELS;
use repertoire_wasm::propose;
use serde_json::{Value, json};

const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

fn context() -> String {
    json!({
        "tool_names": ["repertoire.read"],
        "client_name": null,
        "client_id": "client-1",
        "random": "00000000000000ff",
        "today": "2026-12-20",
        "environment": "local",
        "made_by": "import"
    })
    .to_string()
}

fn proposal(label: &str) -> String {
    json!({
        "title": "Baseline first",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["ci"],
        "basis": "measured",
        "evidence": [],
        "source_label": label,
        "happened": "2026-12"
    })
    .to_string()
}

/// The config with these starting labels; `None` leaves the field out.
fn config(labels: Option<&[&str]>) -> String {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_default();
    match (v.as_object_mut(), labels) {
        (Some(o), None) => drop(o.remove("source_labels")),
        (_, Some(l)) => v["source_labels"] = json!(l),
        _ => unreachable!("the sample is an object"),
    }
    v.to_string()
}

/// What published Lessons use: these labels.
fn in_use(labels: &Value) -> String {
    json!({ "themes": [], "labels": labels, "sites": [] }).to_string()
}

fn answered(config: &str, label: &str, used: &[&str]) -> Value {
    let out = propose(
        config,
        &proposal(label),
        "[]",
        &in_use(&json!(used)),
        &context(),
    );
    serde_json::from_str(&out).unwrap_or_default()
}

fn at_label(rule: &str) -> Value {
    json!({
        "type": "Refused",
        "detail": {
            "argument": "proposal",
            "problems": [{ "path": "$.source_label", "rule": rule }]
        }
    })
}

#[test]
fn given_a_config_with_no_starting_labels_then_a_new_label_is_taken() {
    for config in [config(None), config(Some(&[]))] {
        assert_eq!(answered(&config, "Harbor map", &[])["ok"], true);
        assert_eq!(answered(&config, "Harbor map", &["Garden log"])["ok"], true);
    }
}

#[test]
fn given_a_new_label_out_of_shape_then_refused_at_the_label() {
    for (label, rule) in [
        ("Harbor (map)", "label_shape"),
        ("Hafen Übersicht", "label_shape"),
        ("A label of thirty-seven letters, long", "too_long"),
    ] {
        assert_eq!(
            answered(CONFIG, label, &[])["error"],
            at_label(rule),
            "{label}"
        );
        assert_eq!(
            answered(CONFIG, label, &[label])["ok"],
            true,
            "{label}: on a Lesson already"
        );
    }
}

#[test]
fn given_a_known_label_spelled_another_way_then_the_answer_names_the_known_one() {
    let same_as = |known: &str| json!({ "type": "UseKnownLabel", "detail": { "known": known } });
    assert_eq!(
        answered(CONFIG, "harbor-map", &["Garden log", "Harbor map"])["error"],
        same_as("Harbor map")
    );
    assert_eq!(
        answered(CONFIG, "example-project", &[])["error"],
        same_as("Example project"),
        "a starting label is known too"
    );
    assert_eq!(
        answered(CONFIG, "harbor-map", &["Harbor map", "harbor-map"])["ok"],
        true,
        "known itself"
    );
}

#[test]
fn security_given_a_label_the_nets_refuse_then_no_known_label_is_named() {
    let out = answered(CONFIG, "Project Placeholder", &["project-placeholder"]);
    assert_eq!(out["error"], at_label("private_term"));
}

#[test]
fn given_labels_of_another_shape_then_the_argument_is_named_and_nothing_from_it() {
    let send = |labels: &str| -> Value {
        let out = propose(CONFIG, &proposal("Harbor map"), "[]", labels, &context());
        serde_json::from_str::<Value>(&out).unwrap_or_default()["error"].clone()
    };
    for bad in [
        "{}",
        "[]",
        "null",
        "",
        r#"{"themes":[],"labels":[1],"sites":[]}"#,
        r#"{"themes":[],"labels":[]}"#,
    ] {
        assert_eq!(
            send(bad),
            json!({ "type": "InvalidWire", "detail": { "argument": "used" } }),
            "{bad}"
        );
    }
    assert_eq!(
        send(&in_use(&json!(["Garden log", "# zqmark"]))),
        json!({ "type": "StoredInvalid", "detail": { "argument": "used", "index": 1 } })
    );
    let many: Vec<String> = (0..=MAX_USED_LABELS)
        .map(|i| format!("Label {i}"))
        .collect();
    assert_eq!(
        send(&in_use(&json!(many))),
        json!({ "type": "TooLarge", "detail": { "argument": "used" } })
    );
}
