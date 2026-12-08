//! A client's OAuth `scope` request, split into Scopes and OAuth-level
//! tokens (D-195, FU-022).

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::CounterpointError;
use crate::scope::{Scope, ScopeSet};

/// The most bytes in a scope request. Checked before any parsing. A size
/// bound, like `MAX_MANIFEST_BYTES`: every Scope the policy lists fits many
/// times over.
pub const MAX_SCOPE_REQUEST_BYTES: usize = 1024;

/// The OAuth-level tokens a scope request may carry besides Scopes: a closed
/// list. Each is passed to the OAuth layer as a flag, never into a Scope set.
pub const OAUTH_LEVEL_TOKENS: &[&str] = &["offline_access"];

/// A scope request, split: the Scopes asked for, and the OAuth-level tokens
/// as flags.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ScopeRequest {
    /// The Scopes asked for; the Public scope set when the request named
    /// none (`defaulted`). What is granted is `grant_scopes` of these.
    pub scopes: ScopeSet,
    /// Whether the request held `offline_access`.
    pub offline_access: bool,
    /// Whether the request named no Scope, so `scopes` is the Public scope
    /// set (D-195).
    pub defaulted: bool,
}

/// Splits an OAuth `scope` request (D-195):
/// - over [`MAX_SCOPE_REQUEST_BYTES`] is `ScopeRequestTooLarge`, before any
///   parsing;
/// - tokens are separated by single spaces, as in
///   [`ScopeSet::parse_oauth_string`]: an empty token (leading, trailing or
///   double space) or any other separator refuses the whole request;
/// - an OAuth-level token (today only `offline_access`) sets its flag;
/// - every other token must be a well-formed Scope, so a look-alike, a case
///   change or a wildcard refuses the whole request (`InvalidName`, echoing
///   the usual capped, escaped name); duplicates collapse;
/// - a request naming no Scope (omitted, `""`, or only OAuth-level tokens)
///   asks for the Public scope set, `defaulted`. Never a Private scope.
///
/// ```
/// use counterpoint::{ScopeSet, split_scope_request};
///
/// let r = split_scope_request(Some("fugue:read offline_access")).unwrap();
/// assert_eq!(r.scopes.to_oauth_string(), "fugue:read");
/// assert!(r.offline_access && !r.defaulted);
/// assert_eq!(split_scope_request(None).unwrap().scopes, ScopeSet::public());
/// assert!(split_scope_request(Some("fugue:*")).is_err());
/// ```
pub fn split_scope_request(oauth: Option<&str>) -> Result<ScopeRequest, CounterpointError> {
    let raw = oauth.unwrap_or_default();
    if raw.len() > MAX_SCOPE_REQUEST_BYTES {
        return Err(CounterpointError::ScopeRequestTooLarge { len: raw.len() });
    }
    let mut scopes = Vec::new();
    let mut offline_access = false;
    if !raw.is_empty() {
        for token in raw.split(' ') {
            if OAUTH_LEVEL_TOKENS.contains(&token) {
                offline_access = true;
            } else {
                scopes.push(Scope::try_from(token)?);
            }
        }
    }
    let defaulted = scopes.is_empty();
    let scopes = if defaulted {
        ScopeSet::public()
    } else {
        scopes.into_iter().collect()
    };
    Ok(ScopeRequest {
        scopes,
        offline_access,
        defaulted,
    })
}
