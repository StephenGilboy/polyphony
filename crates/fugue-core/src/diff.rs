//! What a draft changes against the served Post (FUG-0004): the fields that
//! differ and, per Block, what was added, removed or changed, each Block
//! printed for a person to read ([`block_markdown`]). The Owner reads this
//! before publishing (the version he names is the one he read).

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::Block;
use crate::limits::MAX_BLOCKS;
use crate::markdown::to_subset_markdown;
use crate::post::Post;

/// Whether a draft is a new Post, a revision of the served one, or the same.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DraftStatus {
    /// No Post is served under its slug.
    New,
    /// It differs from the served Post.
    Revision,
    /// It is the served Post.
    Same,
}

/// One field that differs: its name, the served value and the draft's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FieldChange {
    /// `title`, `summary`, `tags`, `published`, `updated` or `revision`.
    pub field: String,
    /// The served value; absent for a new Post.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    /// The draft's value.
    pub after: String,
}

/// One Block that differs. `at` counts in the draft, `was` in the served
/// Post, both from 0.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "change", rename_all = "snake_case")]
pub enum BlockChange {
    /// A Block only the draft has.
    Added {
        /// Its place in the draft.
        at: usize,
        /// It, printed.
        after: String,
    },
    /// A Block only the served Post has.
    Removed {
        /// Its place in the served Post.
        was: usize,
        /// It, printed.
        before: String,
    },
    /// A served Block the draft replaces.
    Changed {
        /// Its place in the served Post.
        was: usize,
        /// Its place in the draft.
        at: usize,
        /// The served Block, printed.
        before: String,
        /// The draft's Block, printed.
        after: String,
    },
}

/// A draft against the served Post.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PostDiff {
    /// New, a revision, or the same.
    pub status: DraftStatus,
    /// The fields that differ, in document order.
    pub fields: Vec<FieldChange>,
    /// The Blocks that differ, in order.
    pub blocks: Vec<BlockChange>,
}

/// A Block printed for a person to read: Text in the Markdown subset, a
/// Quote's lines after `> `, Code in a fence longer than any backtick run it
/// holds, and Prompts and Polls as a line each. For reading only: never
/// parsed back.
pub fn block_markdown(block: &Block) -> String {
    match block {
        Block::Text { text } => to_subset_markdown(text.nodes()),
        Block::Quote { text, attribution } => {
            let mut out: Vec<String> = to_subset_markdown(text.nodes())
                .lines()
                .map(|l| {
                    if l.is_empty() {
                        ">".to_owned()
                    } else {
                        format!("> {l}")
                    }
                })
                .collect();
            if let Some(a) = attribution {
                out.push(format!("> -- {}", a.as_str()));
            }
            out.join("\n")
        }
        Block::Code { language, text } => {
            let longest = text
                .as_str()
                .split(|c| c != '`')
                .map(str::len)
                .max()
                .unwrap_or(0);
            let fence = "`".repeat(longest.max(2) + 1);
            let language = language.as_ref().map(|l| l.as_str()).unwrap_or_default();
            format!("{fence}{language}\n{}\n{fence}", text.as_str())
        }
        Block::Prompt { id, question } => format!("Prompt {}: {}", id.as_str(), question.as_str()),
        Block::Poll {
            id,
            question,
            choices,
        } => {
            let mut out = vec![format!("Poll {}: {}", id.as_str(), question.as_str())];
            out.extend(
                choices
                    .iter()
                    .map(|c| format!("- {}: {}", c.id.as_str(), c.label.as_str())),
            );
            out.join("\n")
        }
    }
}

fn fields(served: Option<&Post>, draft: &Post) -> Vec<FieldChange> {
    let values = |p: &Post| {
        [
            ("title", p.title().as_str().to_owned()),
            ("summary", p.summary().as_str().to_owned()),
            (
                "tags",
                p.tags()
                    .iter()
                    .map(|t| t.as_str())
                    .collect::<Vec<_>>()
                    .join(", "),
            ),
            ("published", p.published().as_str().to_owned()),
            ("updated", p.updated().as_str().to_owned()),
            ("revision", p.revision().get().to_string()),
        ]
    };
    let before = served.map(values);
    values(draft)
        .into_iter()
        .enumerate()
        .filter_map(|(i, (field, after))| {
            let was = before
                .as_ref()
                .and_then(|b| b.get(i))
                .map(|(_, v)| v.clone());
            (was.as_ref() != Some(&after)).then(|| FieldChange {
                field: field.to_owned(),
                before: was,
                after,
            })
        })
        .collect()
}

/// The Blocks both lists keep, as pairs of places: a longest common
/// subsequence. Both lists hold at most [`MAX_BLOCKS`].
fn kept<T: PartialEq>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let (n, m) = (a.len().min(MAX_BLOCKS), b.len().min(MAX_BLOCKS));
    // lengths[i][j]: the LCS of a[i..] and b[j..].
    let mut lengths = vec![vec![0usize; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            let here = if a.get(i) == b.get(j) {
                1 + lengths[i + 1][j + 1]
            } else {
                lengths[i + 1][j].max(lengths[i][j + 1])
            };
            lengths[i][j] = here;
        }
    }
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while i < n && j < m {
        if a.get(i) == b.get(j) {
            out.push((i, j));
            i += 1;
            j += 1;
        } else if lengths[i + 1][j] >= lengths[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// The changes in one gap between kept Blocks: removed and added Blocks
/// paired in order as changed, the rest removed or added.
fn gap<T>(
    a: &[T],
    b: &[T],
    was: std::ops::Range<usize>,
    at: std::ops::Range<usize>,
    show: &impl Fn(&T) -> String,
) -> Vec<BlockChange> {
    let print = |list: &[T], k: usize| list.get(k).map(show).unwrap_or_default();
    let (removed, added) = (was.len(), at.len());
    (0..removed.max(added))
        .map(|k| {
            let (w, t) = (was.start + k, at.start + k);
            match (k < removed, k < added) {
                (true, true) => BlockChange::Changed {
                    was: w,
                    at: t,
                    before: print(a, w),
                    after: print(b, t),
                },
                (true, false) => BlockChange::Removed {
                    was: w,
                    before: print(a, w),
                },
                _ => BlockChange::Added {
                    at: t,
                    after: print(b, t),
                },
            }
        })
        .collect()
}

/// `draft` against `served` (none for a Post not served).
pub fn post_diff(served: Option<&Post>, draft: &Post) -> PostDiff {
    let status = match served {
        None => DraftStatus::New,
        Some(s) if s == draft => DraftStatus::Same,
        Some(_) => DraftStatus::Revision,
    };
    let empty: &[Block] = &[];
    let a = served.map_or(empty, Post::blocks);
    PostDiff {
        status,
        fields: fields(served, draft),
        blocks: block_changes(a, draft.blocks(), &block_markdown),
    }
}

/// What changed from the served list `a` to the draft's `b`, each item
/// printed by `show`. Posts and Pages (FUG-0014) share it.
pub(crate) fn block_changes<T: PartialEq>(
    a: &[T],
    b: &[T],
    show: &impl Fn(&T) -> String,
) -> Vec<BlockChange> {
    let mut blocks = Vec::new();
    let (mut i, mut j) = (0, 0);
    for (ki, kj) in kept(a, b)
        .into_iter()
        .chain(std::iter::once((a.len(), b.len())))
    {
        blocks.extend(gap(a, b, i..ki, j..kj, show));
        (i, j) = (ki + 1, kj + 1);
    }
    blocks
}
