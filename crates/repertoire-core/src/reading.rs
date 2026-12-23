//! What the Worker needs to read and search the Library (REP-0003): the
//! caller's Viewer, worked out only here from verified claims and the
//! Worker's own Owner value; the words a search uses; what each stored
//! Record puts in the full-text tables; which table and Audiences a search
//! may look at; and the reading answer with the content licence.
//!
//! The full-text tables are never trusted to decide visibility: a hit's
//! Record is still read and shown through [`crate::lookup`]. The search
//! scope only keeps hidden Lessons out of the page before it is cut, so a
//! page is never short (no count oracle) and, for the chat and a Visitor
//! with no Groups, never ordered by hidden rows (the public table).

use std::collections::BTreeSet;
use std::fmt::Write as _;

use counterpoint::{OwnerSubject, Subject, is_owner};
use schemars::JsonSchema;
use serde::Serialize;

use crate::audience::{Audience, Viewer};
use crate::config::Licence;
use crate::error::{RepertoireError, Rule};
use crate::ids::{GroupId, LessonId};
use crate::lesson::ApprovedText;
use crate::lesson::{Date, Record};
use crate::limits::{
    LIKELY_DUPLICATE_PERCENT, MAX_CLOSE_WORDS, MAX_DUPLICATE_WORDS, MAX_SEARCH_CHARS,
};

/// Who is asking: the public chat, the configured Owner, or else a
/// Visitor with `groups`. `subject` comes from verified claims and `owner`
/// only from the Worker's own `OWNER_SUBJECT_ID`, never from a caller; the
/// chat Subject is never the Owner (Counterpoint's [`is_owner`]). Until
/// REP-0011 the Worker passes no Groups.
pub fn viewer_for(subject: &Subject, owner: &OwnerSubject, groups: BTreeSet<GroupId>) -> Viewer {
    if subject.is_chat() {
        Viewer::Chat
    } else if is_owner(subject, Some(owner)) {
        Viewer::Owner
    } else {
        Viewer::Visitor { groups }
    }
}

/// An FTS5 MATCH string. Only [`search_words`] and [`duplicate_words`] make
/// one, with every word a quoted FTS5 string, so no FTS5 or SQL syntax in
/// the words is ever read as such.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct SearchMatch(String);

impl SearchMatch {
    /// The MATCH string, to bind as one parameter.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// What one search looks for: Lessons with every word and, only when there
/// are none, the closest ones (FU-894). Both run against the same table with
/// the same Audiences and Themes ([`search_scope`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct LessonSearch {
    /// Finds Lessons that hold every word as written.
    #[serde(rename = "match")]
    pub every: SearchMatch,
    /// Finds the closest Lessons; `null` when no word tells Lessons apart.
    pub close: Option<SearchMatch>,
}

/// The words a caller searches with, as a [`LessonSearch`]. Refused: only
/// whitespace (`empty`), more than [`MAX_SEARCH_CHARS`] characters
/// (`too_long`), or a control or other refused character other than a space
/// (`refused_character`). The error is at `$` and holds nothing from the
/// words, which are never logged.
pub fn search_words(text: &str) -> Result<LessonSearch, RepertoireError> {
    if text.trim().is_empty() {
        return Err(RepertoireError::new("$", Rule::Empty));
    }
    if text.chars().count() > MAX_SEARCH_CHARS {
        return Err(RepertoireError::new("$", Rule::TooLong));
    }
    let refused = |c: char| c.is_control() || counterpoint::refused::is_refused(c);
    if text.chars().any(|c| c != ' ' && refused(c)) {
        return Err(RepertoireError::new("$", Rule::RefusedCharacter));
    }
    let quoted: Vec<String> = text
        .split_whitespace()
        .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
        .collect();
    Ok(LessonSearch {
        every: SearchMatch(quoted.join(" ")),
        close: close_words(text),
    })
}

/// Words a question is asked with, left out of a close match beside
/// [`COMMON_WORDS`]: every Lesson was learned, so "learned" tells nothing.
const QUESTION_WORDS: &[&str] = &[
    "about",
    "there",
    "their",
    "where",
    "which",
    "while",
    "does",
    "did",
    "doing",
    "done",
    "should",
    "would",
    "could",
    "will",
    "must",
    "may",
    "might",
    "been",
    "being",
    "because",
    "just",
    "also",
    "more",
    "most",
    "much",
    "many",
    "very",
    "some",
    "such",
    "lesson",
    "lessons",
    "learn",
    "learned",
    "learnt",
    "learning",
    "know",
    "known",
    "tell",
    "anything",
    "something",
];

