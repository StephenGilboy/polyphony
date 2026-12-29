//! The Owner's review on a page (REP-0015): one choice for one Proposal, and
//! what stops it. A choice publishes nothing. It says which exact bytes were
//! on the screen, what the Owner wants done with them, and which boxes were
//! ticked. [`review_item`] judges it afresh each time it is asked: when the
//! choice is kept, when a list is fixed, and when the list is carried out.
//!
//! # A box covers only what it was shown for
//!
//! A tick is kept with the kind its box had ([`BoxKind`]), so one for a name
//! that wasn't public yet doesn't cover a name that has become new
//! ([`BoxKind::covers`], one rule for labels and sites). It is kept by place
//! and never by name: the hash of the bytes fixes which name that is, and
//! text deleted from a Proposal is then in no choice either.
//!
//! Nothing here publishes: [`crate::publish`] judges the same things again.

use counterpoint::Sha256Digest;
use schemars::JsonSchema;
use serde::Serialize;

use crate::audience::Audience;
use crate::config::{RepertoireConfig, SourceLabel};
use crate::curation::{DeclineReason, offered};
use crate::error::{RepertoireError, Rule};
use crate::flags::security_change;
use crate::handed_in::MadeBy;
use crate::ids::ProposalRef;
use crate::labels::{LabelsInUse, SourceStatus, source_status};
use crate::lesson::{ApprovedText, Record};
use crate::sites::{BoxKind, Site, SiteCheck, SitesInUse, linked_sites, site_checks};
use crate::stored::read_stored_proposal;

/// The boxes the page says were ticked, by the names they gave.
#[derive(Debug, Clone, Copy, Default)]
pub struct Ticked<'a> {
    /// The security tick.
    pub security: bool,
    /// The Source label's box, with its kind.
    pub label: Option<(&'a SourceLabel, BoxKind)>,
    /// Each Evidence site's box, with its kind.
    pub sites: &'a [SiteCheck],
}

/// A ticked box for an Evidence site, as it is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SiteBox {
    /// The place of a link to that site among the Evidence, from 1.
    pub place: usize,
    /// What the box said.
    pub kind: BoxKind,
}

/// The ticked boxes, as they are kept: places and kinds, and no name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Boxes {
    /// The security tick.
    pub security: bool,
    /// What the Source label's box said, if it was ticked.
    pub label: Option<BoxKind>,
    /// The sites' boxes, in the order of the links.
    pub sites: Vec<SiteBox>,
}

impl Boxes {
    /// What to keep of the boxes `ticked` for `text`. A name that isn't in
    /// `text` is `wrong_type`, and a site given twice `duplicate_entry`. So
    /// check first that `text` is what was shown: in other bytes the names
    /// may rightly differ, and that is [`Why::Changed`].
    pub fn keep(text: &ApprovedText, ticked: Ticked<'_>) -> Result<Self, RepertoireError> {
        let label = match ticked.label {
            Some((name, _)) if *name != text.source_label => {
                return Err(RepertoireError::new("$.label", Rule::WrongType));
            }
            other => other.map(|(_, kind)| kind),
        };
        let mut sites: Vec<SiteBox> = Vec::new();
        for (i, tick) in ticked.sites.iter().enumerate() {
            let refuse = |rule| RepertoireError::new(format!("$.sites[{i}]"), rule);
            let place = place_of(text, &tick.site).ok_or_else(|| refuse(Rule::WrongType))?;
            if sites.iter().any(|b| b.place == place) {
                return Err(refuse(Rule::DuplicateEntry));
            }
            sites.push(SiteBox {
                place,
                kind: tick.kind,
            });
        }
        sites.sort_by_key(|b| b.place);
        Ok(Self {
            security: ticked.security,
            label,
            sites,
        })
    }

    /// The sites' boxes by name again. A place with no link is no box.
    fn named(&self, text: &ApprovedText) -> Vec<SiteCheck> {
        let named = |b: &SiteBox| {
            let (_, site) = linked_sites(&text.evidence).find(|(place, _)| *place == b.place)?;
            Some(SiteCheck { site, kind: b.kind })
        };
        self.sites.iter().filter_map(named).collect()
    }
}

/// The first link to `site`.
fn place_of(text: &ApprovedText, site: &Site) -> Option<usize> {
    linked_sites(&text.evidence)
        .find(|(_, s)| s == site)
        .map(|(place, _)| place)
}

/// The Owner's choice for one Proposal, with the hash of the stored bytes
/// that were on the screen. "Leave it for later" is no choice.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewChoice {
    shown: Sha256Digest,
    wants: Wants,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Wants {
    Publish(Audience, Boxes),
    TurnDown(DeclineReason),
}

impl ReviewChoice {
    /// Publish it, for everyone or for the Owner only. Any other Audience is
    /// `audience_not_offered`.
    pub fn publish(shown: Sha256Digest, audience: Audience, boxes: Boxes) -> Result<Self, Rule> {
        Ok(Self {
            shown,
            wants: Wants::Publish(offered(audience)?, boxes),
        })
    }

    /// Turn it down. `not_now` isn't a reason here (`wrong_type`): it would
    /// close a Proposal the Owner wants to keep for later.
    pub fn turn_down(shown: Sha256Digest, reason: DeclineReason) -> Result<Self, Rule> {
        if reason == DeclineReason::NotNow {
            return Err(Rule::WrongType);
        }
        Ok(Self {
            shown,
            wants: Wants::TurnDown(reason),
        })
    }
}

