//! Proposals, Lessons and their lifecycle (D-344, D-345, D-352).
//!
//! A [`Proposal`] comes only from [`check_proposal`], or back from its
//! stored bytes through [`read_stored_proposal`](crate::read_stored_proposal).
//! The Owner confirms
//! the exact [`ApprovedText`] (every published field, Supersede links and
//! Audience included); [`publish`] recomputes its hash and refuses a
//! mismatch, so nothing the Owner didn't see is published. A published
//! [`Lesson`] has no setter: it changes only by a later Lesson that
//! supersedes it, or by [`withdraw`], which deletes the text and keeps the
//! id, the Audience and the Supersede links.

use std::collections::BTreeSet;

use counterpoint::{Sha256Digest, ToolName};
use schemars::JsonSchema;
use serde::Serialize;

use crate::audience::Audience;
use crate::config::{RepertoireConfig, SourceLabel, Theme};
use crate::error::{Problems, RepertoireError, Rule, field, index};
use crate::flags::security_change;
use crate::handed_in::MadeBy;
use crate::ids::{LessonId, SketchRef};
use crate::injection::{injection_net, joined_injection_net};
use crate::json::{J, Obj, array, object, parsed, read, word};
use crate::labels::{LabelCheck, LabelsInUse, label_check};
use crate::limits::{
    MAX_EVIDENCE, MAX_NEW_THEME_WORDS, MAX_PROPOSAL_BYTES, MAX_RECORD_BYTES, MAX_SUPERSEDES,
    MAX_THEMES, MIN_THEMES,
};
use crate::shareable::{Terms, shareable_text};
use crate::site_rules::link_nets;
use crate::sites::{SiteCheck, SitesInUse, all_covered, site_checks};
use crate::synthetic::Synthetic;
use crate::text::{AppliesWhen, Described, ReviewNote, Title, WhatHappened, WhatWeLearned};
use crate::theme_nets::name_nets;
use crate::url::HttpsUrl;

/// What the nets need beyond the config: the Tool names Cadence serves
/// (`motif.tool`), filled in by the Worker.
#[derive(Debug, Clone, Copy, Default)]
pub struct NetInput<'a> {
    /// Every Tool name Cadence serves.
    pub tool_names: &'a [ToolName],
}

/// How much weight a Lesson carries (D-344).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Basis {
    /// Numbers before and after.
    Measured,
    /// Seen, not measured.
    Observed,
    /// An opinion with reasons.
    Judgement,
}

/// How a Lesson supersedes an earlier one (D-344).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SupersedeKind {
    /// It replaces the earlier Lesson.
    Replaces,
    /// It narrows where the earlier Lesson applies.
    Narrows,
    /// It says the earlier Lesson was wrong.
    Contradicts,
}

/// A link from a Lesson to an earlier one it supersedes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
pub struct Supersede {
    /// The earlier Lesson.
    pub id: LessonId,
    /// How.
    pub kind: SupersedeKind,
}

/// One Evidence item: a link to an Evidence site (D-451), or one sentence
/// describing private evidence without identifying it (D-344).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Evidence {
    /// An `https` link. A Proposal's goes to a known site or to a new one in
    /// the shape [`crate::new_sites_fit`] asks for.
    Link(HttpsUrl),
    /// A description.
    Described(Described),
}

/// A calendar month, `YYYY-MM`: when something happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Month {
    year: u16,
    month: u8,
}

/// A calendar date, `YYYY-MM-DD`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Date {
    year: u16,
    month: u8,
    day: u8,
}

fn digits(s: &str) -> Option<u16> {
    (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        .then(|| s.parse().ok())
        .flatten()
}

impl Month {
    /// Reads `YYYY-MM`, years 2000 to 9999.
    pub fn parse(s: &str) -> Result<Self, Rule> {
        let (y, m) = s.split_once('-').ok_or(Rule::InvalidDate)?;
        match (y.len(), m.len(), digits(y), digits(m)) {
            (4, 2, Some(year @ 2000..=9999), Some(month @ 1..=12)) => Ok(Self {
                year,
                month: month as u8,
            }),
            _ => Err(Rule::InvalidDate),
        }
    }
}

impl Date {
    /// Reads `YYYY-MM-DD`, years 2000 to 9999, a day that exists.
    pub fn parse(s: &str) -> Result<Self, Rule> {
        let (ym, d) = s.rsplit_once('-').ok_or(Rule::InvalidDate)?;
        let m = Month::parse(ym)?;
        let leap = m.year % 4 == 0 && (m.year % 100 != 0 || m.year % 400 == 0);
        let days = match m.month {
            2 if leap => 29,
            2 => 28,
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        };
        match (d.len(), digits(d)) {
            (2, Some(day)) if (1..=days).contains(&day) => Ok(Self {
                year: m.year,
                month: m.month,
                day: day as u8,
            }),
            _ => Err(Rule::InvalidDate),
        }
    }
}

impl Date {
    /// Days since 1970-01-01 (Howard Hinnant's `days_from_civil`).
    pub(crate) fn day_number(self) -> i64 {
        let y = i64::from(self.year) - i64::from(self.month <= 2);
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let m = i64::from(self.month);
        let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + i64::from(self.day) - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    }

    /// Whole calendar months from `month` to this date's month (never
    /// below zero).
    pub(crate) fn months_since(self, month: Month) -> u32 {
        let at = |y: u16, m: u8| i64::from(y) * 12 + i64::from(m);
        u32::try_from(at(self.year, self.month) - at(month.year, month.month)).unwrap_or(0)
    }
}

impl std::fmt::Display for Month {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:04}-{:02}", self.year, self.month)
    }
}

