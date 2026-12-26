#![allow(missing_docs)]
//! REP-0021 PR 2b (D-451): the Owner confirms each new Evidence site, and
//! each that no public Lesson links to yet, in a box that names it, before a
//! Lesson that links to it is published, or shown to more people (PR 2c).

mod common;

use common::counterpoint_takes;
use proptest::prelude::*;
use repertoire_core::limits::{MAX_FORM_DESCRIPTION_CHARS, MAX_FORM_TITLE_CHARS};
use repertoire_core::{
    ApprovalForm, Audience, ClientLabel, Date, FlagInput, FormField, FormSchema, LabelsInUse,
    Lesson, LessonId, NetInput, ProposalRef, Record, RepertoireConfig, Rule, Site, SiteCheck,
    SiteKind, SitesInUse, StoredProposal, ThemesInUse, WidenForm, approval_form, check_config,
    check_proposal, publish, rewiden, site_checks, widen_form,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

fn config(hosts: &[&str], label: &str) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["evidence_hosts"] = json!(hosts);
    v["source_labels"] = json!([label]);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

/// The config the calls are made with: it names one site.
fn ours() -> RepertoireConfig {
    config(&["github.com"], "Example project")
}

fn sites(hosts: &[&str]) -> Vec<Site> {
    hosts
        .iter()
        .map(|h| Site::check(h).unwrap_or_else(|_| unreachable!("a host: {h}")))
        .collect()
}

fn day() -> Date {
    Date::parse("2026-12-25").unwrap_or_else(|_| unreachable!("a day"))
}

/// A stored Proposal with a link to each of `hosts`, from when the config
/// named them all and its Source label.
fn stored_as(hosts: &[&str], label: &str, themes: &[&str], audience: &str) -> StoredProposal {
    let evidence: Vec<Value> = hosts
        .iter()
        .map(|h| json!({"link": format!("https://{h}/a")}))
        .collect();
    let v = json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": themes,
        "basis": "measured",
        "evidence": evidence,
        "source_label": label,
        "happened": "2026-12",
        "audience": audience,
    });
    let nets = NetInput::default();
    let p = check_proposal(v.to_string().as_bytes(), &config(hosts, label), &nets)
        .unwrap_or_else(|e| unreachable!("{e:?}"));
    StoredProposal::new(
        p,
        ProposalRef::from_random(7),
        ClientLabel::from_name(None, "c_9", &nets),
        day(),
    )
}

fn stored(hosts: &[&str]) -> StoredProposal {
    stored_as(hosts, "Example project", &["testing"], "public")
}

fn form(p: &StoredProposal, all: &[Site], public: &[Site]) -> ApprovalForm {
    approval_form(
        &ours(),
        &[p],
        &[],
        ThemesInUse::default(),
        LabelsInUse::default(),
        SitesInUse { all, public },
        repertoire_core::Origin {
            made_by: repertoire_core::MadeBy::Import,
            agents: &[],
        },
    )
    .unwrap_or_else(|e| unreachable!("a form: {e:?}"))
}

fn first_line(f: &ApprovalForm) -> &str {
    f.message.lines().next().unwrap_or_default()
}

/// The box `name`: its title and description. Every one is off at the start.
fn box_of<'a>(f: &'a ApprovalForm, name: &str) -> (&'a str, &'a str) {
    box_in(&f.requested_schema, name)
}

fn box_in<'a>(schema: &'a FormSchema, name: &str) -> (&'a str, &'a str) {
    let field = schema
        .properties
        .fields()
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, field)| field);
    match field {
        Some(FormField::Boolean {
            title,
            description: Some(description),
            default: false,
        }) => (title, description),
        other => unreachable!("a box, off at the start: {other:?}"),
    }
}

/// Each site the form asks about, with its box.
fn asked(f: &ApprovalForm) -> Vec<(&str, &str)> {
    f.items[0]
        .sites
        .iter()
        .map(|s| (s.site.as_str(), s.field.as_str()))
        .collect()
}

