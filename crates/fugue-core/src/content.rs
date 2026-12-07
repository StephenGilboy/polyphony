//! D-121's content rules for the Owner's published words: headings never
//! skip a level, and link text says where it goes. They run in the Post and
//! Note checks, after the subset parser, so a page built from an accepted
//! tree has a heading outline and link names a screen-reader user can follow.

use crate::error::Rule;
use crate::fold::fold;
use crate::markdown::{Inline, Node, TextBlock};

/// The level of the page's own title. A Post's or Note's first heading is
/// one below it.
pub(crate) const TITLE_LEVEL: u8 = 1;

/// Link texts that say nothing about where a link goes, after the fold.
const VAGUE_LINK_TEXTS: &[&str] = &[
    "here",
    "click here",
    "click",
    "go here",
    "link",
    "this link",
    "this",
    "this page",
    "page",
    "more",
    "read more",
    "learn more",
    "more info",
    "website",
];

/// Checks one Text's headings against the level before it, which it then
/// moves to the Text's last heading. A heading more than one level deeper is
/// `heading_skipped`, with the heading's marks as the sample.
pub(crate) fn heading_outline(block: &TextBlock, last: &mut u8) -> Result<(), (Rule, String)> {
    for node in block.nodes() {
        if let Node::Heading { level, .. } = node {
            if *level > last.saturating_add(1) {
                return Err((Rule::HeadingSkipped, "#".repeat(usize::from(*level))));
            }
            *last = *level;
        }
    }
    Ok(())
}

/// Checks every link in one Text: its text, Code included, must not be a
/// bare URL or one of the vague texts. The sample is the link text.
pub(crate) fn link_texts(block: &TextBlock) -> Result<(), (Rule, String)> {
    for node in block.nodes() {
        match node {
            Node::Paragraph { content } | Node::Heading { content, .. } => links_in(content)?,
            Node::List { items, .. } => {
                for item in items {
                    links_in(item)?;
                }
            }
        }
    }
    Ok(())
}

fn links_in(content: &[Inline]) -> Result<(), (Rule, String)> {
    for node in content {
        match node {
            Inline::Link { content, url } => {
                let mut text = String::new();
                read(content, &mut text);
                if is_vague(&text, url.as_str()) {
                    return Err((Rule::VagueLinkText, text));
                }
            }
            Inline::Emphasis { content } | Inline::Strong { content } => links_in(content)?,
            Inline::Text { .. } | Inline::Code { .. } | Inline::SoftBreak => {}
        }
    }
    Ok(())
}

/// A link's text as a reader hears it: Text and Code, soft breaks as spaces.
fn read(content: &[Inline], out: &mut String) {
    for node in content {
        match node {
            Inline::Text { text } | Inline::Code { text } => out.push_str(text),
            Inline::Emphasis { content }
            | Inline::Strong { content }
            | Inline::Link { content, .. } => read(content, out),
            Inline::SoftBreak => out.push(' '),
        }
    }
}

fn is_vague(text: &str, url: &str) -> bool {
    let folded = fold(text);
    let words = folded.trim_matches(|c: char| !c.is_alphanumeric());
    if VAGUE_LINK_TEXTS.contains(&words) {
        return true;
    }
    if folded.starts_with("http://") || folded.starts_with("https://") || folded.starts_with("www.")
    {
        return true;
    }
    // The URL written without its scheme: no space, a dot, and the start of
    // the link's own address. A name that is also the domain (`Fly.io` for
    // `https://fly.io/`) counts as a bare URL: write what it is instead.
    let bare = folded.trim_end_matches(['/', '.']);
    let address = fold(url.strip_prefix("https://").unwrap_or(url));
    !bare.is_empty() && !bare.contains(' ') && bare.contains('.') && address.starts_with(bare)
}
