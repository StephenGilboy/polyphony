//! The Panel vocabulary (D-382): the closed list of Panel kinds, read from
//! `data/panels.json` and checked when it loads. A kind is only ever built
//! from a vocabulary that passed every rule, so an unknown or malformed kind
//! can't be held, and a test loads the shipped file so a bad entry fails the
//! build's tests.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::Value;

use super::args::{ArgSpec, PanelArgs, PanelBlockRefusal};
use super::page::{MAX_PAGE_BLOCKS, PageBlock, PageBlocks};
use super::unique::unique_map;
use crate::calls::is_reserved;
use crate::error::{CounterpointError, MAX_ECHO_CHARS};
use crate::ids::{MotifId, ToolName, is_name};
use crate::policy::{Effect, Reach, scope_policy};
use crate::scope::Scope;

/// The Motif id of Overture's own kinds, which call nothing.
const SITE: &str = "site";

/// The shipped vocabulary's text, built into the crate.
const SHIPPED_JSON: &str = include_str!("../../data/panels.json");

/// The vocabulary file: one entry per kind.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    kinds: Vec<Entry>,
}

/// One kind as the file writes it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    kind: String,
    motif: String,
    tool: Option<String>,
    scope: Option<String>,
    #[serde(deserialize_with = "unique_map")]
    args: BTreeMap<String, ArgSpec>,
    answer: Option<AnswerEntry>,
    max_items: Option<u32>,
    show: Option<u32>,
    max_bytes: Option<u64>,
    /// Whether the kind is a page source (D-393): it reads a whole Page,
    /// so it is never a Panel Block in one.
    #[serde(default)]
    source: bool,
}

/// An answer's shape as the file writes it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AnswerEntry {
    members: Vec<String>,
    required: Vec<String>,
    items: Option<Vec<String>>,
    not_found: Option<NotFoundEntry>,
}

/// A not-found shape as the file writes it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NotFoundEntry {
    at: Vec<String>,
    members: Vec<String>,
    found: Vec<String>,
}

/// How a kind's Motif answers "nothing here" with an ok result instead of
/// the `not_found` code (Fugue's `fugue.read`): the object at the path `at`
/// has exactly the members `members`; a real answer's object there has
/// every one of `found`, and the two sets share no member, so the two can't
/// be confused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NotFoundSpec {
    pub(crate) at: Vec<String>,
    pub(crate) members: BTreeSet<String>,
    pub(crate) found: BTreeSet<String>,
}

/// The shape a kind's answer must have: its allowed top-level members, the
/// required ones, and the path to the array of items it counts (none for a
/// single object).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AnswerSpec {
    pub(crate) members: BTreeSet<String>,
    pub(crate) required: BTreeSet<String>,
    pub(crate) items: Option<Vec<String>>,
    pub(crate) not_found: Option<NotFoundSpec>,
}

/// What a Motif kind reads and how much of its answer it takes.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ReadSpec {
    tool: ToolName,
    scope: Scope,
    answer: AnswerSpec,
    max_items: u32,
    show: u32,
    max_bytes: u64,
}

/// One kind of Panel: its name (`<motif>.<name>`), its Motif, and for a
/// Motif kind the one read Tool it calls with that Tool's argument bounds,
/// its answer's shape, item cap and byte cap, and how many items it shows.
/// Only a [`PanelVocabulary`] makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PanelKind {
    name: String,
    motif: MotifId,
    args: BTreeMap<String, ArgSpec>,
    read: Option<ReadSpec>,
    source: bool,
}

impl PanelKind {
    /// The kind's name, `<motif>.<name>`.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Its Motif: `site` for Overture's own kinds.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// Whether the kind is a page source (D-393): it reads a whole Page,
    /// so no Page may hold it as a Panel Block, and no plan keeps it.
    pub fn is_page_source(&self) -> bool {
        self.source
    }

    /// Whether the kind calls nothing (a `site.*` kind).
    pub fn reads_nothing(&self) -> bool {
        self.read.is_none()
    }

    /// The one read Tool it calls; none for a `site.*` kind.
    pub fn tool(&self) -> Option<&ToolName> {
        self.read.as_ref().map(|r| &r.tool)
    }