impl std::fmt::Display for Date {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }
}

macro_rules! serialize_display {
    ($($t:ty),*) => {$(
        impl Serialize for $t {
            fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.collect_str(self)
            }
        }
    )*};
}
serialize_display!(Month, Date);

macro_rules! string_schema {
    ($($t:ty => $pattern:expr),*) => {$(
        impl JsonSchema for $t {
            fn schema_name() -> std::borrow::Cow<'static, str> {
                stringify!($t).into()
            }
            fn json_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
                schemars::json_schema!({ "type": "string", "pattern": $pattern })
            }
        }
    )*};
}
string_schema!(
    Month => "^[0-9]{4}-[0-9]{2}$",
    Date => "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
);

/// Every field the Owner confirms at Approval, in a fixed order. Its hash
/// is what the Owner's confirmation names (D-345, D-352).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ApprovedText {
    /// Title.
    pub title: Title,
    /// What happened.
    pub what_happened: WhatHappened,
    /// What we learned.
    pub what_we_learned: WhatWeLearned,
    /// Applies when.
    pub applies_when: AppliesWhen,
    /// One to three Themes.
    pub themes: Vec<Theme>,
    /// Basis.
    pub basis: Basis,
    /// Zero to five Evidence items.
    pub evidence: Vec<Evidence>,
    /// Source label.
    pub source_label: SourceLabel,
    /// The month it happened.
    pub happened: Month,
    /// Earlier Lessons this one supersedes.
    pub supersedes: Vec<Supersede>,
    /// Who may see it.
    pub audience: Audience,
}

impl ApprovedText {
    /// The three texts that say what a Lesson teaches, by which two are
    /// compared: title, What we learned and Applies when.
    pub(crate) fn compared(&self) -> [&str; 3] {
        [
            self.title.as_str(),
            self.what_we_learned.as_str(),
            self.applies_when.as_str(),
        ]
    }

    /// The SHA-256 of the canonical JSON of every field.
    pub fn hash(&self) -> Sha256Digest {
        // Serialising these types can't fail: every field is a string, an
        // enum or a list of them.
        Sha256Digest::of(&serde_json::to_vec(self).unwrap_or_default())
    }
}

/// A Lesson waiting for the Owner. Only [`check_proposal`] makes one;
/// [`read_stored_proposal`](crate::read_stored_proposal) reads one back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Proposal {
    pub(crate) text: ApprovedText,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) review_note: Option<ReviewNote>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) from_sketch: Option<SketchRef>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) synthetic: bool,
}

impl Proposal {
    /// The text as proposed, with the suggested Audience.
    pub fn text(&self) -> &ApprovedText {
        &self.text
    }
    /// The proposer's note to the Owner; never published.
    pub fn review_note(&self) -> Option<&ReviewNote> {
        self.review_note.as_ref()
    }
    /// The Sketch it grew from, if any.
    pub fn from_sketch(&self) -> Option<SketchRef> {
        self.from_sketch
    }
    /// The text the Owner is asked to confirm, with the Audience the Owner
    /// chose, and its hash.
    pub fn approval(&self, audience: Audience) -> (ApprovedText, Sha256Digest) {
        let text = ApprovedText {
            audience,
            ..self.text.clone()
        };
        let hash = text.hash();
        (text, hash)
    }
}

impl Synthetic for Proposal {
    fn is_synthetic(&self) -> bool {
        self.synthetic
    }
}

