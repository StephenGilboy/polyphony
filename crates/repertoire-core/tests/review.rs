#![allow(missing_docs)]
//! REP-0015 PR 1a: the Owner's choice for one Proposal, and what stops it. A
//! box covers only what it was shown for, every missing box is named at once,
//! and nothing passes here that `publish` then refuses.

use counterpoint::Sha256Digest;
use proptest::prelude::*;
use repertoire_core::{
    Audience, BoxKind, Boxes, ClientLabel, Date, DeclineReason, FlagInput, InUse, LabelCheck,
    LabelsInUse, Lesson, LessonId, MadeBy, NetInput, ProposalRef, PublishItem, Record,
    RepertoireConfig, ReviewChoice, ReviewItem, Rule, Site, SiteBox, SiteCheck, SitesInUse,
    SourceLabel, SourceStatus, StoredProposal, Ticked, Why, check_config, check_proposal,
    label_check, publish, review_item, source_status,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");
use repertoire_core::SiteKind::{New, NotPublic};

fn config(label: &str, hosts: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["evidence_hosts"] = json!(hosts);
    v["source_labels"] = json!([label]);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

/// The config the calls are made with: it names one project and one site.
fn ours() -> RepertoireConfig {
    config("Tide table", &["github.com"])
}

fn label(text: &str) -> SourceLabel {
    SourceLabel::check(text).unwrap_or_else(|_| unreachable!("a label"))
}

fn site(host: &str) -> Site {
    Site::check(host).unwrap_or_else(|_| unreachable!("a host"))
}

fn day() -> Date {
    Date::parse("2026-12-29").unwrap_or_else(|_| unreachable!("a day"))
}

/// A stored Proposal from when the config named its label and its sites.
fn stored(source: &str, hosts: &[&str], learned: &str) -> StoredProposal {
    stored_with(source, hosts, learned, &json!([]))
}

fn stored_with(source: &str, hosts: &[&str], learned: &str, supersedes: &Value) -> StoredProposal {
    let evidence: Vec<Value> = hosts
        .iter()
        .map(|h| json!({"link": format!("https://{h}/a")}))
        .collect();
    let v = json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": learned,
        "applies_when": "when a check is about to be removed",
        "themes": ["testing"],
        "basis": "measured",
        "evidence": evidence,
        "source_label": source,
        "happened": "2026-12",
        "supersedes": supersedes,
    });
    let nets = NetInput::default();
    let p = check_proposal(v.to_string().as_bytes(), &config(source, hosts), &nets)
        .unwrap_or_else(|e| unreachable!("{e:?}"));
    let client = ClientLabel::from_name(None, "c_9", &nets);
    StoredProposal::new(p, ProposalRef::from_random(7), client, day())
}

const PLAIN: &str = "Record a baseline first.";
const FLAGGED: &str = "Never skip a permission check.";

/// What published Lessons carry, as the Worker reads it.
#[derive(Debug, Clone, Default)]
struct Used {
    labels: Vec<SourceLabel>,
    public_labels: Vec<SourceLabel>,
    sites: Vec<Site>,
    public_sites: Vec<Site>,
}

impl Used {
    fn hidden(label_: &str, hosts: &[&str]) -> Self {
        Self {
            labels: vec![label(label_)],
            sites: hosts.iter().map(|h| site(h)).collect(),
            ..Self::default()
        }
    }
    fn view(&self) -> InUse<'_> {
        InUse {
            labels: LabelsInUse {
                all: &self.labels,
                public: &self.public_labels,
            },
            sites: SitesInUse {
                all: &self.sites,
                public: &self.public_sites,
            },
        }
    }
}

fn shown(p: &StoredProposal) -> Sha256Digest {
    Sha256Digest::of(&p.to_bytes())
}

fn yes(p: &StoredProposal, audience: Audience, boxes: Boxes) -> ReviewChoice {
    ReviewChoice::publish(shown(p), audience, boxes).unwrap_or_else(|_| unreachable!("offered"))
}

fn judge(p: &StoredProposal, c: &ReviewChoice, used: &Used) -> Result<ReviewItem, Vec<Why>> {
    review_item(&ours(), &p.to_bytes(), MadeBy::Import, c, &[], used.view())
}

