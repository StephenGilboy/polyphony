//! INFRA-0006: the `subject-id` binary the bootstrap runs: JSON on stdin,
//! JSON on stdout, a reason code only on refusal, an empty environment.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use serde::Deserialize;

#[derive(Deserialize)]
struct Vectors {
    accepted: Vec<Case>,
    refused: Vec<Case>,
}
#[derive(Deserialize)]
struct Case {
    name: String,
    pepper: String,
    email: String,
    normalised: Option<String>,
    subject_id: Option<String>,
    refusal: Option<String>,
}

fn run(stdin: &[u8], args: &[&str]) -> Result<Output, String> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_subject-id"))
        .args(args)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    if let Some(mut i) = child.stdin.take() {
        // A refusal before reading (arguments) may close stdin first.
        let _ = i.write_all(stdin);
    }
    child.wait_with_output().map_err(|e| e.to_string())
}

fn input(pepper: &str, email: &str) -> Vec<u8> {
    serde_json::json!({ "pepper": pepper, "email": email })
        .to_string()
        .into_bytes()
}

fn vectors() -> Result<Vectors, String> {
    serde_json::from_str(include_str!("../vectors/subject-id.json")).map_err(|e| e.to_string())
}

#[test]
fn given_each_accepted_vector_on_stdin_with_an_empty_environment_then_stdout_carries_the_normalised_email_and_subject_id()
-> Result<(), String> {
    for c in vectors()?.accepted {
        let out = run(&input(&c.pepper, &c.email), &[])?;
        assert!(
            out.status.success(),
            "{}: {}",
            c.name,
            String::from_utf8_lossy(&out.stderr)
        );
        let got: serde_json::Value =
            serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
        assert_eq!(
            got,
            serde_json::json!({ "email": c.normalised, "subject_id": c.subject_id }),
            "{}",
            c.name
        );
        assert!(out.stderr.is_empty(), "{}", c.name);
    }
    Ok(())
}

#[test]
fn security_given_each_refused_vector_then_it_exits_1_with_only_the_reason_code_and_never_the_pepper_or_address()
-> Result<(), String> {
    for c in vectors()?.refused {
        let out = run(&input(&c.pepper, &c.email), &[])?;
        assert_eq!(out.status.code(), Some(1), "{}", c.name);
        assert!(out.stdout.is_empty(), "{}", c.name);
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(
            err.trim_end(),
            format!("subject-id: {}", c.refusal.unwrap_or_default()),
            "{}",
            c.name
        );
        if !c.pepper.is_empty() {
            assert!(!err.contains(&c.pepper), "{}", c.name);
        }
        assert!(!err.contains(&c.email), "{}", c.name);
    }
    Ok(())
}

#[test]
fn security_given_malformed_json_an_unknown_field_or_over_4_kib_then_it_refuses_without_quoting_the_input()
-> Result<(), String> {
    let pepper = "25nb7z6C16EjZ5SrapV_Awm3JHErT1EWayYS1lY1De8";
    let cases: Vec<(Vec<u8>, &str)> = vec![
        (format!("{{\"pepper\": \"{pepper}\", \"email\": 7}}").into_bytes(), "input: not one JSON object"),
        (format!("{{\"pepper\": \"{pepper}\", \"email\": \"owner@example.test\", \"extra\": \"{pepper}\"}}").into_bytes(), "input: not one JSON object"),
        (format!("{{\"pepper\": \"{pepper}\"").into_bytes(), "input: not one JSON object"),
        (format!("{{\"pepper\": \"{pepper}\", \"email\": \"{}@example.test\"}}", "a".repeat(5000)).into_bytes(), "input: over 4 KiB"),
    ];
    for (stdin, want) in cases {
        let out = run(&stdin, &[])?;
        assert_eq!(out.status.code(), Some(1));
        assert!(out.stdout.is_empty());
        let err = String::from_utf8_lossy(&out.stderr);
        assert!(err.contains(want), "{err}");
        assert!(!err.contains(pepper), "the refusal quotes the pepper");
        assert!(
            !err.contains("owner@example.test"),
            "the refusal quotes the address"
        );
    }
    Ok(())
}

#[test]
fn security_given_any_argument_then_it_refuses_so_nothing_secret_is_ever_passed_in_argv()
-> Result<(), String> {
    let out = run(b"", &["25nb7z6C16EjZ5SrapV_Awm3JHErT1EWayYS1lY1De8"])?;
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("takes no arguments"));
    assert!(!String::from_utf8_lossy(&out.stderr).contains("25nb7z6C"));
    Ok(())
}
