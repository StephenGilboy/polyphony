//! Lifetimes (FER-0001, D-240): how long a Sign-in link, an Access token and
//! a Grant may live, what kind of Subject a Grant is for, and the bounds a
//! configured lifetime must keep. Pure: Fermata reads the four figures from
//! its config (never the repo, D-06) and asks these rules; it decides none
//! of them in TypeScript (D-24).

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Serialize};

use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::ids::SubjectId;
use crate::policy::OwnerSubject;

/// The shortest Access token, and the least of a Grant that must be left to
/// issue one or to refresh: the Workers OAuth Provider's own floor.
pub const ACCESS_TOKEN_FLOOR_SECS: u64 = 60;
/// The longest Access token (D-09's hour, now a ceiling: D-240).
pub const MAX_ACCESS_TOKEN_SECS: u64 = 60 * 60;
/// The shortest Sign-in link.
pub const MIN_SIGN_IN_LINK_SECS: u64 = 60;
/// The longest Sign-in link, well inside D-39's retention of its record.
pub const MAX_SIGN_IN_LINK_SECS: u64 = 60 * 60;
/// The longest Grant, of either kind.
pub const MAX_GRANT_SECS: u64 = 90 * 24 * 60 * 60;

/// What kind of Subject a Grant is for. The chat Subject is never one: it
/// holds no Grant (D-198).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum SubjectKind {
    /// Anyone who is not the configured Owner.
    Visitor,
    /// The configured Owner (D-104).
    Owner,
}

/// The kind of `subject`: Owner only when it is the configured Owner; with
/// no Owner configured, every Subject is a Visitor.
pub fn subject_kind(subject: &SubjectId, owner: Option<&OwnerSubject>) -> SubjectKind {
    match owner {
        Some(o) if o.subject_id() == subject => SubjectKind::Owner,
        _ => SubjectKind::Visitor,
    }
}

/// Why a configured lifetime was refused. Never holds the value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum LifetimeRefusal {
    /// Not a JSON object of exactly the four settings (syntax, another
    /// member, a member twice).
    Malformed,
    /// The setting is absent or null.
    Missing,
    /// The setting is not a whole number of seconds (a string, a fraction,
    /// a negative).
    NotWhole,
    /// Below the setting's floor.
    BelowFloor,
    /// Above the setting's ceiling.
    AboveCeiling,
    /// Out of order with another setting: a Grant no longer than an Access
    /// token, the Owner's Grant longer than a Visitor's, or a Sign-in link
    /// not shorter than either Grant.
    Order,
}

/// The four lifetimes as config gives them, in whole seconds, before they
/// are checked. Build [`Lifetimes`] with [`Lifetimes::new`] or
/// [`Lifetimes::from_config`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "Lifetimes")]
pub struct LifetimesFields {
    /// How long a Sign-in link is usable after it is made.
    pub sign_in_link: u64,
    /// How long an Access token lives, at most.
    pub access_token: u64,
    /// How long a Visitor's Grant lives.
    pub grant_visitor: u64,
    /// How long the Owner's Grant lives.
    pub grant_owner: u64,
}

/// Checks the bounds of D-240, naming the first setting that breaks one.
/// Each setting's own range first, in member order, then the order rules.
pub fn check_lifetimes(f: &LifetimesFields) -> Result<(), CounterpointError> {
    let refuse = |setting, reason| Err(CounterpointError::InvalidLifetime { setting, reason });
    let ranges = [
        (
            "sign_in_link",
            f.sign_in_link,
            MIN_SIGN_IN_LINK_SECS,
            MAX_SIGN_IN_LINK_SECS,
        ),
        (
            "access_token",
            f.access_token,
            ACCESS_TOKEN_FLOOR_SECS,
            MAX_ACCESS_TOKEN_SECS,
        ),
        ("grant_visitor", f.grant_visitor, 0, MAX_GRANT_SECS),
        ("grant_owner", f.grant_owner, 0, MAX_GRANT_SECS),
    ];
    for (setting, value, floor, ceiling) in ranges {
        if value < floor {
            return refuse(setting, LifetimeRefusal::BelowFloor);
        }
        if value > ceiling {
            return refuse(setting, LifetimeRefusal::AboveCeiling);
        }
    }
    if f.grant_visitor <= f.access_token {
        return refuse("grant_visitor", LifetimeRefusal::Order);
    }
    if f.grant_owner <= f.access_token || f.grant_owner > f.grant_visitor {
        return refuse("grant_owner", LifetimeRefusal::Order);
    }
    if f.sign_in_link >= f.grant_owner {
        return refuse("sign_in_link", LifetimeRefusal::Order);
    }
    Ok(())
}

/// Checked lifetimes: every value inside D-240's bounds. Only built by
/// [`Lifetimes::new`] or [`Lifetimes::from_config`], so a rule never runs on
/// an unchecked figure.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(into = "LifetimesFields")]
pub struct Lifetimes(LifetimesFields);

/// The config's shape: each member as any JSON value, so a missing or
/// wrongly typed one is named; any other member, or one twice, is refused.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawLifetimes {
    sign_in_link: Option<serde_json::Value>,
    access_token: Option<serde_json::Value>,
    grant_visitor: Option<serde_json::Value>,
    grant_owner: Option<serde_json::Value>,
}

