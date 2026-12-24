//! Scope claims at the edge (CTR-0002, D-25): the bytes Web Crypto signs,
//! the signed form, and every check after the signature. Web Crypto does the
//! signing and the signature check itself; nothing here holds a private key.

use counterpoint::{
    AllowedCall, CallDigest, CallTexts, CounterpointError, Issuer, KeyId, MotifId, ScopeClaims,
    SignedClaims, VerifiedClaims, VerifyingKeySet, authorize_call, edge,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, claims_size, unix_seconds};
use crate::manifest::Manifest;

fn parse_claims(claims_json: &str) -> Result<ScopeClaims, CounterpointError> {
    claims_size(claims_json)?;
    serde_json::from_str(claims_json)
        .map_err(|_| CounterpointError::MalformedClaims("claims are not of the right shape"))
}

fn input_for(
    claims_json: &str,
    kid: &str,
) -> Result<counterpoint::SigningInput, CounterpointError> {
    let claims = parse_claims(claims_json)?;
    let kid = KeyId::try_from(kid)?;
    Ok(counterpoint::signing_input(&claims, &kid))
}

/// The bytes to sign for `claims_json` under key `kid`, as text (they are
/// ASCII: tag, kid and base64url payload).
#[wasm_bindgen]
pub fn signing_input(claims_json: &str, kid: &str) -> String {
    answer(input_for(claims_json, kid).and_then(|input| ascii(input.as_bytes())))
}

/// Signed claims from `claims_json`, `kid` and a 64-byte signature. The
/// signing input is computed again here, so no caller-made input is signed
/// into the result.
#[wasm_bindgen]
pub fn assemble(claims_json: &str, kid: &str, signature: &[u8]) -> String {
    answer(assembled(claims_json, kid, signature))
}

fn assembled(claims_json: &str, kid: &str, signature: &[u8]) -> Result<String, CounterpointError> {
    let input = input_for(claims_json, kid)?;
    let signature: &[u8; 64] = signature
        .try_into()
        .map_err(|_| CounterpointError::MalformedClaims("signature is not 64 bytes"))?;
    Ok(counterpoint::assemble(&input, signature).into())
}

fn ascii(bytes: &[u8]) -> Result<String, CounterpointError> {
    String::from_utf8(bytes.to_vec())
        .map_err(|_| CounterpointError::MalformedClaims("signing input is not ASCII"))
}

/// What Web Crypto needs to check a signature: the key id, the exact signed
/// bytes (as ASCII text) and the 64 signature bytes.
#[derive(Serialize)]
struct Parts<'a> {
    kid: &'a KeyId,
    signing_input: String,
    signature: &'a [u8],
}