/// A published Lesson. No function changes its text.
///
/// ```compile_fail
/// fn edit(l: &mut repertoire_core::Lesson) { l.text.title = todo!(); }
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Lesson {
    id: LessonId,
    text: ApprovedText,
    published: Date,
    hash: Sha256Digest,
    security_change: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    synthetic: bool,
}

impl Lesson {
    /// The id.
    pub fn id(&self) -> LessonId {
        self.id
    }
    /// The approved text.
    pub fn text(&self) -> &ApprovedText {
        &self.text
    }
    /// When it was published.
    pub fn published(&self) -> Date {
        self.published
    }
    /// The hash of the text the Owner confirmed.
    pub fn hash(&self) -> &Sha256Digest {
        &self.hash
    }
    /// Whether the approved text touches a security control (D-346 item 3),
    /// set at publishing; stored so it outlives a Withdrawal.
    pub fn security_change(&self) -> bool {
        self.security_change
    }

    /// The same Lesson under `audience`, its hash recomputed so the stored
    /// Record still reads back (REP-0005's Audience change). Only
    /// [`crate::audience_change`] and [`crate::rewiden`] call it.
    pub(crate) fn with_audience(&self, audience: Audience) -> Self {
        let text = ApprovedText {
            audience,
            ..self.text.clone()
        };
        let hash = text.hash();
        Self {
            text,
            hash,
            ..self.clone()
        }
    }
}

impl Synthetic for Lesson {
    fn is_synthetic(&self) -> bool {
        self.synthetic
    }
}

impl Synthetic for Withdrawn {
    fn is_synthetic(&self) -> bool {
        self.synthetic
    }
}

impl Synthetic for Record {
    fn is_synthetic(&self) -> bool {
        match self {
            Record::Published(l) => l.synthetic,
            Record::Withdrawn(w) => w.synthetic,
        }
    }
}

/// Why a Lesson was withdrawn: D-344's closed set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WithdrawalReason {
    /// It broke the shareable rule (D-347).
    Privacy,
    /// It causes harm.
    Harmful,
    /// It is wrong.
    Mistaken,
    /// It repeats another Lesson.
    Duplicate,
}

/// A withdrawn Lesson's tombstone: no text. The Audience stays, so it is
/// still missing to anyone outside it; the Supersede links stay, so
/// earlier Lessons still show as superseded to those who may see it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Withdrawn {
    id: LessonId,
    audience: Audience,
    supersedes: Vec<Supersede>,
    published: Date,
    withdrawn: Date,
    reason: WithdrawalReason,
    security_change: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    synthetic: bool,
}

impl Withdrawn {
    /// The id.
    pub fn id(&self) -> LessonId {
        self.id
    }
    /// When it was withdrawn.
    pub fn withdrawn(&self) -> Date {
        self.withdrawn
    }
    /// Why.
    pub fn reason(&self) -> WithdrawalReason {
        self.reason
    }
    /// The flag the Lesson had, kept for later `contradicts` checks.
    pub fn security_change(&self) -> bool {
        self.security_change
    }
}

/// A stored Lesson: published or withdrawn. Superseded is never stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Record {
    /// Published.
    Published(Lesson),
    /// Withdrawn.
    Withdrawn(Withdrawn),
}

impl Record {
    /// The id.
    pub fn id(&self) -> LessonId {
        match self {
            Self::Published(l) => l.id,
            Self::Withdrawn(w) => w.id,
        }
    }
    /// Who may see it.
    pub fn audience(&self) -> &Audience {
        match self {
            Self::Published(l) => &l.text.audience,
            Self::Withdrawn(w) => &w.audience,
        }
    }
    /// The earlier Lessons it supersedes.
    pub fn supersedes(&self) -> &[Supersede] {
        match self {
            Self::Published(l) => &l.text.supersedes,
            Self::Withdrawn(w) => &w.supersedes,
        }
    }
    /// The stored security-change flag, kept after a Withdrawal.
    pub fn security_change(&self) -> bool {
        match self {
            Self::Published(l) => l.security_change,
            Self::Withdrawn(w) => w.security_change,
        }
    }
}

