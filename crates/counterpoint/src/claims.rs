//! Scope claims (D-04): what Cadence vouches for when it calls a Motif's
//! Tool, and the times and issuer they carry. Signing and verification are in
//! `signing.rs`; this module holds the claims' rules and their one canonical
//! JSON form.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::digest::Sha256Digest;
use crate::error::CounterpointError;
use crate::ids::{GrantId, MotifId, RequestId, Subject, ToolName};
use crate::policy::{PageKind, check_held_scopes, refuse_page_scopes};
use crate::scope::ScopeSet;
use crate::signing::wire_len_for_payload;

/// The most bytes signed Scope claims may take on the wire. Checked before
/// anything else when verifying, and by [`ScopeClaims::new`] so every claims
/// value that can be built can be signed with any key id.
pub const MAX_SIGNED_CLAIMS_BYTES: usize = 4096;

/// The Grant every call of an open page is made under: no stored Grant, and
/// no token's, since such a page has nobody signed in (D-394, D-463).
pub const PAGE_GRANT: &str = "page";

/// The Grant every Owner page call is made under (D-429): no stored Grant and
/// no token's. It tells a Motif and the logs such a call from one of the
/// Owner's agents.
pub const OWNER_PAGE_GRANT: &str = "owner-page";

/// A time in whole seconds since the Unix epoch, at most 2^53 - 1 so a
/// JavaScript number carries it exactly. JSON: an integer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "u64", into = "u64")]
pub struct UnixSeconds(u64);

impl UnixSeconds {
    /// The largest time: 2^53 - 1 (JavaScript's `Number.MAX_SAFE_INTEGER`).
    pub const MAX: UnixSeconds = UnixSeconds((1 << 53) - 1);

    /// The number of seconds.
    pub fn get(self) -> u64 {
        self.0
    }
}

impl TryFrom<u64> for UnixSeconds {
    type Error = CounterpointError;
    fn try_from(secs: u64) -> Result<Self, Self::Error> {
        if secs <= Self::MAX.0 {
            Ok(Self(secs))
        } else {
            Err(CounterpointError::TimeOutOfRange)
        }
    }
}

impl From<UnixSeconds> for u64 {
    fn from(t: UnixSeconds) -> u64 {
        t.0
    }
}

impl JsonSchema for UnixSeconds {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("UnixSeconds")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "Whole seconds since the Unix epoch, at most 2^53 - 1.",
            "type": "integer",
            "minimum": 0,
            "maximum": 9_007_199_254_740_991_u64,
        })
    }
}

/// The most bytes in an [`Issuer`].
const MAX_ISSUER_BYTES: usize = 128;

fn is_issuer(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("https://") else {
        return false;
    };
    let (host, path) = match rest.find('/') {
        Some(i) => rest.split_at(i),
        None => (rest, ""),
    };
    s.len() <= MAX_ISSUER_BYTES
        && !host.is_empty()
        && host
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'.' || c == b'-')
        && path
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._~/-".contains(&c))
}

/// Who issued Scope claims: Cadence's canonical MCP URL in this environment.
///
/// `https://`, a host of lower-case `[a-z0-9.-]`, then an optional path of
/// `[A-Za-z0-9._~/-]`; at most 128 bytes; no query, fragment, userinfo, port
/// or percent-escape. Compared byte for byte and never normalised, so
/// `https://example.test/mcp/` is another issuer. Refusals give the length
/// only.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Issuer(String);

impl Issuer {
    /// The issuer as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for Issuer {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        if is_issuer(&s) {
            Ok(Self(s))
        } else {
            Err(CounterpointError::InvalidIssuer { len: s.len() })
        }
    }
}

impl TryFrom<&str> for Issuer {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::try_from(s.to_owned())
    }
}

impl From<Issuer> for String {
    fn from(issuer: Issuer) -> String {
        issuer.0
    }
}

impl fmt::Display for Issuer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for Issuer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Issuer({:?})", self.0)
    }
}

impl JsonSchema for Issuer {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Issuer")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^https://[a-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$",
            "minLength": 9,
            "maxLength": 128,
        })
    }
}

