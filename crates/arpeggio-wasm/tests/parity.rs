//! The shared parity fixture (ARP-0002 acceptances 1 and 2):
//! `tests/fixtures/ranking_parity.json` holds each case's entry point, its
//! arguments and the envelope text the binding answers. Every argument and
//! every envelope is a JSON string holding the exact text, so a duplicate
//! key, `-0` or `1e3` survives the file's own parsing. An argument may
//! instead be `{"over_cap": "<entry>.<argument>", "prefix": "<text>"}`: the
//! prefix padded with spaces to one byte over that argument's cap in
//! `limits()`, so no limit number is in the file. `@polyphony/arpeggio`'s
//! parity test reads the same file in place and requires the same text.
//!
//! To refresh, review and commit:
//!
//! ```text
//! ARPEGGIO_WRITE_FIXTURES=1 cargo test -p arpeggio-wasm --test parity
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is
//! set. Synthetic data only: laptops and road-trip songs.

#[cfg(test)]
mod parity {
    use std::path::PathBuf;

    use arpeggio_wasm::{
        check_board, check_options, check_rubric, explain, limits, may_see, oversized,
        publish_check, rank,
    };
    use serde_json::{Value, json};

    /// The configured Owner's SubjectId (synthetic).
    fn owner_id() -> String {
        format!("{}w", "o".repeat(42))
    }

    /// Another verified Subject (synthetic).
    fn other_id() -> String {
        format!("{}A", "p".repeat(42))
    }

    fn laptops() -> Value {
        json!({
            "criteria": [
                {"kind": "numeric", "id": "battery", "label": "Battery life", "weight": 30,
                 "number": "battery_hours", "zero_at": 4, "five_at": 14},
                {"kind": "numeric", "id": "lightness", "label": "Lightness", "weight": 20,
                 "number": "grams", "zero_at": 2500, "five_at": 1000},
                {"kind": "judged", "id": "keyboard", "label": "Keyboard", "weight": 25,
                 "five_means": "Comfortable for a full day of typing"},
                {"kind": "judged", "id": "screen", "label": "Screen", "weight": 25,
                 "five_means": "Bright, sharp and matte"}
            ],
            "must_haves": [
                {"id": "budget", "kind": "at_most", "number": "price_cents", "value": 150000},
                {"id": "usable_keyboard", "kind": "min_score", "criterion": "keyboard", "min": 2}
            ]
        })
    }

    fn score(criterion: &str, score: u8, set_by: &str, guess: bool) -> Value {
        json!({"criterion": criterion, "score": score, "guess": guess, "set_by": set_by})
    }

    fn laptop_options() -> Value {
        json!([
            {"id": "alpha", "label": "Alpha 14", "link": "https://shop.example.com/alpha-14",
             "numbers": {"battery_hours": 12, "grams": 1300, "price_cents": 129900},
             "scores": [
                {"criterion": "keyboard", "score": 3, "guess": false, "set_by": "agent",
                 "evidence": "Reviewers praise the key travel"},
                score("keyboard", 4, "person", false),
                score("screen", 3, "agent", true)
             ]},
            {"id": "bravo", "label": "Bravo Air",
             "numbers": {"battery_hours": 14, "grams": 1000, "price_cents": 99900},
             "scores": [score("keyboard", 1, "agent", false), score("screen", 5, "agent", false)]},
            {"id": "charlie", "label": "Charlie Pro",
             "numbers": {"battery_hours": 14},
             "scores": [score("keyboard", 5, "person", false), score("screen", 3, "agent", false)]}
        ])
    }

    fn songs() -> Value {
        json!({
            "criteria": [
                {"kind": "judged", "id": "singalong", "label": "Sing-along", "weight": 60,
                 "five_means": "Everyone in the car knows the chorus"},
                {"kind": "judged", "id": "tempo", "label": "Tempo", "weight": 40,
                 "five_means": "Keeps the driver awake"}
            ],
            "must_haves": []
        })
    }

    fn song_options() -> Value {
        json!([
            {"id": "open_road", "label": "Open Road", "numbers": {},
             "scores": [score("singalong", 4, "person", false), score("tempo", 5, "agent", false)]},
            {"id": "slow_river", "label": "Slow River", "numbers": {},
             "scores": [score("singalong", 2, "agent", true), score("tempo", 1, "person", false)]}
        ])
    }

