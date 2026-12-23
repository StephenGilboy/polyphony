//! The shared parity fixture (ANT-0002 PR 3): `tests/fixtures/antiphon_parity.json`
//! holds each case's entry point, its arguments and the envelope text the
//! binding answers. A string argument is a JSON string holding the exact
//! text, so a duplicate key or `-0` survives the file's own parsing; a
//! number, `true`/`false` or `null` argument is the JS value the Worker
//! passes (`now`, `today`, `handled`, `nonce_used`, `arrivals`). A string
//! argument may instead be `{"over_cap": "<entry>.<argument>", "prefix":
//! "<text>"}`: the prefix padded with spaces to one byte over that
//! argument's cap in `limits()`, so no limit number is in the file.
//! `@polyphony/antiphon`'s parity test reads the same file in place and
//! requires the same text.
//!
//! Later cases take earlier answers (a Stored Message, a claim, a Stored
//! triage record) as their arguments, written out as text, so the TS side
//! needs nothing but the file.
//!
//! To refresh, review and commit:
//!
//! ```text
//! ANTIPHON_WRITE_FIXTURES=1 cargo test -p antiphon-wasm --test parity
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is
//! set. Synthetic data only: the repo's neutral sample Vocabulary (D-104).

#[cfg(test)]
mod parity {
    use std::path::PathBuf;

    use antiphon_wasm::{
        accept_confirmed, accept_message, acknowledgement, check_notify_config,
        check_policy_config, check_vocabulary, confirm_request, correct, flood_step, in_effect,
        inbox_entry, intake, limits, marked_sender, my_message, notify, oversized, owner_email,
        owner_view, public_categories, public_changes, retention, standing, triage, triage_schema,
    };
    use serde_json::{Value, json};

    const VOCABULARY: &str = include_str!("../../../development/samples/antiphon-vocabulary.json");
    const REFERENCE: &str = "AN-0000000000000";
    const POLICY: &str = r#"{"first_time_cap":"normal"}"#;
    const NOTIFY: &str =
        r#"{"flood_on":20,"flood_off":5,"urgent_daily_cap":3,"digest_minute":480}"#;
    const NONCE: &str = "00112233445566778899aabbccddeeff";
    const NOW: f64 = 29_000_000.0;
    const TODAY: u64 = 20_138;
    /// Seen by a model, never stored or answered (PR 2's security tests).
    const MARKER: &str = "zq-marker-7731";

    fn verified(c: &str) -> String {
        json!({"verified": format!("{}w", c.repeat(42))}).to_string()
    }

    fn chat(c: &str) -> String {
        json!({"chat": format!("{}A", c.repeat(42))}).to_string()
    }

    fn message_json(event: &str) -> Value {
        json!({
            "category": "speaking",
            "request": "Would you give a talk at our meetup?",
            "name": "Ada Example",
            "reply_to": "https://example.org/ada",
            "event": event,
            "date": "2027-02-01",
            "format": "in_person"
        })
    }

    fn message() -> String {
        message_json("Sorting night").to_string()
    }

    /// The reply a person accepted, edited: no `category` (the claim fixes it).
    fn reply() -> String {
        let mut v = message_json("Sorting night, part two");
        v.as_object_mut().unwrap().remove("category");
        v.to_string()
    }

    fn output(priority: &str, spam: bool) -> String {
        let o = json!({"category": "speaking", "tags": [], "priority": priority, "spam": spam,
                       "summary": "A request for a talk"});
        json!({"output": o.to_string()}).to_string()
    }

    fn facts(standing: Option<&str>) -> String {
        match standing {
            Some(s) => json!({"standing": s, "today": TODAY}).to_string(),
            None => json!({"today": TODAY}).to_string(),
        }
    }

    fn state(flood: bool, urgent_sent_today: u32) -> String {
        json!({"flood": {"on": flood, "alert_sent": flood}, "already": null,
               "urgent_sent_today": urgent_sent_today})
        .to_string()
    }

    /// The `value` of an ok envelope, field `key`, as text.
    fn field(envelope: &str, key: &str) -> String {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert_eq!(v["ok"], true, "{envelope}");
        v["value"][key].as_str().unwrap().to_owned()
    }

    enum Arg {
        Text(String),
        Js(Value),
        OverCap(&'static str, String),
    }

    fn t(s: impl Into<String>) -> Arg {
        Arg::Text(s.into())
    }

    fn n(v: impl Into<Value>) -> Arg {
        Arg::Js(v.into())
    }

