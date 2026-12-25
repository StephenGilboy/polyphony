//! Which Themes a caller is shown (D-401): those on the published Lessons
//! they may see, then the config's. Worked out at every call, never stored,
//! so approving a Lesson adds its Themes and withdrawing the last Lesson
//! with one removes it, with nothing to keep in step.
//!
//! A Theme on that list is known; any other is new. [`new_themes`] says
//! which of a Proposal's Themes are new and which others are close to each,
//! so one topic doesn't end up under five spellings. Closeness is about
//! spelling only: `ci` and `continuous-integration` are not close, and now
//! and then two unrelated words are.

use std::collections::BTreeSet;

use crate::config::{RepertoireConfig, Theme};
use crate::limits::MAX_CLOSE_THEMES;

/// The Themes on published Lessons, as the Worker counted them: what a form
/// needs to mark a Theme as new or as not public yet.
#[derive(Debug, Clone, Copy, Default)]
pub struct ThemesInUse<'a> {
    /// Those on any Lesson the caller may see, most used first.
    pub all: &'a [Theme],
    /// Those on public Lessons.
    pub public: &'a [Theme],
}

/// The known Themes: `used` in the order given (the Worker counts them over
/// the Lessons the caller's `search_scope` names, most used first), then the
/// config's `themes`, then its `security_themes`, each once.
pub fn known_themes(config: &RepertoireConfig, used: &[Theme]) -> Vec<Theme> {
    let mut seen = BTreeSet::new();
    used.iter()
        .chain(config.themes())
        .chain(config.security_themes())
        .filter(|t| seen.insert(*t))
        .cloned()
        .collect()
}

/// A Theme that is not known, and what is close to it. `L` names another
/// Proposal: its number in a form, or its reference.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewTheme<L> {
    /// Its place among the Proposal's Themes, from 1.
    pub position: usize,
    /// The Theme.
    pub theme: Theme,
    /// Up to three known Themes close to it, best first.
    pub close_to: Vec<Theme>,
    /// Up to three other Proposals that carry the same new Theme or a close
    /// new one, best first, each with that Theme.
    pub also_new_on: Vec<(L, Theme)>,
    /// How many more Proposals do.
    pub also_new_on_more: usize,
}

/// Those of a Proposal's `themes` that `known` ([`known_themes`]) doesn't
/// hold, in their order, each with the known Themes close to it and the
/// Proposals in `beside` (the others in the same form, import batch or list
/// page) on which it, or a close one, is new too.
pub fn new_themes<L: Copy>(
    themes: &[Theme],
    known: &[Theme],
    beside: &[(L, &[Theme])],
) -> Vec<NewTheme<L>> {
    let is_new = |t: &&Theme| !known.contains(*t);
    themes
        .iter()
        .enumerate()
        .filter(|(_, t)| is_new(t))
        .map(|(i, theme)| {
            let mut also: Vec<(Closeness, L, &Theme)> = beside
                .iter()
                .filter_map(|(label, others)| {
                    others
                        .iter()
                        .filter(is_new)
                        .filter_map(|o| Some((closeness(theme, o)?, *label, o)))
                        .min_by_key(|(c, ..)| *c)
                })
                .collect();
            also.sort_by_key(|(c, ..)| *c);
            NewTheme {
                position: i + 1,
                theme: theme.clone(),
                close_to: close_themes(theme, known).into_iter().cloned().collect(),
                also_new_on_more: also.len().saturating_sub(MAX_CLOSE_THEMES),
                also_new_on: also
                    .into_iter()
                    .take(MAX_CLOSE_THEMES)
                    .map(|(_, label, o)| (label, o.clone()))
                    .collect(),
            }
        })
        .collect()
}

/// Up to three of `others` close to `theme`, best first; equally close ones
/// keep their order.
pub fn close_themes<'a>(theme: &Theme, others: &'a [Theme]) -> Vec<&'a Theme> {
    let mut close: Vec<(Closeness, &Theme)> = others
        .iter()
        .filter_map(|o| Some((closeness(theme, o)?, o)))
        .collect();
    close.sort_by_key(|(c, _)| *c);
    close.truncate(MAX_CLOSE_THEMES);
    close.into_iter().map(|(_, o)| o).collect()
}

/// How close two Themes, or two Source labels, are, best first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Closeness {
    /// The very same one.
    Same,
    /// The same words in any order, or the same letters without hyphens.
    SameWords,
    /// One holds every word of the other.
    Holds,
    /// They share a word of three letters or more.
    SharedWord,
}

fn closeness(a: &Theme, b: &Theme) -> Option<Closeness> {
    if a == b {
        return Some(Closeness::Same);
    }
    words_close(&words(a), &words(b))
}

/// How close two lists of lower-case words are; never [`Closeness::Same`].
pub(crate) fn words_close(x: &[&str], y: &[&str]) -> Option<Closeness> {
    let holds =
        |all: &[&str], part: &[&str]| part.iter().all(|p| all.iter().any(|w| same_word(w, p)));
    let shares = || {
        x.iter().any(|w| {
            y.iter()
                .any(|v| w.len().min(v.len()) >= 3 && same_word(w, v))
        })
    };
    match (holds(x, y), holds(y, x)) {
        (true, true) => Some(Closeness::SameWords),
        // Written as one word, only the whole counts: by its first letters
        // `contextlimits` would be the same Theme as `context`.
        _ if stem(&x.concat()) == stem(&y.concat()) => Some(Closeness::SameWords),
        (true, false) | (false, true) => Some(Closeness::Holds),
        (false, false) => shares().then_some(Closeness::SharedWord),
    }
}