fn boxes(security: bool, label: Option<BoxKind>, sites: &[(usize, BoxKind)]) -> Boxes {
    Boxes {
        security,
        label,
        sites: sites
            .iter()
            .map(|&(place, kind)| SiteBox { place, kind })
            .collect(),
    }
}

/// The reasons in short: a word, then the place and kind it is about.
fn words(r: &Result<ReviewItem, Vec<Why>>) -> Vec<String> {
    let Err(why) = r else { return Vec::new() };
    why.iter()
        .map(|w| match w {
            Why::SourceUnconfirmed { label, kind } => format!("{} {kind:?}", label.as_str()),
            Why::SiteUnconfirmed { place, site, kind } => {
                format!("{place} {} {kind:?}", site.as_str())
            }
            Why::SameAs { label, known } => format!("{} = {}", label.as_str(), known.as_str()),
            other => format!("{other:?}"),
        })
        .collect()
}

fn publish_with(
    p: &StoredProposal,
    i: &PublishItem,
    by: MadeBy,
    used: &Used,
) -> Result<Lesson, Rule> {
    publish(
        p.proposal(),
        i.audience,
        &i.confirmed,
        LessonId::from_random(3),
        day(),
        FlagInput {
            made_by: by,
            config: &ours(),
            published: &[],
            security_confirmed: i.boxes.security,
            labels: used.view().labels,
            source_confirmed: i.source_confirmed,
            sites: used.view().sites,
            sites_confirmed: &i.sites_confirmed,
        },
    )
}

// ------------------------------------------------- the label's one rule

#[test]
fn a_label_is_public_or_known_or_another_spelling_or_new_in_that_order() {
    let used = Used {
        labels: vec![label("Harbor map"), label("Reef log"), label("reef-log")],
        public_labels: vec![label("Harbor map")],
        ..Used::default()
    };
    let status = |l: &str| source_status(&ours(), &label(l), used.view().labels);
    assert_eq!(status("Tide table"), SourceStatus::Known, "in the config");
    assert_eq!(status("Harbor map"), SourceStatus::Known, "public");
    // In use already, so never refused as another spelling of the other.
    assert_eq!(status("Reef log"), SourceStatus::NotPublic);
    assert_eq!(status("reef-log"), SourceStatus::NotPublic);
    assert_eq!(
        status("HARBOR MAP"),
        SourceStatus::SameAs(label("Harbor map"))
    );
    assert_eq!(status("REEF LOG"), SourceStatus::SameAs(label("Reef log")));
    assert_eq!(
        status("tidetable"),
        SourceStatus::SameAs(label("Tide table"))
    );
    assert_eq!(status("Kelp count"), SourceStatus::New);
}

#[test]
fn which_box_a_label_needs_follows_its_status_and_the_audience() {
    let group = Audience::parse("group:G-0000000007").unwrap_or_else(|_| unreachable!());
    for (a, not_public) in [
        (Audience::Owner, None),
        (Audience::Public, Some(NotPublic)),
        (group, Some(NotPublic)),
    ] {
        assert_eq!(SourceStatus::New.needs(a), Some(New));
        assert_eq!(SourceStatus::NotPublic.needs(a), not_public);
        assert_eq!(SourceStatus::Known.needs(a), None);
        assert_eq!(SourceStatus::SameAs(label("Reef log")).needs(a), None);
    }
}

// -------------------------------------------------------------- the boxes

