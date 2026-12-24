//! Fugue's config: the Note length, the public frame, and for readers'
//! words the lengths and protected names, limits, moderation, flood mode,
//! the Feed and retention. Required, with no defaults: nothing falls back to
//! another Owner's values (D-06, D-104). Every number is capped by a
//! structural ceiling in [`limits`](crate::limits).

use schemars::JsonSchema;
use serde::Serialize;

use counterpoint::SubjectId;

use crate::error::{FugueError, Problems, Rule, field, index};
use crate::json::{self, J, Obj};
use crate::limits::{
    MAX_CONFIG_BYTES, MAX_CONFIG_COUNT, MAX_CURSOR_FUTURE_SKEW_SECS, MAX_CURSOR_LIFETIME_SECS,
    MAX_DATE_SKEW_SECS, MAX_DISPLAY_NAME_CHARS, MAX_DUPLICATE_KEY_HOURS, MAX_FEATURED_CHARS,
    MAX_NOTE_CHARS, MAX_PAGE_SIZE, MAX_PROTECTED_NAME_CHARS, MAX_PROTECTED_NAMES,
    MAX_RESPONSE_CHARS, MAX_RETENTION_DAYS, MIN_PROTECTED_SKELETON,
};
use crate::moderation::{DropSet, SafetyCode};
use crate::post::plain;
use crate::reader_text::{NameForms, name_skeleton};
use crate::text::{FrameText, LicenceName, PlainText, net, no_markup};
use crate::url::HttpsUrl;

/// Checked config. Only [`check_config`] makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FugueConfig {
    /// How Notes are checked.
    notes: NotesConfig,
    /// The public frame.
    frame: PublicFrame,
    /// How readers' words are checked.
    readers: ReadersConfig,
    /// Sender, IP, tally and global limits.
    limits: LimitsConfig,
    /// The Disposition rule's levels, the drop set and the caps.
    moderation: ModerationConfig,
    /// Flood mode's thresholds.
    flood: FloodConfig,
    /// The Feed's page size, cursor lifetime and push-to-feed default.
    feed: FeedConfig,
    /// How long each kind of reader data is kept.
    retention: RetentionConfig,
    /// Who the Owner is, and how far ahead a Post's dates may be (FUG-0004).
    owner: OwnerConfig,
}

impl FugueConfig {
    /// The Notes section.
    pub fn notes(&self) -> &NotesConfig {
        &self.notes
    }
    /// The public frame every public answer carries.
    pub fn frame(&self) -> &PublicFrame {
        &self.frame
    }
    /// The readers section.
    pub fn readers(&self) -> &ReadersConfig {
        &self.readers
    }
    /// The limits section.
    pub fn limits(&self) -> &LimitsConfig {
        &self.limits
    }
    /// The moderation section.
    pub fn moderation(&self) -> &ModerationConfig {
        &self.moderation
    }
    /// The flood section.
    pub fn flood(&self) -> &FloodConfig {
        &self.flood
    }
    /// The Feed section.
    pub fn feed(&self) -> &FeedConfig {
        &self.feed
    }
    /// The retention section.
    pub fn retention(&self) -> &RetentionConfig {
        &self.retention
    }
    /// The Owner section.
    pub fn owner(&self) -> &OwnerConfig {
        &self.owner
    }
}

/// The Owner (FUG-0004, D-376): the one Subject the Owner's Tools answer,
/// and how far past now a draft's published or updated time may be.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct OwnerConfig {
    /// The Owner's Subject: the only one the Owner's Tools answer, whatever
    /// Scopes other claims carry.
    pub(crate) subject: SubjectId,
    /// How far past now a published or updated time may be, in seconds.
    #[schemars(range(min = 0, max = MAX_DATE_SKEW_SECS))]
    pub(crate) date_skew_secs: u64,
}

impl OwnerConfig {
    /// The Owner's Subject.
    pub fn subject(&self) -> &SubjectId {
        &self.subject
    }
    /// How far past now a draft's dates may be, in seconds.
    pub fn date_skew_secs(&self) -> u64 {
        self.date_skew_secs
    }
    /// Whether `subject` is the Owner: the one check every Owner Tool makes
    /// besides its Scope.
    pub fn is_owner(&self, subject: &SubjectId) -> bool {
        &self.subject == subject
    }
}

/// A name a reader's display name may not imitate: the Owner's display name
/// or the site's name (D-104, D-115, FU-203).
pub type ProtectedName = PlainText<MAX_PROTECTED_NAME_CHARS>;