/// Why a choice can't be carried out. Those up to [`Why::SameAs`] stand
/// alone, the first that holds in this order. The last three are missing
/// boxes, and come together, so the page can name them all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum Why {
    /// The Proposal isn't open any more. The Worker says this, before it asks
    /// [`review_item`]: whether one is open isn't in its bytes.
    ClosedElsewhere,
    /// The stored bytes aren't the ones that were shown.
    Changed,
    /// The core refuses the Proposal, now and in the same way next time.
    Refused,
    /// An agent handed it in, so it can't be published yet (D-465).
    HandedInByAgent,
    /// Its Source label is a known one, spelled another way (D-450).
    SameAs {
        /// The Proposal's label.
        label: SourceLabel,
        /// The known one, as it is now.
        known: SourceLabel,
    },
    /// It touches a security control, and the tick is missing.
    SecurityUnconfirmed,
    /// Its Source label needs a box of this kind (D-450).
    SourceUnconfirmed {
        /// The label.
        label: SourceLabel,
        /// The kind it needs.
        kind: BoxKind,
    },
    /// An Evidence site needs a box of this kind (D-451).
    SiteUnconfirmed {
        /// The place of the first link to it, from 1.
        place: usize,
        /// The site.
        site: Site,
        /// The kind it needs.
        kind: BoxKind,
    },
}

/// The labels and sites on published Lessons.
#[derive(Debug, Clone, Copy, Default)]
pub struct InUse<'a> {
    /// The Source labels.
    pub labels: LabelsInUse<'a>,
    /// The Evidence sites.
    pub sites: SitesInUse<'a>,
}

/// A choice that can be carried out, as things stand.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReviewItem {
    /// To publish.
    Publish(PublishItem),
    /// To turn down.
    TurnDown {
        /// The Proposal.
        reference: ProposalRef,
        /// The hash of its stored bytes.
        stored_sha256: Sha256Digest,
        /// Why.
        reason: DeclineReason,
    },
}

/// A Proposal to publish, with what [`crate::publish`] takes for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublishItem {
    /// The Proposal.
    pub reference: ProposalRef,
    /// The hash of its stored bytes.
    pub stored_sha256: Sha256Digest,
    /// Who may read the Lesson.
    pub audience: Audience,
    /// The boxes as they were ticked. `security` is `publish`'s
    /// `security_confirmed`.
    pub boxes: Boxes,
    /// The hash of the text under that Audience: `publish`'s `confirmed`.
    pub confirmed: Sha256Digest,
    /// Whether the label needs a box now and the ticked one covers it. No
    /// when it needs none, so that a label judged differently a moment later
    /// is refused.
    pub source_confirmed: bool,
    /// The sites' ticked boxes, by name.
    pub sites_confirmed: Vec<SiteCheck>,
}

/// Judges `choice` against the Proposal's `stored` bytes as they are now:
/// what to do, or every reason why not ([`Why`]). The flag, the label and the
/// sites are worked out here, from the same inputs `publish` takes, and an
/// item to publish is never refused by `publish` for the same ones.
/// `made_by` is from the Proposal's row, and `records` are the stored Lessons
/// it links to (more is harmless).
pub fn review_item(
    config: &RepertoireConfig,
    stored: &[u8],
    made_by: MadeBy,
    choice: &ReviewChoice,
    records: &[&Record],
    in_use: InUse<'_>,
) -> Result<ReviewItem, Vec<Why>> {
    if Sha256Digest::of(stored) != choice.shown {
        return Err(vec![Why::Changed]);
    }
    let stored = read_stored_proposal(stored).map_err(|_| vec![Why::Refused])?;
    let (audience, boxes) = match &choice.wants {
        Wants::Publish(audience, boxes) => (*audience, boxes),
        Wants::TurnDown(reason) => {
            return Ok(ReviewItem::TurnDown {
                reference: stored.reference(),
                stored_sha256: choice.shown.clone(),
                reason: *reason,
            });
        }
    };
    if made_by.approvable().is_err() {
        return Err(vec![Why::HandedInByAgent]);
    }

    let (text, confirmed) = stored.proposal().approval(audience);
    let status = source_status(config, &text.source_label, in_use.labels);
    if let SourceStatus::SameAs(known) = status {
        let label = text.source_label;
        return Err(vec![Why::SameAs { label, known }]);
    }
    let label_needs = status.needs(audience);
    let source_confirmed =
        label_needs.is_some_and(|needed| boxes.label.is_some_and(|ticked| ticked.covers(needed)));
    let sites_confirmed = boxes.named(&text);

    let mut why = Vec::new();
    if security_change(&text, config, records) && !boxes.security {
        why.push(Why::SecurityUnconfirmed);
    }
    if let Some(kind) = label_needs.filter(|_| !source_confirmed) {
        why.push(Why::SourceUnconfirmed {
            label: text.source_label.clone(),
            kind,
        });
    }
    for needed in site_checks(config, &text, audience, in_use.sites) {
        if !sites_confirmed.iter().any(|t| t.covers(&needed)) {
            why.push(Why::SiteUnconfirmed {
                place: place_of(&text, &needed.site).unwrap_or_default(),
                site: needed.site,
                kind: needed.kind,
            });
        }
    }
    if !why.is_empty() {
        return Err(why);
    }
    Ok(ReviewItem::Publish(PublishItem {
        reference: stored.reference(),
        stored_sha256: choice.shown.clone(),
        audience,
        boxes: boxes.clone(),
        confirmed,
        source_confirmed,
        sites_confirmed,
    }))
}