#[test]
fn a_tick_is_kept_by_its_place_and_kind_and_never_by_name() {
    let p = stored(
        "Kelp count",
        &["b.sample.net", "github.com", "a.sample.net"],
        PLAIN,
    );
    let text = p.proposal().text();
    let ticked = |sites: &[(&str, BoxKind)], name: &str| {
        let sites: Vec<SiteCheck> = sites
            .iter()
            .map(|&(s, kind)| SiteCheck {
                site: site(s),
                kind,
            })
            .collect();
        let label = label(name);
        Boxes::keep(
            text,
            Ticked {
                security: true,
                label: Some((&label, NotPublic)),
                sites: &sites,
            },
        )
        .map_err(|e| e.to_string())
    };
    let kept = boxes(true, Some(NotPublic), &[(1, New), (3, NotPublic)]);
    // In the order of the links, whatever order the page sent.
    let sent = [("a.sample.net", NotPublic), ("b.sample.net", New)];
    assert_eq!(ticked(&sent, "Kelp count"), Ok(kept.clone()));
    let said = serde_json::to_string(&kept).unwrap_or_default();
    assert!(!said.contains("sample") && !said.contains("Kelp"), "{said}");

    // A name that isn't this Proposal's is a malformed request.
    assert_eq!(
        ticked(&[], "Kelp counts"),
        Err("wrong_type at $.label".into())
    );
    assert_eq!(
        ticked(
            &[("a.sample.net", New), ("c.sample.net", New)],
            "Kelp count"
        ),
        Err("wrong_type at $.sites[1]".into())
    );
    assert_eq!(
        ticked(
            &[("a.sample.net", New), ("a.sample.net", NotPublic)],
            "Kelp count"
        ),
        Err("duplicate_entry at $.sites[1]".into())
    );
}

#[test]
fn security_every_missing_box_is_named_at_once_for_either_yes() {
    let p = stored(
        "Kelp count",
        &["one.sample.net", "github.com", "two.sample.net"],
        FLAGGED,
    );
    let none = Used::default();
    let all = [
        "SecurityUnconfirmed",
        "Kelp count New",
        "1 one.sample.net New",
        "3 two.sample.net New",
    ];
    let full = boxes(true, Some(New), &[(1, New), (3, New)]);
    for a in [Audience::Public, Audience::Owner] {
        assert_eq!(words(&judge(&p, &yes(&p, a, Boxes::default()), &none)), all);
        assert!(judge(&p, &yes(&p, a, full.clone()), &none).is_ok());
        // Each kind of box missing by itself.
        for (left, missing) in [
            (boxes(false, Some(New), &[(1, New), (3, New)]), all[0]),
            (boxes(true, None, &[(1, New), (3, New)]), all[1]),
            (boxes(true, Some(New), &[(3, New)]), all[2]),
            (boxes(true, Some(New), &[(1, New), (2, New)]), all[3]),
        ] {
            assert_eq!(words(&judge(&p, &yes(&p, a, left), &none)), [missing]);
        }
    }
}

#[test]
fn security_a_box_covers_only_what_it_was_shown_for() {
    let p = stored("Kelp count", &["kelp.sample.net"], PLAIN);
    let hidden = Used::hidden("Kelp count", &["kelp.sample.net"]);
    let new = Used::default();
    let said_hidden = boxes(false, Some(NotPublic), &[(1, NotPublic)]);
    let said_new = boxes(false, Some(New), &[(1, New)]);
    let public =
        |b: &Boxes, used: &Used| words(&judge(&p, &yes(&p, Audience::Public, b.clone()), used));
    // Not public when ticked, new by the time it is carried out.
    assert!(public(&said_hidden, &hidden).is_empty());
    assert_eq!(
        public(&said_hidden, &new),
        ["Kelp count New", "1 kelp.sample.net New"]
    );
    // The other way round: the box for a new name says more.
    assert!(public(&said_new, &new).is_empty());
    assert!(public(&said_new, &hidden).is_empty());
    // One nobody but the Owner has seen needs a box only to go public.
    let bare = Boxes::default();
    assert_eq!(
        public(&bare, &hidden),
        ["Kelp count NotPublic", "1 kelp.sample.net NotPublic"]
    );
    assert!(judge(&p, &yes(&p, Audience::Owner, bare), &hidden).is_ok());
}

#[test]
fn a_site_linked_twice_is_one_box_at_either_of_its_places() {
    let p = stored(
        "Tide table",
        &["kelp.sample.net", "www.kelp.sample.net"],
        PLAIN,
    );
    let ask = |sites: &[(usize, BoxKind)]| {
        words(&judge(
            &p,
            &yes(&p, Audience::Public, boxes(false, None, sites)),
            &Used::default(),
        ))
    };
    assert_eq!(ask(&[]), ["1 kelp.sample.net New"]);
    assert!(ask(&[(1, New)]).is_empty());
    assert!(ask(&[(2, New)]).is_empty());
    // A place with no link behind it covers nothing.
    assert_eq!(ask(&[(0, New), (3, New)]), ["1 kelp.sample.net New"]);
}