    /// A laptop Board owned by `owner`, its first Option with private notes.
    fn laptop_board(visibility: &str, owner: &str) -> Value {
        let mut options = laptop_options();
        options[0]["notes"] = json!("Ask about the matte screen option.");
        json!({
            "id": "0123456789abcdef0123456789abcdef",
            "owner": owner,
            "title": "Which laptop",
            "summary": "A light laptop for writing on trains.",
            "visibility": visibility,
            "revision": 3,
            "rubric": laptops(),
            "options": options
        })
    }

    enum Arg {
        Text(String),
        OverCap(&'static str, String),
    }

    fn t(s: impl Into<String>) -> Arg {
        Arg::Text(s.into())
    }

    fn v(v: &Value) -> Arg {
        Arg::Text(v.to_string())
    }

    /// Every case, in order.
    fn cases() -> Vec<(&'static str, &'static str, Vec<Arg>)> {
        let mut bad = laptops();
        bad["criteria"][0]["weight"] = json!(101);
        bad["criteria"][1]["id"] = json!("Lightness");
        bad["criteria"][2]["label"] = json!("");
        bad["extra"] = json!(true);
        let mut unknown = laptop_options();
        unknown[1]["scores"][0]["criterion"] = json!("trackpad");
        let mut stored_bad = laptop_board("private", &owner_id());
        stored_bad["revision"] = json!("three");
        stored_bad["options"][0]["notes"] = json!(["private notes in the wrong shape"]);
        let mut phone = laptop_board("public", &owner_id());
        phone["summary"] = json!("Call me on 555-123-4567 about it.");
        let (own, other) = (owner_id(), other_id());
        let private = laptop_board("private", &own);
        let public = laptop_board("public", &own);
        let others = laptop_board("public", &other);
        let see = |board: &Value, subject: &str, scopes: &str| {
            vec![v(board), t(subject), t(scopes), t(own.clone())]
        };
        let rubric = laptops().to_string();
        let options = laptop_options().to_string();
        vec![
            ("check_rubric laptops", "check_rubric", vec![v(&laptops())]),
            ("check_rubric songs", "check_rubric", vec![v(&songs())]),
            (
                "check_rubric several problems",
                "check_rubric",
                vec![v(&bad)],
            ),
            (
                "check_rubric duplicate key",
                "check_rubric",
                vec![t(r#"{"criteria": [], "criteria": [], "must_haves": []}"#)],
            ),
            (
                "check_rubric minus zero",
                "check_rubric",
                vec![t(rubric.replacen(":30,", ":-0,", 1))],
            ),
            (
                "check_rubric exponent",
                "check_rubric",
                vec![t(rubric.replacen(":30,", ":3e1,", 1))],
            ),
            (
                "check_rubric reserved key",
                "check_rubric",
                vec![t(rubric.replacen("{", r#"{"__proto__": {},"#, 1))],
            ),
            (
                "check_rubric not json",
                "check_rubric",
                vec![t("{\"criteria\": [")],
            ),
            (
                "check_rubric over cap",
                "check_rubric",
                vec![Arg::OverCap("check_rubric.rubric", rubric.clone())],
            ),
            (
                "check_options laptops",
                "check_options",
                vec![t(rubric.clone()), t(options.clone())],
            ),
            (
                "check_options unknown criterion",
                "check_options",
                vec![t(rubric.clone()), v(&unknown)],
            ),
            (
                "check_options bad rubric",
                "check_options",
                vec![v(&bad), t(options.clone())],
            ),
            ("check_board private", "check_board", vec![v(&private)]),
            ("check_board problems", "check_board", vec![v(&stored_bad)]),
            (
                "rank laptops",
                "rank",
                vec![t(rubric.clone()), t(options.clone())],
            ),
            ("rank songs", "rank", vec![v(&songs()), v(&song_options())]),
            (
                "rank options over cap",
                "rank",
                vec![
                    t(rubric.clone()),
                    Arg::OverCap("rank.options", options.clone()),
                ],
            ),
            (
                "explain alpha",
                "explain",
                vec![t(rubric.clone()), t(options.clone()), t("alpha")],
            ),
            (
                "explain unknown option",
                "explain",
                vec![t(rubric.clone()), t(options.clone()), t("zulu")],
            ),
            (
                "explain invalid option id",
                "explain",
                vec![t(rubric.clone()), t(options.clone()), t("Alpha")],
            ),
            (
                "may_see owner private",
                "may_see",
                see(&private, &own, "arpeggio:read_private"),
            ),
            (
                "may_see owner public",
                "may_see",
                see(&public, &own, "arpeggio:read arpeggio:read_private"),
            ),
            (
                "may_see owner without read_private",
                "may_see",
                see(&private, &own, "arpeggio:read"),
            ),
            (
                "may_see other public",
                "may_see",
                see(&public, &other, "arpeggio:read"),
            ),
            (
                "may_see other private",
                "may_see",
                see(&private, &other, "arpeggio:read arpeggio:read_private"),
            ),
            (
                "may_see someone else's board",
                "may_see",
                see(&others, &other, "arpeggio:read arpeggio:read_private"),
            ),
            (
                "may_see chat public",
                "may_see",
                see(&public, "chat", "arpeggio:read"),
            ),
            (
                "may_see chat private",
                "may_see",
                see(&private, "chat", "arpeggio:read"),
            ),
            (
                "may_see chat read_private",
                "may_see",
                see(&public, "chat", "arpeggio:read arpeggio:read_private"),
            ),
            (
                "may_see near-miss scope",
                "may_see",
                see(&public, "chat", "arpeggio:Read"),
            ),
            (
                "may_see double space",
                "may_see",
                see(&public, &other, "arpeggio:read  arpeggio:write"),
            ),
            (
                "may_see invalid subject",
                "may_see",
                see(&public, "Chat", "arpeggio:read"),
            ),
            (
                "may_see invalid owner",
                "may_see",
                vec![
                    v(&public),
                    t(other.clone()),
                    t("arpeggio:read"),
                    t(own.to_uppercase()),
                ],
            ),
            (
                "may_see bad stored board",
                "may_see",
                see(&stored_bad, &own, "arpeggio:read_private"),
            ),
            (
                "may_see over-cap stored board",
                "may_see",
                vec![
                    Arg::OverCap("may_see.board", private.to_string()),
                    t(own.clone()),
                    t("arpeggio:read_private"),
                    t(own.clone()),
                ],
            ),
            ("publish_check public", "publish_check", vec![v(&public)]),
            (
                "publish_check phone number",
                "publish_check",
                vec![v(&phone)],
            ),
            (
                "publish_check bad stored board",
                "publish_check",
                vec![v(&stored_bad)],
            ),
            (
                "publish_check over-cap stored board",
                "publish_check",
                vec![Arg::OverCap("publish_check.board", public.to_string())],
            ),
            (
                "oversized stored board",
                "oversized",
                vec![t("may_see"), t("board")],
            ),
            (
                "oversized unknown entry",
                "oversized",
                vec![t("rank"), t("board")],
            ),
        ]
    }

    /// The text an argument stands for.
    fn resolve(arg: &Value) -> String {
        if let Some(text) = arg.as_str() {
            return text.to_owned();
        }
        let (entry, argument) = arg["over_cap"].as_str().unwrap().split_once('.').unwrap();
        let caps: Value = serde_json::from_str(&limits()).unwrap();
        let cap = usize::try_from(caps["bytes"][entry][argument].as_u64().unwrap()).unwrap();
        let mut text = arg["prefix"].as_str().unwrap().to_owned();
        assert!(text.len() <= cap, "the prefix is over the cap already");
        text.push_str(&" ".repeat(cap + 1 - text.len()));
        text
    }

    /// Calls the export named `entry` with `args`.
    fn call(entry: &str, a: &[String]) -> String {
        match (entry, a) {
            ("check_rubric", [r]) => check_rubric(r),
            ("check_options", [r, o]) => check_options(r, o),
            ("check_board", [b]) => check_board(b),
            ("rank", [r, o]) => rank(r, o),
            ("explain", [r, o, id]) => explain(r, o, id),
            ("may_see", [b, s, sc, ow]) => may_see(b, s, sc, ow),
            ("publish_check", [b]) => publish_check(b),
            ("oversized", [e, arg]) => oversized(e, arg),
            _ => panic!("no export {entry} with {} arguments", a.len()),
        }
    }

    fn path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ranking_parity.json")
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
                let texts: Vec<String> = args.iter().map(resolve).collect();
                json!({"name": name, "entry": entry, "args": args, "envelope": call(entry, &texts)})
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
        let write = std::env::var("ARPEGGIO_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            std::fs::write(path(), &text).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!("ranking_parity.json differs from what the binding answers");
    }

    /// What `@polyphony/arpeggio`'s parity test does, from the committed file
    /// alone: every case's envelope, byte for byte, and the same count.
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
            let args: Vec<String> = raw.iter().map(resolve).collect();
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
}
