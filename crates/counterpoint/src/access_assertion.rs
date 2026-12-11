//! Cloudflare Access assertions (CAD-0002; FU-152, D-24, D-25).
//!
//! Staging sits behind a Cloudflare Access application (D-46), which hands
//! each request it admits to the Worker with a `Cf-Access-Jwt-Assertion`
//! header: a compact JWT signed RS256 by the Access team. A staging Worker
//! checks it itself rather than trusting the header's presence.
//!
//! As with Scope claims, Web Crypto checks the signature and Counterpoint
//! does everything around it: [`split_access_assertion`] takes the token
//! apart (sizes, shape, canonical base64url, `alg` exactly RS256, a `kid`),
//! [`access_key_for`] chooses the one team key the `kid` names, and
//! [`check_access_assertion`] checks the claims (issuer, audience, expiry,
//! not-before, issued-at) and names who Access admitted. Refusals carry a
//! reason only, never the token, a claim or a key.
//!
//! [`check_access_assertion`] must only ever run after the signature over
//! [`AccessAssertionParts::signing_input`] verified with the key
//! [`access_key_for`] chose: `@polyphony/counterpoint`'s
//! `verifyAccessAssertion` is the one caller, and runs both halves.

use base64::Engine;
use base64::alphabet;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::{Map, Value};

use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::policy::MAX_EMAIL_BYTES;

/// The longest Access assertion looked at, in bytes. Access's own are about
/// a kilobyte; the bound only stops work on junk.
pub const MAX_ACCESS_ASSERTION_BYTES: usize = 8 * 1024;
/// The longest team key set (`/cdn-cgi/access/certs`) looked at, in bytes.
pub const MAX_ACCESS_KEYS_BYTES: usize = 64 * 1024;
/// How far a not-before or issued-at time may be ahead of now, in seconds:
/// Access's clock and the Worker's are not the same clock.
pub const ACCESS_CLOCK_SKEW_SECS: u64 = 60;

/// The longest key id.
const MAX_KID_CHARS: usize = 128;
/// RSA moduli and signatures from 2048 to 4096 bits.
const MIN_RSA_BYTES: usize = 256;
const MAX_RSA_BYTES: usize = 512;
/// The longest service token client id.
const MAX_CLIENT_ID_CHARS: usize = 128;
/// The only RSA public exponent accepted (65537).
const EXPONENT: &str = "AQAB";

/// Unpadded base64url; padding and non-zero trailing bits refused, so each
/// byte string has one spelling.
const B64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(false),
);

/// Why an Access assertion was refused. A reason, never a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum AccessRefusal {
    /// Not a compact JWT of the accepted shape (segments, base64url, JSON,
    /// a `kid`, no `crit`), or a claim of the wrong type.
    Malformed,
    /// The header's `alg` is not exactly `RS256` (`none` and `HS256`
    /// included).
    Algorithm,
    /// The team's key set is not a JWK Set.
    MalformedKeys,
    /// No key in the team's set has the assertion's `kid`.
    UnknownKey,
    /// More than one key in the team's set has the assertion's `kid`.
    AmbiguousKey,
    /// The key with the assertion's `kid` is not an RS256 signing key of
    /// 2048 to 4096 bits with exponent 65537, or holds a private member.
    BadKey,
    /// The signature does not verify (judged by Web Crypto).
    BadSignature,
    /// `iss` is not the team domain.
    WrongIssuer,
    /// `aud` does not hold the application's audience tag.
    WrongAudience,
    /// Now is at or after `exp`.
    Expired,
    /// `nbf` is further ahead than the allowed clock skew.
    NotYetValid,
    /// `iat` is further ahead than the allowed clock skew.
    IssuedInFuture,
    /// Neither exactly a service token (`common_name`, no `email`) nor
    /// exactly a user (`email`, no `common_name`).
    NoIdentity,
}

impl From<AccessRefusal> for CounterpointError {
    fn from(reason: AccessRefusal) -> Self {
        Self::AccessAssertionRefused(reason)
    }
}

/// Who Access admitted, from a checked assertion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind")]
pub enum AccessIdentity {
    /// A service token: its client id (the JWT's `common_name`). CAD-0010
    /// maps an identity on this id, never on the token's name or tags.
    ServiceToken {
        /// The service token's client id.
        client_id: String,
    },
    /// A person signed in to Access: the email Access gives.
    User {
        /// The email address, as Access gives it.
        email: String,
    },
}

/// An Access assertion taken apart by [`split_access_assertion`]. Read-only,
/// and only `split_access_assertion` makes one, so the signing input whose
/// signature is checked is always the one whose payload is checked.
#[derive(Clone, PartialEq, Eq)]
pub struct AccessAssertionParts {
    kid: String,
    signing_input: String,
    signature: Vec<u8>,
    payload: Vec<u8>,
}