/// One telling word of a search, as a close match looks for it.
struct CloseWord {
    stem: String,
    /// What is searched: the stem, or the whole word when that is too short.
    text: String,
    /// Whether `text` also finds the words it begins.
    widened: bool,
}

impl CloseWord {
    fn new(word: &str) -> Self {
        let stem = stem(word);
        let widened = stem.chars().count() >= 4;
        let text = if widened { &stem } else { word }.to_owned();
        Self {
            stem,
            text,
            widened,
        }
    }

    /// Whether `other` is a form of this word, or is found by it anyway, so
    /// that one word in a Lesson could be taken for both. A word that isn't
    /// widened finds only itself: "per" says nothing about "permission".
    fn covers(&self, other: &Self) -> bool {
        self.stem == other.stem || (self.widened && other.text.starts_with(&self.text))
    }

    fn term(&self) -> String {
        format!("\"{}\"{}", self.text, if self.widened { "*" } else { "" })
    }
}

/// The MATCH string for Lessons close to `text`: those with at least two of
/// its first [`MAX_CLOSE_WORDS`] telling words, or its only one. Two, because
/// a question about something else often shares one word with some Lesson. A
/// telling word has three or more letters or digits and is in neither word
/// list. When one covers another ("work" and "worker") they count once, as the
/// shorter, so no one word in a Lesson is ever two. A word whose
/// stem has four or more letters also finds its other forms, by prefix; a
/// shorter stem would find too many other words. `None` when no telling word
/// is left.
fn close_words(text: &str) -> Option<SearchMatch> {
    let mut words: Vec<(usize, CloseWord)> = text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3)
        .filter(|w| !COMMON_WORDS.contains(w) && !QUESTION_WORDS.contains(w))
        .map(CloseWord::new)
        .enumerate()
        .collect();
    // Shortest first, and of "saving" and "savings" (both searched as
    // "saving") the widened one first, so whatever covers a word comes
    // before it.
    words.sort_by_key(|(place, w)| (w.text.len(), !w.widened, *place));
    let mut kept: Vec<(usize, CloseWord)> = Vec::new();
    for (place, word) in words {
        if !kept.iter().any(|(_, k)| k.covers(&word)) {
            kept.push((place, word));
        }
    }
    kept.sort_by_key(|(place, _)| *place);
    let terms: Vec<String> = kept
        .iter()
        .take(MAX_CLOSE_WORDS)
        .map(|(_, w)| w.term())
        .collect();
    if let [only] = terms.as_slice() {
        return Some(SearchMatch(only.clone()));
    }
    let pairs: Vec<String> = terms
        .iter()
        .enumerate()
        .flat_map(|(i, a)| {
            terms
                .iter()
                .skip(i + 1)
                .map(move |b| format!("({a} AND {b})"))
        })
        .collect();
    (!pairs.is_empty()).then(|| SearchMatch(pairs.join(" OR ")))
}

/// Short words too common to tell two Lessons apart.
const COMMON_WORDS: &[&str] = &[
    "the", "and", "for", "with", "when", "that", "this", "from", "into", "not", "are", "was",
    "were", "but", "its", "our", "you", "your", "all", "any", "can", "has", "have", "had",
    "before", "after", "then", "than", "them", "they", "what", "why", "how", "who", "each",
    "every", "only", "one", "out", "too", "use",
];

/// The words of `text` that can tell two Lessons apart: runs of letters and
/// digits, lower-cased, three or more long and not in [`COMMON_WORDS`].
/// Lower-casing `İ` leaves a combining dot, which is dropped as full-text
/// search drops it, so the word stays whole and is found (FU-938).
fn uncommon_words(text: &str) -> impl Iterator<Item = String> {
    text.split(|c: char| !c.is_alphanumeric())
        .map(|w| {
            let mut w = w.to_lowercase();
            w.retain(char::is_alphanumeric);
            w
        })
        .filter(|w| w.chars().count() >= 3 && !COMMON_WORDS.contains(&w.as_str()))
}

