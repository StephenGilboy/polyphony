//! Which Source labels are known (D-450): those on published Lessons and
//! the config's. Worked out at every call, never stored, as Themes are
//! (`themes.rs`): publishing a Lesson makes its label known, and withdrawing
//! the last Lesson with one makes it new again.
//!
//! A label names a project, so a new one needs the Owner's own box beside
//! the publish box, and so does one that no public Lesson shows yet.
//! [`label_check`] is that rule, for [`crate::publish`] and for the Worker.
//! One label spelled two ways can't be mended once published, so another
//! spelling of a known label is refused ([`LabelCheck::SameAs`]).

use std::collections::BTreeSet;

use crate::audience::Audience;
use crate::config::{RepertoireConfig, SourceLabel};
use crate::error::{RepertoireError, Rule};
use crate::limits::{MAX_CLOSE_LABELS, MAX_NEW_LABEL_CHARS};
use crate::sites::BoxKind;
use crate::themes::{Closeness, words_close};

/// The Source labels on published Lessons, as the Worker counted them.
#[derive(Debug, Clone, Copy, Default)]
pub struct LabelsInUse<'a> {
    /// Those on any Lesson the caller may see, most used first.
    pub all: &'a [SourceLabel],
    /// Those on public Lessons.
    pub public: &'a [SourceLabel],
}

/// The known labels: `used` in the order given, then the config's
/// `source_labels`, each once.
pub fn known_labels(config: &RepertoireConfig, used: &[SourceLabel]) -> Vec<SourceLabel> {
    let mut seen = BTreeSet::new();
    used.iter()
        .chain(config.source_labels())
        .filter(|l| seen.insert(l.as_str()))
        .cloned()
        .collect()
}

/// What is close to a label that is not known. `L` names another Proposal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewLabel<L> {
    /// Up to three known labels close to it, best first.
    pub close_to: Vec<SourceLabel>,
    /// Up to three other Proposals with the same new label or a close new
    /// one, best first.
    pub also_new_on: Vec<L>,
    /// How many more Proposals do.
    pub also_new_on_more: usize,
}

/// `None` when `known` ([`known_labels`]) holds `label`; otherwise the known
/// labels close to it, and the Proposals in `beside` on which it, or a close
/// one, is new too.
pub fn new_label<L: Copy>(
    label: &SourceLabel,
    known: &[SourceLabel],
    beside: &[(L, &SourceLabel)],
) -> Option<NewLabel<L>> {
    if known.contains(label) {
        return None;
    }
    let mut also: Vec<(Closeness, L)> = beside
        .iter()
        .filter(|(_, o)| !known.contains(o))
        .filter_map(|(at, o)| Some((closeness(label, o)?, *at)))
        .collect();
    also.sort_by_key(|(c, _)| *c);
    Some(NewLabel {
        close_to: close_labels(label, known).into_iter().cloned().collect(),
        also_new_on_more: also.len().saturating_sub(MAX_CLOSE_LABELS),
        also_new_on: also
            .into_iter()
            .take(MAX_CLOSE_LABELS)
            .map(|(_, at)| at)
            .collect(),
    })
}

/// Up to three of `others` close to `label`, best first; equally close ones
/// keep their order.
pub fn close_labels<'a>(label: &SourceLabel, others: &'a [SourceLabel]) -> Vec<&'a SourceLabel> {
    let mut close: Vec<(Closeness, &SourceLabel)> = others
        .iter()
        .filter_map(|o| Some((closeness(label, o)?, o)))
        .collect();
    close.sort_by_key(|(c, _)| *c);
    close.truncate(MAX_CLOSE_LABELS);
    close.into_iter().map(|(_, o)| o).collect()
}

/// How a Source label stands among the known ones.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceStatus {
    /// A public Lesson or the config shows it.
    Known,
    /// It is in use, but nothing public shows it yet.
    NotPublic,
    /// It is not known.
    New,
    /// It is this known label, spelled another way. One in use already never
    /// is, however it is spelled.
    SameAs(SourceLabel),
}

impl SourceStatus {
    /// The box this label needs before a Lesson with it is published under
    /// `audience`. [`SourceStatus::SameAs`] needs none: no box helps it.
    pub fn needs(&self, audience: Audience) -> Option<BoxKind> {
        let kind = match self {
            Self::NotPublic => BoxKind::NotPublic,
            Self::New => BoxKind::New,
            Self::Known | Self::SameAs(_) => return None,
        };
        Some(kind).filter(|k| k.asked_for(audience))
    }
}

