//! The access policy (CTR-0005, D-10, D-24): which Scopes any Subject may
//! hold, what a client's scope request turns into, who the Owner is, and how
//! a typed email becomes a Subject. Pure: Fermata, Cadence, Overture and the
//! Motifs call these through WASM, and none decides access in TypeScript.
//!
//! - Public Scopes may be granted to anyone; Private ones only to the
//!   configured Owner (D-104: a SubjectId from config, never an address).
//! - A `Page` Scope is grantable to nobody: only a page call of Cadence's
//!   carries one (D-463). Which kind of page it is for is in the table
//!   ([`PageKind`], D-429).
//! - A Scope the policy doesn't list is none of these, and never grantable.
//! - The chat Subject is never the Owner and holds the Public scope set at
//!   most (D-198), but for the one Scope of an open page's call (D-463).

mod email;
mod request;
mod table;

pub use email::{MAX_EMAIL_BYTES, NormalisedEmail, normalise_email};
pub use request::{MAX_SCOPE_REQUEST_BYTES, OAUTH_LEVEL_TOKENS, ScopeRequest, split_scope_request};
pub use table::SCOPE_POLICY;
use table::{ASKS_FIRST, OWNER_AGENT_SCOPES, PUBLISHING_SCOPES};

use std::fmt;

use crate::calls::CADENCE;
use crate::error::CounterpointError;
use crate::ids::{MotifId, Subject, SubjectId};
use crate::scope::{Scope, ScopeSet};

/// Who may hold a Scope.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Reach {
    /// Anyone, a Visitor or the chat Subject included.
    Public,
    /// Only the configured Owner.
    Private,
    /// Nobody: it is never offered, granted or accepted in a token. Only
    /// claims Cadence makes for a call from a page of ours carry it, one
    /// alone (D-463, D-429). It says that a page asked, and proves nothing
    /// about who is looking.
    Page(PageKind),
}

/// Which pages of ours a `Page` Scope is for. Each kind has its own shape of
/// claims, and neither shape takes the other's Scopes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PageKind {
    /// A page nobody is signed in to: the chat Subject on the Grant `page`
    /// (`CallContext::page_scope`, D-463).
    Open,
    /// The Owner's own pages: the Owner's verified Subject on the Grant
    /// `owner-page` (D-429). Claims with one don't prove that it is the
    /// Owner, because they are never told who the Owner is: whoever makes
    /// them and the Motif that reads them each ask [`is_owner`].
    Owner,
}

/// What a Scope lets its holder do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Effect {
    /// Read only.
    Read,
    /// Change something (a write Scope). The chat model never holds one
    /// (D-91).
    Write,
}

/// A Scope's Reach and Effect, or `None` for a Scope the policy doesn't
/// list, which is never grantable.
///
/// ```
/// use counterpoint::{Effect, Reach, Scope, scope_policy};
///
/// let s = |x: &str| Scope::try_from(x).unwrap();
/// assert_eq!(scope_policy(&s("fugue:read")), Some((Reach::Public, Effect::Read)));
/// assert_eq!(scope_policy(&s("fugue:write")), Some((Reach::Private, Effect::Write)));
/// assert_eq!(scope_policy(&s("fugue:read_all")), None);
/// ```
pub fn scope_policy(scope: &Scope) -> Option<(Reach, Effect)> {
    SCOPE_POLICY
        .iter()
        .find(|(name, _, _)| *name == scope.as_str())
        .map(|(_, reach, effect)| (*reach, *effect))
}

/// The Scopes of the policy for which `keep` holds.
fn policy_scopes(keep: impl Fn(Reach, Effect) -> bool) -> ScopeSet {
    SCOPE_POLICY
        .iter()
        .filter(|(_, reach, effect)| keep(*reach, *effect))
        .filter_map(|(name, _, _)| Scope::try_from(*name).ok())
        .collect()
}

impl Scope {
    /// Whether the policy lists this Scope as Private (Owner only).
    pub fn is_private(&self) -> bool {
        matches!(scope_policy(self), Some((Reach::Private, _)))
    }

    /// Whether the policy lists this Scope as Public.
    pub fn is_public(&self) -> bool {
        matches!(scope_policy(self), Some((Reach::Public, _)))
    }

    /// Whether the policy lists this Scope as a page call's, of any kind
    /// (D-463).
    pub fn is_page(&self) -> bool {
        self.page_kind().is_some()
    }