/// The most bytes the [`CallTexts`] of one call may take together: 2 MiB.
/// Well above what a request Cadence accepts can grow to when its JSON is
/// written again, so it only stops an unbounded copy.
pub const MAX_CALL_TEXT_BYTES: usize = 2 * 1024 * 1024;

/// What a [`CallDigest`]'s hash starts with, so no other digest is ever one.
const CALL_TEXTS_LABEL: &[u8] = b"polyphony-call-texts-v1";

/// Call texts: the texts Cadence sends a Motif beside the claims and the
/// Tool's name, exactly as sent. They are hashed, never parsed, and an absent
/// one is not an empty one. They may hold anything a caller wrote, so Debug
/// shows none of them.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct CallTexts<'a> {
    /// The Tool's arguments, as JSON text.
    pub arguments: &'a str,
    /// The request's `_meta` with the client's capabilities, as JSON text.
    pub capabilities: Option<&'a str>,
    /// A retried call's `requestState` (CTR-0010).
    pub request_state: Option<&'a str>,
    /// A retried call's `inputResponses`, as JSON text (CTR-0010).
    pub input_responses: Option<&'a str>,
}

impl fmt::Debug for CallTexts<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CallTexts").finish_non_exhaustive()
    }
}

impl CallTexts<'_> {
    /// The one SHA-256 over all four texts: a fixed label, then for each
    /// text a byte saying whether it is there and, when it is, its length (8
    /// bytes, big-endian) and its UTF-8 bytes. The marker and the length mean
    /// no two different sets of texts give the same input. Texts over
    /// [`MAX_CALL_TEXT_BYTES`] together are `CallTextsTooLarge`.
    pub fn digest(&self) -> Result<CallDigest, CounterpointError> {
        let texts = [
            Some(self.arguments),
            self.capabilities,
            self.request_state,
            self.input_responses,
        ];
        let len = texts
            .iter()
            .flatten()
            .fold(0_usize, |sum, t| sum.saturating_add(t.len()));
        if len > MAX_CALL_TEXT_BYTES {
            return Err(CounterpointError::CallTextsTooLarge { len });
        }
        let mut hash = Sha256::new_with_prefix(CALL_TEXTS_LABEL);
        for text in texts {
            match text {
                None => hash.update([0]),
                Some(text) => {
                    hash.update([1]);
                    hash.update((text.len() as u64).to_be_bytes());
                    hash.update(text.as_bytes());
                }
            }
        }
        Ok(CallDigest(Sha256Digest::from_hash(hash.finalize().into())))
    }
}

/// The digest of a call's [`CallTexts`]. Short arguments can be guessed from
/// it, so it is never logged, and Debug shows nothing of it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct CallDigest(Sha256Digest);

impl CallDigest {
    /// The digest as 64 lower-case hex characters.
    pub fn as_str(&self) -> &str {
        self.0.as_str()
    }
}

impl TryFrom<String> for CallDigest {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Sha256Digest::try_from(s).map(Self)
    }
}

impl fmt::Debug for CallDigest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("CallDigest(..)")
    }
}

/// Named call: the one call Scope claims are for (D-409), its Tool and the
/// digest of its [`CallTexts`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NamedCall {
    /// The digest of the texts sent beside the claims.
    pub sha256: CallDigest,
    /// The Tool.
    pub tool: ToolName,
}

/// The fields of [`ScopeClaims`], named so two times or two ids can't be
/// swapped by position. [`ScopeClaims::new`] judges them.
#[derive(Clone, Debug)]
pub struct ClaimsFields {
    /// Who issues the claims.
    pub issuer: Issuer,
    /// The Motif the claims are meant for.
    pub audience: MotifId,
    /// The one call the claims are for (D-409).
    pub call: NamedCall,
    /// Who the call is for: a verified Subject or the chat Subject (D-198).
    pub subject: Subject,
    /// The Grant the call is made under.
    pub grant: GrantId,
    /// The Scopes, all of the audience Motif.
    pub scopes: ScopeSet,
    /// When the claims are issued.
    pub issued_at: UnixSeconds,
    /// When the claims expire.
    pub expires_at: UnixSeconds,
    /// The request the claims belong to.
    pub request: RequestId,
}

