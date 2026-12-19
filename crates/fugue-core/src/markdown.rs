//! The Markdown subset a Text holds, parsed into a closed tree.
//!
//! The parser is hand-written: lines first, then inline, with no
//! backtracking. Anything outside the subset is **refused with a rule**,
//! never guessed at. The subset:
//!
//! - **Blocks**, over lines split on `\n` (a blank line ends a block; each
//!   line loses its trailing spaces and up to its leading spaces):
//!   - `## `, `### ` and `#### ` headings (`# ` and levels 5 and more are
//!     `heading_level`);
//!   - one-level lists: `- item` or `<digits>. item` (an indented marker
//!     under a list is `nested_list`); a non-blank line under an item
//!     continues it; a blank line followed by another item of the same kind
//!     keeps the list going;
//!   - paragraphs: any other run of lines, joined by soft breaks.
//!
//!   Refused at the start of a line: `>` (`block_quote`), fences
//!   (`code_fence`), four or more leading spaces outside a list item
//!   (`indented_code`), lines of `-`, `*` or `_` only (`thematic_break`),
//!   lines of `=` or one or two `-` only (`setext_heading`), `[x]: …`
//!   (`reference_definition`) and `[^x]` (`footnote`).
//! - **Inline**, over one block's text:
//!   - code spans bind first: a backtick run is closed by the next run of the
//!     same length and its content is literal; a run with no closer is
//!     literal text, checked like any Text;
//!   - links `[text](https://…)`: the text holds inline nodes but no link;
//!     the destination runs to the matching `)` (parentheses inside it must
//!     balance; write an unbalanced `)` as `%29`); a title is `link_title`,
//!     no closing `)` is `unclosed_link`; `[sic]` without `(` is text;
//!     `![…](…)` is `image_not_supported`;
//!   - `*em*`, `_em_`, `**strong**` and `__strong__`: an opener is followed
//!     by non-space and a closer preceded by non-space; `_` counts only at
//!     word edges, so `snake_case` stays text. A run of three or more marks,
//!     two runs of different marks touching, or emphasis inside emphasis
//!     (strong inside strong) is `ambiguous_emphasis`; an
//!     opener without a closer, or two emphases crossing, is
//!     `unclosed_emphasis` (escape a literal mark: `\*`);
//!   - a backslash before ASCII punctuation makes it literal text, as in
//!     CommonMark.
//!
//! The parser emits a **canonical tree**: adjacent Text nodes are merged and
//! empty ones dropped, at every level. **The checks run on that tree**, not
//! on a pre-scan: every Text (after unescaping), every block's text read
//! across its inline nodes, and every URL pass the markup check (`raw_html`)
//! and the script-scheme check (`script_link`), so an escape, an unclosed
//! backtick or a split across nodes can't hide markup. Only Code is skipped:
//! it is text shown as code.
//!
//! [`to_subset_markdown`] prints a tree back to the subset in canonical form,
//! for the round-trip property and for Markdown twins (D-117).

use std::borrow::Cow;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{FugueError, Rule};
use crate::limits::{MAX_BLOCK_CHARS, MAX_HEADING_LEVEL, MAX_INLINE_DEPTH, MAX_LIST_ITEMS};
use crate::text::{no_markup, shape};
use crate::url::HttpsUrl;

/// A Text Block's checked tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct TextBlock {
    nodes: Vec<Node>,
}

impl TextBlock {
    /// The block's nodes, in order.
    pub fn nodes(&self) -> &[Node] {
        &self.nodes
    }
}

/// One block-level node of a Text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Node {
    /// A paragraph.
    Paragraph {
        /// Its inline content.
        content: Vec<Inline>,
    },
    /// A heading of level 2 to 4.
    Heading {
        /// 2, 3 or 4.
        level: u8,
        /// Its inline content, on one line.
        content: Vec<Inline>,
    },
    /// A one-level list.
    List {
        /// Numbered (`1.`) rather than bulleted (`-`).
        ordered: bool,
        /// Each item's inline content.
        items: Vec<Vec<Inline>>,
    },
}

