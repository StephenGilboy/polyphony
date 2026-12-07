//! Responses: what a reader sends about a Post, and the keyed duplicate key.

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use hmac::Mac;

use crate::block::Block;
use crate::config::FugueConfig;
use crate::digest::hex;
use crate::error::{FugueError, Problems, Rule};
use crate::fold::fold;
use crate::ids::{PostSlug, PromptId, ResponseKind};
use crate::json::{self, J};
use crate::keyed;
use crate::limits::MAX_RESPONSE_BYTES;
use crate::post::Post;
use crate::reader_text::{DisplayName, ReaderText};
use crate::sender::{Confirmation, Sender, confirmation_fits, sender_key};

/// The label of the duplicate key's MAC.
const DUPLICATE_LABEL: &[u8] = b"fugue.duplicate.v1";

/// Problems a reader sees: no samples, each with its hint.
pub(crate) fn for_reader(errors: Vec<FugueError>) -> Vec<FugueError> {
    errors.into_iter().map(FugueError::for_reader).collect()
}

/// A reader's text field: `check` names the rule; the problem has no sample.
pub(crate) fn reader_field<T>(
    p: &mut Problems,
    v: &J,
    path: &str,
    check: impl FnOnce(&str) -> Result<T, Rule>,
) -> Option<T> {
    let s = json::string(p, v, path)?;
    match check(s) {
        Ok(t) => Some(t),
        Err(rule) => {
            p.push(FugueError::new(path, rule));
            None
        }
    }
}

/// A JSON boolean.
pub(crate) fn boolean(p: &mut Problems, v: &J, path: &str) -> Option<bool> {
    match v {
        J::Bool(b) => Some(*b),
        _ => {
            p.push(json::wrong_type(v, path));
            None
        }
    }
}

/// The sender's yes or no to featuring, with how a yes was confirmed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(tag = "consent", content = "confirmation", rename_all = "snake_case")]
pub enum FeatureConsent {
    /// No.
    No,
    /// Yes, confirmed as given.
    Yes(Confirmation),
}

/// A checked Response. Only [`check_response`] makes one. Its `Debug` shows
/// the kind and Post only.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Response {
    /// The Post it is about.
    pub(crate) post: PostSlug,
    /// The Prompt it answers, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) prompt: Option<PromptId>,
    /// Its kind.
    pub(crate) kind: ResponseKind,
    /// Its text.
    pub(crate) text: ReaderText,
    /// The stated display name, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) display_name: Option<DisplayName>,
    /// Featuring consent.
    pub(crate) consent: FeatureConsent,
}

impl fmt::Debug for Response {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Response")
            .field("post", &self.post)
            .field("kind", &self.kind)
            .finish_non_exhaustive()
    }
}

impl Response {
    /// The Post it is about.
    pub fn post(&self) -> &PostSlug {
        &self.post
    }
    /// The Prompt it answers.
    pub fn prompt(&self) -> Option<&PromptId> {
        self.prompt.as_ref()
    }
    /// Its kind.
    pub fn kind(&self) -> ResponseKind {
        self.kind
    }
    /// Its text.
    pub fn text(&self) -> &ReaderText {
        &self.text
    }
    /// The stated display name.
    pub fn display_name(&self) -> Option<&DisplayName> {
        self.display_name.as_ref()
    }
    /// Featuring consent.
    pub fn consent(&self) -> FeatureConsent {
        self.consent
    }
}

/// Checks a Response's bytes: `{"post", "prompt"?, "kind", "text",
/// "display_name"?, "feature_consent"}`, sent by `sender` to `post`, with
/// the shell's `confirmation`. Every refusal carries a hint and no sample.
pub fn check_response(
    bytes: &[u8],
    post: &Post,
    sender: &Sender,
    confirmation: Confirmation,
    config: &FugueConfig,
) -> Result<Response, Vec<FugueError>> {
    let root = json::read(bytes, MAX_RESPONSE_BYTES).map_err(for_reader)?;
    let mut p = Problems::new();
    if !confirmation_fits(sender, confirmation) {
        p.push(FugueError::new("$", Rule::ConfirmationMismatch));
    }
    let response = response_fields(&mut p, &root, post, confirmation, config);
    match response {
        Some(response) if p.is_empty() => Ok(response),
        _ => Err(for_reader(p.into_vec())),
    }
}

