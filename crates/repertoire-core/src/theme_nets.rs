//! Both nets over the Themes the config doesn't name (D-401, B23). Such a
//! Theme is an agent's words: it is shown in the Owner's form and, once its
//! Lesson is published, in every list of Themes. One the config names is the
//! Owner's, and with those alone nothing here runs.
//!
//! Each new Theme is checked alone, then the Themes together: a phrase can
//! be split across Themes, or between Themes and the title, and a private
//! term across Themes. The configured ones take part there, so a new Theme
//! can't complete a phrase with one. Themes are not joined with the longer
//! fields: `prompts` beside an honest sentence would refuse too much.

use crate::config::{RepertoireConfig, Theme};
use crate::error::{Problems, RepertoireError, Rule, index};
use crate::injection::injection_net;
use crate::lesson::NetInput;
use crate::shareable::shareable_theme;

/// One piece of a joined check: its text, and whether it is a new Theme.
type Piece = (String, bool);

/// Runs both nets over `themes`, naming a Theme by its place, or `$.themes`
/// for something only several of them, or one and the `title`, spell.
pub(crate) fn theme_nets(
    p: &mut Problems,
    themes: &[Theme],
    title: &str,
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
) {
    let terms: Vec<&str> = config.private_terms().iter().map(|t| t.as_str()).collect();
    let instructs = |text: &str| injection_net(text, nets);
    let shares = |text: &str| shareable_theme(text, &terms);
    let written: Vec<Piece> = themes
        .iter()
        .map(|t| (t.as_str().to_owned(), !config.names(t)))
        .collect();
    // Read as words: `new-instructions` is the phrase `new instructions`.
    let mut spoken: Vec<Piece> = written
        .iter()
        .map(|(t, new)| (t.replace('-', " "), *new))
        .collect();
    let alone = each(p, &spoken, instructs);
    spoken.push((title.to_owned(), false));
    if alone {
        together(p, &spoken, instructs);
    }
    if each(p, &written, shares) {
        together(p, &written, shares);
    }
}

/// `check` over each new piece alone; whether all pass.
fn each(p: &mut Problems, pieces: &[Piece], check: impl Fn(&str) -> Result<(), Rule>) -> bool {
    let mut ok = true;
    for (i, (text, _)) in pieces.iter().enumerate().filter(|(_, (_, new))| *new) {
        if let Err(rule) = check(text) {
            p.push(RepertoireError::new(index("$.themes", i), rule));
            ok = false;
        }
    }
    ok
}

/// `check` over the pieces joined, in every order and with any of them left
/// out, so nothing between two halves hides a split. Refused only for what a
/// new Theme is part of: what the rest spell without it passes, as it does
/// in a Proposal that has no new Theme.
fn together(p: &mut Problems, pieces: &[Piece], check: impl Fn(&str) -> Result<(), Rule>) {
    let joined = |order: &[usize]| {
        let texts: Vec<&str> = order.iter().map(|i| pieces[*i].0.as_str()).collect();
        check(&texts.join(" "))
    };
    for order in orders(pieces.len()) {
        let rest: Vec<usize> = order.iter().copied().filter(|i| !pieces[*i].1).collect();
        // Without a new Theme in it there is nothing to refuse.
        if rest.len() < order.len()
            && let Err(rule) = joined(&order)
            && joined(&rest).is_ok()
        {
            p.push(RepertoireError::new("$.themes", rule));
            return;
        }
    }
}

/// Every order of every choice from `0..n`, the shorter first: 65 for three
/// Themes and a title.
fn orders(n: usize) -> Vec<Vec<usize>> {
    let mut out = vec![Vec::new()];
    let mut from = 0;
    while from < out.len() {
        for i in (0..n)
            .filter(|i| !out[from].contains(i))
            .collect::<Vec<_>>()
        {
            let mut longer = out[from].clone();
            longer.push(i);
            out.push(longer);
        }
        from += 1;
    }
    out
}