/// One inline node of a Text. In a canonical tree no two `Text` nodes are
/// adjacent and no `Text` is empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Inline {
    /// Plain text. Renderers escape this text. It is never markup, and a
    /// bare URL in it is never made a link. Only [`Inline::Link`] is a link.
    Text {
        /// The text, unescaped.
        text: String,
    },
    /// Emphasis.
    Emphasis {
        /// What is emphasised.
        content: Vec<Inline>,
    },
    /// Strong emphasis.
    Strong {
        /// What is emphasised.
        content: Vec<Inline>,
    },
    /// Inline code. Renderers escape this text and put it only in a code
    /// element. It is never markup, and a bare URL in it is never made a
    /// link. Only [`Inline::Link`] is a link.
    Code {
        /// The code, exactly as written between the backticks.
        text: String,
    },
    /// A link: its text and an `https` URL, kept as data.
    Link {
        /// The link text; never holds a link.
        content: Vec<Inline>,
        /// Where it points.
        url: HttpsUrl,
    },
    /// A line break inside a paragraph or list item, shown as a space or a
    /// line break as the renderer likes.
    SoftBreak,
}

// --------------------------------------------------------------- the parser

/// Parses a Text's Markdown into its tree: the text's shape first (non-empty,
/// at most [`MAX_BLOCK_CHARS`] characters, no refused character but `\n`),
/// then the subset, then the checks on the tree. Errors are at `$`, with the
/// offending line or text as the sample. The email and phone net is not part
/// of this function; the Post and Note checks run it.
pub fn parse_text(s: &str) -> Result<TextBlock, FugueError> {
    shape(s, MAX_BLOCK_CHARS, |c| c == '\n')
        .map_err(|rule| FugueError::with_sample("$", rule, s))?;
    parse(s).map_err(|(rule, sample)| FugueError::with_sample("$", rule, &sample))
}

type Failure = (Rule, String);

/// A block before its inline content is parsed.
enum Raw {
    Para(Vec<String>),
    Heading(u8, String),
    List(bool, Vec<Vec<String>>),
}

/// What a line starts.
enum Line<'a> {
    Heading(u8, &'a str),
    Item(bool, &'a str),
    Text(&'a str),
}

fn all_same(compact: &str) -> Option<char> {
    let mut chars = compact.chars();
    let first = chars.next()?;
    chars.all(|c| c == first).then_some(first)
}

/// The digits of an ordered marker and what follows them, if `rest` starts
/// with 1 to 9 digits and a `.`.
fn ordered_marker(rest: &str) -> Option<&str> {
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=9).contains(&digits) {
        rest.get(digits..)?.strip_prefix('.')
    } else {
        None
    }
}

fn is_reference_definition(rest: &str) -> bool {
    rest.strip_prefix('[').is_some_and(|inner| {
        inner.find(']').is_some_and(|end| {
            end > 0 && !inner[..end].contains('[') && inner[end + 1..].starts_with(':')
        })
    })
}

/// Classifies a line without its indentation and trailing spaces.
fn classify(rest: &str) -> Result<Line<'_>, Rule> {
    if rest.starts_with('>') {
        return Err(Rule::BlockQuote);
    }
    if rest.starts_with("```") || rest.starts_with("~~~") {
        return Err(Rule::CodeFence);
    }
    let compact: String = rest.chars().filter(|c| *c != ' ').collect();
    match all_same(&compact) {
        Some('=') => return Err(Rule::SetextHeading),
        Some('-') if rest == "-" => return Err(Rule::Empty),
        Some('-') if compact.len() < 3 => return Err(Rule::SetextHeading),
        Some('-' | '*' | '_') if compact.len() >= 3 => return Err(Rule::ThematicBreak),
        _ => {}
    }
    if rest.starts_with("[^") {
        return Err(Rule::Footnote);
    }
    if is_reference_definition(rest) {
        return Err(Rule::ReferenceDefinition);
    }
    if rest.starts_with('#') {
        let hashes = rest.bytes().take_while(|c| *c == b'#').count();
        let after = &rest[hashes..];
        if after.is_empty() || after.starts_with(' ') {
            let level = u8::try_from(hashes).unwrap_or(u8::MAX);
            if !(crate::limits::MIN_HEADING_LEVEL..=MAX_HEADING_LEVEL).contains(&level) {
                return Err(Rule::HeadingLevel);
            }
            let text = after.trim_start_matches(' ');
            if text.is_empty() {
                return Err(Rule::Empty);
            }
            return Ok(Line::Heading(level, text));
        }
        return Ok(Line::Text(rest));
    }
    if let Some(item) = rest.strip_prefix("- ") {
        return Ok(Line::Item(false, item.trim_start_matches(' ')));
    }
    if let Some(after) = ordered_marker(rest) {
        if after.is_empty() {
            return Err(Rule::Empty);
        }
        if let Some(item) = after.strip_prefix(' ') {
            return Ok(Line::Item(true, item.trim_start_matches(' ')));
        }
    }
    Ok(Line::Text(rest))
}