    /// The Scope that Tool requires: always a Public read Scope of the
    /// kind's Motif; none for a `site.*` kind.
    pub fn scope(&self) -> Option<&Scope> {
        self.read.as_ref().map(|r| &r.scope)
    }

    /// The most items the Tool may legitimately send.
    pub fn max_items(&self) -> Option<u32> {
        self.read.as_ref().map(|r| r.max_items)
    }

    /// How many items the Panel keeps (the first ones), from 1 to
    /// [`max_items`](Self::max_items).
    pub fn show(&self) -> Option<u32> {
        self.read.as_ref().map(|r| r.show)
    }

    /// The most bytes the Tool's answer may hold.
    pub fn max_bytes(&self) -> Option<u64> {
        self.read.as_ref().map(|r| r.max_bytes)
    }

    /// The top-level members its answer may have, in order.
    pub fn answer_members(&self) -> impl Iterator<Item = &str> {
        self.read
            .iter()
            .flat_map(|r| r.answer.members.iter().map(String::as_str))
    }

    /// The members its answer must have, in order.
    pub fn required_members(&self) -> impl Iterator<Item = &str> {
        self.read
            .iter()
            .flat_map(|r| r.answer.required.iter().map(String::as_str))
    }

    /// The path of member names to the array of items its answer counts;
    /// none for a single-object answer or a `site.*` kind.
    pub fn items_path(&self) -> Option<&[String]> {
        self.read.as_ref().and_then(|r| r.answer.items.as_deref())
    }

    /// The path to the object its Motif's not-found answer is told apart
    /// by; none for a kind whose Motif says not found with the `not_found`
    /// code only.
    pub fn not_found_at(&self) -> Option<&[String]> {
        self.not_found_spec().map(|n| n.at.as_slice())
    }

    /// The exact members of that object in a not-found answer, in order.
    pub fn not_found_members(&self) -> impl Iterator<Item = &str> {
        self.not_found_spec()
            .into_iter()
            .flat_map(|n| n.members.iter().map(String::as_str))
    }

    /// The members that object always has in a real answer, in order.
    pub fn found_members(&self) -> impl Iterator<Item = &str> {
        self.not_found_spec()
            .into_iter()
            .flat_map(|n| n.found.iter().map(String::as_str))
    }

    fn not_found_spec(&self) -> Option<&NotFoundSpec> {
        self.read.as_ref().and_then(|r| r.answer.not_found.as_ref())
    }

    /// What it reads and how its answer is checked; none for a `site.*`
    /// kind.
    pub(crate) fn read_spec(&self) -> Option<(&AnswerSpec, u32, u32, u64)> {
        self.read
            .as_ref()
            .map(|r| (&r.answer, r.max_items, r.show, r.max_bytes))
    }

    /// The names of the arguments it takes, in order.
    pub fn arg_names(&self) -> impl Iterator<Item = &str> {
        self.args.keys().map(String::as_str)
    }

    /// `args` checked against this kind's arguments: exactly its listed
    /// members, every required one present, each within its bounds.
    pub fn check_args(&self, args: &Value) -> Result<PanelArgs, PanelBlockRefusal> {
        PanelArgs::check(&self.args, args)
    }
}

/// The closed list of Panel kinds, each checked when the list loads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PanelVocabulary {
    kinds: BTreeMap<String, PanelKind>,
}

static SHIPPED: OnceLock<Result<PanelVocabulary, CounterpointError>> = OnceLock::new();