/// How readers' words are checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ReadersConfig {
    /// The most characters a Response's text may have.
    #[schemars(range(min = 1, max = MAX_RESPONSE_CHARS))]
    pub(crate) response_max_chars: usize,
    /// The most characters a display name may have.
    #[schemars(range(min = 1, max = MAX_DISPLAY_NAME_CHARS))]
    pub(crate) display_name_max_chars: usize,
    /// The most characters a featured Response's text shows.
    #[schemars(range(min = 1, max = MAX_FEATURED_CHARS))]
    pub(crate) featured_max_chars: usize,
    /// The names a display name may not equal, hold or resemble; at least one.
    pub(crate) protected_names: Vec<ProtectedName>,
    /// The chat Subject: the one Subject Cadence's `PublicChat` acts as
    /// (until Counterpoint reserves one, FU-084).
    pub(crate) chat_subject: SubjectId,
    /// The comparison forms of the protected names and of "a reader".
    #[serde(skip)]
    #[schemars(skip)]
    pub(crate) protected: Vec<NameForms>,
}

impl ReadersConfig {
    /// The most characters a Response's text may have.
    pub fn response_max_chars(&self) -> usize {
        self.response_max_chars
    }
    /// The most characters a display name may have.
    pub fn display_name_max_chars(&self) -> usize {
        self.display_name_max_chars
    }
    /// The most characters a featured Response's text shows.
    pub fn featured_max_chars(&self) -> usize {
        self.featured_max_chars
    }
    /// The protected names.
    pub fn protected_names(&self) -> &[ProtectedName] {
        &self.protected_names
    }
    /// The chat Subject.
    pub fn chat_subject(&self) -> &SubjectId {
        &self.chat_subject
    }
}

/// Limits on how much one sender, one IP and everyone may send (D-113).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct LimitsConfig {
    /// Responses one sender may send to one Post in an hour.
    pub(crate) post_per_hour: u64,
    /// Responses one sender may send to one Post in a day.
    pub(crate) post_per_day: u64,
    /// Responses one sender may send in an hour, to any Post.
    pub(crate) total_per_hour: u64,
    /// Responses one sender may send in a day, to any Post.
    pub(crate) total_per_day: u64,
    /// Responses one hashed IP may send in an hour (chat senders).
    pub(crate) ip_per_hour: u64,
    /// Responses one hashed IP may send in a day (chat senders).
    pub(crate) ip_per_day: u64,
    /// Reactions and Votes one sender, or one hashed IP, may set in an hour.
    pub(crate) tally_per_hour: u64,
    /// Responses stored in a day across everyone; past it, "the inbox is
    /// full today".
    pub(crate) daily_stored_cap: u64,
}

/// The Disposition rule's levels and caps (D-114, D-131).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ModerationConfig {
    /// The safety codes whose unsafe verdict drops a Response.
    pub(crate) drop_set: DropSet,
    /// Spam at or over this drops a Response.
    pub(crate) spam_drop_at: u8,
    /// Collected needs spam under this; at most `spam_drop_at`.
    pub(crate) spam_collect_below: u8,
    /// Collected needs on-topic at or over this.
    pub(crate) on_topic_min: u8,
    /// Collected needs constructive at or over this.
    pub(crate) constructive_min: u8,
    /// More Dropped Responses than this in the drop-count window mutes the
    /// sender.
    pub(crate) mute_after_drops: u64,
    /// Moderation model calls a day; at it, Responses are Held without one.
    pub(crate) daily_call_cap: u64,
    /// Whether the sorter's harassment flag drops (true) or holds (false).
    pub(crate) sorter_harassment_drops: bool,
}

impl ModerationConfig {
    /// The drop set.
    pub fn drop_set(&self) -> &DropSet {
        &self.drop_set
    }
    /// Whether the sorter's harassment flag drops.
    pub fn sorter_harassment_drops(&self) -> bool {
        self.sorter_harassment_drops
    }
}

/// Flood mode: on above `flood_on` Responses an hour across everyone, off
/// below `flood_off`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FloodConfig {
    /// The on threshold.
    pub(crate) flood_on: u64,
    /// The off threshold; at most `flood_on`.
    pub(crate) flood_off: u64,
}