    /// Which pages this Scope is for, or `None` when it isn't a page call's.
    pub fn page_kind(&self) -> Option<PageKind> {
        match scope_policy(self) {
            Some((Reach::Page(kind), _)) => Some(kind),
            _ => None,
        }
    }
}

impl ScopeSet {
    /// The Public scope set: every Scope the policy lists as Public. The one
    /// source of Public Scopes (FU-082): Cadence's PublicChat, a defaulted
    /// scope request and every non-Owner's grantable Scopes.
    pub fn public() -> ScopeSet {
        policy_scopes(|reach, _| reach == Reach::Public)
    }

    /// The chat model's Scope set: the Public scope set minus every write
    /// Scope (D-91).
    pub fn chat_model() -> ScopeSet {
        policy_scopes(|reach, effect| reach == Reach::Public && effect == Effect::Read)
    }

    /// The Scopes of a page call, of every kind (D-463, D-429): no token
    /// holds one and no list shows their Tools.
    pub fn page() -> ScopeSet {
        policy_scopes(|reach, _| matches!(reach, Reach::Page(_)))
    }

    /// The Scopes the Owner's agents hold: exactly `fugue:read`,
    /// `fugue:read_private`, `fugue:write`, `repertoire:propose`,
    /// `repertoire:read`, `repertoire:shelf` and `tonic:read` (D-345, D-461,
    /// D-464). Of the Scopes that publish it holds only one whose Motif asks
    /// the Owner first ([`ScopeSet::asks_first`]), never `repertoire:curate`.
    pub fn owner_agents() -> ScopeSet {
        OWNER_AGENT_SCOPES
            .iter()
            .filter_map(|name| Scope::try_from(*name).ok())
            .collect()
    }

    /// The Scopes that can publish and whose Motif asks the Owner first, in
    /// the connected app (D-462, D-464): the only publishing ones the agents'
    /// set may hold.
    pub fn asks_first() -> ScopeSet {
        ASKS_FIRST
            .iter()
            .filter_map(|name| Scope::try_from(*name).ok())
            .collect()
    }

    /// Whether this set holds a Scope that can publish in the Owner's name.
    pub fn can_publish(&self) -> bool {
        self.iter()
            .any(|scope| PUBLISHING_SCOPES.contains(&scope.as_str()))
    }

    /// Whether every Scope of this set is in `of` (exact membership).
    pub fn is_subset(&self, of: &ScopeSet) -> bool {
        self.iter().all(|scope| of.allows(scope))
    }
}

/// The Owner's SubjectId, from config (D-104). Built only from a SubjectId,
/// so it can never be the chat Subject; an empty or malformed configured
/// value is refused (`InvalidOpaqueId` of kind `OwnerSubject`, length only),
/// never read as "no Owner". The Owner's SubjectId is held as a secret
/// (D-72), so the Debug form is `OwnerSubject(..)` and never shows it.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct OwnerSubject(SubjectId);

impl fmt::Debug for OwnerSubject {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("OwnerSubject(..)")
    }
}

impl OwnerSubject {
    /// The Owner's SubjectId.
    pub fn subject_id(&self) -> &SubjectId {
        &self.0
    }
}

impl From<SubjectId> for OwnerSubject {
    fn from(id: SubjectId) -> Self {
        Self(id)
    }
}

impl TryFrom<&str> for OwnerSubject {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        SubjectId::try_from(s)
            .map(Self)
            .map_err(|_| CounterpointError::invalid_opaque_id("OwnerSubject", s))
    }
}

/// Whether `subject` is the configured Owner: never with no Owner
/// configured, never for the chat Subject, else SubjectId equality. Plain
/// equality: a SubjectId is an HMAC under a pepper an attacker doesn't hold,
/// and the Owner's SubjectId grants nothing by itself.
pub fn is_owner(subject: &Subject, owner: Option<&OwnerSubject>) -> bool {
    match (subject.verified(), owner) {
        (Some(id), Some(owner)) => id == owner.subject_id(),
        _ => false,
    }
}

/// The Scopes `subject` may be granted: the Public scope set, plus every
/// Private Scope for the configured Owner. Never a `Page` Scope (D-463).
pub fn grantable_scopes(subject: &Subject, owner: Option<&OwnerSubject>) -> ScopeSet {
    if is_owner(subject, owner) {
        policy_scopes(|reach, _| !matches!(reach, Reach::Page(_)))
    } else {
        ScopeSet::public()
    }
}