/// The FTS5 MATCH string that finds the published Lessons closest to a
/// Proposal, for [`split_closest`] to judge (REP-0005): up to [`MAX_DUPLICATE_WORDS`] distinct words of three or
/// more letters or digits from its title, lower-cased and without the
/// commonest words, and each of its Themes, every one a quoted FTS5 string
/// joined by `OR`. Built only from the title's letters and digits and the
/// Themes' slugs, so nothing in it is read as FTS5 syntax. The Worker runs
/// it against the whole full-text table (the Owner sees every Audience),
/// ordered by rank then id; tombstones are in no full-text table.
pub fn duplicate_words(text: &ApprovedText) -> SearchMatch {
    let mut words: Vec<String> = Vec::new();
    for w in uncommon_words(text.title.as_str()) {
        if words.len() < MAX_DUPLICATE_WORDS && !words.contains(&w) {
            words.push(w);
        }
    }
    words.extend(text.themes.iter().map(|t| t.as_str().to_owned()));
    let quoted: Vec<String> = words
        .iter()
        .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
        .collect();
    SearchMatch(quoted.join(" OR "))
}

/// The endings [`stem`] drops: the first that fits goes.
const ENDINGS: &[&str] = &["ing", "ies", "es", "ed", "s", "ly"];

/// A word without its commonest English ending, so "deploys" and "deployed"
/// meet at "deploy". Rough on purpose: it only has to bring forms of one
/// word together, and is never shown.
fn stem(word: &str) -> String {
    let keeps = |w: &&str| w.chars().count() >= 3;
    let base = ENDINGS
        .iter()
        .find_map(|e| word.strip_suffix(e).filter(keeps))
        .unwrap_or(word);
    let bare = base.strip_suffix('e').filter(keeps).unwrap_or(base);
    bare.to_owned()
}

/// The words that tell what a Lesson says: its title, What we learned and
/// Applies when, without short and common words, by [`stem`]. What happened
/// is left out: two Lessons can say the same thing about different events.
fn telling_words(text: &ApprovedText) -> BTreeSet<String> {
    [
        text.title.as_str(),
        text.what_we_learned.as_str(),
        text.applies_when.as_str(),
    ]
    .iter()
    .flat_map(|part| uncommon_words(part))
    .map(|w| stem(&w))
    .collect()
}

/// Whether two texts share at least [`LIKELY_DUPLICATE_PERCENT`] of the
/// shorter one's telling words.
fn likely_duplicate(a: &ApprovedText, b: &ApprovedText) -> bool {
    let (a, b) = (telling_words(a), telling_words(b));
    let shorter = a.len().min(b.len());
    shorter > 0 && a.intersection(&b).count() * 100 >= shorter * LIKELY_DUPLICATE_PERCENT
}

/// The published Lessons closest to a Proposal, told apart: those it likely
/// repeats and the rest (FU-865). No Lesson is in both.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Closest {
    /// Shares enough telling words to be a likely duplicate.
    pub likely_duplicates: Vec<LessonId>,
    /// Close by search only: worth a look, not a warning.
    pub closest_lessons: Vec<LessonId>,
}

/// Splits the Lessons a [`duplicate_words`] search found, each list in the
/// order given. A search match alone can be one shared word, so it is never
/// called a duplicate; the words of both texts decide. A tombstone has no
/// text and is in neither list.
pub fn split_closest(text: &ApprovedText, found: &[&Record]) -> Closest {
    let mut out = Closest::default();
    for record in found {
        if let Record::Published(lesson) = record {
            if likely_duplicate(text, lesson.text()) {
                out.likely_duplicates.push(record.id());
            } else {
                out.closest_lessons.push(record.id());
            }
        }
    }
    out
}

/// A stored Record's state, as the `lessons.state` column holds it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RecordState {
    /// Published.
    Published,
    /// Withdrawn: a tombstone with no text.
    Withdrawn,
}

/// What one stored Record puts in the Library's tables. The Worker stores
/// exactly this and compares no Audience strings itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct IndexRow {
    /// The Lesson id.
    pub id: LessonId,
    /// Its Audience word (`lessons.audience`, and `links.from_audience`
    /// for its Supersede links).
    pub audience: Audience,
    /// Published or withdrawn.
    pub state: RecordState,
    /// The plain text for the full-text tables: title, Applies when, what
    /// happened, what was learned and Themes, never Evidence. `None` for a
    /// tombstone, which is in neither table.
    pub search_text: Option<String>,
    /// The earlier Lessons it supersedes (`links.to_id`), in stored order.
    pub supersedes: Vec<LessonId>,
    /// Its Theme words (`lesson_themes`); none for a tombstone.
    pub themes: Vec<String>,
    /// Whether its text also goes in the public full-text table: a
    /// published Lesson whose Audience is `public`.
    pub public: bool,
}

