//! Corrections (ANT-0006): the Owner's own Priority, Category or Tags for a
//! Message, kept as canonical bytes bound to that Message, and what is in
//! effect once they are counted in.
//!
//! The hash covers what was sent and not who sent it, so the store finds a
//! Correction by its Message's reference, never by the Message's content.
//!
//! A Correction is bound to the Message and not to a Stored triage record:
//! Triage may finish after the Owner has already corrected the Message, and
//! its result must not undo the Correction. No Priority cap applies to it;
//! caps limit senders and the model, never the Owner.
//!
//! The reader is strict and needs no Vocabulary, as for a Stored Message: a
//! Tag set last year stays readable after the Owner drops it.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{ContactError, Problems, Rule, index};
use crate::form::canonical;
use crate::ids::{CategoryId, TagId};
use crate::json::{self, J, Obj};
use crate::limits::{MAX_CHANGE_BYTES, MAX_STORED_CORRECTION_BYTES, MAX_TAGS};
use crate::stored::StoredMessage;
use crate::stored_triage::{StoredTriage, quiet, tag_list};
use crate::triage::Priority;
use crate::vocabulary::Vocabulary;

/// What the Owner set for one Stored Message; a part never set is absent.
/// Obtained only from [`correct`] or [`read_stored_correction`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StoredCorrection {
    #[serde(skip_serializing_if = "Option::is_none")]
    category: Option<CategoryId>,
    message_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    priority: Option<Priority>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tags: Option<Vec<TagId>>,
}

/// Checks the Owner's change to a Message and writes the Stored correction
/// with its canonical bytes. `change` is a JSON object with at least one of
/// `priority` (Spam included), `category` and `tags`; the Category and Tags
/// must be in the Vocabulary. Each part given replaces that part of
/// `previous`, Tags as a whole list; the others stay as they were, also when
/// the Vocabulary no longer has them.
pub fn correct(
    vocabulary: &Vocabulary,
    stored: &StoredMessage,
    previous: Option<&StoredCorrection>,
    change: &str,
) -> Result<(StoredCorrection, Vec<u8>), Vec<ContactError>> {
    let hash = stored.message().hash();
    if previous.is_some_and(|p| p.message_hash != hash.as_str()) {
        return Err(vec![other_message()]);
    }
    let root = json::read(change, MAX_CHANGE_BYTES)?;
    let mut p = Problems::new();
    let given = walk_change(&mut p, vocabulary, &root);
    let Some((priority, category, tags)) = given.filter(|_| p.is_empty()) else {
        return Err(p.into_vec());
    };
    let correction = StoredCorrection {
        category: category.or_else(|| previous.and_then(|p| p.category.clone())),
        message_hash: hash.as_str().to_owned(),
        priority: priority.or_else(|| previous.and_then(|p| p.priority)),
        tags: tags.or_else(|| previous.and_then(|p| p.tags.clone())),
    };
    // Every part is a checked value whose serialisation can't fail.
    let bytes = canonical(&correction).unwrap_or_default();
    Ok((correction, bytes))
}

/// Reads the bytes [`correct`] wrote for `stored`, without the Vocabulary:
/// `other_message` for a Correction of another Message, `not_canonical` for
/// any other spelling.
pub fn read_stored_correction(
    bytes: &[u8],
    stored: &StoredMessage,
) -> Result<StoredCorrection, Vec<ContactError>> {
    if bytes.len() > MAX_STORED_CORRECTION_BYTES {
        return Err(vec![ContactError::new("$", Rule::TooLarge)]);
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| vec![ContactError::new("$", Rule::MalformedJson)])?;
    let root = json::read(text, MAX_STORED_CORRECTION_BYTES).map_err(quiet)?;
    let mut p = Problems::new();
    let read = walk_stored(&mut p, &root);
    let Some(correction) = read.filter(|_| p.is_empty()) else {
        return Err(quiet(p.into_vec()));
    };
    if correction.message_hash != stored.message().hash().as_str() {
        return Err(vec![other_message()]);
    }
    if canonical(&correction).is_ok_and(|b| b == bytes) {
        Ok(correction)
    } else {
        Err(vec![ContactError::new("$", Rule::NotCanonical)])
    }
}

fn other_message() -> ContactError {
    ContactError::new("$.message_hash", Rule::OtherMessage)
}

type Parts = (Option<Priority>, Option<CategoryId>, Option<Vec<TagId>>);

