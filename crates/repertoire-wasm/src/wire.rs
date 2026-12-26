//! Wire inputs the Worker builds: strict forms read without serde's
//! messages, which echo values.

use std::collections::BTreeSet;

use counterpoint::{OwnerSubject, Sha256Digest, Subject, ToolName};
use repertoire_core::limits::{
    MAX_AGENT_TEXTS, MAX_EVIDENCE, MAX_USED_LABELS, MAX_USED_SITES, MAX_USED_THEMES,
};
use repertoire_core::{
    AgentText, AppliesWhen, Date, Environment, GroupId, LabelsInUse, LessonId, MadeBy, NetInput,
    ProposalRef, Rule, Site, SiteCheck, SiteKind, SitesInUse, SourceLabel, Theme, Title, Viewer,
    WhatWeLearned, viewer_for,
};
use schemars::JsonSchema;
use serde::Deserialize;

use crate::envelope::{BindingError, invalid_wire, stored_invalid, too_large};
use crate::reading::MAX_RECORDS_PER_CALL;

/// Where the call runs, as the Worker passes it: the word itself (not JSON
/// text), from its own deploy variable (D-349). `local` is `wrangler dev`
/// and the tests. Anything else is `InvalidEnvironment`.
#[derive(Debug, Clone, Copy, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum EnvironmentWire {
    /// A developer's machine and the tests.
    Local,
    /// Staging (D-46).
    Staging,
    /// Production.
    Production,
}

/// The environment, or `InvalidEnvironment` with nothing from the input.
pub(crate) fn environment(text: &str) -> Result<Environment, BindingError> {
    Environment::parse(text).map_err(|_| BindingError::InvalidEnvironment)
}

/// A random id as the core writes it: a two-character prefix and ten
/// Crockford characters (`L-`, `S-`, `P-`, `G-`).
pub(crate) const ID_CHARS: usize = 12;

/// The most Groups one viewer's membership list holds. A code constant
/// (like `MAX_RECORDS_PER_CALL`), not a limit setting; REP-0011 can raise
/// it with its Invites.
pub const MAX_VIEWER_GROUPS: usize = 256;

/// Who is asking, as the Worker passes it: `{"chat": {}}` for the public
/// chat's Subject, `{"visitor": {"groups": [GroupId, ...]}}` for a Visitor
/// with the Groups and person Audiences their membership rows hold, or
/// `{"owner": {}}`, built only from `Subject::owner()` on verified claims
/// (plan drift 4). One key, once; anything else is `InvalidViewer`.
#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum ViewerWire {
    /// The public chat's Subject: public Lessons only.
    Chat(NoFields),
    /// A Visitor and their memberships.
    Visitor(VisitorWire),
    /// The Owner, Agent Grants included.
    Owner(NoFields),
}

/// An empty object, `{}`.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NoFields {}

/// A Visitor's memberships.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct VisitorWire {
    /// The Group and person Audience ids, each once, at most
    /// [`MAX_VIEWER_GROUPS`].
    pub groups: Vec<String>,
}

/// The viewer, or `InvalidViewer` with nothing from the input. A Group id
/// twice, or one the core couldn't have made, is refused, not ignored.
pub(crate) fn viewer(text: &str) -> Result<Viewer, BindingError> {
    let wire: ViewerWire = serde_json::from_str(text).map_err(|_| BindingError::InvalidViewer)?;
    if !objects_only(text) {
        return Err(BindingError::InvalidViewer);
    }
    match wire {
        ViewerWire::Chat(NoFields {}) => Ok(Viewer::Chat),
        ViewerWire::Owner(NoFields {}) => Ok(Viewer::Owner),
        ViewerWire::Visitor(VisitorWire { groups: list }) => {
            if list.len() > MAX_VIEWER_GROUPS {
                return Err(BindingError::InvalidViewer);
            }
            let mut groups = BTreeSet::new();
            for g in &list {
                let id = GroupId::parse(g).map_err(|_| BindingError::InvalidViewer)?;
                if !groups.insert(id) {
                    return Err(BindingError::InvalidViewer);
                }
            }
            Ok(Viewer::Visitor { groups })
        }
    }
}

/// Whether every struct in a wire `text` was written as an object. serde
/// also reads a struct from a JSON array (`{"chat": []}`,
/// `{"visitor": [[]]}`), which is no wire form; the typed read has already
/// refused duplicate and unknown keys, so this only looks at shape: the
/// value is an object, and so is the value under each of its keys.
pub(crate) fn objects_only(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| {
        v.as_object()
            .is_some_and(|o| o.values().all(serde_json::Value::is_object))
    })
}

