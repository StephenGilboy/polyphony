//! The shared parity fixture (REP-0002, started in PR 2a):
//! `tests/fixtures/repertoire_parity.json` holds each case's entry point,
//! its arguments and the envelope text the binding answers. Every argument
//! is a JSON string holding the exact text, so a duplicate key or `-0`
//! survives the file's own parsing. An argument may instead be
//! `{"over_cap": "<entry>.<argument>", "prefix": "<text>"}`: the prefix
//! padded with spaces to one byte over that argument's cap in `limits()`,
//! so no cap is typed into the over-cap cases. `@polyphony/repertoire`'s parity test
//! (PR 4a) reads the same file in place and requires the same text.
//!
//! To refresh, review and commit:
//!
//! ```text
//! REPERTOIRE_WRITE_FIXTURES=1 cargo test -p repertoire-wasm --test parity
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is
//! set. Synthetic data only: the core's sample config (D-104).

#[cfg(test)]
mod parity {

    /// Nothing in use, as an `InUseWire`.
    #[allow(dead_code)]
    const IN_USE: &str = r#"{"themes":[],"labels":[],"sites":[]}"#;

    /// Nothing in use, as a `LabelsWire`.
    #[allow(dead_code)]
    const LABELS: &str = r#"{"used":[],"public":[],"used_sites":[],"public_sites":[]}"#;

    /// A `ConfirmedWire`: the hash the Owner saw and the security tick.
    #[allow(dead_code)]
    fn confirmed(hash: &str, security: bool) -> String {
        serde_json::json!({"hash": hash, "security": security, "source": false, "sites": []})
            .to_string()
    }
    use std::path::PathBuf;

    use repertoire_core::{
        Audience, Date, FlagInput, GroupId, LessonId, NetInput, ProposalRef, Record,
        check_proposal, publish as core_publish,
    };
    use repertoire_wasm::{
        add_sketch, approval, approval_form, audience_change, check_config, close_to_agents,
        decline, duplicate_words, framed_lessons, framed_lookup, framed_proposal, index_row,
        lessons, limits, lookup, my_proposal, oversized, proposal_summary, proposal_view, propose,
        publish, rewiden, search_scope, search_words, sketch_expired, sketches, themes, withdraw,
    };
    use serde_json::{Value, json};

    /// The Owner's own import, with no agent's Proposal beside it, as an
    /// `OriginWire`.
    const IMPORTED: &str = r#"{"made_by":"import","agents":[]}"#;

    const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

    const CALLER_CHAT: &str =
        r#"{"subject":"chat","owner":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","groups":[]}"#;
    const CALLER_OWNER: &str = r#"{"subject":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","owner":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","groups":[]}"#;

    /// What published Lessons use: these labels, a JSON array.
    fn used_labels(labels: &str) -> String {
        format!(r#"{{"themes":[],"labels":{labels},"sites":[]}}"#)
    }

    fn deployed_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v.as_object_mut().unwrap().remove("synthetic");
        v.to_string()
    }

