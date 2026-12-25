//! REP-0020 PR 2: the Owner sees which Source labels are new, or on no
//! public Lesson yet, and each such label needs its own box before a Lesson
//! with it is published.

use counterpoint::FormRequest;
use proptest::prelude::*;
use repertoire_core::limits::MAX_FORM_TITLE_CHARS;
use repertoire_core::{
    ApprovalForm, Audience, ClientLabel, Date, FlagInput, FormField, FormSchema, LabelCheck,
    LabelsInUse, Lesson, LessonId, NetInput, ProposalRef, Record, RepertoireConfig, Rule,
    SOURCE_RULE, SourceLabel, StoredProposal, ThemesInUse, approval_form, check_config,
    check_proposal, close_labels, framed_proposal, known_labels, label_check, link_free, new_label,
    publish, widen_form,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

fn config(labels: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["source_labels"] = json!(labels);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

/// The config the calls are made with: it names one other project.
fn ours() -> RepertoireConfig {
    config(&["Tide table"])
}

fn label(text: &str) -> SourceLabel {
    SourceLabel::check(text).unwrap_or_else(|_| unreachable!("a label"))
}

fn labels(names: &[&str]) -> Vec<SourceLabel> {
    names.iter().map(|n| label(n)).collect()
}

fn day() -> Date {
    Date::parse("2026-12-24").unwrap_or_else(|_| unreachable!("a day"))
}

/// A stored Proposal with this Source label, from when the config named it.
fn stored(source: &str, audience: &str) -> StoredProposal {
    let v = json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["testing"],
        "basis": "measured",
        "evidence": [],
        "source_label": source,
        "happened": "2026-09",
        "audience": audience
    });
    let p = check_proposal(
        v.to_string().as_bytes(),
        &config(&[source]),
        &NetInput::default(),
    )
    .unwrap_or_else(|e| unreachable!("valid proposal: {e:?}"));
    StoredProposal::new(
        p,
        ProposalRef::from_random(7),
        ClientLabel::from_name(Some("Claude Code"), "client-1", &NetInput::default()),
        day(),
    )
}

fn form(stored: &StoredProposal, all: &[SourceLabel], public: &[SourceLabel]) -> ApprovalForm {
    let in_use = LabelsInUse { all, public };
    approval_form(&ours(), &[stored], &[], ThemesInUse::default(), in_use)
        .unwrap_or_else(|e| unreachable!("a form: {e:?}"))
}

fn first_line(form: &ApprovalForm) -> &str {
    first_line_of(&form.message)
}

fn first_line_of(message: &str) -> &str {
    message.lines().next().unwrap_or_default()
}

/// The Source label's box: its title and its description.
fn source_box(form: &ApprovalForm) -> Option<(String, String)> {
    form.requested_schema
        .properties
        .fields()
        .iter()
        .find(|(name, _)| name == "source_1")
        .map(|(_, f)| match f {
            FormField::Boolean {
                title,
                description,
                default: false,
            } => (title.clone(), description.clone().unwrap_or_default()),
            other => unreachable!("a box, off at the start: {other:?}"),
        })
}

fn publish_as(
    stored: &StoredProposal,
    audience: Audience,
    in_use: LabelsInUse<'_>,
    ticked: bool,
) -> Result<Lesson, Rule> {
    let (_, hash) = stored.proposal().approval(audience);
    publish(
        stored.proposal(),
        audience,
        &hash,
        LessonId::from_random(3),
        day(),
        FlagInput {
            config: &ours(),
            published: &[],
            security_confirmed: false,
            labels: in_use,
            source_confirmed: ticked,
        },
    )
}

// ------------------------------------------------- known, close, the same

#[test]
fn known_labels_are_those_in_use_then_the_configs_each_once() {
    let used = labels(&["Harbor map", "Tide table", "Reef log"]);
    let known = known_labels(&config(&["Tide table", "Example project"]), &used);
    assert_eq!(
        known,
        labels(&["Harbor map", "Tide table", "Reef log", "Example project"])
    );
}