impl AccessAssertionParts {
    /// The key id the header names.
    pub fn kid(&self) -> &str {
        &self.kid
    }

    /// The bytes the RS256 signature covers: `<header>.<payload>` as sent.
    pub fn signing_input(&self) -> &str {
        &self.signing_input
    }

    /// The signature bytes.
    pub fn signature(&self) -> &[u8] {
        &self.signature
    }
}

impl std::fmt::Debug for AccessAssertionParts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // The kid is the team's public key id; nothing else is shown.
        f.debug_struct("AccessAssertionParts")
            .field("kid", &self.kid)
            .finish_non_exhaustive()
    }
}

fn malformed() -> CounterpointError {
    AccessRefusal::Malformed.into()
}

fn decode(segment: &str) -> Result<Vec<u8>, CounterpointError> {
    if segment.is_empty() {
        return Err(malformed());
    }
    B64.decode(segment).map_err(|_| malformed())
}

fn object(bytes: &[u8]) -> Option<Map<String, Value>> {
    match serde_json::from_slice::<Value>(bytes).ok()? {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

fn is_kid(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_KID_CHARS
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

/// Takes an Access assertion apart for Web Crypto: refuses one over
/// [`MAX_ACCESS_ASSERTION_BYTES`] (`AccessAssertionTooLarge`), and with
/// `Malformed` anything but three canonical base64url segments whose header
/// is a JSON object naming a `kid` and no `crit`, whose payload is a JSON
/// object and whose signature is 256 to 512 bytes; an `alg` other than
/// exactly `RS256` is `Algorithm`.
pub fn split_access_assertion(token: &str) -> Result<AccessAssertionParts, CounterpointError> {
    if token.len() > MAX_ACCESS_ASSERTION_BYTES {
        return Err(CounterpointError::AccessAssertionTooLarge { len: token.len() });
    }
    let mut segments = token.split('.');
    let (Some(h), Some(p), Some(s), None) = (
        segments.next(),
        segments.next(),
        segments.next(),
        segments.next(),
    ) else {
        return Err(malformed());
    };
    let header = object(&decode(h)?).ok_or_else(malformed)?;
    if header.get("alg") != Some(&Value::String("RS256".to_owned())) {
        return Err(AccessRefusal::Algorithm.into());
    }
    if header.contains_key("crit") {
        return Err(malformed());
    }
    let kid = match header.get("kid") {
        Some(Value::String(kid)) if is_kid(kid) => kid.clone(),
        _ => return Err(malformed()),
    };
    let payload = decode(p)?;
    if object(&payload).is_none() {
        return Err(malformed());
    }
    let signature = decode(s)?;
    if !(MIN_RSA_BYTES..=MAX_RSA_BYTES).contains(&signature.len()) {
        return Err(malformed());
    }
    Ok(AccessAssertionParts {
        kid,
        signing_input: format!("{h}.{p}"),
        signature,
        payload,
    })
}

/// The members Web Crypto imports an RS256 verifying key from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AccessVerifyingKey {
    /// The key id.
    pub kid: String,
    /// The modulus, unpadded base64url.
    pub n: String,
    /// The public exponent, unpadded base64url (always `AQAB`).
    pub e: String,
}

/// The one key in the team's JWK Set (`/cdn-cgi/access/certs`, members
/// other than `keys` ignored) whose `kid` is `kid`. Refused: a set over
/// [`MAX_ACCESS_KEYS_BYTES`] (`AccessKeysTooLarge`) or not a JWK Set
/// (`MalformedKeys`); no key with that `kid` (`UnknownKey`) or more than
/// one (`AmbiguousKey`); and (`BadKey`) one that isn't `kty` RSA, has a
/// `use` other than `sig` or an `alg` other than `RS256`, holds a private
/// member, or whose modulus isn't 2048 to 4096 bits in canonical base64url
/// or whose exponent isn't 65537.
pub fn access_key_for(jwks_json: &str, kid: &str) -> Result<AccessVerifyingKey, CounterpointError> {
    if jwks_json.len() > MAX_ACCESS_KEYS_BYTES {
        return Err(CounterpointError::AccessKeysTooLarge {
            len: jwks_json.len(),
        });
    }
    let refused = |r: AccessRefusal| -> CounterpointError { r.into() };
    let set = object(jwks_json.as_bytes()).ok_or_else(|| refused(AccessRefusal::MalformedKeys))?;
    let Some(Value::Array(keys)) = set.get("keys") else {
        return Err(refused(AccessRefusal::MalformedKeys));
    };
    let mut found = None;
    for key in keys {
        let Value::Object(key) = key else {
            return Err(refused(AccessRefusal::MalformedKeys));
        };
        if key.get("kid").and_then(Value::as_str) == Some(kid) {
            if found.is_some() {
                return Err(refused(AccessRefusal::AmbiguousKey));
            }
            found = Some(key);
        }
    }
    let key = found.ok_or_else(|| refused(AccessRefusal::UnknownKey))?;
    let text = |name: &str| key.get(name).and_then(Value::as_str);
    let optional_is = |name: &str, want: &str| match key.get(name) {
        None => true,
        Some(v) => v.as_str() == Some(want),
    };
    let private = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"]
        .iter()
        .any(|m| key.contains_key(*m));
    if text("kty") != Some("RSA")
        || !optional_is("use", "sig")
        || !optional_is("alg", "RS256")
        || private
        || text("e") != Some(EXPONENT)
    {
        return Err(refused(AccessRefusal::BadKey));
    }
    let n = text("n").ok_or_else(|| refused(AccessRefusal::BadKey))?;
    let modulus = B64.decode(n).map_err(|_| refused(AccessRefusal::BadKey))?;
    let canonical = modulus.first().is_some_and(|b| *b != 0);
    if !canonical || !(MIN_RSA_BYTES..=MAX_RSA_BYTES).contains(&modulus.len()) {
        return Err(refused(AccessRefusal::BadKey));
    }
    Ok(AccessVerifyingKey {
        kid: kid.to_owned(),
        n: n.to_owned(),
        e: EXPONENT.to_owned(),
    })
}

fn seconds(claims: &Map<String, Value>, name: &str) -> Result<Option<u64>, CounterpointError> {
    match claims.get(name) {
        None => Ok(None),
        Some(v) => v.as_u64().map(Some).ok_or_else(malformed),
    }
}

fn non_empty<'a>(
    claims: &'a Map<String, Value>,
    name: &str,
) -> Result<Option<&'a str>, CounterpointError> {
    match claims.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.is_empty() => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(malformed()),
    }
}