#[test]
fn a_tick_that_isnt_needed_is_not_passed_on_as_a_yes_for_the_label() {
    let p = stored("Kelp count", &[], PLAIN);
    let ticked = boxes(false, Some(New), &[]);
    let hidden = Used::hidden("Kelp count", &[]);
    let source = |a, used: &Used| match judge(&p, &yes(&p, a, ticked.clone()), used) {
        Ok(ReviewItem::Publish(item)) => Some(item.source_confirmed),
        _ => None,
    };
    assert_eq!(source(Audience::Public, &hidden), Some(true));
    assert_eq!(source(Audience::Owner, &hidden), Some(false));
}

#[test]
fn security_the_flag_is_worked_out_from_the_lessons_it_contradicts() {
    let earlier = |learned| {
        let p = stored("Tide table", &[], learned);
        let choice = yes(&p, Audience::Public, boxes(true, None, &[]));
        let Ok(ReviewItem::Publish(item)) = judge(&p, &choice, &Used::default()) else {
            unreachable!("it can be published")
        };
        let lesson = publish_with(&p, &item, MadeBy::Import, &Used::default());
        Record::Published(lesson.unwrap_or_else(|e| unreachable!("{e:?}")))
    };
    let (plain, flagged) = (earlier(PLAIN), earlier(FLAGGED));
    let link = json!([{"id": plain.id(), "kind": "contradicts"}]);
    let p = stored_with("Tide table", &[], PLAIN, &link);
    let bare = yes(&p, Audience::Public, Boxes::default());
    let judge = |records: &[&Record]| {
        let used = Used::default();
        let bytes = p.to_bytes();
        words(&review_item(
            &ours(),
            &bytes,
            MadeBy::Import,
            &bare,
            records,
            used.view(),
        ))
    };
    assert!(judge(&[&plain]).is_empty());
    assert_eq!(judge(&[&flagged]), ["SecurityUnconfirmed"]);
    assert_eq!(judge(&[]), ["SecurityUnconfirmed"], "one that wasn't read");
}

// ------------------------------------------------ the reasons that stand alone

#[test]
fn security_the_reasons_that_stand_alone_come_first_and_in_order() {
    let p = stored("harbor-map", &["new.sample.net"], FLAGGED);
    let used = Used::hidden("Harbor map", &[]);
    let bytes = p.to_bytes();
    let judge = |bytes: &[u8], by, c: &ReviewChoice| {
        words(&review_item(&ours(), bytes, by, c, &[], used.view()))
    };
    let bare = yes(&p, Audience::Public, Boxes::default());
    let mut other = bytes.clone();
    other.push(b' ');
    // Everything is wrong at once: each answer hides those after it.
    assert_eq!(judge(&other, MadeBy::Propose, &bare), ["Changed"]);
    let unreadable =
        ReviewChoice::publish(Sha256Digest::of(&other), Audience::Public, Boxes::default())
            .unwrap_or_else(|_| unreachable!());
    assert_eq!(judge(&other, MadeBy::Propose, &unreadable), ["Refused"]);
    assert_eq!(judge(&bytes, MadeBy::Propose, &bare), ["HandedInByAgent"]);
    assert_eq!(
        judge(&bytes, MadeBy::Import, &bare),
        ["harbor-map = Harbor map"]
    );
    // Whatever was ticked.
    let all = yes(&p, Audience::Public, boxes(true, Some(New), &[(1, New)]));
    assert_eq!(judge(&bytes, MadeBy::Propose, &all), ["HandedInByAgent"]);
    assert_eq!(
        judge(&bytes, MadeBy::Import, &all),
        ["harbor-map = Harbor map"]
    );
}

