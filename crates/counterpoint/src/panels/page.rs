//! A Page's Blocks as Panel rules see them (CTR-0009): its place and, in
//! order, its own Blocks (which carry nothing here: the caller keeps Fugue's
//! real Blocks and maps them by ordinal) and its Panel Blocks.

use schemars::JsonSchema;
use serde::de::{self, Deserializer};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::unique::unique_value;
use super::vocabulary::PanelVocabulary;
use crate::error::CounterpointError;

/// The most Blocks a Page may have: Fugue's own cap on a document's Blocks
/// (`fugue-core` `MAX_BLOCKS`).
pub const MAX_PAGE_BLOCKS: usize = 200;

/// The most bytes of Page Blocks' JSON read: well above
/// [`MAX_PAGE_BLOCKS`] Panel Blocks with their longest arguments.
pub const MAX_PAGE_BLOCKS_BYTES: usize = 64 * 1024;

/// Where a Page is: the Slot `home`, or a path under `/pages/`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PagePlace {
    /// The Slot `home`: left empty, it plans as the spine-only home.
    Home,
    /// A Page under `/pages/<slug>`: left empty, it is not found.
    Path,
}

/// One Block of a Page, in order. On the wire `{"type": "own"}` or
/// `{"type": "panel", "kind": ..., "args": {...}}`, with no other member.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum PageBlock {
    /// One of the Page's own Blocks (Fugue's). It carries nothing here.
    Own,
    /// A Panel: a kind and its arguments, exactly as the Page wrote them.
    Panel {
        /// The Panel kind's name.
        kind: String,
        /// Its arguments, a JSON object.
        args: Value,
    },
}

/// Which Block a wire Block is.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum BlockType {
    Own,
    Panel,
}

/// A Block as the wire writes it. Read through this, not serde's tagged
/// enum, which lets a unit variant carry unknown members.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireBlock {
    #[serde(rename = "type")]
    block: BlockType,
    kind: Option<String>,
    #[serde(default, deserialize_with = "some_unique_value")]
    args: Option<Value>,
}

fn some_unique_value<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    unique_value(d).map(Some)
}

impl<'de> Deserialize<'de> for PageBlock {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let w = WireBlock::deserialize(d)?;
        match (w.block, w.kind, w.args) {
            (BlockType::Own, None, None) => Ok(Self::Own),
            (BlockType::Panel, Some(kind), Some(args)) => Ok(Self::Panel { kind, args }),
            (BlockType::Own, ..) => Err(de::Error::custom("an own block has no other member")),
            (BlockType::Panel, ..) => Err(de::Error::custom("a panel block has kind and args")),
        }
    }
}

/// A Page's place and its Blocks, in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PageBlocks {
    /// Where the Page is.
    pub place: PagePlace,
    /// Its Blocks, in order.
    pub blocks: Vec<PageBlock>,
}

impl PageBlocks {
    /// Page Blocks from their JSON text: at most [`MAX_PAGE_BLOCKS_BYTES`]
    /// bytes (`PageBlocksTooLarge`), in their one shape with no unknown
    /// member and no repeated key (`MalformedPageBlocks`, position only),
    /// and at most [`MAX_PAGE_BLOCKS`] Blocks (`TooManyPageBlocks`). The
    /// Panel Blocks are not checked here: see [`check_page_blocks`].
    pub fn from_json(text: &str) -> Result<Self, CounterpointError> {
        if text.len() > MAX_PAGE_BLOCKS_BYTES {
            return Err(CounterpointError::PageBlocksTooLarge { len: text.len() });
        }
        let page: Self =
            serde_json::from_str(text).map_err(|e| CounterpointError::malformed_page_blocks(&e))?;
        if page.blocks.len() > MAX_PAGE_BLOCKS {
            return Err(CounterpointError::TooManyPageBlocks {
                count: page.blocks.len(),
            });
        }
        Ok(page)
    }
}

/// Checks a Page's Panel Blocks against the shipped vocabulary (see
/// [`PanelVocabulary::check_page_blocks`]): a Panel Block whose kind isn't
/// listed, byte for byte, or whose arguments are outside its kind's bounds
/// is refused, naming its position.
///
/// ```
/// use counterpoint::{CounterpointError, PageBlock, PageBlocks, PagePlace, PanelBlockRefusal, check_page_blocks};
/// use serde_json::json;
///
/// let page = PageBlocks {
///     place: PagePlace::Home,
///     blocks: vec![
///         PageBlock::Own,
///         PageBlock::Panel { kind: "Tonic.profile".into(), args: json!({}) },
///     ],
/// };
/// assert_eq!(
///     check_page_blocks(&page),
///     Err(CounterpointError::InvalidPanelBlock { at: 1, why: PanelBlockRefusal::UnknownKind })
/// );
/// ```
pub fn check_page_blocks(page: &PageBlocks) -> Result<(), CounterpointError> {
    PanelVocabulary::shipped()?.check_page_blocks(page)
}
