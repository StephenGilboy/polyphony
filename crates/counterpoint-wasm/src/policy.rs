//! The access policy (CTR-0005): Public and Private Scopes, grants, scope
//! requests, email normalisation, SubjectIds from digests and the Owner.
//! Subjects and the Owner are strings parsed by Counterpoint each call (a
//! few dozen bytes); Scopes go in as the OAuth scope string and come back as
//! Scope sets.

use counterpoint::{
    CounterpointError, MotifId, OwnerSubject, ScopeSet, Subject, SubjectId, SubjectKind,
    check_held_scopes as check, check_live_scopes as check_live, grant_scopes as grant,
    grantable_scopes as grantable, is_owner as owner_check, is_owner_agents as agents_check,
    live_scopes as live_of,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::answer;

fn subject(s: &str) -> Result<Subject, CounterpointError> {
    Subject::try_from(s)
}

/// `None` is "no Owner configured"; anything else must be a SubjectId.
fn owner(s: Option<String>) -> Result<Option<OwnerSubject>, CounterpointError> {
    s.as_deref().map(OwnerSubject::try_from).transpose()
}

/// The Public scope set.
#[wasm_bindgen]
pub fn public_scopes() -> String {
    answer::<ScopeSet>(Ok(ScopeSet::public()))
}

/// The chat model's Scope set: Public minus writes (D-91).
#[wasm_bindgen]
pub fn chat_model_scopes() -> String {
    answer::<ScopeSet>(Ok(ScopeSet::chat_model()))
}

/// The Scopes of a page call, of every kind (D-463, D-429).
#[wasm_bindgen]
pub fn page_scopes() -> String {
    answer::<ScopeSet>(Ok(ScopeSet::page()))
}

/// The Scopes the Owner's agents hold (D-345, D-461, D-464).
#[wasm_bindgen]
pub fn owner_agent_scopes() -> String {
    answer::<ScopeSet>(Ok(ScopeSet::owner_agents()))
}

/// Whether `scopes` (the OAuth scope string) is exactly the agents' set.
#[wasm_bindgen]
pub fn is_owner_agents(scopes: &str) -> String {
    answer(ScopeSet::parse_oauth_string(scopes).map(|set| agents_check(&set)))
}

/// Whether `scopes` (the OAuth scope string) holds a Scope that can publish.
#[wasm_bindgen]
pub fn can_publish(scopes: &str) -> String {
    answer(ScopeSet::parse_oauth_string(scopes).map(|set| set.can_publish()))
}

/// The Scopes `subject` (a SubjectId or `chat`) may be granted, given the
/// configured Owner's SubjectId, if any.
#[wasm_bindgen]
pub fn grantable_scopes(subject_str: &str, owner_id: Option<String>) -> String {
    answer((|| {
        let who = subject(subject_str)?;
        let o = owner(owner_id)?;
        Ok(grantable(&who, o.as_ref()))
    })())
}

/// The Scopes granted for the OAuth scope string `scopes`.
#[wasm_bindgen]
pub fn grant_scopes(scopes: &str, subject_str: &str, owner_id: Option<String>) -> String {
    answer((|| {
        let asked = ScopeSet::parse_oauth_string(scopes)?;
        let who = subject(subject_str)?;
        let o = owner(owner_id)?;
        Ok(grant(&asked, &who, o.as_ref()))
    })())
}

/// Refuses held Scopes (the OAuth scope string) the Subject may not be
/// granted, naming the first.
#[wasm_bindgen]
pub fn check_held_scopes(scopes: &str, subject_str: &str, owner_id: Option<String>) -> String {
    answer((|| {
        let held = ScopeSet::parse_oauth_string(scopes)?;
        let who = subject(subject_str)?;
        let o = owner(owner_id)?;
        check(&held, &who, o.as_ref())
    })())
}

/// The live Motifs, each a Motif id; a malformed one is refused, never
/// skipped (D-379).
fn live_motifs(live: Vec<String>) -> Result<Vec<MotifId>, CounterpointError> {
    live.into_iter().map(MotifId::try_from).collect()
}

/// The Scopes of `scopes` (the OAuth scope string) whose Motif is in `live`
/// (D-379, FU-746).
#[wasm_bindgen]
pub fn live_scopes(scopes: &str, live: Vec<String>) -> String {
    answer((|| {
        let asked = ScopeSet::parse_oauth_string(scopes)?;
        Ok(live_of(&asked, &live_motifs(live)?))
    })())
}

/// Refuses held Scopes (the OAuth scope string) of a Motif not in `live`,
/// naming the first (D-379).
#[wasm_bindgen]
pub fn check_live_scopes(scopes: &str, live: Vec<String>) -> String {
    answer((|| {
        let held = ScopeSet::parse_oauth_string(scopes)?;
        check_live(&held, &live_motifs(live)?)
    })())
}

/// Whether `subject` is the configured Owner.
#[wasm_bindgen]
pub fn is_owner(subject_str: &str, owner_id: Option<String>) -> String {
    answer((|| {
        let who = subject(subject_str)?;
        let o = owner(owner_id)?;
        Ok(owner_check(&who, o.as_ref()))
    })())
}

/// A client's `scope` parameter (absent as `None`), split (D-195).
#[wasm_bindgen]
pub fn split_scope_request(scope: Option<String>) -> String {
    answer(counterpoint::split_scope_request(scope.as_deref()))
}

/// An email address, normalised (D-197).
#[wasm_bindgen]
pub fn normalise_email(raw: &str) -> String {
    answer(counterpoint::normalise_email(raw))
}

/// The SubjectId of a 32-byte HMAC-SHA256 digest; any other length is
/// refused (`InvalidOpaqueId` of kind `SubjectDigest`).
#[wasm_bindgen]
pub fn subject_id_from_digest(digest: &[u8]) -> String {
    answer::<SubjectId>(
        <[u8; 32]>::try_from(digest)
            .map(counterpoint::subject_from_digest)
            .map_err(|_| CounterpointError::InvalidOpaqueId {
                kind: "SubjectDigest",
                len: digest.len(),
            }),
    )
}

/// The configured Owner's SubjectId, parsed as an `OwnerSubject`: the chat
/// Subject, an empty or a malformed value is refused (`InvalidOpaqueId` of
/// kind `OwnerSubject`, length only), never read as "no Owner".
#[wasm_bindgen]
pub fn owner_subject(owner_id: &str) -> String {
    answer::<SubjectId>(OwnerSubject::try_from(owner_id).map(|o| o.subject_id().clone()))
}

/// The kind of the Subject `subject_id` (a SubjectId; the chat Subject is
/// refused), given the configured Owner's SubjectId, if any (FER-0001).
#[wasm_bindgen]
pub fn subject_kind(subject_id: &str, owner_id: Option<String>) -> String {
    answer::<SubjectKind>((|| {
        let who = SubjectId::try_from(subject_id)?;
        let o = owner(owner_id)?;
        Ok(counterpoint::subject_kind(&who, o.as_ref()))
    })())
}