#[test]
fn the_plans_pairs_are_the_same_close_or_neither_both_ways_round() {
    let none = LabelsInUse::default();
    let same = |a: &str, b: &str| {
        label_check(&config(&[b]), &label(a), Audience::Public, none)
            == LabelCheck::SameAs(label(b))
    };
    let close = |a: &str, b: &str| !close_labels(&label(a), &labels(&[b])).is_empty();
    for (a, b, is_same, is_close) in [
        ("Harbor map", "harbor-map", true, true),
        ("HarborMap", "Harbor map", true, true),
        ("Harbor map", "Harbor map site", false, true),
        ("Harbor map", "Harbour map", false, true),
        ("Harbor map", "Tide table", false, false),
        // No ASCII letter or digit in common, and none at all.
        ("Harbor map", "港の地図", false, false),
        ("&&", "..", false, false),
        ("港の地図", "海の地図", false, false),
    ] {
        for (a, b) in [(a, b), (b, a)] {
            assert_eq!(same(a, b), is_same, "{a} / {b}");
            assert_eq!(close(a, b), is_close, "{a} / {b}");
        }
    }
}

#[test]
fn a_new_label_names_three_close_ones_and_the_proposals_it_is_new_on_too() {
    let known = labels(&[
        "Map tools",
        "Harbor",
        "Tide table",
        "harbor-map",
        "Harbor map site",
    ]);
    let (same, close, far, known_one) = (
        label("Harbor map"),
        label("Harbor maps two"),
        label("Reef log"),
        label("Harbor"),
    );
    let beside = [(1, &known_one), (2, &far), (3, &close), (4, &same)];
    let new = new_label(&label("Harbor map"), &known, &beside).unwrap_or_else(|| unreachable!());
    assert_eq!(
        new.close_to,
        labels(&["harbor-map", "Harbor", "Harbor map site"])
    );
    assert_eq!((new.also_new_on, new.also_new_on_more), (vec![4, 3], 0));
    assert_eq!(new_label(&label("Harbor"), &known, &beside), None);
}

// --------------------------------------------------------------- the rule

#[test]
fn what_a_label_needs_follows_who_can_see_it_already_and_who_will() {
    let public = labels(&["Harbor map"]);
    let all = labels(&["Harbor map", "Reef log"]);
    let in_use = LabelsInUse {
        all: &all,
        public: &public,
    };
    let group = Audience::parse("group:G-0000000007").unwrap_or_else(|_| unreachable!());
    let check = |l: &str, a: Audience| label_check(&ours(), &label(l), a, in_use);
    for a in [Audience::Public, Audience::Owner, group] {
        assert_eq!(check("Tide table", a), LabelCheck::Known, "in the config");
        assert_eq!(check("Harbor map", a), LabelCheck::Known, "public");
        assert_eq!(check("Kelp count", a), LabelCheck::Confirm, "new");
        for (l, known) in [
            ("harbor-map", "Harbor map"),
            ("REEF LOG", "Reef log"),
            ("TideTable", "Tide table"),
        ] {
            assert_eq!(check(l, a), LabelCheck::SameAs(label(known)));
        }
    }
    assert_eq!(check("Reef log", Audience::Owner), LabelCheck::Known);
    assert_eq!(check("Reef log", Audience::Public), LabelCheck::Confirm);
    assert_eq!(check("Reef log", group), LabelCheck::Confirm);
}

#[test]
fn a_label_in_use_is_never_refused_as_another_spelling() {
    // Two spellings from before this rule: each stays usable.
    let all = labels(&["harbor-map", "Harbor map"]);
    let public = labels(&["harbor-map"]);
    let in_use = LabelsInUse {
        all: &all,
        public: &public,
    };
    let check = |a| label_check(&ours(), &label("Harbor map"), a, in_use);
    assert_eq!(check(Audience::Public), LabelCheck::Confirm);
    assert_eq!(check(Audience::Owner), LabelCheck::Known);
}