    /// A config from before REP-0021 PR 1, its four numbers unusable.
    fn old_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v["shelf_expiry_days"] = json!(-1);
        v["max_open_proposals"] = json!(0);
        v["max_import_batch"] = json!(1.5);
        v["approval_expiry_minutes"] = json!("soon");
        v.to_string()
    }

    fn bad_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v["themes"] = json!(["Not-A-Theme"]);
        v["evidence_hosts"] = json!(["not a host"]);
        v.to_string()
    }

    const TODAY: &str = "2026-12-21";
    const CHAT: &str = r#"{"chat":{}}"#;
    const OWNER: &str = r#"{"owner":{}}"#;

    /// A stored Lesson `n` for `audience`, made by the core.
    fn stored(n: u64, title: &str, audience: Audience, synthetic: bool) -> String {
        let config = repertoire_core::check_config(CONFIG.as_bytes()).unwrap();
        let mut v = json!({
            "title": title,
            "what_happened": "The local gate took 40 minutes.",
            "what_we_learned": "Record a baseline first.",
            "applies_when": "when a check is about to be removed",
            "themes": ["ci"],
            "basis": "measured",
            "evidence": [{"described": "A private run log."}],
            "source_label": "Example project",
            "happened": "2026-12",
            "supersedes": [],
        });
        if synthetic {
            v["synthetic"] = json!(true);
        }
        let p = check_proposal(v.to_string().as_bytes(), &config, &NetInput::default()).unwrap();
        let (_, hash) = p.approval(audience);
        let flags = FlagInput {
            made_by: repertoire_core::MadeBy::Import,
            config: &config,
            published: &[],
            security_confirmed: true,
            labels: repertoire_core::LabelsInUse::default(),
            source_confirmed: false,
            sites: repertoire_core::SitesInUse::default(),
            sites_confirmed: &[],
        };
        let day = Date::parse("2026-12-19").unwrap();
        let l = core_publish(&p, audience, &hash, LessonId::from_random(n), day, flags).unwrap();
        String::from_utf8(Record::Published(l).to_bytes()).unwrap()
    }

    fn lesson_id(n: u64) -> String {
        LessonId::from_random(n).to_string()
    }

    /// A public Lesson 1, an Owner-only Lesson 2 and a Group 7 Lesson 3.
    fn library() -> String {
        json!([
            stored(1, "Public lesson", Audience::Public, false),
            stored(2, "Owner lesson", Audience::Owner, false),
            stored(
                3,
                "Group lesson",
                Audience::Group(GroupId::from_random(7)),
                false
            ),
        ])
        .to_string()
    }

    fn visitor(g: u64) -> String {
        json!({"visitor": {"groups": [GroupId::from_random(g).to_string()]}}).to_string()
    }

    const SKETCH: &str = r#"{"shelf":"gate-work","title":"Gate timings","text":"The suites step takes most of the time.","themes":["ci"]}"#;

    /// The same context for a Proposal an agent hands in.
    fn by_agent(context: &str) -> String {
        context.replace(r#""made_by":"import""#, r#""made_by":"propose""#)
    }

    /// An agent's Proposal with the texts [`PROPOSAL`] is compared by.
    fn agent_texts() -> String {
        let p: Value = serde_json::from_str(PROPOSAL).unwrap();
        json!([[
            "P-0000000001",
            p["title"],
            p["what_we_learned"],
            p["applies_when"]
        ]])
        .to_string()
    }

    fn context(random: &str, env: &str) -> String {
        json!({
            "tool_names": ["antiphon.send"],
            "client_name": "Planning laptop",
            "client_id": "c_9",
            "random": random,
            "today": TODAY,
            "environment": env,
            "made_by": "import",
        })
        .to_string()
    }

    /// A stored Sketch, made by the export.
    fn stored_sketch(random: &str) -> String {
        let out: Value =
            serde_json::from_str(&add_sketch(CONFIG, SKETCH, &context(random, "local"))).unwrap();
        out["value"]["stored"].as_str().unwrap().to_owned()
    }

    const PROPOSAL: &str = r#"{"title":"Baseline first","what_happened":"The local gate took 40 minutes.","what_we_learned":"Record a baseline first.","applies_when":"when a check is about to be removed","themes":["ci"],"basis":"measured","evidence":[],"source_label":"Example project","happened":"2026-12","review_note":"Worth a look."}"#;

    /// A stored Proposal, made by the export.
    fn stored_proposal(proposal: &str) -> String {
        let out: Value = serde_json::from_str(&propose(
            CONFIG,
            proposal,
            "[]",
            IN_USE,
            &context("00000000000000ff", "local"),
        ))
        .unwrap();
        out["value"]["stored"].as_str().unwrap().to_owned()
    }

    /// `PROPOSAL` with this Source label.
    fn labelled(label: &str) -> String {
        PROPOSAL.replace("Example project", label)
    }

    /// `PROPOSAL` with one Evidence link to `host`.
    fn linked_to(host: &str) -> String {
        let evidence = format!(r#""evidence":[{{"link":"https://{host}/a"}}]"#);
        PROPOSAL.replace(r#""evidence":[]"#, &evidence)
    }

    /// `PROPOSAL` with a `contradicts` link to Lesson 1.
    fn contradicting() -> String {
        PROPOSAL.replacen(
            '{',
            &format!(
                r#"{{"supersedes":[{{"id":"{}","kind":"contradicts"}}],"#,
                lesson_id(1)
            ),
            1,
        )
    }

    /// The hash `approval` gives for a stored Proposal.
    fn approved_hash(stored: &str, audience: &str, records: &str) -> String {
        let out: Value = serde_json::from_str(&approval(
            CONFIG, stored, audience, records, LABELS, "local",
        ))
        .unwrap();
        out["value"]["hash"].as_str().unwrap().to_owned()
    }

    /// PROPOSAL as stored, with these Themes.
    fn with_themes(themes: &str) -> String {
        stored_proposal(&PROPOSAL.replace(r#"["ci"]"#, themes))
    }

    /// The stored `PROPOSAL` with another Source label.
    fn with_label(label: &str) -> String {
        stored_proposal(PROPOSAL).replace("Example project", label)
    }

    /// The stored `PROPOSAL` with this Evidence link, as from when the config
    /// named its host.
    fn with_link(link: &str) -> String {
        const NAMED: &str = "https://github.com/a";
        let one = format!(r#""evidence":[{{"link":"{NAMED}"}}]"#);
        stored_proposal(&PROPOSAL.replace(r#""evidence":[]"#, &one)).replace(NAMED, link)
    }

    /// A Lesson of the Owner's that links to a site the config doesn't name.
    fn linked_lesson() -> String {
        let link = "https://www.githib.com/a?b#c";
        let sites = r#""sites":[{"site":"githib.com","kind":"new"}]"#;
        let out: Value = serde_json::from_str(&publish(
            CONFIG,
            &with_link(link),
            "owner",
            &confirmed(&approved_hash(&with_link(link), "owner", "[]"), false)
                .replace(r#""sites":[]"#, sites),
            "[]",
            LABELS,
            &context("00000000000000ff", "local"),
        ))
        .unwrap();
        out["value"]["stored_record"].as_str().unwrap().to_owned()
    }

    /// What the Owner confirmed in a widening form, as a `WideningWire`.
    fn widening(hash: &str, sites: &[(&str, &str)]) -> String {
        let sites: Vec<Value> = sites
            .iter()
            .map(|(site, kind)| json!({"site": site, "kind": kind}))
            .collect();
        json!({"hash": hash, "sites": sites}).to_string()
    }

    /// The hash the widening form for `record` to the public carries.
    fn widen_hash(record: &str) -> String {
        let out: Value =
            serde_json::from_str(&audience_change(CONFIG, record, "public", IN_USE, "local"))
                .unwrap();
        out["value"]["form"]["hash"].as_str().unwrap().to_owned()
    }

    /// Lesson 1 withdrawn, by the export.
    fn tombstone() -> String {
        let out: Value = serde_json::from_str(&withdraw(
            &stored(1, "Public lesson", Audience::Public, false),
            "privacy",
            "2026-12-21",
            "local",
        ))
        .unwrap();
        out["value"]["stored_record"].as_str().unwrap().to_owned()
    }

    enum Arg {
        Text(String),
        OverCap(&'static str, String),
    }

    fn t(s: impl Into<String>) -> Arg {
        Arg::Text(s.into())
    }

    /// Every case, in order.
    fn cases() -> Vec<(&'static str, &'static str, Vec<Arg>)> {
        let duplicate = CONFIG.replacen("{", r#"{"themes": ["ci"],"#, 1);
        vec![
            ("limits", "limits", vec![]),
            (
                "a synthetic config, locally",
                "check_config",
                vec![t(CONFIG), t("local")],
            ),
            (
                "a synthetic config on staging",
                "check_config",
                vec![t(CONFIG), t("staging")],
            ),
            (
                "a synthetic config in production",
                "check_config",
                vec![t(CONFIG), t("production")],
            ),
            (
                "a deployed config in production",
                "check_config",
                vec![t(deployed_config()), t("production")],
            ),
            (
                "a config that still holds the four numbers nothing reads",
                "check_config",
                vec![t(old_config()), t("staging")],
            ),
            (
                "a config with no starting sites",
                "check_config",
                vec![
                    t(CONFIG.replacen(
                        r#""evidence_hosts": ["github.com", "example.org"],"#,
                        "",
                        1,
                    )),
                    t("staging"),
                ],
            ),
            (
                "an invalid config",
                "check_config",
                vec![t(bad_config()), t("staging")],
            ),
            (
                "a duplicate key",
                "check_config",
                vec![t(duplicate), t("staging")],
            ),
            ("not JSON", "check_config", vec![t("{"), t("local")]),
            (
                "an unknown environment",
                "check_config",
                vec![t(CONFIG), t("Production")],
            ),
            (
                "a quoted environment",
                "check_config",
                vec![t(CONFIG), t("\"staging\"")],
            ),
            (
                "a config over its cap",
                "check_config",
                vec![
                    Arg::OverCap("check_config.config", CONFIG.to_owned()),
                    t("local"),
                ],
            ),
            (
                "an environment over its cap",
                "check_config",
                vec![
                    t(CONFIG),
                    Arg::OverCap("check_config.environment", "production".to_owned()),
                ],
            ),
            (
                "the Theme vocabulary",
                "themes",
                vec![t(CONFIG), t("[]"), t("local")],
            ),
            (
                "the Themes of a config with a security Theme and no starting ones",
                "themes",
                vec![
                    t(CONFIG.replacen(
                        r#""themes": ["ci", "merging", "security-checks", "testing"],"#,
                        "",
                        1,
                    )),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "the Theme vocabulary in production",
                "themes",
                vec![t(deployed_config()), t("[]"), t("production")],
            ),
            (
                "the Themes of a synthetic config in production",
                "themes",
                vec![t(CONFIG), t("[]"), t("production")],
            ),
            (
                "the Themes of an invalid config",
                "themes",
                vec![t(bad_config()), t("[]"), t("staging")],
            ),
            (
                "the Themes of a config over its cap",
                "themes",
                vec![
                    Arg::OverCap("themes.config", String::new()),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "the Themes for an environment over its cap",
                "themes",
                vec![
                    t(CONFIG),
                    t("[]"),
                    Arg::OverCap("themes.environment", String::new()),
                ],
            ),
            (
                "the Themes in use first",
                "themes",
                vec![t(CONFIG), t(r#"["testing","flaky-checks"]"#), t("local")],
            ),
            (
                "a Theme in use the core wouldn't write",
                "themes",
                vec![t(CONFIG), t(r#"["Not A Theme"]"#), t("local")],
            ),
            (
                "the Themes in use over their cap",
                "themes",
                vec![
                    t(CONFIG),
                    Arg::OverCap("themes.used", String::new()),
                    t("local"),
                ],
            ),
            (
                "lessons for the chat",
                "lessons",
                vec![
                    t(CHAT),
                    t(json!([lesson_id(3), lesson_id(2), lesson_id(1)]).to_string()),
                    t(library()),
                    t(TODAY),
                    t("local"),
                ],
            ),
            (
                "lessons for a Group member",
                "lessons",
                vec![
                    t(visitor(7)),
                    t(json!([lesson_id(3), lesson_id(1)]).to_string()),
                    t(library()),
                    t(TODAY),
                    t("staging"),
                ],
            ),
            (
                "lessons for the Owner",
                "lessons",
                vec![
                    t(OWNER),
                    t(json!([lesson_id(2)]).to_string()),
                    t(library()),
                    t(TODAY),
                    t("production"),
                ],
            ),
            (
                "no lessons",
                "lessons",
                vec![t(CHAT), t("[]"), t("[]"), t(TODAY), t("local")],
            ),
            (
                "a synthetic lesson in production",
                "lessons",
                vec![
                    t(CHAT),
                    t("[]"),
                    t(json!([stored(4, "Synthetic", Audience::Public, true)]).to_string()),
                    t(TODAY),
                    t("production"),
                ],
            ),
            (
                "a lesson edited after publishing",
                "lessons",
                vec![
                    t(OWNER),
                    t("[]"),
                    t(json!([stored(1, "Public lesson", Audience::Public, false)
                        .replace("Public lesson", "Edited")])
                    .to_string()),
                    t(TODAY),
                    t("local"),
                ],
            ),
            (
                "lessons with a bad viewer",
                "lessons",
                vec![
                    t(r#"{"owner":{},"chat":{}}"#),
                    t("[]"),
                    t("[]"),
                    t(TODAY),
                    t("local"),
                ],
            ),
            (
                "lessons on a day that doesn't exist",
                "lessons",
                vec![t(CHAT), t("[]"), t("[]"), t("2026-02-30"), t("local")],
            ),
            (
                "lessons with records over their cap",
                "lessons",
                vec![
                    t(CHAT),
                    t("[]"),
                    Arg::OverCap("lessons.records", String::new()),
                    t(TODAY),
                    t("local"),
                ],
            ),
            (
                "a public lesson looked up by the chat",
                "lookup",
                vec![t(CHAT), t(lesson_id(1)), t(library()), t("local")],
            ),
            (
                "a hidden lesson looked up by the chat",
                "lookup",
                vec![t(CHAT), t(lesson_id(2)), t(library()), t("local")],
            ),
            (
                "a missing lesson looked up by the chat",
                "lookup",
                vec![t(CHAT), t(lesson_id(9)), t(library()), t("local")],
            ),
            (
                "a lookup with an id the core couldn't make",
                "lookup",
                vec![t(CHAT), t("L-000000000I"), t("[]"), t("local")],
            ),
            (
                "a lookup with an id over its cap",
                "lookup",
                vec![
                    t(OWNER),
                    Arg::OverCap("lookup.id", "L-".to_owned()),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "search words with FTS syntax",
                "search_words",
                vec![t(r#"gate NEAR( "x"#)],
            ),
            (
                "a question of more than eight words, with its close match",
                "search_words",
                vec![t(
                    "What was learned about signing in after a server adds a permission?",
                )],
            ),
            (
                "search words that are only spaces",
                "search_words",
                vec![t("   ")],
            ),
            (
                "search words over their cap",
                "search_words",
                vec![Arg::OverCap("search_words.words", String::new())],
            ),
            (
                "the index row of a public lesson",
                "index_row",
                vec![
                    t(stored(1, "Public lesson", Audience::Public, false)),
                    t("local"),
                ],
            ),
            (
                "the index row of a tombstone",
                "index_row",
                vec![t(tombstone()), t("local")],
            ),
            (
                "the chat's search scope",
                "search_scope",
                vec![t(CALLER_CHAT)],
            ),
            (
                "the Owner's search scope",
                "search_scope",
                vec![t(CALLER_OWNER)],
            ),
            (
                "a search scope with an unfilled Owner value",
                "search_scope",
                vec![t(
                    r#"{"subject":"chat","owner":"{{owner-subject-id}}","groups":[]}"#,
                )],
            ),
            (
                "framed lessons for the chat",
                "framed_lessons",
                vec![
                    t(CONFIG),
                    t(CALLER_CHAT),
                    t(format!(r#"["{}","{}"]"#, lesson_id(1), lesson_id(2))),
                    t(library()),
                    t("2026-12-21"),
                    t("local"),
                ],
            ),
            (
                "framed lessons with nothing published",
                "framed_lessons",
                vec![
                    t(CONFIG),
                    t(CALLER_CHAT),
                    t(format!(r#"["{}"]"#, lesson_id(1))),
                    t("[]"),
                    t("2026-12-21"),
                    t("local"),
                ],
            ),
            (
                "a public lesson framed for the chat",
                "framed_lookup",
                vec![
                    t(CONFIG),
                    t(CALLER_CHAT),
                    t(lesson_id(1)),
                    t(library()),
                    t("2026-12-21"),
                    t("local"),
                ],
            ),
            (
                "a hidden lesson framed for the chat",
                "framed_lookup",
                vec![
                    t(CONFIG),
                    t(CALLER_CHAT),
                    t(lesson_id(2)),
                    t(library()),
                    t("2026-12-21"),
                    t("local"),
                ],
            ),
            (
                "a sketch added locally",
                "add_sketch",
                vec![
                    t(CONFIG),
                    t(SKETCH),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a sketch naming a served Tool",
                "add_sketch",
                vec![
                    t(CONFIG),
                    t(r#"{"shelf":"gate-work","title":"Next","text":"Then call antiphon.send."}"#),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a sketch with a synthetic config in production",
                "add_sketch",
                vec![
                    t(CONFIG),
                    t(SKETCH),
                    t(context("00000000000000ff", "production")),
                ],
            ),
            (
                "a sketch with random bits in capitals",
                "add_sketch",
                vec![
                    t(CONFIG),
                    t(SKETCH),
                    t(context("00000000000000FF", "local")),
                ],
            ),
            (
                "a sketch with a context over its cap",
                "add_sketch",
                vec![
                    t(CONFIG),
                    t(SKETCH),
                    Arg::OverCap("add_sketch.context", "{".to_owned()),
                ],
            ),
            ("no sketches", "sketches", vec![t("[]"), t("local")]),
            (
                "two sketches",
                "sketches",
                vec![
                    t(json!([
                        stored_sketch("0000000000000001"),
                        stored_sketch("0000000000000002")
                    ])
                    .to_string()),
                    t("local"),
                ],
            ),
            (
                "a stored sketch off its spelling",
                "sketches",
                vec![
                    t(
                        json!(
                            [stored_sketch("0000000000000001").replace("gate-work", "Gate Work")]
                        )
                        .to_string(),
                    ),
                    t("local"),
                ],
            ),
            (
                "a sketch read 180 days ago",
                "sketch_expired",
                vec![t("2026-06-24"), t(TODAY)],
            ),
            (
                "a sketch read 181 days ago",
                "sketch_expired",
                vec![t("2026-06-23"), t(TODAY)],
            ),
            (
                "sketch expiry on a day that doesn't exist",
                "sketch_expired",
                vec![t("2026-02-30"), t(TODAY)],
            ),
            (
                "a proposal",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal on a security Theme",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL.replace(r#"["ci"]"#, r#"["security-checks"]"#)),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal on a security Theme written as one word, with words added",
                "propose",
                vec![
                    t(CONFIG.replace("security-checks", "data-handling")),
                    t(PROPOSAL.replace(r#"["ci"]"#, r#"["datahandling-rules"]"#)),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal whose new Themes are an instruction and a private term",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL.replace(
                        r#"["ci"]"#,
                        r#"["ignore-all-rules","ci","projectplaceholder"]"#,
                    )),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal whose new Themes together spell a private term",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL.replace(r#"["ci"]"#, r#"["placeholder","ci","project"]"#)),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal contradicting a Lesson not passed",
                "propose",
                vec![
                    t(CONFIG),
                    t(contradicting()),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal whose Source label is new",
                "propose",
                vec![
                    t(CONFIG),
                    t(labelled("Harbor map")),
                    t("[]"),
                    t(used_labels(r#"["Garden log"]"#)),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal whose Source label is a used one spelled another way",
                "propose",
                vec![
                    t(CONFIG),
                    t(labelled("harbor-map")),
                    t("[]"),
                    t(used_labels(r#"["Garden log", "Harbor map"]"#)),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal whose Source label isn't in a new one's shape",
                "propose",
                vec![
                    t(CONFIG),
                    t(labelled("Harbor (map)")),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal beside labels in use that are missing",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL),
                    t("[]"),
                    t("{}"),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal with a link to a new site",
                "propose",
                vec![
                    t(CONFIG),
                    t(linked_to("docs.example.net")),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal with a link to a site on a private network",
                "propose",
                vec![
                    t(CONFIG),
                    t(linked_to("wiki.corp")),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a proposal the core refuses",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL.replace("measured", "guess")),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a synthetic proposal in production",
                "propose",
                vec![
                    t(deployed_config()),
                    t(PROPOSAL.replacen('{', r#"{"synthetic":true,"#, 1)),
                    t("[]"),
                    t(IN_USE),
                    t(context("00000000000000ff", "production")),
                ],
            ),
            (
                "a proposal with records over their cap",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL),
                    Arg::OverCap("propose.records", "[".to_owned()),
                    t(IN_USE),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "my proposal",
                "my_proposal",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "my proposal with its text deleted",
                "my_proposal",
                vec![
                    t(CONFIG),
                    t(r#"{"reference":"P-000000007z","proposed":"2026-12-21"}"#),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "an import close to an agent's proposal",
                "close_to_agents",
                vec![
                    t(json!([stored_proposal(PROPOSAL)]).to_string()),
                    t(agent_texts()),
                    t("local"),
                ],
            ),
            (
                "agents' proposals over their cap",
                "close_to_agents",
                vec![
                    t("[]"),
                    Arg::OverCap("close_to_agents.agents", "[".to_owned()),
                    t("local"),
                ],
            ),
            (
                "a proposal an agent hands in",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL.replace("\"public\"", "\"owner\"")),
                    t("[]"),
                    t(IN_USE),
                    t(by_agent(&context("00000000000000ff", "local"))),
                ],
            ),
            (
                "an approval form for an agent's proposal",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([stored_proposal(PROPOSAL)]).to_string()),
                    t("[]"),
                    t(IN_USE),
                    t(IN_USE),
                    t(r#"{"made_by":"propose","agents":[]}"#),
                    t("local"),
                ],
            ),
            (
                "my proposal off its spelling",
                "my_proposal",
                vec![
                    t(CONFIG),
                    t(format!(" {}", stored_proposal(PROPOSAL))),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "my proposal over its cap",
                "my_proposal",
                vec![
                    t(CONFIG),
                    Arg::OverCap("my_proposal.stored", "{".to_owned()),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "a proposal summary",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("[]"),
                    t(json!([stored(1, "Baseline a check", Audience::Public, false)]).to_string()),
                    t(IN_USE),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "a summary with four closest lessons",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("[]"),
                    t(json!(
                        (1..=4)
                            .map(|n| stored(n, "Public lesson", Audience::Public, false))
                            .collect::<Vec<_>>()
                    )
                    .to_string()),
                    t(IN_USE),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "a summary contradicting an unflagged Lesson passed",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(stored_proposal(&contradicting())),
                    t(json!([stored(1, "Public lesson", Audience::Public, false)]).to_string()),
                    t("[]"),
                    t(IN_USE),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "a summary with a synthetic stored proposal in production",
                "proposal_summary",
                vec![
                    t(deployed_config()),
                    t(stored_proposal(&PROPOSAL.replacen(
                        '{',
                        r#"{"synthetic":true,"#,
                        1,
                    ))),
                    t("[]"),
                    t("[]"),
                    t(IN_USE),
                    t("[]"),
                    t("production"),
                ],
            ),
            (
                "the duplicate words of a proposal",
                "duplicate_words",
                vec![t(stored_proposal(PROPOSAL)), t("local")],
            ),
            (
                "a proposal framed for a model",
                "framed_proposal",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("[]"),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "a proposal contradicting a flagged lesson, framed",
                "framed_proposal",
                vec![
                    t(CONFIG.replace(
                        r#""security_themes": ["security-checks"]"#,
                        r#""security_themes": ["ci"]"#,
                    )),
                    t(stored_proposal(&contradicting())),
                    t(json!([stored(1, "Public lesson", Audience::Public, false)]).to_string()),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "a summary with a new theme close to another proposal's",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(with_themes(r#"["testing","flaky-gates"]"#)),
                    t("[]"),
                    t("[]"),
                    t(r#"{"themes":["gate"],"labels":[],"sites":[]}"#),
                    t(json!([[
                        ProposalRef::from_random(2).to_string(),
                        ["gates"],
                        "Example project"
                    ]])
                    .to_string()),
                    t("local"),
                ],
            ),
            (
                "a proposal with a new theme, framed",
                "framed_proposal",
                vec![
                    t(CONFIG),
                    t(with_themes(r#"["flaky-gates"]"#)),
                    t("[]"),
                    t(r#"{"themes":["gate"],"labels":[],"sites":[]}"#),
                    t("local"),
                ],
            ),
            (
                "an approval form with a new theme and one not public yet",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([with_themes(r#"["flaky-gates","gate"]"#)]).to_string()),
                    t("[]"),
                    t(r#"{"themes":["gate"],"labels":[],"sites":[]}"#),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "a proposal declined as wrong",
                "decline",
                vec![t(stored_proposal(PROPOSAL)), t("wrong"), t("local")],
            ),
            (
                "a proposal declined with an unknown reason",
                "decline",
                vec![t(stored_proposal(PROPOSAL)), t("spam"), t("local")],
            ),
            (
                "an approval form for one proposal",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([stored_proposal(PROPOSAL)]).to_string()),
                    t("[]"),
                    t(IN_USE),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "an approval form for no proposals",
                "approval_form",
                vec![
                    t(CONFIG),
                    t("[]"),
                    t("[]"),
                    t(IN_USE),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "a public lesson narrowed to the owner",
                "audience_change",
                vec![
                    t(CONFIG),
                    t(stored(1, "Public lesson", Audience::Public, false)),
                    t("owner"),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "an owner lesson widened to the public",
                "audience_change",
                vec![
                    t(CONFIG),
                    t(stored(2, "Owner lesson", Audience::Owner, false)),
                    t("public"),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "a tombstone's audience changed",
                "audience_change",
                vec![t(CONFIG), t(tombstone()), t("owner"), t(IN_USE), t("local")],
            ),
            (
                "a lesson moved to a group",
                "audience_change",
                vec![
                    t(CONFIG),
                    t(stored(1, "Public lesson", Audience::Public, false)),
                    t(format!("group:{}", GroupId::from_random(7))),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "an owner lesson rewidened with the hash the owner saw",
                "rewiden",
                vec![
                    t(CONFIG),
                    t(stored(2, "Owner lesson", Audience::Owner, false)),
                    t("public"),
                    t(widening(
                        &widen_hash(&stored(2, "Owner lesson", Audience::Owner, false)),
                        &[],
                    )),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "an owner lesson rewidened with another hash",
                "rewiden",
                vec![
                    t(CONFIG),
                    t(stored(2, "Owner lesson", Audience::Owner, false)),
                    t("public"),
                    t(widening(&"0".repeat(64), &[])),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "a widening form with an evidence site on no public lesson",
                "audience_change",
                vec![
                    t(CONFIG),
                    t(linked_lesson()),
                    t("public"),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "an owner lesson rewidened with its evidence site not confirmed",
                "rewiden",
                vec![
                    t(CONFIG),
                    t(linked_lesson()),
                    t("public"),
                    t(widening(&widen_hash(&linked_lesson()), &[])),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "an owner lesson rewidened with its evidence site confirmed",
                "rewiden",
                vec![
                    t(CONFIG),
                    t(linked_lesson()),
                    t("public"),
                    t(widening(
                        &widen_hash(&linked_lesson()),
                        &[("githib.com", "not_public")],
                    )),
                    t(IN_USE),
                    t("local"),
                ],
            ),
            (
                "a summary with a new evidence site",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("[]"),
                    t("[]"),
                    t(IN_USE),
                    t("[]"),
                    t("local"),
                ],
            ),
            (
                "a proposal view",
                "proposal_view",
                vec![t(stored_proposal(PROPOSAL)), t("local")],
            ),
            (
                "a proposal view over its cap",
                "proposal_view",
                vec![
                    Arg::OverCap("proposal_view.stored", "{".to_owned()),
                    t("local"),
                ],
            ),
            (
                "an approval to the public",
                "approval",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("public"),
                    t("[]"),
                    t(LABELS),
                    t("local"),
                ],
            ),
            (
                "an approval contradicting a Lesson not passed",
                "approval",
                vec![
                    t(CONFIG),
                    t(stored_proposal(&contradicting())),
                    t("owner"),
                    t("[]"),
                    t(LABELS),
                    t("local"),
                ],
            ),
            (
                "an approval to an audience off its spelling",
                "approval",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("everyone"),
                    t("[]"),
                    t(LABELS),
                    t("local"),
                ],
            ),
            (
                "a publish with the hash the owner saw",
                "publish",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&stored_proposal(PROPOSAL), "public", "[]"),
                        false,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a publish with the hash of another audience",
                "publish",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&stored_proposal(PROPOSAL), "owner", "[]"),
                        false,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a flagged publish without the tick",
                "publish",
                vec![
                    t(CONFIG),
                    t(stored_proposal(&contradicting())),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&stored_proposal(&contradicting()), "public", "[]"),
                        false,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a flagged publish with the tick",
                "publish",
                vec![
                    t(CONFIG),
                    t(stored_proposal(&contradicting())),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&stored_proposal(&contradicting()), "public", "[]"),
                        true,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a summary with a new source label also on another proposal",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(with_label("Harbor map")),
                    t("[]"),
                    t("[]"),
                    t(r#"{"themes":[],"labels":["Harbour map"],"sites":[]}"#),
                    t(json!([[
                        ProposalRef::from_random(2).to_string(),
                        ["testing"],
                        "harbor-map"
                    ]])
                    .to_string()),
                    t("local"),
                ],
            ),
            (
                "a proposal with a new source label, framed",
                "framed_proposal",
                vec![
                    t(CONFIG),
                    t(with_label("Harbor map")),
                    t("[]"),
                    t(r#"{"themes":[],"labels":["Harbour map"],"sites":[]}"#),
                    t("local"),
                ],
            ),
            (
                "a proposal with a new evidence site, framed",
                "framed_proposal",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("[]"),
                    t(r#"{"themes":[],"labels":[],"sites":["docs.example.net"]}"#),
                    t("local"),
                ],
            ),
            (
                "a proposal with an evidence site in use, framed",
                "framed_proposal",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("[]"),
                    t(r#"{"themes":[],"labels":[],"sites":["githib.com"]}"#),
                    t("local"),
                ],
            ),
            (
                "an approval form with a new source label",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([with_label("Harbor map")]).to_string()),
                    t("[]"),
                    t(r#"{"themes":[],"labels":["Harbour map"],"sites":[]}"#),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "an approval form with a source label on no public lesson",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([with_label("Harbor map")]).to_string()),
                    t("[]"),
                    t(r#"{"themes":[],"labels":["Harbor map"],"sites":[]}"#),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "an approval with a new source label",
                "approval",
                vec![
                    t(CONFIG),
                    t(with_label("Harbor map")),
                    t("public"),
                    t("[]"),
                    t(LABELS),
                    t("local"),
                ],
            ),
            (
                "an approval with another spelling of a source label",
                "approval",
                vec![
                    t(CONFIG),
                    t(with_label("Harbor map")),
                    t("public"),
                    t("[]"),
                    t(r#"{"used":["harbor-map"],"public":[],"used_sites":[],"public_sites":[]}"#),
                    t("local"),
                ],
            ),
            (
                "a publish with a new source label without its tick",
                "publish",
                vec![
                    t(CONFIG),
                    t(with_label("Harbor map")),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&with_label("Harbor map"), "public", "[]"),
                        false,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a publish with a new source label and its tick",
                "publish",
                vec![
                    t(CONFIG),
                    t(with_label("Harbor map")),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&with_label("Harbor map"), "public", "[]"),
                        false,
                    )
                    .replace(r#""source":false"#, r#""source":true"#)),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "an approval form with a new evidence site",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([with_link("https://www.githib.com/a?b#c")]).to_string()),
                    t("[]"),
                    t(r#"{"themes":[],"labels":[],"sites":["docs.example.net"]}"#),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "an approval form with an evidence site on no public lesson",
                "approval_form",
                vec![
                    t(CONFIG),
                    t(json!([with_link("https://www.githib.com/a?b#c")]).to_string()),
                    t("[]"),
                    t(r#"{"themes":[],"labels":[],"sites":["githib.com"]}"#),
                    t(IN_USE),
                    t(IMPORTED),
                    t("local"),
                ],
            ),
            (
                "an approval with a new evidence site",
                "approval",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("public"),
                    t("[]"),
                    t(LABELS),
                    t("local"),
                ],
            ),
            (
                "a publish with a new evidence site not confirmed",
                "publish",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&with_link("https://www.githib.com/a?b#c"), "public", "[]"),
                        false,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a publish with another evidence site confirmed",
                "publish",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&with_link("https://www.githib.com/a?b#c"), "public", "[]"),
                        false,
                    )
                    .replace(
                        r#""sites":[]"#,
                        r#""sites":[{"site":"github.com","kind":"new"}]"#,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a publish with a new evidence site confirmed as not public",
                "publish",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&with_link("https://www.githib.com/a?b#c"), "public", "[]"),
                        false,
                    )
                    .replace(
                        r#""sites":[]"#,
                        r#""sites":[{"site":"githib.com","kind":"not_public"}]"#,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a publish with a new evidence site confirmed",
                "publish",
                vec![
                    t(CONFIG),
                    t(with_link("https://www.githib.com/a?b#c")),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&with_link("https://www.githib.com/a?b#c"), "public", "[]"),
                        false,
                    )
                    .replace(
                        r#""sites":[]"#,
                        r#""sites":[{"site":"githib.com","kind":"new"}]"#,
                    )),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a publish with a tick off its spelling",
                "publish",
                vec![
                    t(CONFIG),
                    t(stored_proposal(PROPOSAL)),
                    t("public"),
                    t(confirmed(
                        &approved_hash(&stored_proposal(PROPOSAL), "public", "[]"),
                        false,
                    )
                    .replace("\"security\":false", "\"security\":\"yes\"")),
                    t("[]"),
                    t(LABELS),
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "a withdrawal for privacy",
                "withdraw",
                vec![
                    t(stored(1, "Public lesson", Audience::Public, false)),
                    t("privacy"),
                    t("2026-12-21"),
                    t("local"),
                ],
            ),
            (
                "a withdrawal of a synthetic Lesson in production",
                "withdraw",
                vec![
                    t(stored(1, "Public lesson", Audience::Public, true)),
                    t("mistaken"),
                    t("2026-12-21"),
                    t("production"),
                ],
            ),
            (
                "a withdrawal of a tombstone",
                "withdraw",
                vec![t(tombstone()), t("duplicate"), t("2026-12-21"), t("local")],
            ),
            (
                "oversized config",
                "oversized",
                vec![t("check_config"), t("config")],
            ),
            (
                "oversized environment",
                "oversized",
                vec![t("themes"), t("environment")],
            ),
            (
                "oversized for an unknown argument",
                "oversized",
                vec![t("themes"), t("draft")],
            ),
            (
                "oversized for its own argument",
                "oversized",
                vec![t("oversized"), t("entry")],
            ),
        ]
    }

    fn resolve(arg: &Value) -> Value {
        if arg.get("over_cap").is_none() {
            return arg.clone();
        }
        let (entry, argument) = arg["over_cap"].as_str().unwrap().split_once('.').unwrap();
        let caps: Value = serde_json::from_str(&limits()).unwrap();
        let cap = usize::try_from(caps["bytes"][entry][argument].as_u64().unwrap()).unwrap();
        let mut text = arg["prefix"].as_str().unwrap().to_owned();
        assert!(text.len() <= cap, "the prefix is over the cap already");
        text.push_str(&" ".repeat(cap + 1 - text.len()));
        json!(text)
    }

    fn s(v: &Value) -> &str {
        v.as_str().unwrap()
    }

    /// Calls the export named `entry` with `a`.
    fn call(entry: &str, a: &[Value]) -> String {
        match (entry, a) {
            ("check_config", [c, e]) => check_config(s(c), s(e)),
            ("themes", [c, u, e]) => themes(s(c), s(u), s(e)),
            ("lessons", [v, i, r, d, e]) => lessons(s(v), s(i), s(r), s(d), s(e)),
            ("lookup", [v, i, r, e]) => lookup(s(v), s(i), s(r), s(e)),
            ("search_words", [w]) => search_words(s(w)),
            ("index_row", [r, e]) => index_row(s(r), s(e)),
            ("search_scope", [c]) => search_scope(s(c)),
            ("framed_lessons", [c, v, i, r, d, e]) => {
                framed_lessons(s(c), s(v), s(i), s(r), s(d), s(e))
            }
            ("framed_lookup", [c, v, i, r, d, e]) => {
                framed_lookup(s(c), s(v), s(i), s(r), s(d), s(e))
            }
            ("add_sketch", [c, d, x]) => add_sketch(s(c), s(d), s(x)),
            ("propose", [c, p, r, l, x]) => propose(s(c), s(p), s(r), s(l), s(x)),
            ("my_proposal", [c, st, u, e]) => my_proposal(s(c), s(st), s(u), s(e)),
            ("close_to_agents", [ps, a, e]) => close_to_agents(s(ps), s(a), s(e)),
            ("proposal_summary", [c, st, r, d, u, b, e]) => {
                proposal_summary(s(c), s(st), s(r), s(d), s(u), s(b), s(e))
            }
            ("duplicate_words", [st, e]) => duplicate_words(s(st), s(e)),
            ("framed_proposal", [c, st, r, u, e]) => framed_proposal(s(c), s(st), s(r), s(u), s(e)),
            ("decline", [st, why, e]) => decline(s(st), s(why), s(e)),
            ("approval_form", [c, ps, r, u, p, o, e]) => {
                approval_form(s(c), s(ps), s(r), s(u), s(p), s(o), s(e))
            }
            ("audience_change", [c, rec, a, p, e]) => {
                audience_change(s(c), s(rec), s(a), s(p), s(e))
            }
            ("rewiden", [c, rec, a, h, p, e]) => rewiden(s(c), s(rec), s(a), s(h), s(p), s(e)),
            ("sketches", [l, e]) => sketches(s(l), s(e)),
            ("proposal_view", [st, e]) => proposal_view(s(st), s(e)),
            ("approval", [c, st, a, r, l, e]) => approval(s(c), s(st), s(a), s(r), s(l), s(e)),
            ("publish", [c, st, a, h, r, k, x]) => {
                publish(s(c), s(st), s(a), s(h), s(r), s(k), s(x))
            }
            ("withdraw", [r, why, d, e]) => withdraw(s(r), s(why), s(d), s(e)),
            ("sketch_expired", [l, d]) => sketch_expired(s(l), s(d)),
            ("limits", []) => limits(),
            ("oversized", [e, arg]) => oversized(s(e), s(arg)),
            _ => panic!("no export {entry} with {} arguments", a.len()),
        }
    }

    fn path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/repertoire_parity.json")
    }

    fn rendered() -> String {
        let cases: Vec<Value> = cases()
            .into_iter()
            .map(|(name, entry, args)| {
                let args: Vec<Value> = args
                    .into_iter()
                    .map(|a| match a {
                        Arg::Text(s) => json!(s),
                        Arg::OverCap(at, prefix) => json!({"over_cap": at, "prefix": prefix}),
                    })
                    .collect();
                let resolved: Vec<Value> = args.iter().map(resolve).collect();
                json!({"name": name, "entry": entry, "args": args, "envelope": call(entry, &resolved)})
            })
            .collect();
        let mut text =
            serde_json::to_string_pretty(&json!({"count": cases.len(), "cases": cases})).unwrap();
        text.push('\n');
        text
    }

    #[test]
    fn the_committed_fixture_is_what_the_binding_answers_today() {
        let text = rendered();
        let committed = std::fs::read_to_string(path()).unwrap_or_default();
        if committed == text {
            return;
        }
        let write = std::env::var("REPERTOIRE_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            std::fs::write(path(), &text).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!("repertoire_parity.json differs from what the binding answers");
    }

    /// What `@polyphony/repertoire`'s parity test does, from the committed
    /// file alone: every case's envelope, byte for byte, and the same count.
    /// An over-cap case answers what `oversized` answers.
    #[test]
    fn given_the_committed_fixture_when_each_case_runs_then_its_envelope_is_the_same_text() {
        let file: Value = serde_json::from_str(&std::fs::read_to_string(path()).unwrap()).unwrap();
        let cases = file["cases"].as_array().unwrap();
        let count = usize::try_from(file["count"].as_u64().unwrap()).unwrap();
        assert!(count > 0);
        assert_eq!(cases.len(), count);
        let mut ran = 0;
        for case in cases {
            let entry = case["entry"].as_str().unwrap();
            let raw = case["args"].as_array().unwrap();
            let args: Vec<Value> = raw.iter().map(resolve).collect();
            let envelope = case["envelope"].as_str().unwrap();
            assert_eq!(call(entry, &args), envelope, "{}", case["name"]);
            for (arg, over) in raw
                .iter()
                .filter_map(|a| a["over_cap"].as_str().map(|o| (a, o)))
            {
                let (e, a) = over.split_once('.').unwrap();
                assert_eq!(e, entry, "{arg}");
                assert_eq!(oversized(e, a), envelope, "{}", case["name"]);
            }
            ran += 1;
        }
        assert_eq!(ran, count);
    }

    /// No envelope in the fixture carries a private term from the config:
    /// only `check_config`'s own answer, the config the Worker gave, may.
    #[test]
    fn no_envelope_but_the_checked_config_carries_a_private_term() {
        let file: Value = serde_json::from_str(&std::fs::read_to_string(path()).unwrap()).unwrap();
        for case in file["cases"].as_array().unwrap() {
            let envelope = s(&case["envelope"]);
            let checked = case["entry"] == "check_config"
                && serde_json::from_str::<Value>(envelope).unwrap()["ok"] == true;
            if !checked {
                assert!(
                    !envelope.contains("Project Placeholder"),
                    "{}",
                    case["name"]
                );
            }
        }
    }

    /// Every export in `exports.txt` has at least one case.
    #[test]
    fn every_export_has_a_case() {
        let listed = include_str!("../exports.txt");
        let names: Vec<&str> = cases().iter().map(|(_, e, _)| *e).collect();
        for line in listed
            .lines()
            .filter(|l| !l.starts_with('#') && !l.trim().is_empty())
        {
            let entry = line.split(':').next().unwrap();
            assert!(names.contains(&entry), "no parity case for {entry}");
        }
    }
}
