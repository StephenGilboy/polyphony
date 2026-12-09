//! Cloudflare Access assertions at the edge (CAD-0002, FU-152): the parts
//! Web Crypto needs to check the RS256 signature, the team key the `kid`
//! names, and every check after the signature. Web Crypto does the
//! signature check itself; `@polyphony/counterpoint`'s
//! `verifyAccessAssertion()` calls [`check_access_assertion`] only after it
//! verified, so no Worker calls these bindings directly.

use counterpoint::{AccessIdentity, CounterpointError};
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};

/// What Web Crypto needs: the key id, the signed text and the signature.
#[derive(Serialize)]
struct Parts<'a> {
    kid: &'a str,
    signing_input: &'a str,
    signature: &'a [u8],
}

/// Takes an assertion apart (Counterpoint's `split_access_assertion`).
#[wasm_bindgen]
pub fn split_access_assertion(token: &str) -> String {
    match counterpoint::split_access_assertion(token) {
        Err(e) => answer::<()>(Err(e)),
        Ok(parts) => answer(Ok(Parts {
            kid: parts.kid(),
            signing_input: parts.signing_input(),
            signature: parts.signature(),
        })),
    }
}

/// The team key (`{kid, n, e}`) the assertion's `kid` names, from the
/// team's JWK Set (Counterpoint's `access_key_for`).
#[wasm_bindgen]
pub fn access_key_for(jwks_json: &str, kid: &str) -> String {
    answer(counterpoint::access_key_for(jwks_json, kid))
}

/// Every check after the signature for `token` (split again here, so the
/// checked payload is the one whose signature was verified), for the
/// application `audience` of the team `issuer` at `now`.
#[wasm_bindgen]
pub fn check_access_assertion(token: &str, issuer: &str, audience: &str, now: f64) -> String {
    answer(checked(token, issuer, audience, now))
}

fn checked(
    token: &str,
    issuer: &str,
    audience: &str,
    now: f64,
) -> Result<AccessIdentity, CounterpointError> {
    let parts = counterpoint::split_access_assertion(token)?;
    let now = unix_seconds(now)?;
    counterpoint::check_access_assertion(&parts, issuer, audience, now)
}