impl PanelVocabulary {
    /// The vocabulary built into the crate (`data/panels.json`).
    pub fn shipped() -> Result<&'static PanelVocabulary, CounterpointError> {
        SHIPPED
            .get_or_init(|| Self::from_json(SHIPPED_JSON))
            .as_ref()
            .map_err(Clone::clone)
    }

    /// A vocabulary from its JSON text, every rule checked. Refused with
    /// `InvalidPanelVocabulary`, naming the kind where there is one.
    pub fn from_json(text: &str) -> Result<Self, CounterpointError> {
        let file: File =
            serde_json::from_str(text).map_err(|_| refuse(None, "malformed vocabulary"))?;
        let mut kinds = BTreeMap::new();
        for entry in file.kinds {
            let kind = build(entry)?;
            if kinds.contains_key(&kind.name) {
                return Err(refuse(Some(&kind.name), "duplicate kind"));
            }
            kinds.insert(kind.name.clone(), kind);
        }
        Ok(Self { kinds })
    }

    /// The kind named exactly `name`, byte for byte.
    pub fn kind(&self, name: &str) -> Option<&PanelKind> {
        self.kinds.get(name)
    }

    /// Every kind, in name order.
    pub fn kinds(&self) -> impl Iterator<Item = &PanelKind> {
        self.kinds.values()
    }

    /// The largest byte cap of any kind's answer: no answer over it can be
    /// accepted, so a Worker can refuse a larger text before copying it
    /// into WASM.
    pub fn max_answer_bytes(&self) -> u64 {
        self.kinds()
            .filter_map(PanelKind::max_bytes)
            .max()
            .unwrap_or(0)
    }

    /// Checks a Page's Panel Blocks against this vocabulary: at most
    /// [`MAX_PAGE_BLOCKS`] Blocks, and every Panel Block a listed kind with
    /// arguments within its bounds. Refuses the first Panel Block that isn't
    /// with `InvalidPanelBlock`, `at` being its position among all the
    /// Page's Blocks, counted from 0.
    pub fn check_page_blocks(&self, page: &PageBlocks) -> Result<(), CounterpointError> {
        if page.blocks.len() > MAX_PAGE_BLOCKS {
            return Err(CounterpointError::TooManyPageBlocks {
                count: page.blocks.len(),
            });
        }
        for (i, block) in page.blocks.iter().enumerate() {
            if let PageBlock::Panel { kind, args } = block {
                let refused = |why| CounterpointError::InvalidPanelBlock {
                    // Below MAX_PAGE_BLOCKS, so it always fits.
                    at: u32::try_from(i).unwrap_or(u32::MAX),
                    why,
                };
                let k = self
                    .kind(kind)
                    .ok_or_else(|| refused(PanelBlockRefusal::UnknownKind))?;
                if k.is_page_source() {
                    return Err(refused(PanelBlockRefusal::SourceKind));
                }
                k.check_args(args).map_err(refused)?;
            }
        }
        Ok(())
    }
}

fn refuse(kind: Option<&str>, why: &'static str) -> CounterpointError {
    CounterpointError::InvalidPanelVocabulary {
        kind: kind.map(|k| k.chars().take(MAX_ECHO_CHARS).collect()),
        why,
    }
}

/// One entry checked into a kind.
fn build(e: Entry) -> Result<PanelKind, CounterpointError> {
    let kind_name = e.kind.clone();
    let fail = |why| refuse(Some(&kind_name), why);
    let name =
        ToolName::try_from(e.kind.as_str()).map_err(|_| fail("kind name is not <motif>.<name>"))?;
    let motif = name.motif().clone();
    if e.motif != motif.as_str() {
        return Err(fail("motif differs from kind"));
    }
    for (arg, spec) in &e.args {
        if !is_name(arg) {
            return Err(fail("argument name is not a name"));
        }
        if let Some(why) = spec.fault() {
            return Err(fail(why));
        }
    }
    let has_answer =
        e.answer.is_some() || e.max_items.is_some() || e.show.is_some() || e.max_bytes.is_some();
    if motif.as_str() == SITE {
        if e.tool.is_some() {
            return Err(fail("site kind with a tool"));
        }
        if e.scope.is_some() {
            return Err(fail("site kind with a scope"));
        }
        if has_answer {
            return Err(fail("site kind with an answer"));
        }
        if !e.args.is_empty() {
            return Err(fail("site kind with arguments"));
        }
        if e.source {
            return Err(fail("site kind as a page source"));
        }
        return Ok(PanelKind {
            name: kind_name.clone(),
            motif,
            args: e.args,
            read: None,
            source: false,
        });
    }
    if is_reserved(&motif) {
        return Err(fail("reserved motif"));
    }
    let tool = e
        .tool
        .as_deref()
        .ok_or_else(|| fail("motif kind without a tool"))?;
    let scope = e
        .scope
        .as_deref()
        .ok_or_else(|| fail("motif kind without a scope"))?;
    let (Some(answer), Some(max_items), Some(show), Some(max_bytes)) =
        (&e.answer, e.max_items, e.show, e.max_bytes)
    else {
        return Err(fail("motif kind without an answer"));
    };
    // v1: a kind's Tool is the Tool of the same name.
    let tool = ToolName::try_from(tool)
        .ok()
        .filter(|t| *t == name)
        .ok_or_else(|| fail("tool differs from kind"))?;
    let scope = Scope::try_from(scope).map_err(|_| fail("scope is not a public read scope"))?;
    if *scope.motif() != motif {
        return Err(fail("scope of another motif"));
    }
    // Owner Tools are exactly those of Private Scopes, and a Write Scope
    // changes something: a Panel reads only what anyone may read (D-382).
    if scope_policy(&scope) != Some((Reach::Public, Effect::Read)) {
        return Err(fail("scope is not a public read scope"));
    }
    if max_items == 0 {
        return Err(fail("max_items is zero"));
    }
    if show == 0 {
        return Err(fail("show is zero"));
    }
    if show > max_items {
        return Err(fail("show above max_items"));
    }
    if max_bytes == 0 {
        return Err(fail("max_bytes is zero"));
    }
    let answer = answer_spec(answer).map_err(fail)?;
    if answer.items.is_none() && max_items != 1 {
        return Err(fail("single-object answer with max_items above 1"));
    }
    Ok(PanelKind {
        name: e.kind.clone(),
        motif,
        args: e.args,
        read: Some(ReadSpec {
            tool,
            scope,
            answer,
            max_items,
            show,
            max_bytes,
        }),
        source: e.source,
    })
}