fn parse(s: &str) -> Result<TextBlock, Failure> {
    let mut raws: Vec<Raw> = Vec::new();
    let mut open: Option<Raw> = None;
    let mut blank = false;
    for line in s.split('\n') {
        let line = line.trim_end_matches(' ');
        if line.is_empty() {
            blank = true;
            if matches!(open, Some(Raw::Para(_))) {
                raws.extend(open.take());
            }
            continue;
        }
        let fail = |rule: Rule| (rule, line.to_owned());
        let indent = line.len() - line.trim_start_matches(' ').len();
        let rest = &line[indent..];
        let continuing = !blank && open.is_some();
        if indent >= 4 && !continuing {
            return Err(fail(Rule::IndentedCode));
        }
        match classify(rest).map_err(fail)? {
            Line::Heading(level, text) => {
                raws.extend(open.take());
                raws.push(Raw::Heading(level, text.to_owned()));
            }
            Line::Item(ordered, text) => {
                if indent > 0 && matches!(open, Some(Raw::List(..))) {
                    return Err(fail(Rule::NestedList));
                }
                match &mut open {
                    Some(Raw::List(kind, items)) if *kind == ordered => {
                        if items.len() >= MAX_LIST_ITEMS {
                            return Err(fail(Rule::TooMany));
                        }
                        items.push(vec![text.to_owned()]);
                    }
                    _ => {
                        raws.extend(open.take());
                        open = Some(Raw::List(ordered, vec![vec![text.to_owned()]]));
                    }
                }
            }
            Line::Text(text) => match &mut open {
                Some(Raw::Para(lines)) if !blank => lines.push(text.to_owned()),
                Some(Raw::List(_, items)) if !blank => {
                    if let Some(last) = items.last_mut() {
                        last.push(text.to_owned());
                    }
                }
                _ => {
                    raws.extend(open.take());
                    open = Some(Raw::Para(vec![text.to_owned()]));
                }
            },
        }
        blank = false;
    }
    raws.extend(open.take());

    let mut nodes = Vec::with_capacity(raws.len());
    for raw in raws {
        let node = match raw {
            Raw::Para(lines) => {
                let text = lines.join("\n");
                Node::Paragraph {
                    content: block_inlines(&text)?,
                }
            }
            Raw::Heading(level, text) => Node::Heading {
                level,
                content: block_inlines(&text)?,
            },
            Raw::List(ordered, items) => {
                let mut parsed = Vec::with_capacity(items.len());
                for lines in items {
                    parsed.push(block_inlines(&lines.join("\n"))?);
                }
                Node::List {
                    ordered,
                    items: parsed,
                }
            }
        };
        nodes.push(node);
    }
    if nodes.is_empty() {
        return Err((Rule::Empty, String::new()));
    }
    Ok(TextBlock { nodes })
}

/// One block's inline content, parsed and checked.
fn block_inlines(text: &str) -> Result<Vec<Inline>, Failure> {
    let fail = |rule: Rule| (rule, text.to_owned());
    let tokens = tokenize(text).map_err(fail)?;
    let items = links(text, tokens).map_err(fail)?;
    let content = emphasis(items, 0).map_err(fail)?;
    check_inlines(&content)?;
    let mut flat = String::new();
    flatten(&content, &mut flat);
    no_markup(&flat).map_err(|rule| (rule, flat.clone()))?;
    Ok(content)
}

// ---------------------------------------------------------------- tokens

#[derive(Debug, Clone)]
enum Tok {
    /// A character; `escaped` ones are never syntax.
    Ch {
        c: char,
        escaped: bool,
        start: usize,
    },
    /// A code span's content, and where its opening run starts.
    Code { text: String, start: usize },
    /// A line break.
    Nl { start: usize },
}