/// A day, `YYYY-MM-DD` as the word itself, or `InvalidDate`.
pub(crate) fn day(text: &str) -> Result<Date, BindingError> {
    Date::parse(text).map_err(|_| BindingError::InvalidDate)
}

/// One Lesson id as the word itself, or `InvalidWire` naming `argument`.
pub(crate) fn lesson_id(text: &str, argument: &str) -> Result<LessonId, BindingError> {
    LessonId::parse(text).map_err(|_| invalid_wire(argument))
}

/// A JSON array of Lesson ids, each once, at most [`MAX_RECORDS_PER_CALL`]:
/// over it `TooLarge`, anything else wrong (a repeated id too)
/// `InvalidWire`, naming `argument`.
pub(crate) fn lesson_ids(text: &str, argument: &str) -> Result<Vec<LessonId>, BindingError> {
    let list: Vec<String> = serde_json::from_str(text).map_err(|_| invalid_wire(argument))?;
    if list.len() > MAX_RECORDS_PER_CALL {
        return Err(too_large(argument));
    }
    let ids = list
        .iter()
        .map(|id| lesson_id(id, argument))
        .collect::<Result<Vec<_>, _>>()?;
    let distinct: BTreeSet<LessonId> = ids.iter().copied().collect();
    if distinct.len() != ids.len() {
        return Err(invalid_wire(argument));
    }
    Ok(ids)
}

/// The most Tool names one context holds. A code constant, not a limit
/// setting: Cadence serves a few dozen.
pub const MAX_TOOL_NAMES: usize = 256;

/// The longest client name the context carries: past Fermata's own cap on
/// a registered name (200 characters). A longer name is refused with the
/// context rather than cut; Repertoire shows at most
/// `MAX_CLIENT_NAME_CHARS` of one and falls back to the client id past it.
pub const MAX_CONTEXT_CLIENT_NAME_CHARS: usize = 256;

/// The longest client id the context carries, the core's plain-id cap.
pub const MAX_CONTEXT_CLIENT_ID_CHARS: usize = 128;

/// Random bits, as the Worker passes them: 16 lower-case hex digits from
/// `crypto.getRandomValues`.
pub(crate) const RANDOM_CHARS: usize = 16;

/// Everything a writing export needs beyond its own input, as one JSON
/// object, so no export goes past seven arguments (plan, shared shapes).
/// Every key once; anything else is `InvalidWire` naming `context`.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ContextWire {
    /// Every Tool name Cadence serves (`motif.tool`), for the injection
    /// net; at most [`MAX_TOOL_NAMES`].
    pub tool_names: Vec<String>,
    /// The calling client's registered name, if it has one.
    #[serde(default)]
    pub client_name: Option<String>,
    /// The calling client's OAuth client id.
    pub client_id: String,
    /// 16 lower-case hex digits from `crypto.getRandomValues`, for the new
    /// id.
    pub random: String,
    /// Today, `YYYY-MM-DD`.
    pub today: String,
    /// The Worker's own environment word (D-349).
    pub environment: String,
    /// Which Tool made the Proposal, as its row says and never as a caller
    /// does: `import` or `propose` (D-465). Any other word is refused. Not
    /// read for a Sketch, which an agent always writes: `propose`.
    pub made_by: String,
}

/// What published Lessons use, as the Worker read it from D1 (D-401, D-450,
/// D-451): their Themes, their Source labels and the sites their Evidence
/// links go to, most used first.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct InUseWire {
    /// The Themes, at most `MAX_USED_THEMES`.
    pub themes: Vec<String>,
    /// The Source labels, at most `MAX_USED_LABELS`.
    pub labels: Vec<String>,
    /// The links' hosts, at most `MAX_USED_SITES`, with or without `www.`.
    pub sites: Vec<String>,
}

/// The Source labels on published Lessons and the sites they link to, for the
/// rules on a label's and a site's own box (D-450, D-451).
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LabelsWire {
    /// The labels on any Lesson the caller may see.
    pub used: Vec<String>,
    /// The labels on public Lessons.
    pub public: Vec<String>,
    /// The links' hosts of any Lesson the caller may see.
    pub used_sites: Vec<String>,
    /// The links' hosts of public Lessons.
    pub public_sites: Vec<String>,
}

/// One site whose own box the Owner ticked.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ConfirmedSiteWire {
    /// Its name, as the form's item gave it.
    pub site: String,
    /// What its box said of it, as the form's item gave it.
    pub kind: SiteKind,
}