/// How `label` stands among the labels `in_use` and the config's.
pub fn source_status(
    config: &RepertoireConfig,
    label: &SourceLabel,
    in_use: LabelsInUse<'_>,
) -> SourceStatus {
    if shown_publicly(config, label, in_use.public) {
        return SourceStatus::Known;
    }
    if in_use.all.contains(label) {
        return SourceStatus::NotPublic;
    }
    let spelled = |list: &[SourceLabel]| list.iter().find(|l| same_label(l, label)).cloned();
    spelled(in_use.public)
        .or_else(|| spelled(in_use.all))
        .or_else(|| spelled(config.source_labels()))
        .map_or(SourceStatus::New, SourceStatus::SameAs)
}

/// What publishing a Lesson with a label needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LabelCheck {
    /// Nothing: readers of the chosen Audience can see it already, or the
    /// config names it.
    Known,
    /// The Owner's box for the label.
    Confirm,
    /// Never: it is this known label, spelled another way.
    SameAs(SourceLabel),
}

/// What publishing under `audience` needs for `label`, by its
/// [`source_status`]. A label that only Lessons for the Owner carry is known
/// for another one of those, and must be confirmed for any wider Audience.
/// This doesn't say which kind of box is needed: [`SourceStatus::needs`] does.
pub fn label_check(
    config: &RepertoireConfig,
    label: &SourceLabel,
    audience: Audience,
    in_use: LabelsInUse<'_>,
) -> LabelCheck {
    let status = source_status(config, label, in_use);
    let needs = status.needs(audience);
    match (status, needs) {
        (SourceStatus::SameAs(known), _) => LabelCheck::SameAs(known),
        (_, Some(_)) => LabelCheck::Confirm,
        (_, None) => LabelCheck::Known,
    }
}

/// Why a label can't be proposed, beside what both nets say.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LabelRefusal {
    /// It is new and not in a new label's shape.
    Shape(RepertoireError),
    /// It is this known label, spelled another way.
    SameAs(SourceLabel),
}

/// Whether a Proposal may carry `label` (D-450): a known one may, whatever
/// its shape. A new one is not another spelling of a known one, and is 1 to
/// [`MAX_NEW_LABEL_CHARS`] ASCII letters, digits, single spaces and
/// `. - & '`, with a letter or digit at both ends and no `www.` in it. So it
/// can't pass for another in a different script, and its box can name it
/// whole.
pub fn new_label_fits(
    config: &RepertoireConfig,
    label: &SourceLabel,
    used: &[SourceLabel],
) -> Result<(), LabelRefusal> {
    let known = known_labels(config, used);
    if known.contains(label) {
        return Ok(());
    }
    if let Some(other) = known.iter().find(|l| same_label(l, label)) {
        return Err(LabelRefusal::SameAs(other.clone()));
    }
    shape(label.as_str())
        .map_err(|rule| LabelRefusal::Shape(RepertoireError::new("$.source_label", rule)))
}

fn shape(label: &str) -> Result<(), Rule> {
    if label.chars().count() > MAX_NEW_LABEL_CHARS {
        return Err(Rule::TooLong);
    }
    let plain = |c: char| c.is_ascii_alphanumeric();
    let ends = label.starts_with(plain) && label.ends_with(plain);
    let middle = label.chars().all(|c| plain(c) || " .-&'".contains(c)) && !label.contains("  ");
    if ends && middle && !label.to_ascii_lowercase().contains("www.") {
        Ok(())
    } else {
        Err(Rule::LabelShape)
    }
}

/// Whether a public Lesson or the config shows `label` already.
pub(crate) fn shown_publicly(
    config: &RepertoireConfig,
    label: &SourceLabel,
    public: &[SourceLabel],
) -> bool {
    config.source_labels().contains(label) || public.contains(label)
}

/// Whether two labels are one, written differently: their letters and digits
/// are equal, whatever the capitals, spaces and marks. A label with no
/// letter or digit is only itself.
pub(crate) fn same_label(a: &SourceLabel, b: &SourceLabel) -> bool {
    let bare = |l: &SourceLabel| -> String {
        l.as_str()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    };
    let bare_a = bare(a);
    a == b || (!bare_a.is_empty() && bare_a == bare(b))
}

/// How close two labels are, by the words of Themes: a label's are its runs
/// of ASCII letters and digits, lower-cased.
fn closeness(a: &SourceLabel, b: &SourceLabel) -> Option<Closeness> {
    if a == b {
        return Some(Closeness::Same);
    }
    if same_label(a, b) {
        return Some(Closeness::SameWords);
    }
    let (a, b) = (a.as_str().to_lowercase(), b.as_str().to_lowercase());
    let (x, y) = (words(&a), words(&b));
    if x.is_empty() || y.is_empty() {
        return None;
    }
    words_close(&x, &y)
}

fn words(lowered: &str) -> Vec<&str> {
    lowered
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect()
}