fn whole(setting: &'static str, v: Option<serde_json::Value>) -> Result<u64, CounterpointError> {
    let refuse = |reason| CounterpointError::InvalidLifetime { setting, reason };
    match v {
        None | Some(serde_json::Value::Null) => Err(refuse(LifetimeRefusal::Missing)),
        Some(v) => v.as_u64().ok_or(refuse(LifetimeRefusal::NotWhole)),
    }
}

impl Lifetimes {
    /// Checked lifetimes ([`check_lifetimes`]).
    pub fn new(fields: LifetimesFields) -> Result<Self, CounterpointError> {
        check_lifetimes(&fields)?;
        Ok(Self(fields))
    }

    /// Lifetimes from config: a JSON object of exactly `sign_in_link`,
    /// `access_token`, `grant_visitor` and `grant_owner`, each whole seconds,
    /// then [`check_lifetimes`]. Every refusal is `InvalidLifetime` naming
    /// the setting (`lifetimes` for the object as a whole) and a reason,
    /// never the value.
    pub fn from_config(json: &str) -> Result<Self, CounterpointError> {
        let malformed = || CounterpointError::InvalidLifetime {
            setting: "lifetimes",
            reason: LifetimeRefusal::Malformed,
        };
        // An object only: serde's derive would also read a struct from an
        // array, by position.
        let value: serde_json::Value = serde_json::from_str(json).map_err(|_| malformed())?;
        if !value.is_object() {
            return Err(malformed());
        }
        // From the text again, not the value: the derive refuses a member
        // given twice, which a parsed value has already dropped.
        let raw: RawLifetimes = serde_json::from_str(json).map_err(|_| malformed())?;
        Self::new(LifetimesFields {
            sign_in_link: whole("sign_in_link", raw.sign_in_link)?,
            access_token: whole("access_token", raw.access_token)?,
            grant_visitor: whole("grant_visitor", raw.grant_visitor)?,
            grant_owner: whole("grant_owner", raw.grant_owner)?,
        })
    }

    /// How long a Sign-in link is usable.
    pub fn sign_in_link(&self) -> u64 {
        self.0.sign_in_link
    }

    /// How long an Access token lives, at most.
    pub fn access_token(&self) -> u64 {
        self.0.access_token
    }

    /// The checked values.
    pub fn fields(&self) -> LifetimesFields {
        self.0
    }
}

impl From<Lifetimes> for LifetimesFields {
    fn from(l: Lifetimes) -> Self {
        l.0
    }
}

impl JsonSchema for Lifetimes {
    fn schema_name() -> Cow<'static, str> {
        LifetimesFields::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        LifetimesFields::schema_id()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        LifetimesFields::json_schema(generator)
    }
}

/// Where a Sign-in link stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum LinkState {
    /// Unused and within its life: it may be consumed (once, by the store).
    Usable,
    /// Used: never usable again.
    Used,
    /// Its life has passed, or its creation time lies in the future.
    Expired,
}

/// The state of a Sign-in link made at `created_at`, at `now`. Used wins;
/// usable only when `created_at <= now < created_at + l.sign_in_link()`. A
/// stored expiry is never an input, and a creation time in the future is
/// expired, so an edited record can't stretch a link's life.
pub fn sign_in_link_state(
    created_at: UnixSeconds,
    used: bool,
    l: &Lifetimes,
    now: UnixSeconds,
) -> LinkState {
    if used {
        return LinkState::Used;
    }
    let (created, now) = (created_at.get(), now.get());
    if created <= now && now - created < l.sign_in_link() {
        LinkState::Usable
    } else {
        LinkState::Expired
    }
}

/// How long a Grant for `kind` lives.
pub fn grant_lifetime(kind: SubjectKind, l: &Lifetimes) -> u64 {
    match kind {
        SubjectKind::Visitor => l.0.grant_visitor,
        SubjectKind::Owner => l.0.grant_owner,
    }
}

/// When a Grant made at `granted_at` for `kind` expires; fixed when it is
/// made (no sliding expiry), and never past `UnixSeconds::MAX`.
pub fn grant_expires_at(granted_at: UnixSeconds, kind: SubjectKind, l: &Lifetimes) -> UnixSeconds {
    let end = granted_at.get().saturating_add(grant_lifetime(kind, l));
    UnixSeconds::try_from(end).unwrap_or(UnixSeconds::MAX)
}

/// What is left of a Grant expiring at `expires_at`, at `now`.
fn left(expires_at: UnixSeconds, now: UnixSeconds) -> u64 {
    expires_at.get().saturating_sub(now.get())
}

/// Whether a Grant expiring at `expires_at` may be refreshed at `now`: at
/// least [`ACCESS_TOKEN_FLOOR_SECS`] of it is left. The same rule as
/// [`access_token_lifetime`] being some, for every [`Lifetimes`]: a Grant
/// past its expiry, or with under the floor left, is never refreshed.
pub fn may_refresh(expires_at: UnixSeconds, now: UnixSeconds) -> bool {
    left(expires_at, now) >= ACCESS_TOKEN_FLOOR_SECS
}

/// How long an Access token issued at `now` for a Grant expiring at
/// `expires_at` lives: the shorter of the configured Access token life and
/// what is left of the Grant, so it never outlives its Grant; none when the
/// Grant may not be refreshed ([`may_refresh`]).
pub fn access_token_lifetime(
    expires_at: UnixSeconds,
    now: UnixSeconds,
    l: &Lifetimes,
) -> Option<u64> {
    may_refresh(expires_at, now).then(|| l.access_token().min(left(expires_at, now)))
}