/// What the Owner confirmed in the form: the hash of the text they saw, and
/// their own answers to its extra boxes, `false` for one it didn't have.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ConfirmedWire {
    /// The hash `approval` answered.
    pub hash: String,
    /// Whether the security box was ticked.
    pub security: bool,
    /// Whether the Source label's box was ticked.
    pub source: bool,
    /// The sites whose own boxes were ticked, at most `MAX_EVIDENCE`.
    pub sites: Vec<ConfirmedSiteWire>,
}

/// What the Owner confirmed in a widening form: the hash it carried, and the
/// sites whose own boxes were ticked.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WideningWire {
    /// The hash `audience_change` answered in the form.
    pub hash: String,
    /// The sites whose own boxes were ticked, at most `MAX_EVIDENCE`.
    pub sites: Vec<ConfirmedSiteWire>,
}

/// `text` as a wire object of type `T`; any other shape is `InvalidWire`
/// naming `argument`.
fn wire_object<T: serde::de::DeserializeOwned>(
    text: &str,
    argument: &str,
) -> Result<T, BindingError> {
    if !text.trim_start().starts_with('{') {
        return Err(invalid_wire(argument));
    }
    serde_json::from_str(text).map_err(|_| invalid_wire(argument))
}

/// Themes the Worker read from D1, at most [`MAX_USED_THEMES`]. One the core
/// couldn't have written is a tampered row: `StoredInvalid` with its place,
/// nothing from it.
pub(crate) fn stored_themes(list: &[String], argument: &str) -> Result<Vec<Theme>, BindingError> {
    stored_words(list, argument, MAX_USED_THEMES, |t| Theme::check(t).ok())
}

/// Source labels, as [`stored_themes`], at most [`MAX_USED_LABELS`].
fn stored_labels(list: &[String], argument: &str) -> Result<Vec<SourceLabel>, BindingError> {
    stored_words(list, argument, MAX_USED_LABELS, |l| {
        SourceLabel::check(l).ok()
    })
}

/// The hosts of links as sites, as [`stored_themes`], at most
/// [`MAX_USED_SITES`].
fn stored_sites(list: &[String], argument: &str) -> Result<Vec<Site>, BindingError> {
    stored_words(list, argument, MAX_USED_SITES, |s| Site::check(s).ok())
}

fn stored_words<T>(
    list: &[String],
    argument: &str,
    most: usize,
    check: impl Fn(&str) -> Option<T>,
) -> Result<Vec<T>, BindingError> {
    if list.len() > most {
        return Err(too_large(argument));
    }
    list.iter()
        .enumerate()
        .map(|(i, w)| check(w).ok_or_else(|| stored_invalid(argument, i)))
        .collect()
}

/// An [`InUseWire`] read and checked.
pub(crate) struct InUse {
    pub(crate) themes: Vec<Theme>,
    pub(crate) labels: Vec<SourceLabel>,
    pub(crate) sites: Vec<Site>,
}

/// An [`InUseWire`], each list as [`stored_themes`].
pub(crate) fn in_use(text: &str, argument: &str) -> Result<InUse, BindingError> {
    let wire: InUseWire = wire_object(text, argument)?;
    Ok(InUse {
        themes: stored_themes(&wire.themes, argument)?,
        labels: stored_labels(&wire.labels, argument)?,
        sites: stored_sites(&wire.sites, argument)?,
    })
}

/// A [`LabelsWire`] read and checked.
pub(crate) struct Labels {
    used: Vec<SourceLabel>,
    public: Vec<SourceLabel>,
    used_sites: Vec<Site>,
    public_sites: Vec<Site>,
}

impl Labels {
    /// The Source labels, as the core takes them.
    pub(crate) fn labels(&self) -> LabelsInUse<'_> {
        LabelsInUse {
            all: &self.used,
            public: &self.public,
        }
    }

    /// The sites, as the core takes them.
    pub(crate) fn sites(&self) -> SitesInUse<'_> {
        SitesInUse {
            all: &self.used_sites,
            public: &self.public_sites,
        }
    }
}

/// A [`LabelsWire`], each list as [`stored_themes`].
pub(crate) fn labels(text: &str) -> Result<Labels, BindingError> {
    let wire: LabelsWire = wire_object(text, "labels")?;
    Ok(Labels {
        used: stored_labels(&wire.used, "labels")?,
        public: stored_labels(&wire.public, "labels")?,
        used_sites: stored_sites(&wire.used_sites, "labels")?,
        public_sites: stored_sites(&wire.public_sites, "labels")?,
    })
}