/// Whether `theme` names the topic of `other`, respelled or with words
/// added: it holds every word of it, or a run of its whole words, written as
/// one, is the other written as one (`datahandling-rules`, `data-handling`).
/// Joined forms are compared for equality only: by its first letters
/// `release-notes` would hold `release-integrity`.
pub(crate) fn holds_theme(theme: &Theme, other: &Theme) -> bool {
    let (all, part) = (words(theme), words(other));
    let joined = stem(&part.concat());
    part.iter().all(|p| all.iter().any(|w| same_word(w, p)))
        || runs(&all).any(|run| stem(&run.concat()) == joined)
}

/// Every run of neighbours in `words`.
pub(crate) fn runs<'a, 'w>(words: &'a [&'w str]) -> impl Iterator<Item = &'a [&'w str]> {
    (0..words.len()).flat_map(move |i| (i + 1..=words.len()).map(move |j| &words[i..j]))
}

fn words(theme: &Theme) -> Vec<&str> {
    theme
        .as_str()
        .split('-')
        .filter(|w| !w.is_empty())
        .collect()
}

/// Two words are the same when what [`stem`] leaves is equal, or the shorter
/// has five letters or more and starts the longer (`deploy`, `deployment`),
/// or both have six or more and are one typing slip apart. So are two whose
/// letters look alike (`h0st`), and two with a slip in their ending, or one
/// that cutting it off left too short to see ([`misspelt`]).
pub(crate) fn same_word(a: &str, b: &str) -> bool {
    if stem(&look_alike(a)) == stem(&look_alike(b)) || misspelt(a, b) {
        return true;
    }
    let (a, b) = (stem(a), stem(b));
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    short == long
        || (short.len() >= 5 && long.starts_with(&short))
        || (short.len() >= 6 && one_slip(short.as_bytes(), long.as_bytes()))
}

/// A word without its ending, so that forms of one word meet: `-es` or one
/// `-s`, then `-ing` or `-ed`, then a last `-e`, then a doubled last letter
/// made one, then a last `-y` after a consonant made `-i`. Never shown.
/// `reading.rs` has a rougher one for whole texts; it parts `policy` from
/// `policies`, which here would leave both in the list unmarked.
fn stem(word: &str) -> String {
    let mut w = word;
    if let Some(rest) = w.strip_suffix("es").filter(|r| r.len() >= 3) {
        w = rest;
    } else if let Some(rest) = w
        .strip_suffix('s')
        .filter(|r| r.len() >= 3 && !r.ends_with('s'))
    {
        w = rest;
    }
    if let Some(rest) = ["ing", "ed"]
        .iter()
        .find_map(|e| w.strip_suffix(e).filter(|r| r.len() >= 3))
    {
        w = rest;
    }
    w = w.strip_suffix('e').filter(|r| r.len() >= 3).unwrap_or(w);
    if let [_, _, .., a, b] = w.as_bytes()
        && a == b
        && b.is_ascii_alphabetic()
    {
        w = &w[..w.len() - 1];
    }
    match w.as_bytes() {
        [_, .., before, b'y'] if !b"aeiou".contains(before) => format!("{}i", &w[..w.len() - 1]),
        _ => w.to_owned(),
    }
}

/// Whether two words of six letters or more, endings and all, are one typing
/// slip apart. One letter changed for another doesn't count while both keep
/// an ending, because `hosting` and `posting`, or `batches` and `patches`,
/// are two topics; a digit for a letter does.
fn misspelt(a: &str, b: &str) -> bool {
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    if short.len() < 6 || !one_slip(short.as_bytes(), long.as_bytes()) {
        return false;
    }
    let ending = |w: &str| stem(w).len() < w.len();
    let changed = |(x, y): &(u8, u8)| x != y;
    let differ: Vec<(u8, u8)> = short.bytes().zip(long.bytes()).filter(changed).collect();
    match differ[..] {
        [(x, y)] if short.len() == long.len() => {
            !(ending(short) && ending(long)) || x.is_ascii_digit() != y.is_ascii_digit()
        }
        _ => true,
    }
}

/// `word` with characters that are easily read as another made one: `0` as
/// `o`, `1` and `l` as `i`, `5` as `s`. A word with fewer than three letters
/// is left alone: its digits are a number (`v10`, `s3`).
pub(crate) fn look_alike(word: &str) -> String {
    if word.bytes().filter(u8::is_ascii_alphabetic).count() < 3 {
        return word.to_owned();
    }
    word.chars()
        .map(|c| match c {
            '0' => 'o',
            '1' | 'l' => 'i',
            '5' => 's',
            c => c,
        })
        .collect()
}

/// Whether one letter added, dropped, changed or swapped with its neighbour
/// turns `short` into `long` (`short` is not the longer).
pub(crate) fn one_slip(short: &[u8], long: &[u8]) -> bool {
    let same = short.iter().zip(long).take_while(|(a, b)| a == b).count();
    let (s, l) = (&short[same..], &long[same..]);
    match long.len() - short.len() {
        0 => match (s, l) {
            ([a, b, s @ ..], [c, d, l @ ..]) if a == d && b == c => s == l,
            ([_, s @ ..], [_, l @ ..]) => s == l,
            _ => true,
        },
        1 => l.get(1..) == Some(s),
        _ => false,
    }
}