/// What [`publish`] needs beside the text: who made the Proposal; for the security-change flag, the
/// config's security Themes and the stored Lessons a `contradicts` link may
/// name; for the Source label (D-450) and the Evidence sites (D-451), those in
/// use; and the Owner's boxes.
#[derive(Debug, Clone, Copy)]
pub struct FlagInput<'a> {
    /// Which Tool made the Proposal, from its row.
    pub made_by: MadeBy,
    /// The config.
    pub config: &'a RepertoireConfig,
    /// Stored Lessons (more is harmless).
    pub published: &'a [&'a Record],
    /// Whether the Owner ticked "this touches a security control" on the
    /// Approval form. Needed only when the flag is set; given when it
    /// isn't, the Lesson is published unflagged.
    pub security_confirmed: bool,
    /// The Source labels on published Lessons.
    pub labels: LabelsInUse<'a>,
    /// Whether the Owner ticked the Source label's own box. Needed only when
    /// [`label_check`] says so.
    pub source_confirmed: bool,
    /// The sites published Lessons link to.
    pub sites: SitesInUse<'a>,
    /// The sites whose own boxes the Owner ticked, by the names those boxes
    /// gave, each with the kind its box was. Each one [`site_checks`] answers
    /// must be covered ([`SiteCheck::covers`]).
    pub sites_confirmed: &'a [SiteCheck],
}

/// Publishes `proposal` with the `audience` the Owner chose, if
/// `confirmed` is the hash of exactly that text. One an agent handed in is
/// `handed_in_by_agent`, whatever was confirmed (D-465). Anything the Owner didn't
/// see, a Supersede link or an Audience included, is a `hash_mismatch`.
/// The security-change flag is computed here from the approved text, the
/// config and the stored Lessons, and stored; when it is set and the
/// Owner's security tick wasn't given, nothing is published
/// (`security_unconfirmed`), whatever an earlier Approval showed. The same
/// goes for the Source label ([`label_check`]): without its box where one is
/// needed it is `source_unconfirmed`, and another spelling of a known label
/// is `use_known_label` whatever was ticked. Each site [`site_checks`] answers
/// must be among those confirmed, by name and in a box of a kind that covers
/// it, or it is `site_unconfirmed`: a site that became new after the form was
/// shown was never named as new in it.
pub fn publish(
    proposal: &Proposal,
    audience: Audience,
    confirmed: &Sha256Digest,
    id: LessonId,
    date: Date,
    flags: FlagInput<'_>,
) -> Result<Lesson, Rule> {
    flags.made_by.approvable()?;
    let (text, hash) = proposal.approval(audience);
    if &hash != confirmed {
        return Err(Rule::HashMismatch);
    }
    let security_change = security_change(&text, flags.config, flags.published);
    if security_change && !flags.security_confirmed {
        return Err(Rule::SecurityUnconfirmed);
    }
    match label_check(flags.config, &text.source_label, audience, flags.labels) {
        LabelCheck::SameAs(_) => return Err(Rule::UseKnownLabel),
        LabelCheck::Confirm if !flags.source_confirmed => return Err(Rule::SourceUnconfirmed),
        LabelCheck::Confirm | LabelCheck::Known => {}
    }
    let needed = site_checks(flags.config, &text, audience, flags.sites);
    if !all_covered(&needed, flags.sites_confirmed) {
        return Err(Rule::SiteUnconfirmed);
    }
    Ok(Lesson {
        id,
        text,
        published: date,
        hash,
        security_change,
        synthetic: proposal.synthetic,
    })
}

/// Withdraws `lesson`: the text is gone, the id, Audience and Supersede
/// links stay.
pub fn withdraw(lesson: Lesson, reason: WithdrawalReason, date: Date) -> Withdrawn {
    Withdrawn {
        id: lesson.id,
        audience: lesson.text.audience,
        supersedes: lesson.text.supersedes,
        published: lesson.published,
        withdrawn: date,
        reason,
        security_change: lesson.security_change,
        synthetic: lesson.synthetic,
    }
}

// ---------------------------------------------------------------- reading

const REQUIRED: &[&str] = &[
    "title",
    "what_happened",
    "what_we_learned",
    "applies_when",
    "themes",
    "basis",
    "evidence",
    "source_label",
    "happened",
];
const OPTIONAL: &[&str] = &[
    "supersedes",
    "audience",
    "review_note",
    "from_sketch",
    "synthetic",
];
const KNOWN: &[&str] = &[
    "title",
    "what_happened",
    "what_we_learned",
    "applies_when",
    "themes",
    "basis",
    "evidence",
    "source_label",
    "happened",
    "supersedes",
    "audience",
    "review_note",
    "from_sketch",
    "synthetic",
    "link",
    "described",
    "id",
    "kind",
];

/// Reads a Proposal from bytes and checks every field against `config`.
/// The Audience defaults to `owner` (D-352). The injection net runs over
/// every text field and over them joined; the shareable net runs over every
/// text field and every Evidence link (D-347). A Theme the config doesn't
/// name has at most three words and goes through both nets too (D-401), as a
/// Source label it doesn't name does (D-450), and so does the name of an
/// Evidence site it doesn't name, alone (D-451); [`crate::new_label_fits`] and
/// [`crate::new_sites_fit`] have their other rules, which need what published
/// Lessons use.
/// Every problem comes back with its path and rule.
pub fn check_proposal(
    bytes: &[u8],
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
) -> Result<Proposal, Vec<RepertoireError>> {
    checked(bytes, config, nets, MadeBy::Import)
}