/// A [`ConfirmedWire`] read and checked.
pub(crate) struct Confirmed {
    pub(crate) hash: Sha256Digest,
    pub(crate) security: bool,
    pub(crate) source: bool,
    pub(crate) sites: Vec<SiteCheck>,
}

/// The hash and the ticked sites in `text`, the `confirmed` argument they were
/// read from. A hash or a site off its spelling, or more sites than a Lesson
/// has links, is `InvalidWire`.
fn hash_and_sites(
    text: &str,
    hash: &str,
    sites: &[ConfirmedSiteWire],
) -> Result<(Sha256Digest, Vec<SiteCheck>), BindingError> {
    let invalid = || invalid_wire("confirmed");
    // serde also reads a struct from an array; each site is an object.
    let objects = serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| {
        v["sites"]
            .as_array()
            .is_some_and(|l| l.iter().all(serde_json::Value::is_object))
    });
    if !objects || sites.len() > MAX_EVIDENCE {
        return Err(invalid());
    }
    let sites = sites
        .iter()
        .map(|s| {
            Ok(SiteCheck {
                site: Site::check(&s.site).map_err(|_| invalid())?,
                kind: s.kind,
            })
        })
        .collect::<Result<_, _>>()?;
    Ok((Sha256Digest::try_from(hash).map_err(|_| invalid())?, sites))
}

/// A [`ConfirmedWire`], as [`hash_and_sites`] reads it.
pub(crate) fn confirmed(text: &str) -> Result<Confirmed, BindingError> {
    let wire: ConfirmedWire = wire_object(text, "confirmed")?;
    let (hash, sites) = hash_and_sites(text, &wire.hash, &wire.sites)?;
    Ok(Confirmed {
        hash,
        security: wire.security,
        source: wire.source,
        sites,
    })
}

/// A [`WideningWire`], as [`hash_and_sites`] reads it.
pub(crate) fn widening(text: &str) -> Result<(Sha256Digest, Vec<SiteCheck>), BindingError> {
    let wire: WideningWire = wire_object(text, "confirmed")?;
    hash_and_sites(text, &wire.hash, &wire.sites)
}

/// A context read and checked.
pub(crate) struct Context {
    pub(crate) tool_names: Vec<ToolName>,
    pub(crate) client_name: Option<String>,
    pub(crate) client_id: String,
    pub(crate) random: u64,
    pub(crate) today: Date,
    pub(crate) environment: Environment,
    pub(crate) made_by: MadeBy,
}

impl Context {
    /// What the nets need.
    pub(crate) fn nets(&self) -> NetInput<'_> {
        NetInput {
            tool_names: &self.tool_names,
        }
    }
}

/// Random bits, exactly 16 lower-case hex digits, or `InvalidRandom`.
pub(crate) fn random(text: &str) -> Result<u64, BindingError> {
    let hex = text.len() == RANDOM_CHARS
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !hex {
        return Err(BindingError::InvalidRandom);
    }
    u64::from_str_radix(text, 16).map_err(|_| BindingError::InvalidRandom)
}

/// The context, checked in order: its shape (an object), the environment, the day,
/// the random bits, then the Tool names (over [`MAX_TOOL_NAMES`]
/// `TooLarge`, one that isn't a Tool name `InvalidWire`). Nothing from the
/// input is in any answer.
pub(crate) fn context(text: &str) -> Result<Context, BindingError> {
    let wire: ContextWire = serde_json::from_str(text).map_err(|_| invalid_wire("context"))?;
    // serde also reads a struct from an array; the context is an object.
    if !serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| v.is_object()) {
        return Err(invalid_wire("context"));
    }
    let environment = environment(&wire.environment)?;
    let today = day(&wire.today)?;
    let random = random(&wire.random)?;
    if wire.tool_names.len() > MAX_TOOL_NAMES {
        return Err(too_large("context"));
    }
    let tool_names = wire
        .tool_names
        .iter()
        .map(|t| ToolName::try_from(t.as_str()).map_err(|_| invalid_wire("context")))
        .collect::<Result<Vec<_>, _>>()?;
    let name_ok = wire
        .client_name
        .as_ref()
        .is_none_or(|n| n.chars().count() <= MAX_CONTEXT_CLIENT_NAME_CHARS);
    if !name_ok || wire.client_id.chars().count() > MAX_CONTEXT_CLIENT_ID_CHARS {
        return Err(invalid_wire("context"));
    }
    let made_by = MadeBy::parse(&wire.made_by).map_err(|_| invalid_wire("context"))?;
    Ok(Context {
        tool_names,
        client_name: wire.client_name,
        client_id: wire.client_id,
        random,
        today,
        environment,
        made_by,
    })
}

