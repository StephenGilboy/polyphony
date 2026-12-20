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
}

/// An answer's shape as the file writes it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AnswerEntry {
    members: Vec<String>,
    required: Vec<String>,
    items: Option<Vec<String>>,
}

/// The shape a kind's answer must have: its allowed top-level members, the
/// required ones, and the path to the array of items it counts (none for a
/// single object).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AnswerSpec {
    members: BTreeSet<String>,
    required: BTreeSet<String>,
    items: Option<Vec<String>>,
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
        return Ok(PanelKind {
            name: kind_name.clone(),
            motif,
            args: e.args,
            read: None,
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
    Ok(AnswerSpec {
        members,
        required,
        items: a.items.clone(),
    })
}