/// The Feed (D-116, D-132).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FeedConfig {
    /// Entries per page.
    pub(crate) page_size: usize,
    /// How long a Feed cursor is good for, in seconds.
    pub(crate) cursor_lifetime_secs: u64,
    /// How far in the future a cursor's issue time may be, in seconds.
    pub(crate) cursor_future_skew_secs: u64,
    /// Whether a revised Post re-enters the Feed when the publish command
    /// isn't told either way (D-132).
    pub(crate) push_edits_default: bool,
}

impl FeedConfig {
    /// Entries per page.
    pub fn page_size(&self) -> usize {
        self.page_size
    }
    /// The publish command's default for push to feed.
    pub fn push_edits_default(&self) -> bool {
        self.push_edits_default
    }
}

/// How long reader data is kept (D-118).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct RetentionConfig {
    /// Days a Held Response is kept from arrival.
    pub(crate) held_days: u32,
    /// Days a Collected Response is kept from arrival.
    pub(crate) collected_days: u32,
    /// Days a handled Response is kept from when it was handled.
    pub(crate) handled_days: u32,
    /// Hours a duplicate key is kept.
    pub(crate) duplicate_key_hours: u64,
    /// Days a drop count is kept (the mute window).
    pub(crate) drop_count_days: u32,
}

/// How Notes are checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct NotesConfig {
    /// The most characters a Note's text may have.
    #[schemars(range(min = 1, max = MAX_NOTE_CHARS))]
    note_max_chars: usize,
}

impl NotesConfig {
    /// The most characters a Note's text may have, at or under
    /// [`MAX_NOTE_CHARS`].
    pub fn note_max_chars(&self) -> usize {
        self.note_max_chars
    }
}

/// What every public answer carries (D-103, D-104, D-119): the content
/// licence, `about` and `source`. Only [`check_config`] makes one, so its
/// texts are plain text (no markup, no email address or phone number) and
/// its URLs are `https`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicFrame {
    /// The content licence.
    licence: Licence,
    /// The `about` sentence.
    about: FrameText,
    /// Where the code that serves this is.
    source: HttpsUrl,
}

impl PublicFrame {
    /// The content licence.
    pub fn licence(&self) -> &Licence {
        &self.licence
    }
    /// The `about` sentence.
    pub fn about(&self) -> &FrameText {
        &self.about
    }
    /// Where the code that serves this answer is.
    pub fn source(&self) -> &HttpsUrl {
        &self.source
    }
}

/// The content licence, as the Owner's config names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Licence {
    /// The licence's name.
    pub(crate) name: LicenceName,
    /// Where its text is.
    pub(crate) url: HttpsUrl,
    /// The notice a reader sees, for example what needs permission.
    pub(crate) notice: FrameText,
    /// The licence-request pointer: how to ask for other terms, through
    /// Antiphon; never an email address (D-103).
    pub(crate) requests: FrameText,
}

impl Licence {
    /// The licence's name.
    pub fn name(&self) -> &LicenceName {
        &self.name
    }
    /// Where its text is.
    pub fn url(&self) -> &HttpsUrl {
        &self.url
    }
    /// The notice.
    pub fn notice(&self) -> &FrameText {
        &self.notice
    }
    /// The licence-request pointer.
    pub fn requests(&self) -> &FrameText {
        &self.requests
    }
}

/// An `https` URL that also passes the markup, script-scheme and email and
/// phone checks.
fn url(p: &mut Problems, v: &J, path: &str) -> Option<HttpsUrl> {
    json::parsed(p, v, path, |s| {
        let url = HttpsUrl::check(s)?;
        no_markup(s)?;
        net(s)?;
        Ok(url)
    })
}

/// Checks Fugue's config bytes: `{"notes": {"note_max_chars": …}, "frame":
/// {"licence": {"name", "url", "notice", "requests"}, "about", "source"}}`,
/// every field required.
pub fn check_config(bytes: &[u8]) -> Result<FugueConfig, Vec<FugueError>> {
    let root = json::read(bytes, MAX_CONFIG_BYTES)?;
    let mut p = Problems::new();
    let config = config_fields(&mut p, &root);
    match config {
        Some(config) if p.is_empty() => Ok(config),
        _ => Err(p.into_vec()),
    }
}