impl Tok {
    fn start(&self) -> usize {
        match self {
            Tok::Ch { start, .. } | Tok::Code { start, .. } | Tok::Nl { start } => *start,
        }
    }

    fn is(&self, want: char) -> bool {
        matches!(self, Tok::Ch { c, escaped: false, .. } if *c == want)
    }
}

/// The length of the backtick run starting at char index `i`.
fn run_len(chars: &[(usize, char)], i: usize) -> usize {
    chars
        .get(i..)
        .unwrap_or_default()
        .iter()
        .take_while(|(_, c)| *c == '`')
        .count()
}

fn tokenize(text: &str) -> Result<Vec<Tok>, Rule> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut toks = Vec::with_capacity(chars.len());
    let mut i = 0;
    while let Some(&(start, c)) = chars.get(i) {
        match c {
            '\\' => match chars.get(i + 1) {
                Some(&(_, next)) if next.is_ascii_punctuation() => {
                    toks.push(Tok::Ch {
                        c: next,
                        escaped: true,
                        start,
                    });
                    i += 2;
                }
                _ => {
                    toks.push(Tok::Ch {
                        c,
                        escaped: false,
                        start,
                    });
                    i += 1;
                }
            },
            '`' => {
                let n = run_len(&chars, i);
                let mut j = i + n;
                let mut closer = None;
                while j < chars.len() {
                    let m = run_len(&chars, j);
                    if m == n {
                        closer = Some(j);
                        break;
                    }
                    j += m.max(1);
                }
                match closer {
                    Some(j) => {
                        let from = chars.get(i + n).map_or(text.len(), |(b, _)| *b);
                        let to = chars.get(j).map_or(text.len(), |(b, _)| *b);
                        let content = text.get(from..to).unwrap_or_default();
                        if content.is_empty() {
                            return Err(Rule::Empty);
                        }
                        if content.starts_with('`') || content.ends_with('`') {
                            return Err(Rule::CodeSpanBacktick);
                        }
                        toks.push(Tok::Code {
                            text: content.to_owned(),
                            start,
                        });
                        i = j + n;
                    }
                    None => {
                        for k in 0..n {
                            toks.push(Tok::Ch {
                                c: '`',
                                escaped: true,
                                start: chars.get(i + k).map_or(start, |(b, _)| *b),
                            });
                        }
                        i += n;
                    }
                }
            }
            '\n' => {
                toks.push(Tok::Nl { start });
                i += 1;
            }
            _ => {
                toks.push(Tok::Ch {
                    c,
                    escaped: false,
                    start,
                });
                i += 1;
            }
        }
    }
    Ok(toks)
}

// ----------------------------------------------------------------- links

enum Item {
    Tok(Tok),
    Link(Vec<Tok>, HttpsUrl),
}

fn links(text: &str, toks: Vec<Tok>) -> Result<Vec<Item>, Rule> {
    let mut out: Vec<Item> = Vec::with_capacity(toks.len());
    let mut i = 0;
    while let Some(tok) = toks.get(i) {
        if tok.is('[') {
            let close = toks
                .iter()
                .enumerate()
                .skip(i + 1)
                .find(|(_, t)| t.is('[') || t.is(']'))
                .filter(|(_, t)| t.is(']'))
                .map(|(j, _)| j);
            if let Some(j) = close
                && toks.get(j + 1).is_some_and(|t| t.is('('))
            {
                if matches!(out.last(), Some(Item::Tok(t)) if t.is('!')) {
                    return Err(Rule::ImageNotSupported);
                }
                let mut depth = 0usize;
                let mut end = None;
                for (k, t) in toks.iter().enumerate().skip(j + 2) {
                    match t {
                        Tok::Nl { .. } => return Err(Rule::UnclosedLink),
                        Tok::Ch { c: ' ', .. } => return Err(Rule::LinkTitle),
                        t if t.is('(') => depth += 1,
                        t if t.is(')') => {
                            if depth == 0 {
                                end = Some(k);
                                break;
                            }
                            depth -= 1;
                        }
                        _ => {}
                    }
                }
                let Some(end) = end else {
                    return Err(Rule::UnclosedLink);
                };
                let from = toks.get(j + 2).map_or(text.len(), Tok::start);
                let to = toks.get(end).map_or(text.len(), Tok::start);
                let url = HttpsUrl::check(text.get(from..to).unwrap_or_default())?;
                let content: Vec<Tok> = toks.get(i + 1..j).unwrap_or_default().to_vec();
                if content.is_empty() {
                    return Err(Rule::Empty);
                }
                out.push(Item::Link(content, url));
                i = end + 1;
                continue;
            }
        }
        out.push(Item::Tok(tok.clone()));
        i += 1;
    }
    Ok(out)
}

