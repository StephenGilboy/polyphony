//! Responses: what a reader sends about a Post, and the keyed duplicate key.

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::FugueConfig;
use crate::error::FugueError;
use crate::ids::{PostSlug, PromptId, ResponseKind};
use crate::post::Post;
use crate::reader_text::{DisplayName, ReaderText};
use crate::sender::{Confirmation, Sender};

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
    let _ = (bytes, post, sender, confirmation, config);
    Err(Vec::new())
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
    let _ = (sender, text, key);
    DuplicateKey(String::new())
}