fn config_fields(p: &mut Problems, root: &J) -> Option<FugueConfig> {
    let o = json::object(
        p,
        root,
        "$",
        &[
            "notes",
            "frame",
            "readers",
            "limits",
            "moderation",
            "flood",
            "feed",
            "retention",
            "owner",
        ],
        &[],
    )?;
    let notes = o.get("notes").and_then(|v| {
        let n = json::object(p, v, "$.notes", &["note_max_chars"], &[])?;
        let max = i64::try_from(MAX_NOTE_CHARS).unwrap_or(i64::MAX);
        let chars = json::int(
            p,
            n.get("note_max_chars")?,
            "$.notes.note_max_chars",
            1,
            max,
        )?;
        Some(NotesConfig {
            note_max_chars: usize::try_from(chars).ok()?,
        })
    });
    let frame = o.get("frame").and_then(|v| frame(p, v));
    let readers = o.get("readers").and_then(|v| readers(p, v));
    let limits = o.get("limits").and_then(|v| limits(p, v));
    let moderation = o.get("moderation").and_then(|v| moderation(p, v));
    let flood = o.get("flood").and_then(|v| flood(p, v));
    let feed = o.get("feed").and_then(|v| feed(p, v));
    let retention = o.get("retention").and_then(|v| retention(p, v));
    let owner = o.get("owner").and_then(|v| owner(p, v));
    Some(FugueConfig {
        notes: notes?,
        frame: frame?,
        readers: readers?,
        limits: limits?,
        moderation: moderation?,
        flood: flood?,
        feed: feed?,
        retention: retention?,
        owner: owner?,
    })
}

/// A required Subject id.
fn subject(p: &mut Problems, o: &Obj<'_>, at: &str, name: &str) -> Option<SubjectId> {
    let path = field(at, name);
    let s = json::string(p, o.get(name)?, &path)?;
    match SubjectId::try_from(s) {
        Ok(id) => Some(id),
        Err(_) => {
            p.push(FugueError::new(path, Rule::InvalidId));
            None
        }
    }
}

fn owner(p: &mut Problems, v: &J) -> Option<OwnerConfig> {
    let at = "$.owner";
    let o = json::object(p, v, at, &["subject", "date_skew_secs"], &[])?;
    let subject = subject(p, &o, at, "subject");
    let skew = count(p, &o, at, "date_skew_secs", 0, MAX_DATE_SKEW_SECS);
    Some(OwnerConfig {
        subject: subject?,
        date_skew_secs: skew?,
    })
}

/// A required whole number in `min..=max`.
fn count(p: &mut Problems, o: &Obj<'_>, at: &str, name: &str, min: i64, max: i64) -> Option<u64> {
    let v = json::int(p, o.get(name)?, &field(at, name), min, max)?;
    u64::try_from(v).ok()
}

/// A required boolean.
fn boolean(p: &mut Problems, o: &Obj<'_>, at: &str, name: &str) -> Option<bool> {
    let v = o.get(name)?;
    match v {
        J::Bool(b) => Some(*b),
        _ => {
            p.push(json::wrong_type(v, &field(at, name)));
            None
        }
    }
}

fn usize_of(n: u64) -> Option<usize> {
    usize::try_from(n).ok()
}

fn ceiling(n: usize) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

fn readers(p: &mut Problems, v: &J) -> Option<ReadersConfig> {
    let at = "$.readers";
    let o = json::object(
        p,
        v,
        at,
        &[
            "response_max_chars",
            "display_name_max_chars",
            "featured_max_chars",
            "protected_names",
            "chat_subject",
        ],
        &[],
    )?;
    let response = count(
        p,
        &o,
        at,
        "response_max_chars",
        1,
        ceiling(MAX_RESPONSE_CHARS),
    );
    let name = count(
        p,
        &o,
        at,
        "display_name_max_chars",
        1,
        ceiling(MAX_DISPLAY_NAME_CHARS),
    );
    let featured = count(
        p,
        &o,
        at,
        "featured_max_chars",
        1,
        ceiling(MAX_FEATURED_CHARS),
    );
    let chat_subject = subject(p, &o, at, "chat_subject");
    let names = o.get("protected_names").and_then(|v| {
        let path = field(at, "protected_names");
        let items = json::array(p, v, &path, MAX_PROTECTED_NAMES)?;
        if items.is_empty() {
            p.push(FugueError::new(path.clone(), Rule::NoProtectedNames));
            return None;
        }
        let before = p.seen();
        let mut names = Vec::with_capacity(items.len());
        for (i, item) in items.iter().enumerate() {
            let item_path = index(&path, i);
            let Some(name) = plain::<MAX_PROTECTED_NAME_CHARS>(p, item, &item_path) else {
                continue;
            };
            if name_skeleton(name.as_str()).chars().count() < MIN_PROTECTED_SKELETON {
                p.push(FugueError::with_sample(
                    item_path,
                    Rule::ProtectedNameTooShort,
                    name.as_str(),
                ));
                continue;
            }
            names.push(name);
        }
        (p.seen() == before).then_some(names)
    });
    let protected_names = names?;
    let mut protected: Vec<NameForms> = protected_names
        .iter()
        .map(|n| NameForms::of(n.as_str()))
        .collect();
    protected.push(NameForms::of(crate::featured::A_READER));
    Some(ReadersConfig {
        response_max_chars: usize_of(response?)?,
        display_name_max_chars: usize_of(name?)?,
        featured_max_chars: usize_of(featured?)?,
        protected_names,
        chat_subject: chat_subject?,
        protected,
    })
}

