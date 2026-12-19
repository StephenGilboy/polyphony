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
    use std::path::PathBuf;

    use repertoire_core::{
        Audience, Date, FlagInput, GroupId, LessonId, NetInput, Record, check_proposal, publish,
    };
    use repertoire_wasm::{
        add_sketch, check_config, lessons, limits, lookup, my_proposal, oversized,
        proposal_summary, propose, sketch_expired, sketches, themes,
    };
    use serde_json::{Value, json};

    const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

    fn deployed_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v.as_object_mut().unwrap().remove("synthetic");
        v.to_string()
    }

    fn bad_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v["themes"] = json!(["Not-A-Theme"]);
        v["shelf_expiry_days"] = json!(-1);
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
            config: &config,
            published: &[],
            security_confirmed: true,
        };
        let day = Date::parse("2026-12-19").unwrap();
        let l = publish(&p, audience, &hash, LessonId::from_random(n), day, flags).unwrap();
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

    fn context(random: &str, env: &str) -> String {
        json!({
            "tool_names": ["antiphon.send"],
            "client_name": "Planning laptop",
            "client_id": "c_9",
            "random": random,
            "today": TODAY,
            "environment": env,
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
            &context("00000000000000ff", "local"),
        ))
        .unwrap();
        out["value"]["stored"].as_str().unwrap().to_owned()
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
                vec![t(CONFIG), t("local")],
            ),
            (
                "the Theme vocabulary in production",
                "themes",
                vec![t(deployed_config()), t("production")],
            ),
            (
                "the Themes of a synthetic config in production",
                "themes",
                vec![t(CONFIG), t("production")],
            ),
            (
                "the Themes of an invalid config",
                "themes",
                vec![t(bad_config()), t("staging")],
            ),
            (
                "the Themes of a config over its cap",
                "themes",
                vec![Arg::OverCap("themes.config", String::new()), t("local")],
            ),
            (
                "the Themes for an environment over its cap",
                "themes",
                vec![t(CONFIG), Arg::OverCap("themes.environment", String::new())],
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
                vec![t("2026-06-24"), t(TODAY), t(CONFIG), t("local")],
            ),
            (
                "a sketch read 181 days ago",
                "sketch_expired",
                vec![t("2026-06-23"), t(TODAY), t(CONFIG), t("local")],
            ),
            (
                "sketch expiry on a day that doesn't exist",
                "sketch_expired",
                vec![t("2026-02-30"), t(TODAY), t(CONFIG), t("local")],
            ),
            (
                "a proposal",
                "propose",
                vec![
                    t(CONFIG),
                    t(PROPOSAL),
                    t("[]"),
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
                    t(context("00000000000000ff", "local")),
                ],
            ),
            (
                "my proposal",
                "my_proposal",
                vec![t(stored_proposal(PROPOSAL)), t("local")],
            ),
            (
                "my proposal off its spelling",
                "my_proposal",
                vec![t(format!(" {}", stored_proposal(PROPOSAL))), t("local")],
            ),
            (
                "my proposal over its cap",
                "my_proposal",
                vec![
                    Arg::OverCap("my_proposal.stored", "{".to_owned()),
                    t("local"),
                ],
            ),
            (
                "a proposal summary",
                "proposal_summary",
                vec![t(CONFIG), t(stored_proposal(PROPOSAL)), t("[]"), t("local")],
            ),
            (
                "a summary contradicting an unflagged Lesson passed",
                "proposal_summary",
                vec![
                    t(CONFIG),
                    t(stored_proposal(&contradicting())),
                    t(json!([stored(1, "Public lesson", Audience::Public, false)]).to_string()),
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
                    t("production"),
                ],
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
            ("themes", [c, e]) => themes(s(c), s(e)),
            ("lessons", [v, i, r, d, e]) => lessons(s(v), s(i), s(r), s(d), s(e)),
            ("lookup", [v, i, r, e]) => lookup(s(v), s(i), s(r), s(e)),
            ("add_sketch", [c, d, x]) => add_sketch(s(c), s(d), s(x)),
            ("propose", [c, p, r, x]) => propose(s(c), s(p), s(r), s(x)),
            ("my_proposal", [st, e]) => my_proposal(s(st), s(e)),
            ("proposal_summary", [c, st, r, e]) => proposal_summary(s(c), s(st), s(r), s(e)),
            ("sketches", [l, e]) => sketches(s(l), s(e)),
            ("sketch_expired", [l, d, c, e]) => sketch_expired(s(l), s(d), s(c), s(e)),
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