/// What an agent hands in, once nothing else is wrong with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentProposal {
    /// The Proposal. Never stored when `private_term` is set.
    pub proposal: Proposal,
    /// Whether it holds one of the Owner's private terms.
    pub private_term: bool,
}

/// [`check_proposal`] for a Proposal an agent hands in (D-465). An Audience
/// other than `owner` is `audience_not_yours`. The private terms are judged
/// last: the whole check runs without them, and one with any other problem is
/// told that problem in the same words, with a private term in it or not. Only
/// one with none is checked against them, and the answer says no more than yes
/// or no.
pub fn check_agent_proposal(
    bytes: &[u8],
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
) -> Result<AgentProposal, Vec<RepertoireError>> {
    let proposal = checked(
        bytes,
        &config.without_private_terms(),
        nets,
        MadeBy::Propose,
    )?;
    let private_term = checked(bytes, config, nets, MadeBy::Propose).is_err();
    Ok(AgentProposal {
        proposal,
        private_term,
    })
}

fn checked(
    bytes: &[u8],
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
    made_by: MadeBy,
) -> Result<Proposal, Vec<RepertoireError>> {
    let v = read(bytes, MAX_PROPOSAL_BYTES, KNOWN)?;
    let mut p = Problems::new();
    let proposal = proposal(&mut p, &v, config);
    if let Some(x) = &proposal {
        if made_by == MadeBy::Propose && x.text.audience != Audience::Owner {
            p.push(RepertoireError::new("$.audience", Rule::AudienceNotYours));
        }
        injection(&mut p, x, nets);
        shareable(&mut p, x, config);
        link_nets(&mut p, &x.text.evidence, config, nets);
        name_nets(
            &mut p,
            &x.text.themes,
            Some(&x.text.source_label),
            x.text.title.as_str(),
            config,
            nets,
        );
    }
    match proposal {
        Some(x) if p.is_empty() => Ok(x),
        _ => Err(p.into_vec()),
    }
}

pub(crate) fn text<T>(
    p: &mut Problems,
    v: Option<&J>,
    path: &str,
    check: fn(&str) -> Result<T, Rule>,
) -> Option<T> {
    parsed(p, v?, path, check)
}

fn proposal(p: &mut Problems, v: &J, config: &RepertoireConfig) -> Option<Proposal> {
    let o = object(p, v, "$", REQUIRED, OPTIONAL)?;
    let text = approved_text(p, &o, "$", Some(config));
    let review_note = match o.get("review_note") {
        None => Some(None),
        Some(v) => parsed(p, v, "$.review_note", ReviewNote::check).map(Some),
    };
    let from_sketch = match o.get("from_sketch") {
        None => Some(None),
        Some(v) => parsed(p, v, "$.from_sketch", SketchRef::parse).map(Some),
    };
    let synthetic = match o.get("synthetic") {
        None => false,
        Some(J::Bool(b)) => *b,
        Some(_) => {
            p.push(RepertoireError::new("$.synthetic", Rule::WrongType));
            false
        }
    };
    Some(Proposal {
        text: text?,
        review_note: review_note?,
        from_sketch: from_sketch?,
        synthetic,
    })
}

/// Reads `min` to [`MAX_THEMES`] distinct Themes. The nets are the caller's
/// (`theme_nets`).
pub(crate) fn themes(
    p: &mut Problems,
    v: &J,
    config: &RepertoireConfig,
    min: usize,
) -> Option<Vec<Theme>> {
    themes_at(p, v, "$.themes", Some(config), min)
}

/// Reads `min` to [`MAX_THEMES`] distinct Themes at `path`; with a config,
/// one it doesn't name has at most [`MAX_NEW_THEME_WORDS`] words and no
/// doubled hyphen, without one only the spelling is checked (a stored value,
/// read back after the config may have changed).
pub(crate) fn themes_at(
    p: &mut Problems,
    v: &J,
    path: &str,
    vocab: Option<&RepertoireConfig>,
    min: usize,
) -> Option<Vec<Theme>> {
    let items = array(p, v, path, MAX_THEMES)?;
    if items.len() < min {
        p.push(RepertoireError::new(path, Rule::TooFew));
        return None;
    }
    let mut out = Vec::new();
    let mut ok = true;
    for (i, item) in items.iter().enumerate() {
        let at = index(path, i);
        match parsed(p, item, &at, Theme::check) {
            Some(t) if let Some(rule) = vocab.and_then(|c| new_theme_shape(&t, c)) => {
                p.push(RepertoireError::new(at, rule));
                ok = false;
            }
            Some(t) if out.contains(&t) => {
                p.push(RepertoireError::new(at, Rule::DuplicateEntry));
                ok = false;
            }
            Some(t) => out.push(t),
            None => ok = false,
        }
    }
    ok.then_some(out)
}