// -------------------------------------------------------------- emphasis

/// What sits beside a delimiter run, for the flanking rules.
#[derive(Clone, Copy)]
enum Side {
    Space,
    Char(char),
    /// Code or a link: not space, not alphanumeric.
    Other,
}

impl Side {
    fn is_space(self) -> bool {
        match self {
            Side::Space => true,
            Side::Char(c) => c.is_whitespace(),
            Side::Other => false,
        }
    }

    fn is_alphanumeric(self) -> bool {
        matches!(self, Side::Char(c) if c.is_alphanumeric())
    }
}

fn side(item: Option<&Item>) -> Side {
    match item {
        None | Some(Item::Tok(Tok::Nl { .. })) => Side::Space,
        Some(Item::Tok(Tok::Ch { c, .. })) => Side::Char(*c),
        Some(Item::Tok(Tok::Code { .. }) | Item::Link(..)) => Side::Other,
    }
}

fn delimiter(item: Option<&Item>) -> Option<char> {
    match item {
        Some(Item::Tok(Tok::Ch {
            c: c @ ('*' | '_'),
            escaped: false,
            ..
        })) => Some(*c),
        _ => None,
    }
}

struct Frame {
    delim: Option<(char, usize)>,
    content: Vec<Inline>,
}

/// Appends text, merging with a Text just before it (canonical form).
fn push_text(content: &mut Vec<Inline>, s: &str) {
    if s.is_empty() {
        return;
    }
    if let Some(Inline::Text { text }) = content.last_mut() {
        text.push_str(s);
    } else {
        content.push(Inline::Text { text: s.to_owned() });
    }
}

fn emphasis(items: Vec<Item>, base_depth: usize) -> Result<Vec<Inline>, Rule> {
    let mut stack = vec![Frame {
        delim: None,
        content: Vec::new(),
    }];
    let mut i = 0;
    while i < items.len() {
        if let Some(c) = delimiter(items.get(i)) {
            let mut n = 0;
            while delimiter(items.get(i + n)) == Some(c) {
                n += 1;
            }
            if n >= 3 || delimiter(items.get(i + n)).is_some() {
                return Err(Rule::AmbiguousEmphasis);
            }
            let before = side(i.checked_sub(1).and_then(|k| items.get(k)));
            let after = side(items.get(i + n));
            let mut can_open = !after.is_space();
            let mut can_close = !before.is_space();
            if c == '_' {
                can_open &= !before.is_alphanumeric();
                can_close &= !after.is_alphanumeric();
            }
            i += n;
            if can_close {
                let found = stack.iter().rposition(|f| f.delim == Some((c, n)));
                match found {
                    Some(pos) if pos + 1 == stack.len() => {
                        let frame = stack.pop().ok_or(Rule::UnclosedEmphasis)?;
                        let node = if n == 1 {
                            Inline::Emphasis {
                                content: frame.content,
                            }
                        } else {
                            Inline::Strong {
                                content: frame.content,
                            }
                        };
                        let top = stack.last_mut().ok_or(Rule::UnclosedEmphasis)?;
                        top.content.push(node);
                        continue;
                    }
                    Some(_) => return Err(Rule::UnclosedEmphasis),
                    None => {}
                }
            }
            let top = stack.last_mut().ok_or(Rule::UnclosedEmphasis)?;
            if can_open {
                if base_depth + stack.len() > MAX_INLINE_DEPTH {
                    return Err(Rule::TooDeep);
                }
                // Emphasis inside emphasis, or strong inside strong, has no
                // one printing that reads back the same.
                if stack.iter().any(|f| f.delim.is_some_and(|(_, m)| m == n)) {
                    return Err(Rule::AmbiguousEmphasis);
                }
                stack.push(Frame {
                    delim: Some((c, n)),
                    content: Vec::new(),
                });
            } else {
                push_text(&mut top.content, &c.to_string().repeat(n));
            }
            continue;
        }
        let depth = base_depth + stack.len();
        let top = stack.last_mut().ok_or(Rule::UnclosedEmphasis)?;
        match items.get(i) {
            Some(Item::Tok(Tok::Ch { c, .. })) => push_text(&mut top.content, &c.to_string()),
            Some(Item::Tok(Tok::Code { text, .. })) => {
                top.content.push(Inline::Code { text: text.clone() })
            }
            Some(Item::Tok(Tok::Nl { .. })) => top.content.push(Inline::SoftBreak),
            Some(Item::Link(toks, url)) => {
                if depth > MAX_INLINE_DEPTH {
                    return Err(Rule::TooDeep);
                }
                let inner = toks.iter().cloned().map(Item::Tok).collect();
                let content = emphasis(inner, depth)?;
                top.content.push(Inline::Link {
                    content,
                    url: url.clone(),
                });
            }
            None => {}
        }
        i += 1;
    }
    if stack.len() != 1 {
        return Err(Rule::UnclosedEmphasis);
    }
    Ok(stack.pop().map(|f| f.content).unwrap_or_default())
}

