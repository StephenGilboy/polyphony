//! Which Evidence sites are known (D-451): those published Lessons link to
//! and the config's. Worked out at every call, never stored, as Themes and
//! Source labels are: publishing a Lesson makes the sites it links to known,
//! and withdrawing the last Lesson with one makes it new again.
//!
//! A new site may be a look-alike of a known one, so [`close_sites`] names
//! those it is close to. That is a hint for the person reading the name, not
//! a guard: the rule has known misses (REP-0021's plan lists them). The guard
//! is [`site_checks`], and [`widen_checks`] for a published Lesson: the Owner
//! confirms each such site by its name before a Lesson that links to it is
//! published, or shown to more people.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::audience::Audience;
use crate::config::{Host, RepertoireConfig};
use crate::error::Rule;
use crate::lesson::{ApprovedText, Evidence};
use crate::limits::MAX_CLOSE_SITES;
use crate::themes::{look_alike, one_slip, same_word};
use crate::url::HttpsUrl;

/// The site an Evidence link goes to: its host, with one leading `www.`
/// dropped when what is left still has a dot. A subdomain is a site of its
/// own, since on a shared host each one is another person's.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Site(String);

impl Site {
    /// The site's name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks a host name and reads it as a site; anything else is
    /// `not_a_host`.
    pub fn check(s: &str) -> Result<Self, Rule> {
        Host::check(s).map(|h| Self::of(&h))
    }

    /// The site of a host the config names.
    pub fn of(host: &Host) -> Self {
        Self::named(host.as_str())
    }

    /// The site a link goes to.
    pub fn of_link(link: &HttpsUrl) -> Self {
        Self::named(link.host())
    }

    fn named(host: &str) -> Self {
        let bare = host.strip_prefix("www.").filter(|rest| rest.contains('.'));
        Self(bare.unwrap_or(host).to_owned())
    }
}

/// The sites published Lessons link to, as the Worker counted them.
#[derive(Debug, Clone, Copy, Default)]
pub struct SitesInUse<'a> {
    /// Those of any Lesson the caller may see, most used first.
    pub all: &'a [Site],
    /// Those of public Lessons.
    pub public: &'a [Site],
}

/// The known sites: `used` in the order given, then the config's
/// `evidence_hosts`, each once.
pub fn known_sites(config: &RepertoireConfig, used: &[Site]) -> Vec<Site> {
    let mut seen = BTreeSet::new();
    used.iter()
        .cloned()
        .chain(config.evidence_hosts().iter().map(Site::of))
        .filter(|s| seen.insert(s.clone()))
        .collect()
}

/// A link to a site that is not known.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSite {
    /// The link's place among the Evidence, from 1.
    pub position: usize,
    /// Where it goes.
    pub site: Site,
    /// Up to three known sites close to it, best first.
    pub close_to: Vec<Site>,
}

/// The site of each link in `evidence`, with its place among the Evidence,
/// from 1.
pub(crate) fn linked_sites(evidence: &[Evidence]) -> impl Iterator<Item = (usize, Site)> {
    evidence.iter().enumerate().filter_map(|(i, e)| match e {
        Evidence::Link(link) => Some((i + 1, Site::of_link(link))),
        Evidence::Described(_) => None,
    })
}

/// Why a site needs the Owner's own box, which is also what a tick in that
/// box says yes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SiteKind {
    /// It is not known.
    New,
    /// It is known, but nothing public shows it.
    NotPublic,
}

/// The kind of a box, for a Source label too: one rule for both.
pub type BoxKind = SiteKind;

impl SiteKind {
    /// Whether a tick in a box of this kind is enough where `needed` is
    /// asked. The box for a new name says more than the other, so it covers
    /// both; the other never said that the name is new, or what it is close
    /// to.
    pub fn covers(self, needed: Self) -> bool {
        self == Self::New || needed == Self::NotPublic
    }

    /// Whether a name of this kind needs its box under `audience`: a new one
    /// always, and one that nothing public shows for any but the Owner's.
    pub(crate) fn asked_for(self, audience: Audience) -> bool {
        self == Self::New || audience != Audience::Owner
    }
}

/// A site with the kind of box it needs, or had when the Owner ticked it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SiteCheck {
    /// The site.
    pub site: Site,
    /// The kind of box.
    pub kind: SiteKind,
}

impl SiteCheck {
    /// Whether a tick in this box is enough for what `needed` asks: the same
    /// site, in a box of a kind that covers it ([`SiteKind::covers`]).
    pub fn covers(&self, needed: &Self) -> bool {
        self.site == needed.site && self.kind.covers(needed.kind)
    }
}

/// The sites of `text` that the Owner must confirm by name before it is
/// published under `audience`, each once, in the order of its links: one that
/// is not known, and for any Audience but the Owner's one that neither a
/// public Lesson nor the config shows.
pub fn site_checks(
    config: &RepertoireConfig,
    text: &ApprovedText,
    audience: Audience,
    in_use: SitesInUse<'_>,
) -> Vec<SiteCheck> {
    let known = known_sites(config, in_use.all);
    let public = known_sites(config, in_use.public);
    let mut seen = BTreeSet::new();
    linked_sites(&text.evidence)
        .map(|(_, site)| site)
        .filter(|s| !public.contains(s) && seen.insert(s.clone()))
        .map(|site| SiteCheck {
            kind: if known.contains(&site) {
                SiteKind::NotPublic
            } else {
                SiteKind::New
            },
            site,
        })
        .filter(|c| c.kind.asked_for(audience))
        .collect()
}