    /// Every case, in order.
    fn cases() -> Vec<(&'static str, &'static str, Vec<Arg>)> {
        let vocab = || t(VOCABULARY);
        let sent = accept_message(VOCABULARY, &message(), &verified("a"));
        let stored = field(&sent, "stored");
        let chat_stored = field(
            &accept_message(VOCABULARY, &message(), &chat("c")),
            "stored",
        );
        let other_stored = field(
            &accept_message(
                VOCABULARY,
                &message_json("Another night").to_string(),
                &verified("a"),
            ),
            "stored",
        );
        let claim = field(
            &confirm_request(VOCABULARY, &message(), &verified("a"), NONCE, NOW, 30.0),
            "claim",
        );
        let triaged =
            |o: &str, f: &str| field(&triage(VOCABULARY, &stored, o, f, POLICY), "stored_triage");
        let high = triaged(&output("high", false), &facts(Some("known")));
        let spam = triaged(&output("low", true), &facts(Some("known")));
        let not_run = triaged(r#"{"not_run":true}"#, &facts(Some("known")));
        let mut edited: Value = serde_json::from_str(&high).unwrap();
        edited["decision"]["priority"] = json!("urgent");
        let edited = edited.to_string();
        let first = field(
            &correct(VOCABULARY, &stored, None, r#"{"priority":"low","tags":[]}"#),
            "stored_correction",
        );
        let reworded = VOCABULARY.replace("Event name", "Which event");
        let none = || Arg::Js(Value::Null);
        let off_schema = json!({"output": format!("{{\"priority\":\"{MARKER}\"}}")}).to_string();
        let off = json!({"on": false, "alert_sent": false}).to_string();
        vec![
            ("check_vocabulary sample", "check_vocabulary", vec![vocab()]),
            (
                "check_vocabulary not json",
                "check_vocabulary",
                vec![t("{\"categories\": [")],
            ),
            (
                "check_vocabulary duplicate key",
                "check_vocabulary",
                vec![t(VOCABULARY.replacen('{', r#"{"categories": [],"#, 1))],
            ),
            (
                "check_vocabulary over cap",
                "check_vocabulary",
                vec![Arg::OverCap(
                    "check_vocabulary.vocabulary",
                    VOCABULARY.to_owned(),
                )],
            ),
            (
                "public_categories sample",
                "public_categories",
                vec![vocab()],
            ),
            ("intake empty", "intake", vec![vocab(), t("{}")]),
            (
                "intake category chosen",
                "intake",
                vec![vocab(), t(r#"{"category": "speaking"}"#)],
            ),
            (
                "intake unknown category",
                "intake",
                vec![vocab(), t(r#"{"category": "nope"}"#)],
            ),
            (
                "accept_message verified",
                "accept_message",
                vec![vocab(), t(message()), t(verified("a"))],
            ),
            (
                "accept_message chat",
                "accept_message",
                vec![vocab(), t(message()), t(chat("c"))],
            ),
            (
                "accept_message incomplete",
                "accept_message",
                vec![vocab(), t(r#"{"category": "speaking"}"#), t(verified("a"))],
            ),
            (
                "accept_message invalid sender",
                "accept_message",
                vec![vocab(), t(message()), t(r#"{"verified": "me"}"#)],
            ),
            (
                "accept_message over cap",
                "accept_message",
                vec![
                    vocab(),
                    Arg::OverCap("accept_message.message", message()),
                    t(verified("a")),
                ],
            ),
            (
                "acknowledgement",
                "acknowledgement",
                vec![vocab(), t("speaking"), t(REFERENCE)],
            ),
            (
                "acknowledgement unknown category",
                "acknowledgement",
                vec![vocab(), t("nope"), t(REFERENCE)],
            ),
            (
                "acknowledgement bad reference",
                "acknowledgement",
                vec![vocab(), t("speaking"), t("AN-1")],
            ),
            (
                "confirm_request",
                "confirm_request",
                vec![
                    vocab(),
                    t(message()),
                    t(verified("a")),
                    t(NONCE),
                    n(NOW),
                    n(30.0),
                ],
            ),
            (
                "confirm_request bad nonce",
                "confirm_request",
                vec![
                    vocab(),
                    t(message()),
                    t(verified("a")),
                    t("XYZ"),
                    n(NOW),
                    n(30.0),
                ],
            ),
            (
                "confirm_request lifetime not whole",
                "confirm_request",
                vec![
                    vocab(),
                    t(message()),
                    t(verified("a")),
                    t(NONCE),
                    n(NOW),
                    n(1.5),
                ],
            ),
            (
                "accept_confirmed",
                "accept_confirmed",
                vec![
                    vocab(),
                    t(claim.clone()),
                    t(message()),
                    t(reply()),
                    t(verified("a")),
                    n(NOW + 5.0),
                    n(false),
                ],
            ),
            (
                "accept_confirmed nonce used",
                "accept_confirmed",
                vec![
                    vocab(),
                    t(claim.clone()),
                    t(message()),
                    t(reply()),
                    t(verified("a")),
                    n(NOW + 5.0),
                    n(true),
                ],
            ),
            (
                "accept_confirmed other sender",
                "accept_confirmed",
                vec![
                    vocab(),
                    t(claim.clone()),
                    t(message()),
                    t(reply()),
                    t(verified("b")),
                    n(NOW + 5.0),
                    n(false),
                ],
            ),
            (
                "accept_confirmed expired",
                "accept_confirmed",
                vec![
                    vocab(),
                    t(claim),
                    t(message()),
                    t(reply()),
                    t(verified("a")),
                    n(NOW + 1_000.0),
                    n(false),
                ],
            ),
            (
                "my_message own",
                "my_message",
                vec![t(stored.clone()), t(verified("a"))],
            ),
            (
                "my_message someone else",
                "my_message",
                vec![t(stored.clone()), t(verified("b"))],
            ),
            (
                "my_message stored invalid",
                "my_message",
                vec![t(format!("{stored} ")), t(verified("a"))],
            ),
            ("triage_schema sample", "triage_schema", vec![vocab()]),
            (
                "triage known sender high",
                "triage",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(output("high", false)),
                    t(facts(Some("known"))),
                    t(POLICY),
                ],
            ),
            (
                "triage known sender urgent",
                "triage",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(output("urgent", false)),
                    t(facts(Some("known"))),
                    t(POLICY),
                ],
            ),
            (
                "triage first-time sender capped at normal",
                "triage",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(output("urgent", false)),
                    t(facts(Some("first_time"))),
                    t(POLICY),
                ],
            ),
            (
                "triage chat sender capped at normal",
                "triage",
                vec![
                    vocab(),
                    t(chat_stored.clone()),
                    t(output("urgent", false)),
                    t(facts(None)),
                    t(POLICY),
                ],
            ),
            (
                "triage not run",
                "triage",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(r#"{"not_run":true}"#),
                    t(facts(Some("known"))),
                    t(POLICY),
                ],
            ),
            (
                "triage off-schema output",
                "triage",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(off_schema),
                    t(facts(Some("known"))),
                    t(POLICY),
                ],
            ),
            (
                "triage chat sender with a standing",
                "triage",
                vec![
                    vocab(),
                    t(&chat_stored),
                    t(output("high", false)),
                    t(facts(Some("known"))),
                    t(POLICY),
                ],
            ),
            (
                "triage model wire invalid",
                "triage",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(r#"{"output":"{}","x":1}"#),
                    t(facts(Some("known"))),
                    t(POLICY),
                ],
            ),
            (
                "flood_step turns on",
                "flood_step",
                vec![t(off.clone()), n(21.0), t(NOTIFY)],
            ),
            (
                "flood_step stays off",
                "flood_step",
                vec![t(off.clone()), n(20.0), t(NOTIFY)],
            ),
            (
                "flood_step arrivals not whole",
                "flood_step",
                vec![t(off), n(2.5), t(NOTIFY)],
            ),
            (
                "notify high immediate",
                "notify",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(high.clone()),
                    t(REFERENCE),
                    t(state(false, 0)),
                    t(NOTIFY),
                    n(NOW),
                ],
            ),
            (
                "notify high in flood mode",
                "notify",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(high.clone()),
                    t(REFERENCE),
                    t(state(true, 0)),
                    t(NOTIFY),
                    n(NOW),
                ],
            ),
            (
                "notify record for another message",
                "notify",
                vec![
                    vocab(),
                    t(other_stored.clone()),
                    t(high.clone()),
                    t(REFERENCE),
                    t(state(false, 0)),
                    t(NOTIFY),
                    n(NOW),
                ],
            ),
            (
                "notify hand-edited priority",
                "notify",
                vec![
                    vocab(),
                    t(stored.clone()),
                    t(&edited),
                    t(REFERENCE),
                    t(state(false, 0)),
                    t(NOTIFY),
                    n(NOW),
                ],
            ),
            (
                "owner_email",
                "owner_email",
                vec![vocab(), t(stored.clone()), t(high.clone()), t(REFERENCE)],
            ),
            (
                "owner_email untriaged",
                "owner_email",
                vec![vocab(), t(stored.clone()), t(not_run.clone()), t(REFERENCE)],
            ),
            (
                "owner_email record for another message",
                "owner_email",
                vec![vocab(), t(&other_stored), t(high.clone()), t(REFERENCE)],
            ),
            (
                "retention spam",
                "retention",
                vec![
                    t(stored.clone()),
                    t(spam),
                    n(TODAY - 40),
                    n(Value::Null),
                    n(TODAY),
                ],
            ),
            (
                "retention handled",
                "retention",
                vec![
                    t(stored.clone()),
                    t(&high),
                    n(TODAY - 40),
                    n(TODAY - 35),
                    n(TODAY),
                ],
            ),
            (
                "retention untriaged",
                "retention",
                vec![
                    t(stored.clone()),
                    t(not_run),
                    n(TODAY - 1),
                    n(Value::Null),
                    n(TODAY),
                ],
            ),
            (
                "retention triage record invalid",
                "retention",
                vec![t(&stored), t("{}"), n(TODAY - 1), n(Value::Null), n(TODAY)],
            ),
            (
                "check_policy_config",
                "check_policy_config",
                vec![t(POLICY)],
            ),
            (
                "check_policy_config unknown word",
                "check_policy_config",
                vec![t(r#"{"first_time_cap":"urgent"}"#)],
            ),
            (
                "check_notify_config",
                "check_notify_config",
                vec![t(NOTIFY)],
            ),
            (
                "check_notify_config flood_on under flood_off",
                "check_notify_config",
                vec![t(
                    r#"{"flood_on":1,"flood_off":5,"urgent_daily_cap":3,"digest_minute":480}"#,
                )],
            ),
            (
                "correct first",
                "correct",
                vec![
                    vocab(),
                    t(&stored),
                    none(),
                    t(r#"{"priority":"low","tags":[]}"#),
                ],
            ),
            (
                "correct again",
                "correct",
                vec![
                    vocab(),
                    t(&stored),
                    t(&first),
                    t(r#"{"category":"question"}"#),
                ],
            ),
            (
                "correct nothing",
                "correct",
                vec![vocab(), t(&stored), none(), t("{}")],
            ),
            (
                "correct from another message's",
                "correct",
                vec![
                    vocab(),
                    t(&other_stored),
                    t(&first),
                    t(r#"{"priority":"high"}"#),
                ],
            ),
            (
                "correct change over cap",
                "correct",
                vec![
                    vocab(),
                    t(&stored),
                    none(),
                    Arg::OverCap("correct.change", "{".to_owned()),
                ],
            ),
            (
                "in_effect no record",
                "in_effect",
                vec![t(&stored), none(), none()],
            ),
            (
                "in_effect triage",
                "in_effect",
                vec![t(&stored), t(&high), none()],
            ),
            (
                "in_effect corrected",
                "in_effect",
                vec![t(&stored), t(&high), t(&first)],
            ),
            (
                "in_effect edited triage",
                "in_effect",
                vec![t(&stored), t(&edited), none()],
            ),
            (
                "inbox_entry no record",
                "inbox_entry",
                vec![t(&stored), none(), none()],
            ),
            (
                "inbox_entry triaged",
                "inbox_entry",
                vec![t(&stored), t(&high), none()],
            ),
            (
                "inbox_entry corrected",
                "inbox_entry",
                vec![t(&stored), t(&high), t(&first)],
            ),
            (
                "inbox_entry chat",
                "inbox_entry",
                vec![t(&chat_stored), none(), none()],
            ),
            (
                "inbox_entry another message's correction",
                "inbox_entry",
                vec![t(&other_stored), none(), t(&first)],
            ),
            (
                "owner_view triaged and corrected",
                "owner_view",
                vec![vocab(), t(&stored), t(&high), t(&first)],
            ),
            (
                "owner_view on another form",
                "owner_view",
                vec![t(&reworded), t(&stored), none(), none()],
            ),
            (
                "owner_view edited triage",
                "owner_view",
                vec![vocab(), t(&stored), t(&edited), none()],
            ),
            (
                "public_changes first",
                "public_changes",
                vec![none(), vocab()],
            ),
            (
                "public_changes reworded",
                "public_changes",
                vec![vocab(), t(&reworded)],
            ),
            (
                "public_changes unreadable before",
                "public_changes",
                vec![t("{}"), vocab()],
            ),
            (
                "public_changes refused",
                "public_changes",
                vec![vocab(), t(r#"{"categories":[],"tags":[],"route":"x"}"#)],
            ),
            ("standing recognised", "standing", vec![t("none"), n(true)]),
            ("standing first time", "standing", vec![t("none"), n(false)]),
            ("standing unknown mark", "standing", vec![t("vip"), n(true)]),
            ("marked_sender verified", "marked_sender", vec![t(&stored)]),
            ("marked_sender chat", "marked_sender", vec![t(&chat_stored)]),
            ("limits", "limits", vec![]),
            (
                "oversized message",
                "oversized",
                vec![t("accept_message"), t("message")],
            ),
            (
                "oversized stored triage",
                "oversized",
                vec![t("notify"), t("triage")],
            ),
            (
                "oversized unknown entry",
                "oversized",
                vec![t("send"), t("message")],
            ),
        ]
    }

    /// The text (or JS value) an argument stands for.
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

    fn f(v: &Value) -> f64 {
        v.as_f64().unwrap()
    }

    /// A text argument that may be `null`.
    fn o(v: &Value) -> Option<String> {
        v.as_str().map(str::to_owned)
    }

    /// Calls the export named `entry` with `a`.
    fn call(entry: &str, a: &[Value]) -> String {
        match (entry, a) {
            ("check_vocabulary", [v]) => check_vocabulary(s(v)),
            ("public_categories", [v]) => public_categories(s(v)),
            ("intake", [v, p]) => intake(s(v), s(p)),
            ("accept_message", [v, m, se]) => accept_message(s(v), s(m), s(se)),
            ("acknowledgement", [v, c, r]) => acknowledgement(s(v), s(c), s(r)),
            ("confirm_request", [v, m, se, no, now, l]) => {
                confirm_request(s(v), s(m), s(se), s(no), f(now), f(l))
            }
            ("accept_confirmed", [v, c, m, r, se, now, used]) => accept_confirmed(
                s(v),
                s(c),
                s(m),
                s(r),
                s(se),
                f(now),
                used.as_bool().unwrap(),
            ),
            ("my_message", [st, c]) => my_message(s(st), s(c)),
            ("retention", [st, tr, ar, h, to]) => retention(s(st), s(tr), f(ar), h.as_f64(), f(to)),
            ("triage_schema", [v]) => triage_schema(s(v)),
            ("triage", [v, st, m, fa, p]) => triage(s(v), s(st), s(m), s(fa), s(p)),
            ("flood_step", [st, ar, no]) => flood_step(s(st), f(ar), s(no)),
            ("notify", [v, st, tr, r, sa, no, now]) => {
                notify(s(v), s(st), s(tr), s(r), s(sa), s(no), f(now))
            }
            ("owner_email", [v, st, tr, r]) => owner_email(s(v), s(st), s(tr), s(r)),
            ("check_policy_config", [p]) => check_policy_config(s(p)),
            ("check_notify_config", [no]) => check_notify_config(s(no)),
            ("correct", [v, st, pr, ch]) => correct(s(v), s(st), o(pr), s(ch)),
            ("in_effect", [st, tr, co]) => in_effect(s(st), o(tr), o(co)),
            ("inbox_entry", [st, tr, co]) => inbox_entry(s(st), o(tr), o(co)),
            ("owner_view", [v, st, tr, co]) => owner_view(s(v), s(st), o(tr), o(co)),
            ("public_changes", [pr, v]) => public_changes(o(pr), s(v)),
            ("standing", [m, h]) => standing(s(m), h.as_bool().unwrap()),
            ("marked_sender", [st]) => marked_sender(s(st)),
            ("limits", []) => limits(),
            ("oversized", [e, arg]) => oversized(s(e), s(arg)),
            _ => panic!("no export {entry} with {} arguments", a.len()),
        }
    }

    fn path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/antiphon_parity.json")
    }

    fn rendered() -> String {
        let cases: Vec<Value> = cases()
            .into_iter()
            .map(|(name, entry, args)| {
                let args: Vec<Value> = args
                    .into_iter()
                    .map(|a| match a {
                        Arg::Text(s) => json!(s),
                        Arg::Js(v) => v,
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
        let write = std::env::var("ANTIPHON_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            std::fs::write(path(), &text).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!("antiphon_parity.json differs from what the binding answers");
    }

    /// What `@polyphony/antiphon`'s parity test does, from the committed file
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

    /// The marker the off-schema model output carried is in no envelope.
    #[test]
    fn no_envelope_in_the_fixture_carries_model_text() {
        let text = std::fs::read_to_string(path()).unwrap();
        let file: Value = serde_json::from_str(&text).unwrap();
        for case in file["cases"].as_array().unwrap() {
            assert!(!s(&case["envelope"]).contains(MARKER), "{}", case["name"]);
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