// ----------------------------------------------------------------- checks

/// Every Text and every URL, outside Code.
fn check_inlines(content: &[Inline]) -> Result<(), Failure> {
    for node in content {
        match node {
            Inline::Text { text } => no_markup(text).map_err(|rule| (rule, text.clone()))?,
            Inline::Emphasis { content } | Inline::Strong { content } => check_inlines(content)?,
            Inline::Link { content, url } => {
                no_markup(url.as_str()).map_err(|rule| (rule, url.as_str().to_owned()))?;
                check_inlines(content)?;
            }
            Inline::Code { .. } | Inline::SoftBreak => {}
        }
    }
    Ok(())
}

/// The block's text read across its inline nodes, Code and soft breaks as a
/// space, so markup split across emphasis is seen whole.
fn flatten(content: &[Inline], out: &mut String) {
    for node in content {
        match node {
            Inline::Text { text } => out.push_str(text),
            Inline::Emphasis { content }
            | Inline::Strong { content }
            | Inline::Link { content, .. } => flatten(content, out),
            Inline::Code { .. } | Inline::SoftBreak => out.push(' '),
        }
    }
}

/// Every string a TextBlock shows a reader, for the email and phone net:
/// each block's text read across its nodes with Code included, and every URL.
pub(crate) fn net_strings(block: &TextBlock) -> Vec<String> {
    let (mut out, urls) = shown_strings(block);
    out.extend(urls);
    out
}

/// What a TextBlock shows a reader, as two lists: each block's text read
/// across its nodes with Code included, and every link URL.
pub(crate) fn shown_strings(block: &TextBlock) -> (Vec<String>, Vec<String>) {
    fn walk(content: &[Inline], flat: &mut String, urls: &mut Vec<String>) {
        for node in content {
            match node {
                Inline::Text { text } | Inline::Code { text } => flat.push_str(text),
                Inline::Emphasis { content } | Inline::Strong { content } => {
                    walk(content, flat, urls);
                }
                Inline::Link { content, url } => {
                    urls.push(url.as_str().to_owned());
                    walk(content, flat, urls);
                }
                Inline::SoftBreak => flat.push(' '),
            }
        }
    }
    let mut out = Vec::new();
    let mut urls = Vec::new();
    for node in &block.nodes {
        let parts: Vec<&Vec<Inline>> = match node {
            Node::Paragraph { content } | Node::Heading { content, .. } => vec![content],
            Node::List { items, .. } => items.iter().collect(),
        };
        for content in parts {
            let mut flat = String::new();
            walk(content, &mut flat, &mut urls);
            out.push(flat);
        }
    }
    (out, urls)
}

// --------------------------------------------------------------- printer