/// What is wrong with the shape of a Theme `config` doesn't name, if
/// anything.
fn new_theme_shape(theme: &Theme, config: &RepertoireConfig) -> Option<Rule> {
    let words = theme.as_str().split('-');
    if config.names(theme) {
        None
    } else if words.clone().any(str::is_empty) {
        Some(Rule::NotASlug)
    } else {
        (words.count() > MAX_NEW_THEME_WORDS).then_some(Rule::TooMany)
    }
}

fn evidence(p: &mut Problems, v: &J, path: &str) -> Option<Vec<Evidence>> {
    let items = array(p, v, path, MAX_EVIDENCE)?;
    let mut out = Vec::new();
    let mut ok = true;
    for (i, item) in items.iter().enumerate() {
        let at = index(path, i);
        let Some(o) = object(p, item, &at, &[], &["link", "described"]) else {
            ok = false;
            continue;
        };
        let got = match (o.get("link"), o.get("described")) {
            (Some(link), None) => {
                let path = field(&at, "link");
                parsed(p, link, &path, HttpsUrl::check).map(Evidence::Link)
            }
            (None, Some(d)) => {
                parsed(p, d, &field(&at, "described"), Described::check).map(Evidence::Described)
            }
            _ => {
                p.push(RepertoireError::new(at, Rule::OneOf));
                None
            }
        };
        match got {
            Some(e) => out.push(e),
            None => ok = false,
        }
    }
    ok.then_some(out)
}

fn supersedes(p: &mut Problems, v: &J, path: &str) -> Option<Vec<Supersede>> {
    let items = array(p, v, path, MAX_SUPERSEDES)?;
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    let mut ok = true;
    for (i, item) in items.iter().enumerate() {
        let at = index(path, i);
        let Some(o) = object(p, item, &at, &["id", "kind"], &[]) else {
            ok = false;
            continue;
        };
        let id = o
            .get("id")
            .and_then(|v| parsed(p, v, &field(&at, "id"), LessonId::parse));
        let kind = o.get("kind").and_then(|v| {
            word(
                p,
                v,
                &field(&at, "kind"),
                &["replaces", "narrows", "contradicts"],
            )
            .map(|w| match w {
                "replaces" => SupersedeKind::Replaces,
                "narrows" => SupersedeKind::Narrows,
                _ => SupersedeKind::Contradicts,
            })
        });
        match (id, kind) {
            (Some(id), Some(kind)) if seen.insert(id) => out.push(Supersede { id, kind }),
            (Some(_), Some(_)) => {
                p.push(RepertoireError::new(at, Rule::DuplicateEntry));
                ok = false;
            }
            _ => ok = false,
        }
    }
    ok.then_some(out)
}

/// The proposal's texts with their paths: every field a reader sees, in
/// the order the joined check reads them.
fn texts(x: &Proposal) -> Vec<(String, &str)> {
    let t = &x.text;
    let mut out = vec![
        ("$.title".to_owned(), t.title.as_str()),
        ("$.what_happened".to_owned(), t.what_happened.as_str()),
        ("$.what_we_learned".to_owned(), t.what_we_learned.as_str()),
        ("$.applies_when".to_owned(), t.applies_when.as_str()),
    ];
    for (i, e) in t.evidence.iter().enumerate() {
        if let Evidence::Described(d) = e {
            out.push((field(&index("$.evidence", i), "described"), d.as_str()));
        }
    }
    if let Some(n) = &x.review_note {
        out.push(("$.review_note".to_owned(), n.as_str()));
    }
    out
}

/// The injection net over each text, then over all of them joined, so a
/// phrase split across fields is refused at `$`.
fn injection(p: &mut Problems, x: &Proposal, nets: &NetInput<'_>) {
    let texts = texts(x);
    let mut each_ok = true;
    for (path, text) in &texts {
        if let Err(rule) = injection_net(text, nets) {
            p.push(RepertoireError::new(path.as_str(), rule));
            each_ok = false;
        }
    }
    if each_ok {
        let all: Vec<&str> = texts.iter().map(|(_, t)| *t).collect();
        if let Err(rule) = joined_injection_net(&all, nets) {
            p.push(RepertoireError::new("$", rule));
        }
    }
}