/// The Scopes granted for `requested`: its intersection with
/// [`grantable_scopes`]. A Scope `subject` may not hold is left out
/// silently.
pub fn grant_scopes(
    requested: &ScopeSet,
    subject: &Subject,
    owner: Option<&OwnerSubject>,
) -> ScopeSet {
    requested.intersection(&grantable_scopes(subject, owner))
}

/// Refuses held Scopes `subject` may not be granted, naming the first such
/// Scope (`ScopesNotGrantable`): defence in depth on Scopes another layer
/// handed over (CAD-0003 on Fermata's answer; a chat call context).
pub fn check_held_scopes(
    held: &ScopeSet,
    subject: &Subject,
    owner: Option<&OwnerSubject>,
) -> Result<(), CounterpointError> {
    let grantable = grantable_scopes(subject, owner);
    match held.iter().find(|scope| !grantable.allows(scope)) {
        Some(scope) => Err(CounterpointError::ScopesNotGrantable(scope.clone())),
        None => Ok(()),
    }
}

/// Refuses a `Page` Scope (D-463), naming the first (`ScopesNotGrantable`).
pub(crate) fn refuse_page_scopes(held: &ScopeSet) -> Result<(), CounterpointError> {
    match held.iter().find(|scope| scope.is_page()) {
        Some(scope) => Err(CounterpointError::ScopesNotGrantable(scope.clone())),
        None => Ok(()),
    }
}

/// Whether `scopes` is exactly the agents' set ([`ScopeSet::owner_agents`]):
/// one Scope more or one fewer is not.
///
/// ```
/// use counterpoint::{ScopeSet, is_owner_agents};
///
/// assert!(is_owner_agents(&ScopeSet::owner_agents()));
/// assert!(!is_owner_agents(&ScopeSet::public()));
/// ```
pub fn is_owner_agents(scopes: &ScopeSet) -> bool {
    *scopes == ScopeSet::owner_agents()
}

/// The Scopes of `scopes` whose Motif is live in this environment (D-379,
/// FU-746): what Fermata offers and grants, and what Cadence offers. A Scope
/// of a Motif that isn't live reaches nothing today, and a Grant holding one
/// would gain its power, with no new consent, the day that Motif goes live.
/// `cadence`, Cadence's own reserved id, always counts as live (D-433).
///
/// ```
/// use counterpoint::{MotifId, ScopeSet, live_scopes};
///
/// let tonic = [MotifId::try_from("tonic").unwrap()];
/// let live = live_scopes(&ScopeSet::public(), &tonic);
/// assert_eq!(
///     live,
///     ScopeSet::parse_oauth_string("cadence:read tonic:read").unwrap()
/// );
/// ```
pub fn live_scopes(scopes: &ScopeSet, live: &[MotifId]) -> ScopeSet {
    scopes
        .iter()
        .filter(|scope| is_live(scope, live))
        .cloned()
        .collect()
}

/// Whether `scope` can reach something here: its Motif is in `live`, or it
/// is one of Cadence's own, since whoever asks is talking to Cadence
/// (D-433). `site`, the other reserved id, has no Scopes and no exception.
fn is_live(scope: &Scope, live: &[MotifId]) -> bool {
    scope.motif().as_str() == CADENCE || live.contains(scope.motif())
}

/// Refuses held Scopes of a Motif that isn't live (D-379), naming the first
/// (`ScopesNotGrantable`): a Grant made before its Motif went live, or while
/// every Public Scope was granted, is never accepted with it.
pub fn check_live_scopes(held: &ScopeSet, live: &[MotifId]) -> Result<(), CounterpointError> {
    match held.iter().find(|scope| !is_live(scope, live)) {
        Some(scope) => Err(CounterpointError::ScopesNotGrantable(scope.clone())),
        None => Ok(()),
    }
}

/// The SubjectId for an HMAC-SHA256 digest: its unpadded base64url form.
/// The HMAC itself stays in Fermata's Web Crypto, with the Subject pepper as
/// a non-extractable key (D-25, D-142); the pepper never reaches here.
///
/// ```
/// use counterpoint::subject_from_digest;
///
/// assert_eq!(subject_from_digest([0; 32]).as_str(), "A".repeat(43));
/// ```
pub fn subject_from_digest(digest: [u8; 32]) -> SubjectId {
    SubjectId::from_digest(digest)
}