/// Prints nodes back to the Markdown subset in canonical form: emphasis as
/// `*…*`, strong as `**…**`, bullets as `- `, numbers from `1.`, blocks
/// separated by a blank line, and every character that would be syntax
/// escaped. For any tree [`parse_text`] returns,
/// `parse_text(&to_subset_markdown(t.nodes()))` gives the same tree.
pub fn to_subset_markdown(nodes: &[Node]) -> String {
    let mut p = Printer {
        out: String::new(),
        line_start: true,
        heading: false,
    };
    for (n, node) in nodes.iter().enumerate() {
        if n > 0 {
            p.out.push_str("\n\n");
        }
        match node {
            Node::Paragraph { content } => {
                p.begin_line("");
                p.inlines(content);
            }
            Node::Heading { level, content } => {
                p.begin_line(&"#".repeat(usize::from(*level)));
                p.out.push(' ');
                p.heading = true;
                p.inlines(content);
                p.heading = false;
            }
            Node::List { ordered, items } => {
                for (k, item) in items.iter().enumerate() {
                    if k > 0 {
                        p.out.push('\n');
                    }
                    let marker: Cow<'_, str> = if *ordered {
                        Cow::Owned(format!("{}. ", k + 1))
                    } else {
                        Cow::Borrowed("- ")
                    };
                    p.begin_line(&marker);
                    p.inlines(item);
                }
            }
        }
    }
    p.out
}

struct Printer {
    out: String,
    line_start: bool,
    heading: bool,
}

/// Characters escaped when they start a line, so the line keeps its kind.
const LINE_START: &[char] = &['#', '-', '+', '>', '=', '~'];

impl Printer {
    fn begin_line(&mut self, prefix: &str) {
        self.out.push_str(prefix);
        self.line_start = true;
    }

    fn inlines(&mut self, content: &[Inline]) {
        for (k, node) in content.iter().enumerate() {
            match node {
                Inline::Text { text } => {
                    let before_link = matches!(content.get(k + 1), Some(Inline::Link { .. }));
                    self.text(text, before_link);
                }
                Inline::Emphasis { content } => {
                    self.raw("*");
                    self.inlines(content);
                    self.raw("*");
                }
                Inline::Strong { content } => {
                    self.raw("**");
                    self.inlines(content);
                    self.raw("**");
                }
                Inline::Code { text } => {
                    // The shortest backtick run the content doesn't hold, as
                    // CommonMark chooses; never three or more at a line start
                    // for any code span the parser accepts there.
                    let mut runs = std::collections::BTreeSet::new();
                    let mut run = 0usize;
                    for c in text.chars().chain(std::iter::once(' ')) {
                        if c == '`' {
                            run += 1;
                        } else if run > 0 {
                            runs.insert(run);
                            run = 0;
                        }
                    }
                    let longest = (1..).find(|n| !runs.contains(n)).unwrap_or(1) - 1;
                    let fence = "`".repeat(longest + 1);
                    self.raw(&fence);
                    self.out.push_str(text);
                    self.raw(&fence);
                }
                Inline::Link { content, url } => {
                    self.raw("[");
                    self.inlines(content);
                    self.raw("](");
                    self.out.push_str(url.as_str());
                    self.out.push(')');
                }
                Inline::SoftBreak => {
                    self.out.push('\n');
                    self.line_start = true;
                }
            }
        }
    }

    fn raw(&mut self, s: &str) {
        self.out.push_str(s);
        self.line_start = false;
    }

    fn text(&mut self, text: &str, before_link: bool) {
        let chars: Vec<char> = text.chars().collect();
        // An ordered-marker look-alike at the start of a line: escape the
        // `.` or `)` after the leading digits.
        let marker_at = if self.line_start {
            let digits = chars.iter().take_while(|c| c.is_ascii_digit()).count();
            (digits > 0 && matches!(chars.get(digits), Some('.' | ')'))).then_some(digits)
        } else {
            None
        };
        for (k, &c) in chars.iter().enumerate() {
            let escape = match c {
                '\\' | '`' | '*' | '[' | ']' => true,
                '_' => {
                    let prev = k.checked_sub(1).and_then(|p| chars.get(p));
                    let next = chars.get(k + 1);
                    !(prev.is_some_and(|p| p.is_alphanumeric())
                        && next.is_some_and(|n| n.is_alphanumeric()))
                }
                '#' if self.heading => true,
                '!' => before_link && k + 1 == chars.len(),
                _ => (k == 0 && self.line_start && LINE_START.contains(&c)) || marker_at == Some(k),
            };
            if escape {
                self.out.push('\\');
            }
            self.out.push(c);
        }
        if !chars.is_empty() {
            self.line_start = false;
        }
    }
}
