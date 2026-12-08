//! `subject-id`: the bootstrap's derivation (INFRA-0006, D-207). Takes no
//! arguments and reads no environment. Reads one JSON object
//! `{"pepper": "...", "email": "..."}` from stdin (at most 4 KiB) and writes
//! `{"email": "<normalised>", "subject_id": "..."}` to stdout. On refusal it
//! writes only a reason code to stderr and exits 1: never the pepper, never
//! the address, never the parser's own message (which can quote its input).

use std::io::{Read, Write};
use std::process::ExitCode;

use serde::{Deserialize, Serialize};
use subject_id::{SubjectPepper, derive_owner};

/// The most bytes read from stdin.
const MAX_INPUT_BYTES: u64 = 4096;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    pepper: String,
    email: String,
}

#[derive(Serialize)]
struct Output<'a> {
    email: &'a str,
    subject_id: &'a str,
}

fn run() -> Result<String, String> {
    if std::env::args_os().len() != 1 {
        return Err("usage: subject-id takes no arguments; the input is JSON on stdin".into());
    }
    let mut raw = Vec::new();
    std::io::stdin()
        .take(MAX_INPUT_BYTES + 1)
        .read_to_end(&mut raw)
        .map_err(|_| "input: could not read stdin".to_string())?;
    if raw.len() as u64 > MAX_INPUT_BYTES {
        return Err("input: over 4 KiB".into());
    }
    let input: Input = serde_json::from_slice(&raw)
        .map_err(|_| "input: not one JSON object with exactly a pepper and an email".to_string())?;
    let pepper = SubjectPepper::parse(&input.pepper).map_err(|e| e.to_string())?;
    let (email, id) = derive_owner(&pepper, &input.email).map_err(|e| e.to_string())?;
    serde_json::to_string(&Output {
        email: email.as_str(),
        subject_id: id.as_str(),
    })
    .map_err(|_| "output: could not write".to_string())
}

fn main() -> ExitCode {
    match run() {
        Ok(line) => {
            let mut out = std::io::stdout().lock();
            if writeln!(out, "{line}").and_then(|()| out.flush()).is_err() {
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Err(reason) => {
            let _ = writeln!(std::io::stderr(), "subject-id: {reason}");
            ExitCode::FAILURE
        }
    }
}