/// What `record` puts in the Library's tables.
pub fn index_row(record: &Record) -> IndexRow {
    let supersedes = record.supersedes().iter().map(|s| s.id).collect();
    let (state, search_text, themes) = match record {
        Record::Published(l) => {
            let t = l.text();
            let themes: Vec<String> = t.themes.iter().map(|x| x.as_str().to_owned()).collect();
            let mut text = String::new();
            for part in [
                t.title.as_str(),
                t.applies_when.as_str(),
                t.what_happened.as_str(),
                t.what_we_learned.as_str(),
            ] {
                text.push_str(part);
                text.push('\n');
            }
            text.push_str(&themes.join(" "));
            (RecordState::Published, Some(text), themes)
        }
        Record::Withdrawn(_) => (RecordState::Withdrawn, None, Vec::new()),
    };
    let public = state == RecordState::Published && *record.audience() == Audience::Public;
    IndexRow {
        id: record.id(),
        audience: *record.audience(),
        state,
        search_text,
        supersedes,
        themes,
        public,
    }
}

/// Which full-text table a search reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SearchTable {
    /// `lesson_search_public`: public Lessons only, so its ranking
    /// statistics hold nothing hidden.
    Public,
    /// `lesson_search`: every published Lesson.
    All,
}

/// Which Audiences a search may return before its page is cut.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SearchAudiences {
    /// Every Audience (the Owner): the word `"all"`.
    All,
    /// Only these Audience words.
    Only(Vec<Audience>),
}

impl JsonSchema for SearchAudiences {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "SearchAudiences".into()
    }
    fn json_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
        let list = generator.subschema_for::<Vec<Audience>>();
        schemars::json_schema!({
            "description": "`\"all\"` for every Audience (the Owner), or only these Audience words.",
            "anyOf": [
                { "type": "string", "const": "all" },
                list
            ]
        })
    }
}

impl Serialize for SearchAudiences {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::All => s.serialize_str("all"),
            Self::Only(list) => list.serialize(s),
        }
    }
}

/// Where a search looks: a table and the Audiences it may return.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SearchScope {
    /// The full-text table.
    pub table: SearchTable,
    /// The Audiences.
    pub audiences: SearchAudiences,
}

/// Where `viewer`'s search looks. The chat and a Visitor with no Groups
/// read the public table for `public` only; a Visitor with Groups reads
/// the whole table for `public` and each of its `group:`/`person:`
/// Audiences (ranking among those is REP-0011's); the Owner reads the
/// whole table for every Audience.
pub fn search_scope(viewer: &Viewer) -> SearchScope {
    match viewer {
        Viewer::Owner => SearchScope {
            table: SearchTable::All,
            audiences: SearchAudiences::All,
        },
        Viewer::Visitor { groups } if !groups.is_empty() => {
            let mut list = vec![Audience::Public];
            for g in groups {
                list.push(Audience::Group(*g));
                list.push(Audience::Person(*g));
            }
            SearchScope {
                table: SearchTable::All,
                audiences: SearchAudiences::Only(list),
            }
        }
        Viewer::Chat | Viewer::Visitor { .. } => SearchScope {
            table: SearchTable::Public,
            audiences: SearchAudiences::Only(vec![Audience::Public]),
        },
    }
}

/// The licence line every reading answer carries after the Library
/// framing line.
pub fn licence_line(licence: &Licence) -> String {
    let mut out = String::new();
    let _ = write!(out, "Content licence: {}", licence.as_str());
    out
}

/// [`crate::render_lessons`] with the licence line after the framing
/// line: what `read` and `search` answer. With no Lesson the viewer may
/// see, exactly the framing line and the licence line.
pub fn render_library(
    licence: &Licence,
    viewer: &Viewer,
    ids: &[LessonId],
    records: &[&Record],
    today: Date,
) -> String {
    let body = crate::render_lessons(viewer, ids, records, today);
    let rest = body
        .strip_prefix(crate::LIBRARY_FRAMING)
        .unwrap_or_default();
    format!(
        "{}\n{}{rest}",
        crate::LIBRARY_FRAMING,
        licence_line(licence)
    )
}
