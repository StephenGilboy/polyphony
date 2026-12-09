//! INFRA-0006 / D-207: the one SubjectId derivation, pinned by the vectors
//! that the deploy's check and Fermata (FU-367) also run. Every pepper and
//! address here is synthetic.

use proptest::prelude::*;
use serde::Deserialize;
use subject_id::{Refusal, SubjectPepper, derive_owner, derive_subject_id};

#[derive(Deserialize)]
struct Vectors {
    accepted: Vec<Accepted>,
    refused: Vec<Refused>,
}
#[derive(Deserialize)]
struct Accepted {
    name: String,
    pepper: String,
    email: String,
    normalised: String,
    subject_id: String,
}
#[derive(Deserialize)]
struct Refused {
    name: String,
    pepper: String,
    email: String,
    refusal: String,
}

fn vectors() -> Result<Vectors, String> {
    serde_json::from_str(include_str!("../vectors/subject-id.json")).map_err(|e| e.to_string())
}

/// The outcome of one derivation as text: the normalised address and the
/// SubjectId, or the refusal's reason code.
fn outcome(pepper: &str, email: &str) -> Result<(String, String), String> {
    let p = SubjectPepper::parse(pepper).map_err(|e| e.to_string())?;
    let (e, id) = derive_owner(&p, email).map_err(|e| e.to_string())?;
    Ok((e.as_str().to_string(), id.as_str().to_string()))
}

#[test]
fn given_each_accepted_vector_when_derived_then_the_normalised_email_and_subject_id_match()
-> Result<(), String> {
    let v = vectors()?;
    assert!(v.accepted.len() >= 5, "too few vectors");
    assert!(
        v.accepted.iter().any(|a| a.email == a.normalised),
        "a vector whose input is already normalised"
    );
    for a in &v.accepted {
        assert_eq!(
            outcome(&a.pepper, &a.email),
            Ok((a.normalised.clone(), a.subject_id.clone())),
            "{}",
            a.name
        );
        assert_eq!(a.subject_id.len(), 43, "{}", a.name);
    }
    Ok(())
}

#[test]
fn given_each_refused_vector_when_derived_then_it_is_refused_with_its_reason_code_only()
-> Result<(), String> {
    let v = vectors()?;
    for r in &v.refused {
        let got = outcome(&r.pepper, &r.email);
        assert_eq!(got, Err(r.refusal.clone()), "{}", r.name);
        let reason = got.err().unwrap_or_default();
        if !r.email.is_empty() {
            assert!(
                !reason.contains(&r.email),
                "{}: the reason quotes the address",
                r.name
            );
        }
        if !r.pepper.is_empty() {
            assert!(
                !reason.contains(&r.pepper),
                "{}: the reason quotes the pepper",
                r.name
            );
        }
    }
    Ok(())
}

#[test]
fn security_given_a_pepper_of_31_or_33_bytes_padding_whitespace_or_a_non_canonical_spelling_then_it_is_refused_not_repaired()
 {
    let good = "25nb7z6C16EjZ5SrapV_Awm3JHErT1EWayYS1lY1De8";
    assert!(SubjectPepper::parse(good).is_ok());
    for bad in [
        &good[..42],
        &format!("{good}A")[..],
        &format!("{good}=")[..],
        &format!(" {good}")[..],
        &format!("{good}\n")[..],
        &good.replace('_', "/")[..],
        "25nb7z6C16EjZ5SrapV_Awm3JHErT1EWayYS1lY1De9",
        "",
    ] {
        assert_eq!(
            SubjectPepper::parse(bad).err(),
            Some(Refusal::Pepper),
            "{bad:?}"
        );
    }
}

#[test]
fn security_given_a_pepper_when_debug_printed_then_it_is_redacted() -> Result<(), String> {
    let text = "25nb7z6C16EjZ5SrapV_Awm3JHErT1EWayYS1lY1De8";
    let p = SubjectPepper::parse(text).map_err(|e| e.to_string())?;
    let shown = format!("{p:?} {:?}", Some(&p));
    assert!(shown.contains("SubjectPepper(<redacted>)"));
    assert!(!shown.contains(text));
    Ok(())
}

fn pepper_of(bytes: [u8; 32]) -> Result<SubjectPepper, TestCaseError> {
    use base64::Engine;
    SubjectPepper::parse(&base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
        .map_err(|e| TestCaseError::fail(e.to_string()))
}

proptest! {
    #[test]
    fn given_one_pepper_when_two_spellings_normalise_alike_then_their_subject_ids_are_equal(
        key in any::<[u8; 32]>(),
        local in "[a-z0-9]{1,12}(\\+[a-z0-9]{1,6})?",
        pad_l in "[ \t]{0,3}", pad_r in "[ \t\n]{0,3}",
        caps in any::<u64>(),
    ) {
        let p = pepper_of(key)?;
        let plain = format!("{local}@example.test");
        let shouted: String = plain.chars().enumerate().map(|(i, c)| if caps >> (i % 64) & 1 == 1 { c.to_ascii_uppercase() } else { c }).collect();
        let a = derive_owner(&p, &plain).map_err(|e| TestCaseError::fail(e.to_string()))?;
        let b = derive_owner(&p, &format!("{pad_l}{shouted}{pad_r}")).map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_eq!(a.0.as_str(), plain.as_str());
        prop_assert_eq!(b.0.as_str(), plain.as_str());
        prop_assert_eq!(a.1, b.1);
    }

    #[test]
    fn given_two_different_peppers_when_one_address_is_derived_then_the_subject_ids_differ(
        k1 in any::<[u8; 32]>(), k2 in any::<[u8; 32]>(), local in "[a-z0-9]{1,12}",
    ) {
        prop_assume!(k1 != k2);
        let e = counterpoint::normalise_email(&format!("{local}@example.test")).map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_ne!(derive_subject_id(&pepper_of(k1)?, &e), derive_subject_id(&pepper_of(k2)?, &e));
    }

    #[test]
    fn security_given_any_refused_address_then_the_reason_holds_neither_the_address_nor_the_pepper(
        key in any::<[u8; 32]>(), junk in "[a-z]{3,10}[\u{00e0}-\u{00ff}@ ][a-z@]{0,10}",
    ) {
        use base64::Engine;
        let text = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key);
        let p = pepper_of(key)?;
        if let Err(r) = derive_owner(&p, &junk) {
            let reason = r.to_string();
            prop_assert!(!reason.contains(&text));
            // A fixed reason code, never built from the input.
            const CODES: [&str; 6] = ["non-ASCII character", "address too long", "not exactly one @", "local part too long", "local part is not a dot-atom", "domain is not valid"];
            prop_assert!(CODES.iter().any(|c| reason == format!("invalid email: {c}")), "unexpected reason {}", reason);
            let debug = format!("{r:?}");
            prop_assert!(!debug.contains(&text));
        }
    }
}