/// What Cadence vouches for when it calls a Motif's Tool (D-04): who the call
/// is for (Subject, Grant), which Motif it is meant for (audience), the one
/// call it is for (D-409), the Scopes it carries, when it was issued and
/// expires, and the request it belongs to.
///
/// Every value obeys the rules [`ScopeClaims::new`] checks, whether built in
/// code or decoded from JSON.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawScopeClaims", into = "RawScopeClaims")]
pub struct ScopeClaims {
    issuer: Issuer,
    audience: MotifId,
    call: NamedCall,
    subject: Subject,
    grant: GrantId,
    scopes: ScopeSet,
    issued_at: UnixSeconds,
    expires_at: UnixSeconds,
    request: RequestId,
}

impl ScopeClaims {
    /// The longest lifetime claims may have, in seconds.
    pub const MAX_LIFETIME_SECS: u64 = 60;

    /// Claims from their fields, refusing:
    /// - `expires_at <= issued_at` (`EmptyLifetime`);
    /// - a lifetime over [`ScopeClaims::MAX_LIFETIME_SECS`] (`LifetimeTooLong`);
    /// - an empty Scope set (`NoScopes`);
    /// - a Scope of another Motif than `audience` (`ScopeOutsideAudience`);
    /// - a named call to a Tool of another Motif (`ToolOutsideMotif`);
    /// - for the chat Subject, a Scope beyond the Public scope set
    ///   (`ScopesNotGrantable`, naming the first, D-198);
    /// - a `Page` Scope, unless it is alone and either an open page's, for the
    ///   chat Subject on the Grant [`PAGE_GRANT`] (D-463), or the Owner's
    ///   pages', for a verified Subject on the Grant [`OWNER_PAGE_GRANT`]
    ///   (D-429) (`ScopesNotGrantable`). Nothing here knows who the Owner is,
    ///   so a Visitor's Subject passes: that check is the caller's and the
    ///   Motif's;
    /// - claims whose signed form with the longest key id would be over
    ///   [`MAX_SIGNED_CLAIMS_BYTES`] (`ClaimsTooLarge`).
    pub fn new(fields: ClaimsFields) -> Result<Self, CounterpointError> {
        let ClaimsFields {
            issuer,
            audience,
            call,
            subject,
            grant,
            scopes,
            issued_at,
            expires_at,
            request,
        } = fields;
        if expires_at <= issued_at {
            return Err(CounterpointError::EmptyLifetime);
        }
        if expires_at.0 - issued_at.0 > Self::MAX_LIFETIME_SECS {
            return Err(CounterpointError::LifetimeTooLong);
        }
        if scopes.is_empty() {
            return Err(CounterpointError::NoScopes);
        }
        if let Some(outside) = scopes.iter().find(|s| s.motif() != &audience) {
            return Err(CounterpointError::ScopeOutsideAudience(outside.clone()));
        }
        if call.tool.motif() != &audience {
            return Err(CounterpointError::ToolOutsideMotif {
                tool: call.tool,
                motif: audience,
            });
        }
        // D-198: the chat Subject holds Public scopes at most, here too, so
        // claims that are signed and verified can't carry more.
        // The one exception is a page call's own Scope, alone (D-463, D-429).
        let page_kind = if subject.is_chat() {
            PageKind::Open
        } else {
            PageKind::Owner
        };
        let page_grant = match page_kind {
            PageKind::Open => PAGE_GRANT,
            PageKind::Owner => OWNER_PAGE_GRANT,
        };
        let page_call = grant.as_str() == page_grant
            && scopes.len() == 1
            && scopes.iter().all(|s| s.page_kind() == Some(page_kind));
        if !page_call {
            refuse_page_scopes(&scopes)?;
            if subject.is_chat() {
                check_held_scopes(&scopes, &subject, None)?;
            }
        }
        let claims = Self {
            issuer,
            audience,
            call,
            subject,
            grant,
            scopes,
            issued_at,
            expires_at,
            request,
        };
        let len = wire_len_for_payload(claims.canonical_json().len());
        if len > MAX_SIGNED_CLAIMS_BYTES {
            return Err(CounterpointError::ClaimsTooLarge { len });
        }
        Ok(claims)
    }

