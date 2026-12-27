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
use crate::page::{PageItem, SitePage, page_strings};
use crate::page_index::{PageIndex, Slot, SlotChange};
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

/// How much a reader gets: the words of the Blocks and the links in them,
/// from every string shown, with its path and whether it is a link's URL.
fn size(strings: Vec<(String, String, bool)>) -> String {
    let (mut words, mut links) = (0, 0);
    for (path, s, url) in strings {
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

/// Whether `c` is a dot or an `@`, or one of the marks that browsers read
/// or people see as one.
fn joins(c: char) -> bool {
    matches!(
        c,
        '.' | '@' | '\u{2024}' | '\u{2488}'
            ..='\u{249B}'
                | '\u{3002}'
                | '\u{FE52}'
                | '\u{FE6B}'
                | '\u{FF0E}'
                | '\u{FF20}'
                | '\u{FF61}'
    )
}

/// Whether `c` may stand in a name beside a dot: anything but a space and
/// the marks a sentence puts there. An accent written as its own character,
/// a symbol and an emoji all may.
fn in_a_name(c: char) -> bool {
    match c {
        '-' | '_' => true,
        '\u{2010}'..='\u{2027}' | '\u{2030}'..='\u{205E}' => false,
        '\u{A1}' | '\u{AB}' | '\u{BB}' | '\u{BF}' | '\u{3001}' | '\u{3008}'..='\u{3011}' => false,
        c => !c.is_whitespace() && !c.is_ascii_punctuation() && !joins(c),
    }
}

/// Whether part of `s` could be read as an address: a dot or `@` with a
/// name on each side.
fn like_an_address(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    chars
        .windows(3)
        .any(|w| matches!(w, [a, dot, b] if joins(*dot) && in_a_name(*a) && in_a_name(*b)))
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
        size(post_strings(post))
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

/// What happens to the home Slot, in the Owner's words. `holds` is whether
/// the Page asked about holds it now.
fn home_words(slug: &PostSlug, holds: bool, slots: &[SlotChange]) -> String {
    let moved = slots.iter().find(|c| c.slot == Slot::Home);
    match moved.map(|c| (c.from.as_ref(), c.to.as_ref())) {
        Some((None, Some(to))) if to == slug => "It becomes your home page.".to_owned(),
        Some((Some(from), Some(to))) if to == slug => format!(
            "It becomes your home page in place of the page \"{}\", which stays public.",
            from.as_str()
        ),
        Some(_) => "It stops being your home page, and no page takes its place.".to_owned(),
        None if holds => "It's your home page, and stays so.".to_owned(),
        None => "Your home page stays as it is.".to_owned(),
    }
}

/// The question before `page` is listed, given the index before it and the
/// Slots that move. `same_text` is a publish that only moves a Slot.
pub(crate) fn publish_page_question(
    previous: Option<&PageIndex>,
    page: &SitePage,
    same_text: bool,
    slots: &[SlotChange],
) -> String {
    let slug = page.slug();
    let before = previous.and_then(|p| p.entry(slug));
    let home = home_words(
        slug,
        before.is_some_and(|e| e.slot() == Some(Slot::Home)),
        slots,
    );
    let fixed = if same_text {
        format!(
            "Change your home page? Submit or Accept changes it now. Decline changes nothing. This page's text stays the same. {home}"
        )
    } else {
        let what = if before.is_some() {
            "It changes a page that is public now"
        } else if previous.is_some_and(|p| p.unpublished_entry(slug).is_some()) {
            "It brings back a page you took down"
        } else {
            "It's new"
        };
        let panels = page
            .blocks()
            .iter()
            .filter(|b| matches!(b, PageItem::Panel { .. }))
            .count();
        format!(
            "Publish this page on your site? Submit or Accept makes it public now. Decline changes nothing. {what}: {}, {}. {home}",
            size(page_strings(page)),
            counted(panels, "panel")
        )
    };
    finished(&fixed, slug, Some(page.title().as_str()))
}

/// The question before the Page listed under `slug` is taken down; `home`
/// is whether it holds the home Slot, and `page` is its text, if it could
/// be read.
pub fn unpublish_page_question(slug: &PostSlug, home: bool, page: Option<&SitePage>) -> String {
    let place = if home {
        "It's your home page, and no page takes its place."
    } else {
        "Your home page stays as it is."
    };
    let fixed = format!(
        "Take this page off your site? Submit or Accept takes it down now. Decline changes nothing. {place}"
    );
    finished(&fixed, slug, page.map(|p| p.title().as_str()))
}