fn is_client_id(s: &str) -> bool {
    s.len() <= MAX_CLIENT_ID_CHARS
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

fn is_plain_email(s: &str) -> bool {
    s.len() <= MAX_EMAIL_BYTES && s.contains('@') && !s.chars().any(char::is_control)
}

/// Every check on a split assertion's claims, for the Access application
/// whose audience tag is `audience`, from the team whose issuer is `issuer`
/// (`https://<team>.cloudflareaccess.com`), at `now`. Call it only after
/// the signature verified (see the module docs). In order: `iss` is
/// exactly `issuer` (`WrongIssuer`); `aud`, a string or a list of strings,
/// holds `audience` (`WrongAudience`); `exp` is present and after now
/// (`Expired`); `nbf` and `iat`, when present, are no more than
/// [`ACCESS_CLOCK_SKEW_SECS`] ahead (`NotYetValid`, `IssuedInFuture`); and
/// who was admitted (`NoIdentity`). A claim of the wrong type is
/// `Malformed`.
pub fn check_access_assertion(
    parts: &AccessAssertionParts,
    issuer: &str,
    audience: &str,
    now: UnixSeconds,
) -> Result<AccessIdentity, CounterpointError> {
    let claims = object(&parts.payload).ok_or_else(malformed)?;
    match claims.get("iss") {
        Some(Value::String(iss)) if !issuer.is_empty() && iss == issuer => {}
        Some(Value::String(_)) | None => return Err(AccessRefusal::WrongIssuer.into()),
        Some(_) => return Err(malformed()),
    }
    let audiences: Vec<&str> = match claims.get("aud") {
        Some(Value::String(a)) => vec![a.as_str()],
        Some(Value::Array(list)) => list
            .iter()
            .map(|a| a.as_str().ok_or_else(malformed))
            .collect::<Result<_, _>>()?,
        None => Vec::new(),
        Some(_) => return Err(malformed()),
    };
    if audience.is_empty() || !audiences.contains(&audience) {
        return Err(AccessRefusal::WrongAudience.into());
    }
    let now = now.get();
    let exp = seconds(&claims, "exp")?.ok_or_else(malformed)?;
    if now >= exp {
        return Err(AccessRefusal::Expired.into());
    }
    let ahead = now.saturating_add(ACCESS_CLOCK_SKEW_SECS);
    if seconds(&claims, "nbf")?.is_some_and(|nbf| nbf > ahead) {
        return Err(AccessRefusal::NotYetValid.into());
    }
    if seconds(&claims, "iat")?.is_some_and(|iat| iat > ahead) {
        return Err(AccessRefusal::IssuedInFuture.into());
    }
    match (
        non_empty(&claims, "common_name")?,
        non_empty(&claims, "email")?,
    ) {
        (Some(client_id), None) if is_client_id(client_id) => Ok(AccessIdentity::ServiceToken {
            client_id: client_id.to_owned(),
        }),
        (None, Some(email)) if is_plain_email(email) => Ok(AccessIdentity::User {
            email: email.to_owned(),
        }),
        _ => Err(AccessRefusal::NoIdentity.into()),
    }
}
