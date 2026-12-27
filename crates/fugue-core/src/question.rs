//! The Confirmation question (FUG-0018, D-462): what the Owner is asked, in
//! the connected app, before something the public sees changes.
//!
//! The words are Fugue's: what would happen, what the client's two buttons
//! do (Claude says Submit, Claude Code says Accept), the facts, the slug, and the title last, cut and quoted. The finished
//! message is what is checked, because a title that passes the form check
//! alone can fail it once a quote mark follows (`tel:` at the end). If it
//! fails, or the title looks like an address, the title is left out, so no
//! title can stop a publish and none shows as a link.

use counterpoint::check_form_text;

use crate::ids::{ContentHash, PostSlug};
use crate::index::{IndexEntry, PreviousEntry};
use crate::owner::post_strings;
use crate::post::Post;

/// The most characters of a title a question shows.
pub const MAX_QUESTION_TITLE_CHARS: usize = 80;

/// How many characters of a version a question shows: enough to tell two
/// stored versions apart, not a check (the call is bound to the whole hash).
const VERSION_SHOWN: usize = 8;

/// The Tools that need `fugue:write` and change what the public sees, or
/// delete for good: each asks first.
const ASKS: [&str; 5] = [
    "fugue.publish_post",
    "fugue.unpublish_post",
    "fugue.withdraw_version",
    "fugue.publish_page",
    "fugue.unpublish_page",
];

/// The Tools that need `fugue:write` and change nothing public.
const DOES_NOT_ASK: [&str; 5] = [
    "fugue.draft_post",
    "fugue.discard_draft",
    "fugue.restore_version",
    "fugue.draft_page",
    "fugue.discard_page_draft",
];

/// Whether `tool` asks the Owner before it changes anything, or none for a
/// Tool in neither list. A Tool that needs `fugue:write` must be in one.
pub fn asks_first(tool: &str) -> Option<bool> {
    if ASKS.contains(&tool) {
        Some(true)
    } else if DOES_NOT_ASK.contains(&tool) {
        Some(false)
    } else {
        None
    }
}

/// `n` of `one`, in words a person reads: `1 word`, `2 words`.
fn counted(n: usize, one: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {one}s")
    }
}

/// How much a reader gets: the words of its Blocks and the links in them.
fn size(post: &Post) -> String {
    let (mut words, mut links) = (0, 0);
    for (path, s, url) in post_strings(post) {
        if !path.starts_with("$.blocks") || path.ends_with(".id") || path.ends_with(".language") {
            continue;
        }
        if url {
            links += 1;
        } else {
            words += s.split_whitespace().count();
        }
    }
    format!("{}, {}", counted(words, "word"), counted(links, "link"))
}

/// Whether part of `s` could be read as an address: a dot (or one of the
/// marks browsers read as one) or `@` between two letters or digits.
fn like_an_address(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    chars.windows(3).any(|w| {
        matches!(w, [a, '.' | '@' | '\u{3002}' | '\u{FF0E}' | '\u{FF61}' | '\u{FF20}', b]
            if a.is_alphanumeric() && b.is_alphanumeric())
    })
}

/// The title as a question shows it: at most [`MAX_QUESTION_TITLE_CHARS`]
/// characters, on one line, with no double quote mark of its own.
fn shown_title(title: &str) -> String {
    let mut out: String = title
        .chars()
        .take(MAX_QUESTION_TITLE_CHARS)
        .map(|c| match c {
            '"'
            | '\u{201C}'..='\u{201F}'
            | '\u{2033}'
            | '\u{2036}'
            | '\u{301D}'..='\u{301F}'
            | '\u{FF02}' => '\'',
            c if c.is_whitespace() => ' ',
            c => c,
        })
        .collect();
    if title.chars().count() > MAX_QUESTION_TITLE_CHARS {
        out.push('\u{2026}');
    }
    out
}

/// `fixed` with the slug and, last, the title, if it may be shown.
fn finished(fixed: &str, slug: &PostSlug, title: Option<&str>) -> String {
    let alone = format!("{fixed} Its slug is \"{}\".", slug.as_str());
    let Some(title) = title else {
        return alone;
    };
    let whole = format!(
        "{fixed} Its slug is \"{}\" and its title is \"{}\".",
        slug.as_str(),
        shown_title(title)
    );
    if like_an_address(title) || check_form_text(&whole).is_err() {
        return format!("{alone} Its title isn't shown, because part of it looks like an address.");
    }
    whole
}

/// The question before `post` is listed as `entry`, given what the index
/// held for its slug before.
pub fn publish_question(
    previous: Option<PreviousEntry<'_>>,
    entry: &IndexEntry,
    post: &Post,
) -> String {
    let (what, feed_before) = match previous {
        None => ("It's new", None),
        Some(PreviousEntry::Listed(e)) => (
            "It changes a post that is public now",
            Some(e.feed_revision()),
        ),
        Some(PreviousEntry::Unpublished(e)) => (
            "It brings back a post you took down",
            Some(e.feed_revision()),
        ),
    };
    let feed = match feed_before {
        None => "It goes into the Feed.",
        Some(before) if before == entry.feed_revision() => "It keeps its place in the Feed.",
        Some(_) => "It goes into the Feed again.",
    };
    let fixed = format!(
        "Publish this post on your blog? Submit or Accept makes it public now. Decline changes nothing. {what}: {}. {feed}",
        size(post)
    );
    finished(&fixed, post.slug(), Some(post.title().as_str()))
}

/// The question before the Post listed under `slug` is taken down; `post` is
/// its text, if it could be read.
pub fn unpublish_question(slug: &PostSlug, post: Option<&Post>) -> String {
    finished(
        "Take this post off your blog? Submit or Accept takes it down now. Decline changes nothing. Its versions stay stored.",
        slug,
        post.map(|p| p.title().as_str()),
    )
}

/// The question before the stored `version` of `slug` is deleted; `post` is
/// its text, if it could be read.
pub fn withdraw_question(slug: &PostSlug, version: &ContentHash, post: Option<&Post>) -> String {
    let start: String = version.as_str().chars().take(VERSION_SHOWN).collect();
    let which = match post {
        Some(p) => format!(
            "It's revision {}, and its version starts with {start}.",
            p.revision().get()
        ),
        None => format!("Its version starts with {start}."),
    };
    let fixed = format!(
        "Delete this stored version of a post for good? Submit or Accept deletes it now. Decline changes nothing. It isn't public now. {which}"
    );
    finished(&fixed, slug, post.map(|p| p.title().as_str()))
}