fn walk_change(p: &mut Problems, vocabulary: &Vocabulary, root: &J) -> Option<Parts> {
    let obj = json::object(p, root, "$", &[], &["priority", "category", "tags"])?;
    let category = obj.get("category").and_then(|v| {
        json::parsed(p, v, "$.category", |s| {
            let id = CategoryId::parse(s).ok_or(Rule::InvalidId)?;
            vocabulary
                .category(id.as_str())
                .map(|_| id)
                .ok_or(Rule::UnknownCategory)
        })
    });
    let tags = obj.get("tags").and_then(|v| walk_tags(p, vocabulary, v));
    let parts = (walk_priority(p, &obj), category, tags);
    if p.is_empty() && parts == (None, None, None) {
        p.push(ContactError::new("$", Rule::NothingToChange));
    }
    Some(parts)
}

fn walk_priority(p: &mut Problems, obj: &Obj) -> Option<Priority> {
    obj.get("priority").and_then(|v| {
        json::parsed(p, v, "$.priority", |s| {
            Priority::parse(s).ok_or(Rule::WrongType)
        })
    })
}

/// The Tags the Owner names, in any order, each once; kept sorted.
fn walk_tags(p: &mut Problems, vocabulary: &Vocabulary, v: &J) -> Option<Vec<TagId>> {
    let items = json::array(p, v, "$.tags", MAX_TAGS)?;
    let mut tags = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let path = index("$.tags", i);
        let tag = json::parsed(p, item, &path, |s| {
            let id = TagId::parse(s).ok_or(Rule::InvalidId)?;
            vocabulary
                .tag(id.as_str())
                .map(|_| id)
                .ok_or(Rule::UnknownTag)
        });
        if let Some(tag) = tag
            && !tags.insert(tag.clone())
        {
            p.push(ContactError::with_sample(
                path,
                Rule::DuplicateId,
                tag.as_str(),
            ));
        }
    }
    Some(tags.into_iter().collect())
}

fn walk_stored(p: &mut Problems, root: &J) -> Option<StoredCorrection> {
    let obj = json::object(
        p,
        root,
        "$",
        &["message_hash"],
        &["category", "priority", "tags"],
    )?;
    let message_hash = obj
        .get("message_hash")
        .and_then(|v| json::string(p, v, "$.message_hash"))
        .map(str::to_owned);
    let category = obj.get("category").and_then(|v| {
        json::parsed(p, v, "$.category", |s| {
            CategoryId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let tags = obj
        .get("tags")
        .and_then(|v| tag_list(p, v, "$.tags", MAX_TAGS));
    let priority = walk_priority(p, &obj);
    if p.is_empty() && category.is_none() && priority.is_none() && tags.is_none() {
        p.push(ContactError::new("$", Rule::NothingToChange));
    }
    Some(StoredCorrection {
        category,
        message_hash: message_hash?,
        priority,
        tags,
    })
}

/// Who set a value that is in effect.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SetBy {
    /// The Owner, with a Correction.
    Owner,
    /// Triage's Decision.
    Triage,
    /// The sender, who chose the Category.
    Sender,
    /// Nobody yet: there is no Correction and no Stored triage record.
    Default,
}

/// A value in effect and who set it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Effective<T> {
    /// The value.
    pub value: T,
    /// Who set it.
    pub by: SetBy,
}

/// The Priority, Category and Tags a Message has now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct InEffect {
    /// The Priority: the Owner's, else Triage's, else Normal.
    pub priority: Effective<Priority>,
    /// The Category: the Owner's, else the one the sender chose. Triage only
    /// suggests one.
    pub category: Effective<CategoryId>,
    /// The Tags, sorted: the Owner's, else Triage's, else none.
    pub tags: Effective<Vec<TagId>>,
}

/// What is in effect for a Message. Either record may be missing. The
/// readers bind each record to its Message, so pass the ones read for this
/// `stored`.
pub fn in_effect(
    stored: &StoredMessage,
    triage: Option<&StoredTriage>,
    correction: Option<&StoredCorrection>,
) -> InEffect {
    let decision = triage.map(StoredTriage::decision);
    InEffect {
        priority: first(
            correction.and_then(|c| c.priority),
            decision.map(|d| d.priority()),
            (Priority::Normal, SetBy::Default),
        ),
        category: first(
            correction.and_then(|c| c.category.clone()),
            None,
            (stored.message().category().clone(), SetBy::Sender),
        ),
        tags: first(
            correction.and_then(|c| c.tags.clone()),
            decision.map(|d| d.tags().to_vec()),
            (Vec::new(), SetBy::Default),
        ),
    }
}

/// The Owner's value, else Triage's, else `other`.
fn first<T>(owner: Option<T>, triage: Option<T>, other: (T, SetBy)) -> Effective<T> {
    let (value, by) = match (owner, triage) {
        (Some(value), _) => (value, SetBy::Owner),
        (None, Some(value)) => (value, SetBy::Triage),
        (None, None) => other,
    };
    Effective { value, by }
}