/// The sites a published Lesson with `evidence` links to: known by that
/// Lesson alone, whatever the Worker's capped list holds.
pub(crate) fn own_sites(evidence: &[Evidence]) -> Vec<Site> {
    linked_sites(evidence).map(|(_, site)| site).collect()
}

/// [`site_checks`] for `text` of a Lesson that is published already, under a
/// new `audience`: `public` are the sites of public Lessons. Its own sites are
/// known, so each one that needs a tick is [`SiteKind::NotPublic`].
pub fn widen_checks(
    config: &RepertoireConfig,
    text: &ApprovedText,
    audience: Audience,
    public: &[Site],
) -> Vec<SiteCheck> {
    let own = own_sites(&text.evidence);
    site_checks(config, text, audience, SitesInUse { all: &own, public })
}

/// Whether the boxes the Owner `ticked` cover every site that is `needed`.
pub(crate) fn all_covered(needed: &[SiteCheck], ticked: &[SiteCheck]) -> bool {
    needed.iter().all(|n| ticked.iter().any(|t| t.covers(n)))
}

/// Those of `evidence`'s links that go to a site `known` ([`known_sites`])
/// doesn't hold, in their order.
pub fn new_sites(evidence: &[Evidence], known: &[Site]) -> Vec<NewSite> {
    linked_sites(evidence)
        .filter(|(_, site)| !known.contains(site))
        .map(|(position, site)| NewSite {
            position,
            close_to: close_sites(&site, known).into_iter().cloned().collect(),
            site,
        })
        .collect()
}

/// Up to three of `others` close to `site`, best first; equally close ones
/// keep their order. One still starting `www.` (that is dropped only once) is
/// never among them: a form can't hold it, since it reads as a link there.
pub fn close_sites<'a>(site: &Site, others: &'a [Site]) -> Vec<&'a Site> {
    let name = Name::of(site);
    let mut close: Vec<(Closeness, &Site)> = others
        .iter()
        .filter(|o| !o.0.starts_with("www."))
        .filter_map(|o| Some((closeness(&name, &Name::of(o))?, o)))
        .collect();
    close.sort_by_key(|(c, _)| *c);
    close.truncate(MAX_CLOSE_SITES);
    close.into_iter().map(|(_, o)| o).collect()
}

/// How close two sites are, best first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Closeness {
    /// The same words in any order: they differ in their last label at most.
    SameWords,
    /// One holds every word of the other.
    Holds,
    /// One holds every word of the other's main label.
    HoldsMain,
    /// One's letters contain the other's main label, both written as one, or
    /// their main labels written as one are a slip apart.
    Letters,
}

/// The fewest letters of a main label looked for inside a longer word: a
/// shorter one is in many words by chance.
const MIN_LETTERS: usize = 5;

/// The fewest letters, in the longer of two names, for one typing slip
/// between them to count: shorter ones are a slip apart by chance.
const MIN_SLIP_LETTERS: usize = 6;

/// A second label under a country's ending that is part of the ending
/// (`co.uk`). A few common ones, not a full list: a miss only means that a
/// close site isn't named, or that one too many is.
const SECOND_ENDINGS: [&str; 7] = ["ac", "co", "com", "edu", "gov", "net", "org"];

/// A site's name as closeness reads it.
struct Name<'a> {
    /// The words of every label but the last.
    words: Vec<&'a str>,
    /// The words of the main label, the one before the ending: whose site it
    /// is, whatever comes before.
    main: Vec<&'a str>,
}

impl<'a> Name<'a> {
    fn of(site: &'a Site) -> Self {
        let labels: Vec<&str> = site.0.split('.').collect();
        let (last, rest) = labels.split_last().map_or(("", &[][..]), |(l, r)| (*l, r));
        let main = match rest {
            [.., main, second] if last.len() == 2 && SECOND_ENDINGS.contains(second) => main,
            [.., main] => main,
            [] => "",
        };
        Self {
            words: rest.iter().copied().flat_map(words).collect(),
            main: words(main).collect(),
        }
    }
}

fn words(label: &str) -> impl Iterator<Item = &str> {
    label.split('-').filter(|w| !w.is_empty())
}

/// Whether two names are one typing slip apart as written. The rule of Themes
/// (`same_word`) cuts an ending off first and lets `hosting` and `posting`
/// differ, which is right for topics; `google` and `goagle` must meet.
fn slip(a: &str, b: &str) -> bool {
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    long.len() >= MIN_SLIP_LETTERS && one_slip(short.as_bytes(), long.as_bytes())
}

fn closeness(a: &Name<'_>, b: &Name<'_>) -> Option<Closeness> {
    let same = |w: &str, p: &str| same_word(w, p) || slip(w, p);
    let holds = |all: &[&str], part: &[&str]| part.iter().all(|p| all.iter().any(|w| same(w, p)));
    let letters = |all: &[&str], main: &[&str]| {
        let main = main.concat();
        main.len() >= MIN_LETTERS && look_alike(&all.concat()).contains(&look_alike(&main))
    };
    match (holds(&a.words, &b.words), holds(&b.words, &a.words)) {
        (true, true) => Some(Closeness::SameWords),
        (true, false) | (false, true) => Some(Closeness::Holds),
        (false, false) if holds(&a.words, &b.main) || holds(&b.words, &a.main) => {
            Some(Closeness::HoldsMain)
        }
        (false, false)
            if letters(&a.words, &b.main)
                || letters(&b.words, &a.main)
                || slip(&a.main.concat(), &b.main.concat()) =>
        {
            Some(Closeness::Letters)
        }
        (false, false) => None,
    }
}