fn limits(p: &mut Problems, v: &J) -> Option<LimitsConfig> {
    let at = "$.limits";
    let names = [
        "post_per_hour",
        "post_per_day",
        "total_per_hour",
        "total_per_day",
        "ip_per_hour",
        "ip_per_day",
        "tally_per_hour",
        "daily_stored_cap",
    ];
    let o = json::object(p, v, at, &names, &[])?;
    let mut values = [0u64; 8];
    let mut ok = true;
    for (slot, name) in values.iter_mut().zip(names) {
        match count(p, &o, at, name, 1, MAX_CONFIG_COUNT) {
            Some(n) => *slot = n,
            None => ok = false,
        }
    }
    if !ok {
        return None;
    }
    let [
        post_per_hour,
        post_per_day,
        total_per_hour,
        total_per_day,
        ip_per_hour,
        ip_per_day,
        tally_per_hour,
        daily_stored_cap,
    ] = values;
    Some(LimitsConfig {
        post_per_hour,
        post_per_day,
        total_per_hour,
        total_per_day,
        ip_per_hour,
        ip_per_day,
        tally_per_hour,
        daily_stored_cap,
    })
}

fn score(p: &mut Problems, o: &Obj<'_>, at: &str, name: &str, min: i64) -> Option<u8> {
    count(p, o, at, name, min, 100).and_then(|n| u8::try_from(n).ok())
}

fn moderation(p: &mut Problems, v: &J) -> Option<ModerationConfig> {
    let at = "$.moderation";
    let o = json::object(
        p,
        v,
        at,
        &[
            "drop_set",
            "spam_drop_at",
            "spam_collect_below",
            "on_topic_min",
            "constructive_min",
            "mute_after_drops",
            "daily_call_cap",
            "sorter_harassment_drops",
        ],
        &[],
    )?;
    let drop_set = o.get("drop_set").and_then(|v| drop_set(p, v));
    let spam_drop_at = score(p, &o, at, "spam_drop_at", 1);
    let spam_collect_below = score(p, &o, at, "spam_collect_below", 0);
    if let (Some(drop), Some(collect)) = (spam_drop_at, spam_collect_below)
        && collect > drop
    {
        p.push(FugueError::new(
            field(at, "spam_collect_below"),
            Rule::CollectAboveDrop,
        ));
    }
    let on_topic_min = score(p, &o, at, "on_topic_min", 0);
    let constructive_min = score(p, &o, at, "constructive_min", 0);
    let mute_after_drops = count(p, &o, at, "mute_after_drops", 0, MAX_CONFIG_COUNT);
    let daily_call_cap = count(p, &o, at, "daily_call_cap", 1, MAX_CONFIG_COUNT);
    let harassment = boolean(p, &o, at, "sorter_harassment_drops");
    Some(ModerationConfig {
        drop_set: drop_set?,
        spam_drop_at: spam_drop_at?,
        spam_collect_below: spam_collect_below?,
        on_topic_min: on_topic_min?,
        constructive_min: constructive_min?,
        mute_after_drops: mute_after_drops?,
        daily_call_cap: daily_call_cap?,
        sorter_harassment_drops: harassment?,
    })
}

fn drop_set(p: &mut Problems, v: &J) -> Option<DropSet> {
    let path = "$.moderation.drop_set";
    let items = json::array(p, v, path, 14)?;
    let before = p.seen();
    let mut codes = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        let at = index(path, i);
        let Some(s) = json::string(p, item, &at) else {
            continue;
        };
        match SafetyCode::parse(s) {
            Some(code) if codes.contains(&code) => {
                p.push(FugueError::with_sample(at, Rule::DuplicateId, s));
            }
            Some(code) => codes.push(code),
            None => p.push(FugueError::with_sample(at, Rule::WrongType, s)),
        }
    }
    if p.seen() != before {
        return None;
    }
    match DropSet::new(codes) {
        Ok(set) => Some(set),
        Err(rule) => {
            p.push(FugueError::new(path, rule));
            None
        }
    }
}