#[test]
fn security_nothing_is_published_with_a_new_label_unless_its_own_box_is_ticked() {
    let p = stored("Harbor map", "public");
    let none = LabelsInUse::default();
    for a in [Audience::Public, Audience::Owner] {
        assert_eq!(
            publish_as(&p, a, none, false).err(),
            Some(Rule::SourceUnconfirmed)
        );
        assert!(publish_as(&p, a, none, true).is_ok());
    }
}

#[test]
fn security_an_owner_only_label_needs_the_box_to_go_public_and_not_to_stay() {
    let p = stored("Harbor map", "public");
    let all = labels(&["Harbor map"]);
    let hidden = LabelsInUse {
        all: &all,
        public: &[],
    };
    assert_eq!(
        publish_as(&p, Audience::Public, hidden, false).err(),
        Some(Rule::SourceUnconfirmed)
    );
    assert!(publish_as(&p, Audience::Public, hidden, true).is_ok());
    assert!(publish_as(&p, Audience::Owner, hidden, false).is_ok());
}

#[test]
fn security_another_spelling_of_a_known_label_is_never_published() {
    let all = labels(&["harbor-map"]);
    let in_use = LabelsInUse {
        all: &all,
        public: &all,
    };
    for ticked in [true, false] {
        assert_eq!(
            publish_as(
                &stored("Harbor map", "public"),
                Audience::Public,
                in_use,
                ticked
            )
            .err(),
            Some(Rule::UseKnownLabel)
        );
    }
}

// --------------------------------------------------------------- the form

#[test]
fn a_label_readers_can_see_already_leaves_the_form_as_it_was() {
    let seen = labels(&["Harbor map"]);
    for (source, all, public) in [
        ("Tide table", &[][..], &[][..]),
        ("Harbor map", &seen, &seen),
    ] {
        let f = form(&stored(source, "public"), all, public);
        assert_eq!(
            first_line(&f),
            "Audience: Public (yours to change). Security change: no"
        );
        assert_eq!(source_box(&f), None);
        assert_eq!(f.items[0].source, None);
        assert!(!f.message.contains("New Source") && !f.message.contains(SOURCE_RULE));
    }
}