fn publish_as(
    p: &StoredProposal,
    audience: Audience,
    in_use: SitesInUse<'_>,
    confirmed: &[&str],
) -> Result<Lesson, Rule> {
    publish_ticked(p, audience, in_use, SiteKind::New, confirmed)
}

/// Publishes with a tick in a box of this kind for each of these sites.
fn publish_ticked(
    p: &StoredProposal,
    audience: Audience,
    in_use: SitesInUse<'_>,
    kind: SiteKind,
    confirmed: &[&str],
) -> Result<Lesson, Rule> {
    let ticked: Vec<SiteCheck> = sites(confirmed)
        .into_iter()
        .map(|site| SiteCheck { site, kind })
        .collect();
    let (_, hash) = p.proposal().approval(audience);
    publish(
        p.proposal(),
        audience,
        &hash,
        LessonId::from_random(3),
        day(),
        FlagInput {
            made_by: repertoire_core::MadeBy::Import,
            config: &ours(),
            published: &[],
            security_confirmed: false,
            labels: LabelsInUse::default(),
            source_confirmed: false,
            sites: in_use,
            sites_confirmed: &ticked,
        },
    )
}

// --------------------------------------------------------------- the rule

#[test]
fn what_a_site_needs_follows_who_can_see_it_already_and_who_will() {
    let public = sites(&["seen.sample.net"]);
    let all = sites(&["seen.sample.net", "hidden.sample.net"]);
    let in_use = SitesInUse {
        all: &all,
        public: &public,
    };
    let p = stored(&[
        "github.com",
        "seen.sample.net",
        "hidden.sample.net",
        "new.sample.net",
        "www.new.sample.net",
    ]);
    let needed = |a: Audience| {
        let found = site_checks(&ours(), p.proposal().text(), a, in_use);
        found
            .iter()
            .map(|c| format!("{} {:?}", c.site.as_str(), c.kind))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let group = Audience::parse("group:G-0000000007").unwrap_or_else(|_| unreachable!());
    assert_eq!(needed(Audience::Owner), "new.sample.net New");
    for wider in [Audience::Public, group] {
        assert_eq!(
            needed(wider),
            "hidden.sample.net NotPublic, new.sample.net New"
        );
    }
}

#[test]
fn security_nothing_is_published_until_every_new_site_is_confirmed_by_its_own_name() {
    let p = stored(&["one.sample.net", "github.com", "two.sample.net"]);
    let none = SitesInUse::default();
    for a in [Audience::Public, Audience::Owner] {
        for missing in [
            &[][..],
            &["one.sample.net"],
            &["two.sample.net"],
            // Another name in place of the right one, and names around it.
            &["one.sample.net", "github.com"],
            &["one.sample.net", "sample.net", "a.two.sample.net"],
        ] {
            assert_eq!(
                publish_as(&p, a, none, missing).err(),
                Some(Rule::SiteUnconfirmed),
                "{missing:?}"
            );
        }
        assert!(publish_as(&p, a, none, &["two.sample.net", "one.sample.net"]).is_ok());
    }
}

#[test]
fn security_a_site_only_the_owner_has_seen_needs_its_name_to_go_public_and_not_to_stay() {
    let p = stored(&["hidden.sample.net"]);
    let all = sites(&["hidden.sample.net"]);
    let hidden = SitesInUse {
        all: &all,
        public: &[],
    };
    assert_eq!(
        publish_as(&p, Audience::Public, hidden, &[]).err(),
        Some(Rule::SiteUnconfirmed)
    );
    assert!(publish_as(&p, Audience::Public, hidden, &["hidden.sample.net"]).is_ok());
    assert!(publish_as(&p, Audience::Owner, hidden, &[]).is_ok());
}

#[test]
fn security_a_tick_that_only_said_not_public_never_covers_a_site_that_is_new_by_then() {
    let p = stored(&["githib.com"]);
    let all = sites(&["githib.com"]);
    let hidden = SitesInUse {
        all: &all,
        public: &[],
    };
    let ticked = |a, in_use, kind| publish_ticked(&p, a, in_use, kind, &["githib.com"]);
    // Known to the Owner alone: either box will do.
    assert!(ticked(Audience::Public, hidden, SiteKind::NotPublic).is_ok());
    assert!(ticked(Audience::Public, hidden, SiteKind::New).is_ok());
    // The only Lesson with it withdrawn while the form was open.
    for a in [Audience::Public, Audience::Owner] {
        assert_eq!(
            ticked(a, SitesInUse::default(), SiteKind::NotPublic).err(),
            Some(Rule::SiteUnconfirmed)
        );
        assert!(ticked(a, SitesInUse::default(), SiteKind::New).is_ok());
    }
}

#[test]
fn a_site_the_config_names_or_a_public_lesson_links_to_needs_nothing() {
    let seen = sites(&["docs.sample.net"]);
    let in_use = SitesInUse {
        all: &seen,
        public: &seen,
    };
    let p = stored(&["www.github.com", "www.docs.sample.net"]);
    assert!(publish_as(&p, Audience::Public, in_use, &[]).is_ok());
}

// --------------------------------------------------------------- the form

#[test]
fn known_sites_leave_the_form_as_it_was() {
    let seen = sites(&["docs.sample.net"]);
    let f = form(
        &stored(&["github.com", "www.docs.sample.net"]),
        &seen,
        &seen,
    );
    assert_eq!(
        first_line(&f),
        "Audience: Public (yours to change). Security change: no"
    );
    assert_eq!(asked(&f), []);
    assert_eq!(f.requested_schema.required, ["publish_1", "audience_1"]);
    assert!(!f.message.contains("New site") && !f.message.contains("links to this site"));
}

#[test]
fn security_each_new_site_has_a_box_that_names_it_and_the_known_ones_close_to_it() {
    let p = stored(&["githib.com", "github.com", "www.docs.sample.net"]);
    let f = form(&p, &[], &[]);
    assert_eq!(
        first_line(&f),
        "Audience: Public (yours to change). Security change: no. New site"
    );
    assert_eq!(
        f.requested_schema.required,
        ["publish_1", "audience_1", "site_1", "site_2"]
    );
    assert_eq!(
        asked(&f),
        [("githib.com", "site_1"), ("docs.sample.net", "site_2")]
    );
    assert_eq!(
        box_of(&f, "site_1"),
        (
            r#"Allow links to this new site: "githib.com""#,
            "Check each letter: a look-alike can lead anywhere. Close to: github.com. Publishing this Lesson lets later ones link to any page there."
        )
    );
    assert_eq!(
        box_of(&f, "site_2"),
        (
            r#"Allow links to this new site: "docs.sample.net""#,
            "Check each letter: a look-alike can lead anywhere. Publishing this Lesson lets later ones link to any page there."
        )
    );
    assert!(
        f.message.ends_with(
            "\n  githib.com/a\nNew site: githib.com (close to: github.com)\
             \nEvidence (https link):\n  github.com/a\
             \nEvidence (https link):\n  docs.sample.net/a\
             \nNew site: docs.sample.net (none found spelled alike)"
        ),
        "{}",
        f.message
    );
}

#[test]
fn a_site_linked_twice_is_marked_twice_and_has_one_box() {
    let p = stored(&["docs.sample.net", "www.docs.sample.net"]);
    let f = form(&p, &[], &[]);
    assert_eq!(asked(&f), [("docs.sample.net", "site_1")]);
    assert_eq!(
        f.message.matches("\nNew site: docs.sample.net (").count(),
        2
    );
}

#[test]
fn a_site_only_the_owner_has_seen_is_checked_before_it_goes_public() {
    let all = sites(&["wiki.sample.net"]);
    let f = form(&stored(&["wiki.sample.net"]), &all, &[]);
    assert_eq!(
        first_line(&f),
        "Audience: Public (yours to change). Security change: no. Check site"
    );
    assert_eq!(
        box_of(&f, "site_1"),
        (
            r#"If Public, links to this site: "wiki.sample.net""#,
            "Needed only for Public: no public Lesson links to this site yet. Never a private system's name."
        )
    );
    assert!(
        f.message
            .ends_with("\n  wiki.sample.net/a\nNo public Lesson links to this site yet.")
    );
}

#[test]
fn the_first_line_says_new_site_when_only_one_of_them_is_and_boxes_with_a_label_too() {
    let all = sites(&["wiki.sample.net"]);
    let both = ["wiki.sample.net", "docs.sample.net"];
    let f = form(&stored(&both), &all, &[]);
    assert!(first_line(&f).ends_with(". New site"));
    let kinds: Vec<SiteKind> = f.items[0].sites.iter().map(|s| s.kind).collect();
    assert_eq!(kinds, [SiteKind::NotPublic, SiteKind::New]);
    // The boxes follow the links, whichever kind each site is.
    assert_eq!(
        asked(&f),
        [("wiki.sample.net", "site_1"), ("docs.sample.net", "site_2")]
    );
    for known in [&all[..], &[]] {
        let p = stored_as(&["wiki.sample.net"], "Harbor map", &["testing"], "public");
        let f = form(&p, known, &[]);
        assert!(first_line(&f).ends_with("Security change: no. Check boxes"));
        assert_eq!(
            f.requested_schema.required,
            ["publish_1", "audience_1", "source_1", "site_1"]
        );
    }
}

#[test]
fn the_longest_first_line_is_seventy_characters_and_the_security_box_stays_last() {
    let p = stored_as(&["docs.sample.net"], "Harbor map", &["security"], "owner");
    let f = form(&p, &[], &[]);
    assert_eq!(
        first_line(&f),
        "Audience: Only me (yours to change). Security change: YES. Check boxes"
    );
    assert_eq!(first_line(&f).len(), 70);
    assert_eq!(
        f.requested_schema.required,
        [
            "publish_1",
            "audience_1",
            "source_1",
            "site_1",
            "security_1"
        ]
    );
}

#[test]
fn security_a_name_too_long_for_its_title_is_cut_at_its_start_and_whole_in_the_message() {
    // 48 characters fit beside "new"; 49 don't, nor do 48 beside "If Public".
    let fits = format!("{}.sample.net", "a".repeat(37));
    assert_eq!(fits.len(), 48);
    let f = form(&stored(&[&fits]), &[], &[]);
    let (title, _) = box_of(&f, "site_1");
    assert_eq!(title, format!("Allow links to this new site: \"{fits}\""));
    assert_eq!(title.chars().count(), MAX_FORM_TITLE_CHARS);

    let hidden = form(&stored(&[&fits]), &sites(&[&fits]), &[]);
    let (title, _) = box_of(&hidden, "site_1");
    let end = format!("\"…{}.sample.net\"", "a".repeat(35));
    assert_eq!(title, format!("If Public, links to this site: {end}"));
    assert_eq!(title.chars().count(), MAX_FORM_TITLE_CHARS);

    let long = format!("github.com.{}.sample.net", "b".repeat(37));
    let f = form(&stored(&[&long]), &[], &[]);
    let (title, _) = box_of(&f, "site_1");
    assert!(
        title.ends_with("bbb.sample.net\"") && title.contains("\"…"),
        "{title}"
    );
    assert_eq!(title.chars().count(), MAX_FORM_TITLE_CHARS);
    assert!(f.message.contains(&format!("\nNew site: {long} (")));
}

#[test]
fn a_title_cut_right_before_www_leaves_it_out_so_that_it_never_reads_as_a_link() {
    // What is left after the cut would start with `www.www.`.
    let host = format!("aaaaa.www.www.{}.sample.net", "c".repeat(28));
    assert_eq!(host.len(), 53);
    let f = form(&stored(&[&host]), &[], &[]);
    let (title, _) = box_of(&f, "site_1");
    let end = format!("\"…{}.sample.net\"", "c".repeat(28));
    assert_eq!(title, format!("Allow links to this new site: {end}"));
    assert!(counterpoint_takes(&f.message, &f.requested_schema));
}

#[test]
fn close_sites_that_do_not_fit_the_description_are_left_out_last_first() {
    let long = |c: &str| format!("github.{}.{}.net", c.repeat(60), c.repeat(20));
    let known = [long("a"), long("b"), long("c")];
    let known: Vec<&str> = known.iter().map(String::as_str).collect();
    let f = form(&stored(&["githib.com"]), &sites(&known), &sites(&known));
    let (_, description) = box_of(&f, "site_1");
    // The config's github.com is closest; one of the long ones fits beside it.
    assert!(
        description.contains(&format!("Close to: github.com, {}. Publishing", known[0])),
        "{description}"
    );
    assert!(description.chars().count() <= MAX_FORM_DESCRIPTION_CHARS);
    assert!(f.message.contains(known[1]));
}

#[test]
fn the_sites_in_use_change_nothing_that_is_confirmed() {
    let p = stored(&["docs.sample.net"]);
    let known = sites(&["docs.sample.net"]);
    let hash = |f: &ApprovalForm| f.items[0].stored_sha256.clone();
    assert_eq!(hash(&form(&p, &[], &[])), hash(&form(&p, &known, &known)));
}

// ----------------------------------------------------------- the widening

/// A Lesson of the Owner's with a link to each of `hosts`.
fn owners(hosts: &[&str]) -> Record {
    owners_from("Example project", hosts)
}

/// The same with this Source label, from when the config named them all.
fn owners_from(label: &str, hosts: &[&str]) -> Record {
    let p = stored_as(hosts, label, &["testing"], "owner");
    let (_, hash) = p.proposal().approval(Audience::Owner);
    let flags = FlagInput {
        made_by: repertoire_core::MadeBy::Import,
        config: &config(hosts, label),
        published: &[],
        security_confirmed: false,
        labels: LabelsInUse::default(),
        source_confirmed: false,
        sites: SitesInUse::default(),
        sites_confirmed: &[],
    };
    let id = LessonId::from_random(3);
    let lesson = publish(p.proposal(), Audience::Owner, &hash, id, day(), flags);
    Record::Published(lesson.unwrap_or_else(|e| unreachable!("{e:?}")))
}

fn widening(lesson: &Record, label_public: bool, public: &[&str]) -> WidenForm {
    let label = [published(lesson).text().source_label.clone()];
    let labels = if label_public { &label[..] } else { &[] };
    widen_form(
        &ours(),
        lesson,
        Audience::Public,
        &[],
        labels,
        &sites(public),
    )
    .unwrap_or_else(|e| unreachable!("{e:?}"))
    .unwrap_or_else(|| unreachable!("it widens"))
}

fn published(record: &Record) -> &Lesson {
    match record {
        Record::Published(l) => l,
        Record::Withdrawn(_) => unreachable!("published"),
    }
}

/// Widens `lesson` with a tick in each of these boxes, `public` being the
/// sites of public Lessons by then.
fn widen_ticked(lesson: &Record, public: &[&str], ticked: &[SiteCheck]) -> Result<Audience, Rule> {
    let form = widening(lesson, true, &[]);
    rewiden(
        &ours(),
        lesson,
        Audience::Public,
        &form.hash,
        &sites(public),
        ticked,
    )
    .map(|r| *r.audience())
}

/// A tick in the box a form has for each of its sites.
fn ticks(f: &WidenForm) -> Vec<SiteCheck> {
    f.sites
        .iter()
        .map(|s| SiteCheck {
            site: s.site.clone(),
            kind: s.kind,
        })
        .collect()
}

fn boxes(kind: SiteKind, hosts: &[&str]) -> Vec<SiteCheck> {
    sites(hosts)
        .into_iter()
        .map(|site| SiteCheck { site, kind })
        .collect()
}

#[test]
fn security_a_lesson_is_widened_only_with_a_tick_for_each_site_nothing_public_shows() {
    let l = owners(&["docs.sample.net", "github.com", "reef.sample.org"]);
    for kind in [SiteKind::New, SiteKind::NotPublic] {
        for short in [
            &[][..],
            &["docs.sample.net"],
            &["reef.sample.org"],
            &["docs.sample.net", "sample.org"],
        ] {
            assert_eq!(
                widen_ticked(&l, &[], &boxes(kind, short)),
                Err(Rule::SiteUnconfirmed),
                "{short:?}"
            );
        }
        let both = boxes(kind, &["reef.sample.org", "docs.sample.net"]);
        assert_eq!(widen_ticked(&l, &[], &both), Ok(Audience::Public));
        // One that is public by now needs no tick, the other still does.
        let one = boxes(kind, &["docs.sample.net"]);
        assert_eq!(
            widen_ticked(&l, &["reef.sample.org"], &one),
            Ok(Audience::Public)
        );
        assert_eq!(
            widen_ticked(&l, &["docs.sample.net"], &one),
            Err(Rule::SiteUnconfirmed)
        );
    }
}

#[test]
fn security_a_site_that_was_public_when_the_form_was_shown_and_is_not_by_the_answer_is_refused() {
    let l = owners(&["docs.sample.net", "reef.sample.org"]);
    let shown = widening(&l, true, &["docs.sample.net"]);
    let ticked = ticks(&shown);
    assert_eq!(ticked, boxes(SiteKind::NotPublic, &["reef.sample.org"]));
    assert_eq!(
        widen_ticked(&l, &["docs.sample.net"], &ticked),
        Ok(Audience::Public)
    );
    assert_eq!(widen_ticked(&l, &[], &ticked), Err(Rule::SiteUnconfirmed));
}

#[test]
fn security_a_site_the_config_dropped_while_the_form_was_open_is_refused() {
    let l = owners(&["docs.sample.net"]);
    let named = config(&["docs.sample.net"], "Example project");
    let form = widen_form(&named, &l, Audience::Public, &[], &[], &[])
        .unwrap_or_else(|e| unreachable!("{e:?}"))
        .unwrap_or_else(|| unreachable!("it widens"));
    assert_eq!(form.sites, []);
    let answer = |c: &RepertoireConfig| {
        rewiden(c, &l, Audience::Public, &form.hash, &[], &[]).map(|r| *r.audience())
    };
    assert_eq!(answer(&named), Ok(Audience::Public));
    assert_eq!(answer(&ours()), Err(Rule::SiteUnconfirmed));
}

#[test]
fn security_a_tick_never_makes_up_for_another_text() {
    let l = owners(&["docs.sample.net"]);
    let other = widening(&owners(&["reef.sample.org"]), true, &[]).hash;
    let ticked = boxes(SiteKind::New, &["docs.sample.net"]);
    assert_eq!(
        rewiden(&ours(), &l, Audience::Public, &other, &[], &ticked),
        Err(Rule::HashMismatch)
    );
}

#[test]
fn the_widening_form_marks_each_such_site_and_has_a_box_for_it() {
    let l = owners(&["www.docs.sample.net", "github.com", "docs.sample.net"]);
    let f = widening(&l, true, &[]);
    assert_eq!(
        f.message.lines().next(),
        Some("Audience: Only me now, Public if you tick the box. Check site")
    );
    assert!(f.message.ends_with(
        "\nEvidence (https link):\n  docs.sample.net/a\nNo public Lesson links to this site yet.\
         \nEvidence (https link):\n  github.com/a\
         \nEvidence (https link):\n  docs.sample.net/a\nNo public Lesson links to this site yet."
    ));
    assert_eq!(f.requested_schema.required, ["widen", "site_1"]);
    assert_eq!(
        box_in(&f.requested_schema, "site_1"),
        (
            "If Public, links to this site: \"docs.sample.net\"",
            "Needed only for Public: no public Lesson links to this site yet. Never a private system's name."
        )
    );
    assert_eq!(
        ticks(&f),
        boxes(SiteKind::NotPublic, &["docs.sample.net"]),
        "the Lesson's own sites are known"
    );
    assert_eq!(f.sites[0].field, "site_1");
}

#[test]
fn a_widening_form_whose_sites_are_public_is_as_it_was() {
    let l = owners(&["docs.sample.net", "github.com"]);
    let f = widening(&l, true, &["docs.sample.net"]);
    assert_eq!(
        f.message.lines().next(),
        Some("Audience: Only me now, Public if you tick the box")
    );
    assert!(!f.message.contains("No public Lesson links"));
    assert_eq!(f.requested_schema.required, ["widen"]);
    assert_eq!(f.sites, []);
}

#[test]
fn a_widening_form_with_a_source_label_too_says_check_boxes() {
    let l = owners_from("Harbor map", &["docs.sample.net"]);
    let f = widening(&l, false, &[]);
    let line = f.message.lines().next().unwrap_or_default();
    assert_eq!(
        line,
        "Audience: Only me now, Public if you tick the box. Check boxes"
    );
    assert_eq!(line.len(), 62);
    assert!(f.names_source);
    assert_eq!(f.requested_schema.required, ["widen", "site_1"]);
}

// --------------------------------------------------------------- any site

const LABEL: &str = "[a-z0-9]([a-z0-9-]{0,12}[a-z0-9])?";

fn host(most: usize) -> impl Strategy<Value = String> {
    (prop::collection::vec(LABEL, 1..5), "[a-z]{2,6}")
        .prop_map(|(labels, end)| format!("{}.{end}", labels.join(".")))
        .prop_filter("a site a form may name", move |h| {
            h.len() <= most
                && !h.starts_with("www.")
                && !h.split('.').any(|l| l.starts_with("xn--"))
        })
}

proptest! {
    /// Five new sites a Proposal may link to and a new Source label, beside any
    /// known sites a config may hold: the largest form there is.
    #[test]
    fn any_sites_make_a_form_within_counterpoints_limits(
        new in prop::collection::vec(host(48), 5),
        known in prop::collection::vec(host(253), 0..6),
        hidden in 0..6_usize,
        public in any::<bool>(),
        theme in prop::sample::select(vec!["testing", "security"]),
    ) {
        let hosts: Vec<&str> = new.iter().map(String::as_str).collect();
        let p = stored_as(&hosts, "Harbor map", &[theme], "owner");
        let mut all: Vec<&str> = known.iter().map(String::as_str).collect();
        let shown = sites(if public { &all } else { &[] });
        all.extend(&hosts[..hidden.min(5)]);
        let f = form(&p, &sites(&all), &shown);
        prop_assert!(first_line(&f).chars().count() <= 72);
        prop_assert!(counterpoint_takes(&f.message, &f.requested_schema), "{f:?}");
        // Whatever Audience is chosen, ticking every box is enough.
        for a in [Audience::Public, Audience::Owner] {
            let in_use = SitesInUse { all: &sites(&all), public: &shown };
            let ticked: Vec<SiteCheck> = f.items[0].sites.iter()
                .map(|s| SiteCheck { site: s.site.clone(), kind: s.kind })
                .collect();
            for needed in site_checks(&ours(), p.proposal().text(), a, in_use) {
                prop_assert!(ticked.iter().any(|t| t.covers(&needed)));
            }
        }
    }

    /// The same for widening: five of the Lesson's own sites and a Source
    /// label, whatever is public, and every box of the form ticked is enough.
    #[test]
    fn any_sites_make_a_widening_form_within_counterpoints_limits(
        own in prop::collection::vec(host(253), 5),
        shown in 0..6_usize,
        label in any::<bool>(),
    ) {
        let hosts: Vec<&str> = own.iter().map(String::as_str).collect();
        let l = owners_from("Harbor map", &hosts);
        let public = &hosts[..shown.min(5)];
        let f = widening(&l, label, public);
        prop_assert_eq!(f.names_source, !label);
        let first = f.message.lines().next().unwrap_or_default();
        prop_assert!(first.chars().count() <= 72);
        prop_assert!(counterpoint_takes(&f.message, &f.requested_schema), "{f:?}");
        prop_assert_eq!(widen_ticked(&l, public, &ticks(&f)), Ok(Audience::Public));
    }
}