fn flood(p: &mut Problems, v: &J) -> Option<FloodConfig> {
    let at = "$.flood";
    let o = json::object(p, v, at, &["flood_on", "flood_off"], &[])?;
    let flood_on = count(p, &o, at, "flood_on", 1, MAX_CONFIG_COUNT);
    let flood_off = count(p, &o, at, "flood_off", 0, MAX_CONFIG_COUNT);
    if let (Some(on), Some(off)) = (flood_on, flood_off)
        && off > on
    {
        p.push(FugueError::new(
            field(at, "flood_off"),
            Rule::FloodThresholdsCrossed,
        ));
        return None;
    }
    Some(FloodConfig {
        flood_on: flood_on?,
        flood_off: flood_off?,
    })
}

fn feed(p: &mut Problems, v: &J) -> Option<FeedConfig> {
    let at = "$.feed";
    let o = json::object(
        p,
        v,
        at,
        &[
            "page_size",
            "cursor_lifetime_secs",
            "cursor_future_skew_secs",
            "push_edits_default",
        ],
        &[],
    )?;
    let page_size = count(p, &o, at, "page_size", 1, MAX_PAGE_SIZE);
    let lifetime = count(
        p,
        &o,
        at,
        "cursor_lifetime_secs",
        1,
        MAX_CURSOR_LIFETIME_SECS,
    );
    let skew = count(
        p,
        &o,
        at,
        "cursor_future_skew_secs",
        0,
        MAX_CURSOR_FUTURE_SKEW_SECS,
    );
    let push = boolean(p, &o, at, "push_edits_default");
    Some(FeedConfig {
        page_size: usize_of(page_size?)?,
        cursor_lifetime_secs: lifetime?,
        cursor_future_skew_secs: skew?,
        push_edits_default: push?,
    })
}

fn retention(p: &mut Problems, v: &J) -> Option<RetentionConfig> {
    let at = "$.retention";
    let o = json::object(
        p,
        v,
        at,
        &[
            "held_days",
            "collected_days",
            "handled_days",
            "duplicate_key_hours",
            "drop_count_days",
        ],
        &[],
    )?;
    let days = |p: &mut Problems, name: &str| {
        count(p, &o, at, name, 1, MAX_RETENTION_DAYS).and_then(|n| u32::try_from(n).ok())
    };
    let held_days = days(p, "held_days");
    let collected_days = days(p, "collected_days");
    let handled_days = days(p, "handled_days");
    let duplicate_key_hours = count(p, &o, at, "duplicate_key_hours", 1, MAX_DUPLICATE_KEY_HOURS);
    let drop_count_days = days(p, "drop_count_days");
    Some(RetentionConfig {
        held_days: held_days?,
        collected_days: collected_days?,
        handled_days: handled_days?,
        duplicate_key_hours: duplicate_key_hours?,
        drop_count_days: drop_count_days?,
    })
}

fn frame(p: &mut Problems, v: &J) -> Option<PublicFrame> {
    let o = json::object(p, v, "$.frame", &["licence", "about", "source"], &[])?;
    let licence = o.get("licence").and_then(|v| {
        let at = "$.frame.licence";
        let l = json::object(p, v, at, &["name", "url", "notice", "requests"], &[])?;
        let name = l
            .get("name")
            .and_then(|v| plain(p, v, "$.frame.licence.name"));
        let url = l.get("url").and_then(|v| url(p, v, "$.frame.licence.url"));
        let notice = l
            .get("notice")
            .and_then(|v| plain(p, v, "$.frame.licence.notice"));
        let requests = l
            .get("requests")
            .and_then(|v| plain(p, v, "$.frame.licence.requests"));
        Some(Licence {
            name: name?,
            url: url?,
            notice: notice?,
            requests: requests?,
        })
    });
    let about = o.get("about").and_then(|v| plain(p, v, "$.frame.about"));
    let source = o.get("source").and_then(|v| url(p, v, "$.frame.source"));
    Some(PublicFrame {
        licence: licence?,
        about: about?,
        source: source?,
    })
}