    /// Who issued the claims.
    pub fn issuer(&self) -> &Issuer {
        &self.issuer
    }

    /// The Motif the claims are meant for.
    pub fn audience(&self) -> &MotifId {
        &self.audience
    }

    /// The one call the claims are for.
    pub fn call(&self) -> &NamedCall {
        &self.call
    }

    /// Who the call is for: a verified Subject or the chat Subject (D-198).
    pub fn subject(&self) -> &Subject {
        &self.subject
    }

    /// The Grant the call is made under.
    pub fn grant(&self) -> &GrantId {
        &self.grant
    }

    /// The Scopes the claims carry, all of the audience Motif.
    pub fn scopes(&self) -> &ScopeSet {
        &self.scopes
    }

    /// When the claims were issued.
    pub fn issued_at(&self) -> UnixSeconds {
        self.issued_at
    }

    /// When the claims expire: they are refused at and after this time.
    pub fn expires_at(&self) -> UnixSeconds {
        self.expires_at
    }

    /// The request the claims belong to.
    pub fn request(&self) -> &RequestId {
        &self.request
    }

    /// The canonical JSON: keys in sorted order, no whitespace, serde_json's
    /// string escaping. Signing covers exactly these bytes (in base64url).
    pub(crate) fn canonical_json(&self) -> Vec<u8> {
        // Serialising plain strings, integers and an array of strings can't
        // fail; an empty payload would only ever be refused.
        serde_json::to_vec(&RawScopeClaims::from(self)).unwrap_or_default()
    }
}

/// The one call the claims are for (D-409): its Tool, and one SHA-256 over
/// the texts sent beside the claims.
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "NamedCall")]
struct RawNamedCall {
    /// The digest of the call's texts: 64 lower-case hex characters.
    #[schemars(with = "Sha256Digest")]
    sha256: String,
    /// The Tool, one of the audience Motif's.
    #[schemars(with = "ToolName")]
    tool: String,
}

// The claims as they travel: fields in alphabetical order, so serde_json
// writes the keys sorted (D-04). Plain values; every rule runs in
// `ScopeClaims::try_from`. The doc comment is the exported schema's text.
/// Scope claims: what Cadence vouches for when it calls a Motif's Tool.
/// Signed by Cadence; lifetime at most 60 seconds; every Scope belongs to
/// the audience Motif.
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ScopeClaims")]
pub(crate) struct RawScopeClaims {
    /// The Motif the claims are meant for.
    #[schemars(with = "MotifId")]
    audience: String,
    /// The one call the claims are for.
    call: RawNamedCall,
    /// When the claims expire; refused at and after this time.
    #[schemars(with = "UnixSeconds")]
    expires_at: u64,
    /// The Grant the call is made under.
    #[schemars(with = "GrantId")]
    grant: String,
    /// When the claims were issued.
    #[schemars(with = "UnixSeconds")]
    issued_at: u64,
    /// Cadence's canonical MCP URL in this environment.
    #[schemars(with = "Issuer")]
    issuer: String,
    /// The request the claims belong to.
    #[schemars(with = "RequestId")]
    request: String,
    /// The Scopes: at least one, sorted ascending, each once.
    #[schemars(with = "ScopeSet")]
    scopes: Vec<String>,
    /// Who the call is for.
    #[schemars(with = "Subject")]
    subject: String,
}

impl From<&ScopeClaims> for RawScopeClaims {
    fn from(c: &ScopeClaims) -> Self {
        Self {
            audience: c.audience.as_str().to_owned(),
            call: RawNamedCall {
                sha256: c.call.sha256.as_str().to_owned(),
                tool: c.call.tool.as_str().to_owned(),
            },
            expires_at: c.expires_at.0,
            grant: c.grant.as_str().to_owned(),
            issued_at: c.issued_at.0,
            issuer: c.issuer.0.clone(),
            request: c.request.as_str().to_owned(),
            scopes: c.scopes.iter().map(|s| s.as_str().to_owned()).collect(),
            subject: c.subject.as_str().to_owned(),
        }
    }
}