/// Where a Proposal came from, for its Approval form (D-465).
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct OriginWire {
    /// Which Tool made it, as its row says: `import` or `propose`.
    pub made_by: String,
    /// The agents' Proposals that still have their text ([`agent_texts`]).
    pub agents: Vec<AgentTextWire>,
}

/// One agent's Proposal as an import is compared with it: its reference,
/// title, What we learned and Applies when, as stored.
pub type AgentTextWire = (String, String, String, String);

/// The origin, or `InvalidWire`; one of `agents` the core couldn't have
/// written is `StoredInvalid` with its place, and nothing from it.
pub(crate) fn origin(text: &str) -> Result<(MadeBy, Vec<AgentText>), BindingError> {
    let wire: OriginWire = serde_json::from_str(text).map_err(|_| invalid_wire("origin"))?;
    if !serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| v.is_object()) {
        return Err(invalid_wire("origin"));
    }
    let made_by = MadeBy::parse(&wire.made_by).map_err(|_| invalid_wire("origin"))?;
    Ok((made_by, agent_texts(&wire.agents, "origin")?))
}

/// Agents' Proposals to compare with, newest first, at most
/// [`MAX_AGENT_TEXTS`] (over it `TooLarge`).
pub(crate) fn agent_texts(
    list: &[AgentTextWire],
    argument: &str,
) -> Result<Vec<AgentText>, BindingError> {
    if list.len() > MAX_AGENT_TEXTS {
        return Err(too_large(argument));
    }
    let read = |(reference, title, learned, applies): &AgentTextWire| {
        Ok(AgentText {
            reference: ProposalRef::parse(reference)?,
            title: Title::check(title)?,
            what_we_learned: WhatWeLearned::check(learned)?,
            applies_when: AppliesWhen::check(applies)?,
        })
    };
    list.iter()
        .enumerate()
        .map(|(i, a)| read(a).map_err(|_: Rule| stored_invalid(argument, i)))
        .collect()
}

/// The longest Owner value the caller wire carries: a SubjectId is 43
/// characters; anything longer is refused with the wire rather than read.
pub const MAX_CALLER_OWNER_CHARS: usize = 64;

/// Who is asking, as the Worker passes it to the reading exports (REP-0003,
/// FU-789): `subject` from verified claims (a SubjectId, or `chat`),
/// `owner` from the Worker's own `OWNER_SUBJECT_ID` deploy variable, never
/// a caller's value, and `groups`, the Group and person Audience ids from
/// membership rows (always `[]` until REP-0011). The Viewer is worked out
/// only in Rust ([`repertoire_core::viewer_for`]). Every key once; any
/// other shape is `InvalidViewer`, a malformed or unfilled Owner value
/// `InvalidOwner`, a Subject that is neither `InvalidSubject`.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CallerWire {
    /// The verified Subject.
    pub subject: String,
    /// The Worker's configured Owner SubjectId.
    pub owner: String,
    /// The caller's Group and person Audience ids, each once, at most
    /// [`MAX_VIEWER_GROUPS`].
    pub groups: Vec<String>,
}

/// The caller's Viewer, checked in order: shape, Owner, Subject, Groups.
/// Nothing from the input is in any answer.
pub(crate) fn caller(text: &str) -> Result<Viewer, BindingError> {
    let wire: CallerWire = serde_json::from_str(text).map_err(|_| BindingError::InvalidViewer)?;
    if !serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| v.is_object()) {
        return Err(BindingError::InvalidViewer);
    }
    let owner =
        OwnerSubject::try_from(wire.owner.as_str()).map_err(|_| BindingError::InvalidOwner)?;
    let subject =
        Subject::try_from(wire.subject.as_str()).map_err(|_| BindingError::InvalidSubject)?;
    if wire.groups.len() > MAX_VIEWER_GROUPS {
        return Err(BindingError::InvalidViewer);
    }
    let mut groups = BTreeSet::new();
    for g in &wire.groups {
        let id = GroupId::parse(g).map_err(|_| BindingError::InvalidViewer)?;
        if !groups.insert(id) {
            return Err(BindingError::InvalidViewer);
        }
    }
    Ok(viewer_for(&subject, &owner, groups))
}