#[test]
fn a_no_needs_no_box_and_goes_through_for_an_agents_proposal_too() {
    let p = stored("harbor-map", &["new.sample.net"], FLAGGED);
    let used = Used::hidden("Harbor map", &[]);
    let no = ReviewChoice::turn_down(shown(&p), DeclineReason::NotShareable)
        .unwrap_or_else(|_| unreachable!());
    for by in [MadeBy::Import, MadeBy::Propose] {
        let judged = review_item(&ours(), &p.to_bytes(), by, &no, &[], used.view());
        assert_eq!(
            judged,
            Ok(ReviewItem::TurnDown {
                reference: p.reference(),
                stored_sha256: shown(&p),
                reason: DeclineReason::NotShareable,
            })
        );
    }
    let mut other = p.to_bytes();
    other.push(b' ');
    let changed = review_item(&ours(), &other, MadeBy::Import, &no, &[], used.view());
    assert_eq!(changed, Err(vec![Why::Changed]));
}

#[test]
fn a_choice_is_for_everyone_or_the_owner_and_not_now_is_none() {
    let p = stored("Tide table", &[], PLAIN);
    let group = Audience::parse("group:G-0000000007").unwrap_or_else(|_| unreachable!());
    assert_eq!(
        ReviewChoice::publish(shown(&p), group, Boxes::default()).err(),
        Some(Rule::AudienceNotOffered)
    );
    assert_eq!(
        ReviewChoice::turn_down(shown(&p), DeclineReason::NotNow).err(),
        Some(Rule::WrongType)
    );
}

#[test]
fn the_reasons_have_the_plans_words() {
    let said = |w: &Why| serde_json::to_value(w).unwrap_or_default();
    for (w, reason) in [
        (Why::ClosedElsewhere, "closed_elsewhere"),
        (Why::Changed, "changed"),
        (Why::Refused, "refused"),
        (Why::HandedInByAgent, "handed_in_by_agent"),
        (Why::SecurityUnconfirmed, "security_unconfirmed"),
    ] {
        assert_eq!(said(&w), json!({"reason": reason}));
    }
    assert_eq!(
        said(&Why::SameAs {
            label: label("a-b"),
            known: label("A b")
        }),
        json!({"reason": "same_as", "label": "a-b", "known": "A b"})
    );
    assert_eq!(
        said(&Why::SourceUnconfirmed {
            label: label("A b"),
            kind: New
        }),
        json!({"reason": "source_unconfirmed", "label": "A b", "kind": "new"})
    );
    assert_eq!(
        said(&Why::SiteUnconfirmed {
            place: 2,
            site: site("a.net"),
            kind: NotPublic
        }),
        json!({"reason": "site_unconfirmed", "place": 2, "site": "a.net", "kind": "not_public"})
    );
}

// ---------------------------------------------------------- for any inputs

const LABELS: [&str; 5] = [
    "Tide table",
    "tide-table",
    "Harbor map",
    "harbor-map",
    "Kelp count",
];
const HOSTS: [&str; 4] = [
    "github.com",
    "one.sample.net",
    "two.sample.net",
    "www.two.sample.net",
];

fn some_labels() -> impl Strategy<Value = Vec<SourceLabel>> {
    proptest::sample::subsequence(LABELS.to_vec(), 0..=3)
        .prop_map(|l| l.into_iter().map(label).collect())
}

fn some_sites() -> impl Strategy<Value = Vec<Site>> {
    proptest::sample::subsequence(HOSTS.to_vec(), 0..=3)
        .prop_map(|h| h.into_iter().map(site).collect())
}

fn any_used() -> impl Strategy<Value = Used> {
    (some_labels(), some_labels(), some_sites(), some_sites()).prop_map(
        |(labels, public_labels, sites, public_sites)| Used {
            labels,
            public_labels,
            sites,
            public_sites,
        },
    )
}

fn any_boxes() -> impl Strategy<Value = Boxes> {
    let kind = || prop_oneof![Just(New), Just(NotPublic)];
    let site = (0..5_usize, kind()).prop_map(|(place, kind)| SiteBox { place, kind });
    let sites = proptest::collection::vec(site, 0..=4);
    (any::<bool>(), proptest::option::of(kind()), sites).prop_map(|(security, label, sites)| {
        Boxes {
            security,
            label,
            sites,
        }
    })
}