impl From<ScopeClaims> for RawScopeClaims {
    fn from(c: ScopeClaims) -> Self {
        Self::from(&c)
    }
}

impl TryFrom<RawScopeClaims> for ScopeClaims {
    type Error = CounterpointError;
    fn try_from(raw: RawScopeClaims) -> Result<Self, Self::Error> {
        Self::new(ClaimsFields {
            issuer: Issuer::try_from(raw.issuer)?,
            audience: MotifId::try_from(raw.audience)?,
            call: NamedCall {
                sha256: CallDigest::try_from(raw.call.sha256)?,
                tool: ToolName::try_from(raw.call.tool)?,
            },
            subject: Subject::try_from(raw.subject)?,
            grant: GrantId::try_from(raw.grant)?,
            scopes: ScopeSet::try_from(raw.scopes)?,
            issued_at: UnixSeconds::try_from(raw.issued_at)?,
            expires_at: UnixSeconds::try_from(raw.expires_at)?,
            request: RequestId::try_from(raw.request)?,
        })
    }
}

impl JsonSchema for ScopeClaims {
    fn schema_name() -> Cow<'static, str> {
        RawScopeClaims::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        RawScopeClaims::schema_id()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawScopeClaims::json_schema(generator)
    }
}

/// Decodes a payload strictly: the claims' JSON, no unknown or repeated key,
/// and exactly the canonical bytes (so whitespace, key order, escapes and
/// number spellings have one form). Then every claims rule.
pub(crate) fn decode_canonical(payload: &[u8]) -> Result<ScopeClaims, CounterpointError> {
    let raw: RawScopeClaims = serde_json::from_slice(payload)
        .map_err(|_| CounterpointError::MalformedClaims("payload is not claims JSON"))?;
    let canonical = serde_json::to_vec(&raw)
        .map_err(|_| CounterpointError::MalformedClaims("payload is not claims JSON"))?;
    if canonical != payload {
        return Err(CounterpointError::MalformedClaims(
            "payload is not canonical JSON",
        ));
    }
    ScopeClaims::try_from(raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issuers_of_the_accepted_shape_pass_and_others_are_refused() {
        for ok in [
            "https://example.test/mcp",
            "https://example.test",
            "https://a",
            "https://example.test/",
            "https://x.test/A_b.c~d/-e",
        ] {
            assert!(Issuer::try_from(ok).is_ok(), "{ok}");
        }
        let long = format!("https://{}", "a".repeat(121));
        assert_eq!(long.len(), 129);
        for bad in [
            "",
            "http://example.test/mcp",
            "HTTPS://example.test/mcp",
            "https://",
            "https:///mcp",
            "https://Example.test/mcp",
            "https://example.test:443/mcp",
            "https://user@example.test/mcp",
            "https://example.test/mcp?x=1",
            "https://example.test/mcp#x",
            "https://example.test/m%20cp",
            "https://example.test/m cp",
            "https://exämple.test/mcp",
            " https://example.test/mcp",
            long.as_str(),
        ] {
            assert_eq!(
                Issuer::try_from(bad),
                Err(CounterpointError::InvalidIssuer { len: bad.len() }),
                "{bad}"
            );
        }
        assert!(Issuer::try_from(&long[..128]).is_ok());
    }

    #[test]
    fn unix_seconds_stop_at_two_to_the_fifty_three_minus_one() {
        assert_eq!(UnixSeconds::MAX.get(), 9_007_199_254_740_991);
        assert!(UnixSeconds::try_from(9_007_199_254_740_991).is_ok());
        assert_eq!(
            UnixSeconds::try_from(9_007_199_254_740_992),
            Err(CounterpointError::TimeOutOfRange)
        );
        let t: Result<UnixSeconds, _> = serde_json::from_str("9007199254740992");
        assert!(t.is_err());
        assert_eq!(
            serde_json::to_string(&UnixSeconds::MAX).unwrap(),
            "9007199254740991"
        );
    }
}