/// The shareable net over each text, with the Owner's private terms.
fn shareable(p: &mut Problems, x: &Proposal, config: &RepertoireConfig) {
    let terms: Vec<&str> = config.private_terms().iter().map(|t| t.as_str()).collect();
    let folded = Terms::new(&terms);
    for (path, text) in texts(x) {
        if let Err(rule) = shareable_text(text, &folded) {
            p.push(RepertoireError::new(path, rule));
        }
    }
}

/// Reads the fields of an [`ApprovedText`] from `o`, an object at `at`.
/// With a config, a Theme it doesn't name is held to a new one's shape;
/// without one (a stored value) only its spelling is checked. A Source label's
/// and an Evidence site's are [`crate::new_label_fits`]'s and
/// [`crate::new_sites_fit`]'s, which know those in use. A
/// missing Supersede list is empty and a missing Audience is `owner`
/// (D-352); the stored shape requires both, so the defaults only reach a
/// Proposal.
pub(crate) fn approved_text(
    p: &mut Problems,
    o: &Obj<'_>,
    at: &str,
    vocab: Option<&RepertoireConfig>,
) -> Option<ApprovedText> {
    let f = |name: &str| field(at, name);
    let title = text(p, o.get("title"), &f("title"), Title::check);
    let what_happened = text(
        p,
        o.get("what_happened"),
        &f("what_happened"),
        WhatHappened::check,
    );
    let what_we_learned = text(
        p,
        o.get("what_we_learned"),
        &f("what_we_learned"),
        WhatWeLearned::check,
    );
    let applies_when = text(
        p,
        o.get("applies_when"),
        &f("applies_when"),
        AppliesWhen::check,
    );
    let themes = o
        .get("themes")
        .and_then(|v| themes_at(p, v, &f("themes"), vocab, MIN_THEMES));
    let basis = o.get("basis").and_then(|v| {
        word(p, v, &f("basis"), &["measured", "observed", "judgement"]).map(|w| match w {
            "measured" => Basis::Measured,
            "observed" => Basis::Observed,
            _ => Basis::Judgement,
        })
    });
    let evidence = o
        .get("evidence")
        .and_then(|v| evidence(p, v, &f("evidence")));
    let source_label = o
        .get("source_label")
        .and_then(|v| parsed(p, v, &f("source_label"), SourceLabel::check));
    let happened = text(p, o.get("happened"), &f("happened"), Month::parse);
    let supersedes = match o.get("supersedes") {
        None => Some(Vec::new()),
        Some(v) => supersedes(p, v, &f("supersedes")),
    };
    let audience = match o.get("audience") {
        None => Some(Audience::Owner),
        Some(v) => parsed(p, v, &f("audience"), Audience::parse),
    };
    Some(ApprovedText {
        title: title?,
        what_happened: what_happened?,
        what_we_learned: what_we_learned?,
        applies_when: applies_when?,
        themes: themes?,
        basis: basis?,
        evidence: evidence?,
        source_label: source_label?,
        happened: happened?,
        supersedes: supersedes?,
        audience: audience?,
    })
}

// ------------------------------------------------------- stored Records

pub(crate) const TEXT_FIELDS: &[&str] = &[
    "title",
    "what_happened",
    "what_we_learned",
    "applies_when",
    "themes",
    "basis",
    "evidence",
    "source_label",
    "happened",
    "supersedes",
    "audience",
];
const RECORD_KNOWN: &[&str] = &[
    "state",
    "id",
    "text",
    "published",
    "hash",
    "security_change",
    "synthetic",
    "audience",
    "supersedes",
    "withdrawn",
    "reason",
    "title",
    "what_happened",
    "what_we_learned",
    "applies_when",
    "themes",
    "basis",
    "evidence",
    "source_label",
    "happened",
    "link",
    "described",
    "kind",
];
const PUBLISHED_REQUIRED: &[&str] = &[
    "state",
    "id",
    "text",
    "published",
    "hash",
    "security_change",
];
const WITHDRAWN_REQUIRED: &[&str] = &[
    "state",
    "id",
    "audience",
    "supersedes",
    "published",
    "withdrawn",
    "reason",
    "security_change",
];
const SYNTHETIC: &[&str] = &["synthetic"];

impl Record {
    /// The exact bytes a Record is stored as, which [`read_record`] reads
    /// back (REP-0002).
    pub fn to_bytes(&self) -> Vec<u8> {
        // Serialising a Record can't fail: every field is a string, a bool,
        // an enum or a list of them.
        serde_json::to_vec(self).unwrap_or_default()
    }
}