#[test]
fn a_new_label_is_in_the_first_line_in_its_own_box_and_under_the_source() {
    let known = labels(&["Harbor map site", "Harbour map"]);
    let f = form(&stored("Harbor map", "owner"), &known, &known);
    assert_eq!(
        first_line(&f),
        "Audience: Only me (yours to change). Security change: no. New Source"
    );
    let names: Vec<&str> = f
        .requested_schema
        .required
        .iter()
        .map(String::as_str)
        .collect();
    assert_eq!(names, ["publish_1", "audience_1", "source_1"]);
    assert_eq!(f.items[0].source.as_deref(), Some("source_1"));
    let (title, description) = source_box(&f).unwrap_or_default();
    assert_eq!(title, r#"Not a private repo's real name: "Harbor map""#);
    assert_eq!(
        description,
        "Close to: Harbour map, Harbor map site. Never a private repository's real name, unless you made it public. Publishing this Lesson adds the label."
    );
    assert!(f.message.contains("\nSource: Harbor map\nNew Source, on no published Lesson yet (close to: Harbour map, Harbor map site). Never a private repository's real name, unless you made it public. Publishing this Lesson adds it.\nHappened:"));
}

#[test]
fn the_first_label_of_an_empty_library_has_no_close_one() {
    let f = form(&stored("Harbor map", "public"), &[], &[]);
    let (_, description) = source_box(&f).unwrap_or_default();
    assert_eq!(
        description,
        "Never a private repository's real name, unless you made it public. Publishing this Lesson adds the label."
    );
    assert!(f.message.contains("(none found spelled alike)"));
}

#[test]
fn a_label_only_the_owner_has_seen_is_checked_before_it_goes_public() {
    let all = labels(&["Harbor map"]);
    let f = form(&stored("Harbor map", "public"), &all, &[]);
    assert_eq!(
        first_line(&f),
        "Audience: Public (yours to change). Security change: no. Check Source"
    );
    let (title, description) = source_box(&f).unwrap_or_default();
    assert_eq!(title, r#"If Public, no private repo's name: "Harbor map""#);
    assert!(description.starts_with("Needed only for Public: "));
    assert!(
        f.message
            .contains("\nNo public Lesson shows this Source yet. Never a private")
    );
}

#[test]
fn another_spelling_of_a_known_label_still_makes_a_form_and_names_it() {
    let known = labels(&["harbor-map"]);
    let f = form(&stored("Harbor map", "public"), &known, &known);
    let (_, description) = source_box(&f).unwrap_or_default();
    assert!(description.starts_with("Close to: harbor-map. "));
}

#[test]
fn a_close_label_that_reads_as_a_link_is_left_out_of_the_form() {
    let known = labels(&["www.harbor map", "Harbor map www", "Harbor map two"]);
    let f = form(&stored("Harbor map", "public"), &known, &known);
    let (_, description) = source_box(&f).unwrap_or_default();
    assert!(
        description.starts_with("Close to: Harbor map two. "),
        "{description}"
    );
    let framed = framed_proposal(
        &ours(),
        &stored("Harbor map", "public"),
        &[],
        &[],
        &known,
        &[],
    );
    assert!(framed.contains("(close to: Harbor map two)"));
}

#[test]
fn the_labels_change_nothing_that_is_confirmed() {
    let p = stored("Harbor map", "public");
    let known = labels(&["Harbor map"]);
    let hash = |f: &ApprovalForm| f.items[0].stored_sha256.clone();
    assert_eq!(hash(&form(&p, &[], &[])), hash(&form(&p, &known, &known)));
}

#[test]
fn the_framed_proposal_says_a_label_is_new_and_nothing_for_a_known_one() {
    let p = stored("Harbor map", "public");
    let known = labels(&["Harbor map"]);
    assert!(
        framed_proposal(&ours(), &p, &[], &[], &[], &[]).contains("\nNew Source, on no published")
    );
    assert!(!framed_proposal(&ours(), &p, &[], &[], &known, &[]).contains("New Source"));
}

// ----------------------------------------------------------- the widening

fn widening(source: &str, public: &[SourceLabel]) -> repertoire_core::WidenForm {
    let lesson = publish_as(
        &stored(source, "owner"),
        Audience::Owner,
        LabelsInUse::default(),
        true,
    )
    .unwrap_or_else(|e| unreachable!("{e:?}"));
    widen_form(
        &ours(),
        &Record::Published(lesson),
        Audience::Public,
        &[],
        public,
    )
    .unwrap_or_else(|e| unreachable!("{e:?}"))
    .unwrap_or_else(|| unreachable!("it widens"))
}

fn widen_box(f: &repertoire_core::WidenForm) -> (&str, Option<&str>) {
    match f.requested_schema.properties.fields() {
        [
            (
                _,
                FormField::Boolean {
                    title,
                    description,
                    default: false,
                },
            ),
        ] => (title, description.as_deref()),
        other => unreachable!("one box, off at the start: {other:?}"),
    }
}

#[test]
fn the_widening_box_names_a_label_no_public_lesson_shows() {
    let f = widening("Harbor map", &[]);
    assert_eq!(
        f.message.lines().next(),
        Some("Audience: Only me now, Public if you tick the box. Check Source")
    );
    let id = LessonId::from_random(3);
    let (title, description) = widen_box(&f);
    assert!(f.names_source);
    assert_eq!(
        title,
        format!("Show {id} to public with Source \"Harbor map\"")
    );
    assert!(description.is_some_and(|d| d.contains(SOURCE_RULE)));
    // Another spelling being public doesn't stop it: this text is published.
    assert_eq!(widening("Harbor map", &labels(&["harbor-map"])), f);
    let seen = widening("Harbor map", &labels(&["Harbor map"]));
    assert_eq!(
        widen_box(&seen),
        (&*format!("Show Lesson {id} to public"), None)
    );
    assert!(!seen.names_source);
    assert!(!seen.message.contains("Check Source"));
}

#[test]
fn an_old_label_too_long_for_a_title_is_cut_there_and_whole_in_the_message() {
    let long = "Harbor map ".repeat(5) + "north";
    let f = widening(&long, &[]);
    let (title, _) = widen_box(&f);
    assert_eq!(title.chars().count(), MAX_FORM_TITLE_CHARS);
    assert!(title.ends_with("…\""), "{title}");
    assert!(f.message.contains(&long));
    let f = form(&stored(&long, "public"), &[], &[]);
    let (title, _) = source_box(&f).unwrap_or_default();
    assert_eq!(title, format!("Check Source: \"{long}\""));
}

// -------------------------------------------------------------- any label

/// The form as the Worker sends it, read by Counterpoint's own check.
fn counterpoint_takes(message: &str, schema: &FormSchema) -> bool {
    let fields: serde_json::Map<String, Value> = schema
        .properties
        .fields()
        .iter()
        .map(|(name, field)| {
            let field = match field {
                FormField::Boolean {
                    title,
                    description,
                    default,
                } => {
                    json!({"type": "boolean", "title": title, "description": description, "default": default})
                }
                FormField::String {
                    title,
                    options,
                    default,
                } => {
                    let options: Vec<Value> = options
                        .iter()
                        .map(|o| json!({"value": o.value, "title": o.title}))
                        .collect();
                    json!({"type": "choice", "title": title, "options": options, "default": default})
                }
            };
            (name.clone(), field)
        })
        .collect();
    let sent = json!({"message": message, "fields": fields, "required": schema.required});
    FormRequest::from_json(&sent.to_string()).is_ok()
}

proptest! {
    #[test]
    fn close_labels_only_answers_labels_it_was_given(
        a in "[A-Za-z0-9 .&'-]{1,36}",
        others in prop::collection::vec("[A-Za-z0-9 .&'-]{1,36}", 0..8),
    ) {
        prop_assume!(SourceLabel::check(&a).is_ok());
        let others: Vec<SourceLabel> =
            others.iter().filter_map(|o| SourceLabel::check(o).ok()).collect();
        let close = close_labels(&label(&a), &others);
        prop_assert!(close.len() <= 3);
        prop_assert!(close.iter().all(|c| others.contains(c)));
    }

    /// Any new label of the shape PR 3 allows, beside any known ones a
    /// config may hold.
    #[test]
    fn any_label_makes_a_form_within_counterpoints_limits(
        source in "[A-Za-z0-9]([A-Za-z0-9]|[ .&'-][A-Za-z0-9]){0,17}",
        known in prop::collection::vec("[!-~é]([ -~é]{0,58}[!-~é])?", 0..6),
        public in any::<bool>(),
    ) {
        prop_assume!(link_free(&source));
        let known: Vec<SourceLabel> =
            known.iter().filter_map(|k| SourceLabel::check(k).ok()).collect();
        let f = form(&stored(&source, "public"), &known, if public { &known } else { &[] });
        prop_assert!(first_line(&f).chars().count() <= 72);
        prop_assert!(counterpoint_takes(&f.message, &f.requested_schema), "{f:?}");
        let w = widening(&source, &[]);
        prop_assert!(first_line_of(&w.message).chars().count() <= 72);
        prop_assert!(counterpoint_takes(&w.message, &w.requested_schema), "{w:?}");
    }
}