/// An answer's shape, checked.
fn answer_spec(a: &AnswerEntry) -> Result<AnswerSpec, &'static str> {
    if a.members.is_empty() {
        return Err("no answer members");
    }
    if a.members.iter().chain(&a.required).any(|m| !is_name(m)) {
        return Err("answer member is not a name");
    }
    let members: BTreeSet<String> = a.members.iter().cloned().collect();
    let required: BTreeSet<String> = a.required.iter().cloned().collect();
    if members.len() != a.members.len() || required.len() != a.required.len() {
        return Err("duplicate answer member");
    }
    if !required.is_subset(&members) {
        return Err("required member not listed");
    }
    if let Some(path) = &a.items {
        let Some(first) = path.first() else {
            return Err("items path is empty");
        };
        if path.iter().any(|p| !is_name(p)) {
            return Err("items path is not names");
        }
        if !required.contains(first) {
            return Err("items member not required");
        }
    }
    let not_found = a
        .not_found
        .as_ref()
        .map(|n| not_found_spec(n, &required, a.items.is_some()))
        .transpose()?;
    Ok(AnswerSpec {
        members,
        required,
        items: a.items.clone(),
        not_found,
    })
}

/// A not-found shape, checked: only on a single-object answer, at a path
/// of names that starts with a required member, with non-empty, distinct
/// and disjoint member sets.
fn not_found_spec(
    n: &NotFoundEntry,
    required: &BTreeSet<String>,
    has_items: bool,
) -> Result<NotFoundSpec, &'static str> {
    if has_items {
        return Err("not-found shape on an answer with items");
    }
    let Some(first) = n.at.first() else {
        return Err("not-found path is empty");
    };
    if n.at
        .iter()
        .chain(&n.members)
        .chain(&n.found)
        .any(|m| !is_name(m))
    {
        return Err("not-found shape is not names");
    }
    if !required.contains(first) {
        return Err("not-found member not required");
    }
    let members: BTreeSet<String> = n.members.iter().cloned().collect();
    let found: BTreeSet<String> = n.found.iter().cloned().collect();
    if members.is_empty() {
        return Err("not-found members are empty");
    }
    if found.is_empty() {
        return Err("found members are empty");
    }
    if members.len() != n.members.len() || found.len() != n.found.len() {
        return Err("duplicate not-found member");
    }
    if !members.is_disjoint(&found) {
        return Err("not-found and found members overlap");
    }
    Ok(NotFoundSpec {
        at: n.at.clone(),
        members,
        found,
    })
}