proptest! {
    /// The label's check is worked out from its status, and the two agree
    /// about every label, whatever is in use.
    #[test]
    fn the_status_and_the_check_of_a_label_agree(
        name in proptest::sample::select(LABELS.to_vec()),
        used in any_used(),
        public in any::<bool>(),
    ) {
        let audience = if public { Audience::Public } else { Audience::Owner };
        let in_use = used.view().labels;
        let status = source_status(&ours(), &label(name), in_use);
        let expected = match &status {
            SourceStatus::SameAs(known) => LabelCheck::SameAs(known.clone()),
            SourceStatus::New => LabelCheck::Confirm,
            SourceStatus::NotPublic if public => LabelCheck::Confirm,
            SourceStatus::NotPublic | SourceStatus::Known => LabelCheck::Known,
        };
        prop_assert_eq!(label_check(&ours(), &label(name), audience, in_use), expected);
    }

    /// What passes here is never refused by `publish`, what is refused here
    /// `publish` refuses too, and ticking exactly what was named is enough.
    #[test]
    fn security_nothing_passes_that_publish_refuses_and_every_missing_box_is_named(
        name in proptest::sample::select(LABELS.to_vec()),
        hosts in proptest::sample::subsequence(HOSTS.to_vec(), 0..=4),
        flagged in any::<bool>(),
        agent in any::<bool>(),
        public in any::<bool>(),
        used in any_used(),
        ticked in any_boxes(),
    ) {
        let p = stored(name, &hosts, if flagged { FLAGGED } else { PLAIN });
        let audience = if public { Audience::Public } else { Audience::Owner };
        let by = if agent { MadeBy::Propose } else { MadeBy::Import };
        let judge = |b: &Boxes| review_item(
            &ours(), &p.to_bytes(), by, &yes(&p, audience, b.clone()), &[], used.view(),
        );
        let why = match judge(&ticked) {
            Ok(ReviewItem::Publish(item)) => {
                prop_assert_eq!((item.reference, &item.boxes), (p.reference(), &ticked));
                let lesson = publish_with(&p, &item, by, &used);
                prop_assert_eq!(lesson.map(|l| l.text().audience), Ok(audience));
                return Ok(());
            }
            Ok(other) => return Err(TestCaseError::fail(format!("{other:?}"))),
            Err(why) => why,
        };
        // The same boxes, handed to `publish` as they are.
        let sites_confirmed = ticked.sites.iter().filter_map(|b| {
            let host = hosts.get(b.place.checked_sub(1)?)?;
            Some(SiteCheck { site: site(host), kind: b.kind })
        }).collect();
        let forced = PublishItem {
            reference: p.reference(),
            stored_sha256: shown(&p),
            audience,
            boxes: ticked.clone(),
            confirmed: p.proposal().approval(audience).1,
            source_confirmed: !why.iter().any(|w| matches!(w, Why::SourceUnconfirmed { .. })),
            sites_confirmed,
        };
        let rule = match &why[0] {
            Why::HandedInByAgent => Rule::HandedInByAgent,
            // `publish` looks at the flag first.
            Why::SameAs { .. } if flagged && !ticked.security => Rule::SecurityUnconfirmed,
            Why::SameAs { .. } => Rule::UseKnownLabel,
            Why::SecurityUnconfirmed => Rule::SecurityUnconfirmed,
            Why::SourceUnconfirmed { .. } => Rule::SourceUnconfirmed,
            Why::SiteUnconfirmed { .. } => Rule::SiteUnconfirmed,
            other => return Err(TestCaseError::fail(format!("{other:?}"))),
        };
        prop_assert_eq!(publish_with(&p, &forced, by, &used).err(), Some(rule));
        if matches!(why[0], Why::HandedInByAgent | Why::SameAs { .. }) {
            prop_assert_eq!(why.len(), 1);
            return Ok(());
        }
        let mut enough = ticked;
        for w in why {
            match w {
                Why::SecurityUnconfirmed => enough.security = true,
                Why::SourceUnconfirmed { kind, .. } => enough.label = Some(kind),
                Why::SiteUnconfirmed { place, kind, .. } => {
                    enough.sites.push(SiteBox { place, kind });
                }
                other => return Err(TestCaseError::fail(format!("{other:?}"))),
            }
        }
        prop_assert!(judge(&enough).is_ok());
    }
}