/// Splits signed claims for Web Crypto (Counterpoint's `split`: size, shape,
/// tag, key id, canonical base64url). No JSON is parsed.
#[wasm_bindgen]
pub fn split(signed: &str) -> String {
    let parts = claims_size(signed)
        .and_then(|()| counterpoint::split(&SignedClaims::from_wire(signed.to_owned())));
    match parts {
        Err(e) => answer::<()>(Err(e)),
        Ok(parts) => answer(
            ascii(parts.signing_input().as_bytes()).map(|signing_input| Parts {
                kid: parts.kid(),
                signing_input,
                signature: parts.signature(),
            }),
        ),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyPair {
    kid: String,
    public_key: [u8; 32],
}

#[derive(Serialize)]
struct KeysStatus<'a> {
    issuer: &'a Issuer,
    kids: Vec<&'a KeyId>,
}

/// The digest of a call's texts, each exactly as it crossed the service
/// binding (Counterpoint's `CallTexts::digest`): what Cadence signs and a
/// Motif compares. No text is parsed.
#[wasm_bindgen]
pub fn call_digest(
    arguments: &str,
    capabilities: Option<String>,
    request_state: Option<String>,
    input_responses: Option<String>,
) -> String {
    answer(
        CallTexts {
            arguments,
            capabilities: capabilities.as_deref(),
            request_state: request_state.as_deref(),
            input_responses: input_responses.as_deref(),
        }
        .digest(),
    )
}

/// The Scope claims to sign for an allowed call (`allowed_json`, as
/// `check_call` and its siblings gave it) sent with these texts
/// (Counterpoint's `AllowedCall::claims_for`).
#[wasm_bindgen]
pub fn claims_for(
    allowed_json: &str,
    arguments: &str,
    capabilities: Option<String>,
    request_state: Option<String>,
    input_responses: Option<String>,
) -> String {
    answer(allowed_call(allowed_json).and_then(|allowed| {
        allowed.claims_for(&CallTexts {
            arguments,
            capabilities: capabilities.as_deref(),
            request_state: request_state.as_deref(),
            input_responses: input_responses.as_deref(),
        })
    }))
}

fn allowed_call(allowed_json: &str) -> Result<AllowedCall, CounterpointError> {
    claims_size(allowed_json)?;
    serde_json::from_str(allowed_json)
        .map_err(|_| CounterpointError::MalformedClaims("allowed call is not of the right shape"))
}

/// A verifying key set for one issuer, built once per isolate from the same
/// key bytes the shell imports into Web Crypto. A refused set keeps its
/// refusal and answers every call with it.
#[wasm_bindgen]
pub struct Keys(Result<VerifyingKeySet, CounterpointError>);

#[wasm_bindgen]
impl Keys {
    /// The set of `pairs_json` (`[{"kid": ..., "public_key": [32 bytes]}]`)
    /// for `issuer`: Counterpoint's `VerifyingKeySet::from_pairs`, which
    /// refuses weak, mixed-order, non-canonical and duplicate keys.
    #[wasm_bindgen(constructor)]
    pub fn new(issuer: &str, pairs_json: &str) -> Keys {
        Keys(build(issuer, pairs_json))
    }

    /// The issuer and key ids, or why the set was refused.
    pub fn status(&self) -> String {
        answer(self.0.as_ref().map_err(Clone::clone).map(|set| KeysStatus {
            issuer: set.issuer(),
            kids: set.key_ids().collect(),
        }))
    }

    /// Every check after the signature (`edge::check_signed_payload`) for
    /// `signed` at Motif `audience` and time `now`. The shell calls it only
    /// after Web Crypto verified the signature with the key the claims' kid
    /// names (FU-111).
    pub fn check_signed_payload(&self, signed: &str, audience: &str, now: f64) -> String {
        answer(
            self.checked(signed, audience, now)
                .map(VerifiedClaims::into_claims),
        )
    }

    /// Whether the claims `verifyClaims` checked (the same signed text,
    /// audience and time, which the shell keeps) let their holder call
    /// `tool`, as the Motif's own `manifest` lists it: the post-signature
    /// checks again, to get Counterpoint's `VerifiedClaims`, then
    /// `authorize_call` with `received`, what [`call_digest`] gave for the
    /// texts the Motif received (absent when it gave none). A Tool the
    /// manifest doesn't list is `UnknownTool`.
    pub fn authorize(
        &self,
        signed: &str,
        audience: &str,
        now: f64,
        manifest: &Manifest,
        tool: &str,
        received: Option<String>,
    ) -> String {
        answer(
            self.checked(signed, audience, now)
                .and_then(|verified| authorized(&verified, manifest, tool, received)),
        )
    }
}

fn build(issuer: &str, pairs_json: &str) -> Result<VerifyingKeySet, CounterpointError> {
    let issuer = Issuer::try_from(issuer)?;
    let pairs: Vec<KeyPair> = serde_json::from_str(pairs_json)
        .map_err(|_| CounterpointError::MalformedClaims("key list is not of the right shape"))?;
    let pairs = pairs
        .into_iter()
        .map(|p| Ok((KeyId::try_from(p.kid)?, p.public_key)))
        .collect::<Result<Vec<_>, CounterpointError>>()?;
    VerifyingKeySet::from_pairs(issuer, &pairs)
}

impl Keys {
    fn checked(
        &self,
        signed: &str,
        audience: &str,
        now: f64,
    ) -> Result<VerifiedClaims, CounterpointError> {
        let set = self.0.as_ref().map_err(Clone::clone)?;
        claims_size(signed)?;
        let parts = counterpoint::split(&SignedClaims::from_wire(signed.to_owned()))?;
        let audience = MotifId::try_from(audience)?;
        let now = unix_seconds(now)?;
        edge::check_signed_payload(&parts, set, &audience, now)
    }
}

fn authorized(
    verified: &VerifiedClaims,
    manifest: &Manifest,
    tool: &str,
    received: Option<String>,
) -> Result<(), CounterpointError> {
    let manifest = manifest.get()?;
    let tool = counterpoint::ToolName::try_from(tool)?;
    let spec = manifest
        .tools()
        .iter()
        .find(|spec| spec.name() == &tool)
        .ok_or_else(|| CounterpointError::UnknownTool(tool.clone()))?;
    let received = received.map(CallDigest::try_from).transpose()?;
    authorize_call(spec, verified, received.as_ref())
}
