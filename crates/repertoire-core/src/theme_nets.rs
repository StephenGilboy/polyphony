//! Both nets over the Themes and the Source label the config doesn't name
//! (D-401, D-450, B23). Those are an agent's words: they are shown in the
//! Owner's form and, once their Lesson is published, wherever Themes and
//! Source labels are. One the config names is the Owner's, and with those
//! alone nothing here runs.
//!
//! Each new one is checked alone, then all of them together: a phrase can be
//! split across the Themes, the label and the title, and a private term
//! across the Themes and the label. The configured ones take part there, so a
//! new one can't complete a phrase with one. They are not joined with the
//! longer fields: `prompts` beside an honest sentence would refuse too much.

use crate::config::{RepertoireConfig, SourceLabel, Theme};
use crate::error::{Problems, RepertoireError, Rule, index};
use crate::injection::injection_net;
use crate::lesson::NetInput;
use crate::shareable::{Terms, marks_as_spaces, shareable_name};

const LABEL: &str = "$.source_label";

/// One piece of a joined check.
#[derive(Clone)]
struct Piece {
    text: String,
    /// Where it is, for one the config doesn't name; none for the Owner's own
    /// words and for the title, which the field checks have read.
    new_at: Option<String>,
}

/// Runs both nets over `themes` and `label`, naming a new one by its place.
/// Something only several of them, or one and the `title`, spell is named at
/// the label if a new label is part of it, and else at `$.themes`.
pub(crate) fn name_nets(
    p: &mut Problems,
    themes: &[Theme],
    label: Option<&SourceLabel>,
    title: &str,
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
) {
    let mut written: Vec<Piece> = themes
        .iter()
        .enumerate()
        .map(|(i, t)| Piece {
            text: t.as_str().to_owned(),
            new_at: (!config.names(t)).then(|| index("$.themes", i)),
        })
        .collect();
    // Read as words: `new-instructions` is the phrase `new instructions`.
    let mut spoken: Vec<Piece> = written.iter().map(Piece::spoken).collect();
    spoken.push(Piece {
        text: title.to_owned(),
        new_at: None,
    });
    if let Some(l) = label {
        written.push(Piece {
            text: l.as_str().to_owned(),
            new_at: (!config.source_labels().contains(l)).then(|| LABEL.to_owned()),
        });
    }
    if written.iter().all(|piece| piece.new_at.is_none()) {
        return;
    }

    let instructs = |text: &str| injection_net(text, nets);
    // A label is read as written too: marks may matter in it. The second
    // reading is needed only where it has some.
    let mut readings: Vec<Vec<Piece>> = Vec::new();
    match label.and_then(|_| written.last()) {
        None => readings.push(spoken),
        Some(l) => {
            let words = l.spoken();
            let marked = words.text != l.text;
            readings.push([spoken.as_slice(), &[words]].concat());
            if marked {
                readings.push([spoken.as_slice(), std::slice::from_ref(l)].concat());
            }
        }
    }
    if readings.iter().all(|r| each(p, r, instructs)) {
        let _ = readings.iter().all(|r| together(p, r, instructs));
    }

    let terms: Vec<&str> = config.private_terms().iter().map(|t| t.as_str()).collect();
    let terms = Terms::new(&terms);
    let shares = |text: &str| shareable_name(text, &terms);
    if each(p, &written, shares) {
        together(p, &written, shares);
    }
}

impl Piece {
    fn spoken(&self) -> Self {
        Self {
            text: marks_as_spaces(&self.text),
            new_at: self.new_at.clone(),
        }
    }
}

/// `check` over each new piece alone; whether all pass.
fn each(p: &mut Problems, pieces: &[Piece], check: impl Fn(&str) -> Result<(), Rule>) -> bool {
    let mut ok = true;
    for piece in pieces {
        if let Some(at) = &piece.new_at
            && let Err(rule) = check(&piece.text)
        {
            p.push(RepertoireError::new(at.as_str(), rule));
            ok = false;
        }
    }
    ok
}

/// `check` over the pieces joined, in every order and with any of them left
/// out, so nothing between two halves hides a split; whether all pass.
/// Refused only for what a new piece is part of: what the rest spell without
/// it passes, as it does in a Proposal that has no new one.
fn together(p: &mut Problems, pieces: &[Piece], check: impl Fn(&str) -> Result<(), Rule>) -> bool {
    let new = |i: &usize| pieces[*i].new_at.is_some();
    let joined = |order: &[usize]| {
        let texts: Vec<&str> = order.iter().map(|i| pieces[*i].text.as_str()).collect();
        check(&texts.join(" "))
    };
    for order in orders(pieces.len()) {
        let rest: Vec<usize> = order.iter().copied().filter(|i| !new(i)).collect();
        // One piece alone is `each`'s, and without a new one there is
        // nothing to refuse.
        if order.len() > 1
            && rest.len() < order.len()
            && let Err(rule) = joined(&order)
            && joined(&rest).is_ok()
        {
            let label = order
                .iter()
                .any(|i| pieces[*i].new_at.as_deref() == Some(LABEL));
            p.push(RepertoireError::new(
                if label { LABEL } else { "$.themes" },
                rule,
            ));
            return false;
        }
    }
    true
}

/// Every order of every choice from `0..n`, the shorter first: 326 for three
/// Themes, a title and a label.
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