fn response_fields(
    p: &mut Problems,
    root: &J,
    post: &Post,
    confirmation: Confirmation,
    config: &FugueConfig,
) -> Option<Response> {
    let o = json::object(
        p,
        root,
        "$",
        &["post", "kind", "text", "feature_consent"],
        &["prompt", "display_name"],
    )?;
    let slug = o.get("post").and_then(|v| {
        let s = json::string(p, v, "$.post")?;
        if s == post.slug().as_str() {
            Some(post.slug().clone())
        } else {
            p.push(FugueError::new("$.post", Rule::OtherPost));
            None
        }
    });
    let prompt = match o.get("prompt") {
        None => Some(None),
        Some(v) => json::string(p, v, "$.prompt").and_then(|s| {
            let found = post.blocks().iter().find_map(|b| match b {
                Block::Prompt { id, .. } if id.as_str() == s => Some(id.clone()),
                _ => None,
            });
            if found.is_none() {
                p.push(FugueError::new("$.prompt", Rule::UnknownPrompt));
            }
            found.map(Some)
        }),
    };
    let kind = o
        .get("kind")
        .and_then(|v| json::word(p, v, "$.kind", &ResponseKind::WORDS))
        .and_then(ResponseKind::from_word);
    let readers = config.readers();
    let text = o.get("text").and_then(|v| {
        reader_field(p, v, "$.text", |s| {
            ReaderText::check(s, readers.response_max_chars())
        })
    });
    let display_name = match o.get("display_name") {
        None => Some(None),
        Some(v) => {
            reader_field(p, v, "$.display_name", |s| DisplayName::check(s, readers)).map(Some)
        }
    };
    let consent = o
        .get("feature_consent")
        .and_then(|v| boolean(p, v, "$.feature_consent"))
        .map(|yes| {
            if yes {
                FeatureConsent::Yes(confirmation)
            } else {
                FeatureConsent::No
            }
        });
    Some(Response {
        post: slug?,
        prompt: prompt?,
        kind: kind?,
        text: text?,
        display_name: display_name?,
        consent: consent?,
    })
}

/// The secret key of the duplicate key: 32 bytes, made only from bytes the
/// shell holds. Not the Feed cursor's key (NIST SP 800-224 R6); its `Debug`
/// shows nothing.
#[derive(Clone)]
pub struct DuplicateKeyKey([u8; 32]);

impl From<[u8; 32]> for DuplicateKeyKey {
    fn from(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }
}

impl fmt::Debug for DuplicateKeyKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("DuplicateKeyKey(..)")
    }
}

/// A Response's duplicate key: HMAC-SHA256, hex.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct DuplicateKey(String);

impl DuplicateKey {
    /// The key, as 64 hex characters.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The duplicate key of `text` from `sender`: HMAC-SHA256 under `key` over the
/// length-prefixed label `fugue.duplicate.v1`, the sender key and the folded
/// text. The Post is not part of it, so near-copies across Posts collapse.
pub fn duplicate_key(sender: &Sender, text: &ReaderText, key: &DuplicateKeyKey) -> DuplicateKey {
    let mut m = keyed::mac(&key.0);
    keyed::update(&mut m, DUPLICATE_LABEL);
    keyed::update(&mut m, sender_key(sender).as_str().as_bytes());
    keyed::update(&mut m, fold(text.as_str()).as_bytes());
    DuplicateKey(hex(&m.finalize().into_bytes()))
}