/// Reads a stored Record back without the config (REP-0002): exactly the
/// bytes [`Record::to_bytes`] writes, every field checked by its own type
/// and cap, Themes, the Source label and Evidence hosts by spelling only.
/// The nets don't re-run: they ran when the Lesson was proposed, and a
/// published Lesson leaves only by Withdrawal (D-344). A published Lesson
/// whose text no longer matches its stored hash is `hash_mismatch`; any
/// other spelling of a valid Record is `not_canonical`.
///
/// The hash is unkeyed: it catches partial and inconsistent edits of a
/// stored row, not a writer with write access who recomputes it (B23).
pub fn read_record(bytes: &[u8]) -> Result<Record, Vec<RepertoireError>> {
    let v = read(bytes, MAX_RECORD_BYTES, RECORD_KNOWN)?;
    let mut p = Problems::new();
    let record = record(&mut p, &v);
    let record = match record {
        Some(r) if p.is_empty() => r,
        _ => return Err(p.into_vec()),
    };
    if let Record::Published(l) = &record
        && l.hash != l.text.hash()
    {
        return Err(vec![RepertoireError::new("$.hash", Rule::HashMismatch)]);
    }
    if record.to_bytes() != bytes {
        return Err(vec![RepertoireError::new("$", Rule::NotCanonical)]);
    }
    Ok(record)
}

fn record(p: &mut Problems, v: &J) -> Option<Record> {
    let o = object(p, v, "$", &["state"], RECORD_KNOWN)?;
    let state = word(p, o.get("state")?, "$.state", &["published", "withdrawn"])?;
    if state == "published" {
        let o = object(p, v, "$", PUBLISHED_REQUIRED, SYNTHETIC)?;
        let id = text(p, o.get("id"), "$.id", LessonId::parse);
        let approved = o.get("text").and_then(|t| {
            let t = object(p, t, "$.text", TEXT_FIELDS, &[])?;
            approved_text(p, &t, "$.text", None)
        });
        let published = text(p, o.get("published"), "$.published", Date::parse);
        let hash = text(p, o.get("hash"), "$.hash", |s| {
            Sha256Digest::try_from(s).map_err(|_| Rule::InvalidId)
        });
        let security_change = flag(p, o.get("security_change"), "$.security_change");
        let synthetic = optional_flag(p, o.get("synthetic"), "$.synthetic");
        Some(Record::Published(Lesson {
            id: id?,
            text: approved?,
            published: published?,
            hash: hash?,
            security_change: security_change?,
            synthetic: synthetic?,
        }))
    } else {
        let o = object(p, v, "$", WITHDRAWN_REQUIRED, SYNTHETIC)?;
        let id = text(p, o.get("id"), "$.id", LessonId::parse);
        let audience = text(p, o.get("audience"), "$.audience", Audience::parse);
        let links = o
            .get("supersedes")
            .and_then(|v| supersedes(p, v, "$.supersedes"));
        let published = text(p, o.get("published"), "$.published", Date::parse);
        let withdrawn = text(p, o.get("withdrawn"), "$.withdrawn", Date::parse);
        let reason = o.get("reason").and_then(|v| {
            word(
                p,
                v,
                "$.reason",
                &["privacy", "harmful", "mistaken", "duplicate"],
            )
            .map(|w| match w {
                "privacy" => WithdrawalReason::Privacy,
                "harmful" => WithdrawalReason::Harmful,
                "mistaken" => WithdrawalReason::Mistaken,
                _ => WithdrawalReason::Duplicate,
            })
        });
        let security_change = flag(p, o.get("security_change"), "$.security_change");
        let synthetic = optional_flag(p, o.get("synthetic"), "$.synthetic");
        Some(Record::Withdrawn(Withdrawn {
            id: id?,
            audience: audience?,
            supersedes: links?,
            published: published?,
            withdrawn: withdrawn?,
            reason: reason?,
            security_change: security_change?,
            synthetic: synthetic?,
        }))
    }
}

/// A required JSON `true` or `false`.
pub(crate) fn flag(p: &mut Problems, v: Option<&J>, path: &str) -> Option<bool> {
    match v? {
        J::Bool(b) => Some(*b),
        _ => {
            p.push(RepertoireError::new(path, Rule::WrongType));
            None
        }
    }
}

/// The optional `synthetic` flag: absent is `false`.
pub(crate) fn optional_flag(p: &mut Problems, v: Option<&J>, path: &str) -> Option<bool> {
    match v {
        None => Some(false),
        Some(v) => flag(p, Some(v), path),
    }
}
