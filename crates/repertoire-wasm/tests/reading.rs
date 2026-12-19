//! repertoire-wasm's reading exports as behaviour (REP-0002 PR 2b): stored
//! Records come back only through the core's reader, what a viewer sees
//! only through the core's `lookup` and `render_lessons`, a Lesson outside
//! the viewer's Audience answers exactly as a missing one (D-352), and a
//! synthetic Record is refused in production (D-349). Records are made by
//! the core here, as the later `publish` export will make them.

#[cfg(test)]
mod support {
    pub use repertoire_core::{
        Audience, Date, FlagInput, GroupId, LIBRARY_FRAMING, LessonId, NetInput, Record, Viewer,
        WithdrawalReason, check_config, check_proposal, publish, render_lessons, withdraw,
    };
    pub use serde_json::{Value, json};

    pub const CONFIG: &str =
        include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");
    pub const TODAY: &str = "2026-12-21";

    pub fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    pub fn value(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], true, "{envelope}");
        v["value"].clone()
    }

    pub fn error(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], false, "{envelope}");
        v["error"].clone()
    }

    pub fn date(s: &str) -> Date {
        Date::parse(s).unwrap()
    }

    pub fn id(n: u64) -> LessonId {
        LessonId::from_random(n)
    }

    pub fn group(n: u64) -> GroupId {
        GroupId::from_random(n)
    }

    /// A published Lesson `n` titled `title`, for `audience`, superseding
    /// `supersedes` (narrows) if given.
    pub fn lesson(
        n: u64,
        title: &str,
        audience: Audience,
        supersedes: Option<u64>,
        synthetic: bool,
    ) -> Record {
        let config = check_config(CONFIG.as_bytes()).unwrap();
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
        if let Some(s) = supersedes {
            v["supersedes"] = json!([{"id": id(s).to_string(), "kind": "narrows"}]);
        }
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
        Record::Published(publish(&p, audience, &hash, id(n), date("2026-12-19"), flags).unwrap())
    }

    pub fn tombstone(n: u64) -> Record {
        let Record::Published(l) = lesson(n, "A withdrawn lesson", Audience::Public, None, false)
        else {
            unreachable!()
        };
        Record::Withdrawn(withdraw(l, WithdrawalReason::Mistaken, date("2026-12-20")))
    }

    pub fn stored(r: &Record) -> String {
        String::from_utf8(r.to_bytes()).unwrap()
    }

    /// The records argument: a JSON array of the stored bytes.
    pub fn records(rs: &[&Record]) -> String {
        json!(rs.iter().map(|r| stored(r)).collect::<Vec<_>>()).to_string()
    }

    pub fn ids(ns: &[u64]) -> String {
        json!(ns.iter().map(|n| id(*n).to_string()).collect::<Vec<_>>()).to_string()
    }

    pub const CHAT: &str = r#"{"chat":{}}"#;
    pub const OWNER: &str = r#"{"owner":{}}"#;

    pub fn visitor(groups: &[u64]) -> String {
        json!({"visitor": {"groups": groups.iter().map(|g| group(*g).to_string()).collect::<Vec<_>>()}})
            .to_string()
    }

    /// The Library the tests read: a public Lesson 1 narrowed by an
    /// Owner-only Lesson 2, a Group 7 Lesson 3, a person 9 Lesson 4 and a
    /// withdrawn public Lesson 5.
    pub fn library() -> Vec<Record> {
        vec![
            lesson(1, "Public lesson", Audience::Public, None, false),
            lesson(2, "Owner zq secret lesson", Audience::Owner, Some(1), false),
            lesson(3, "Group lesson", Audience::Group(group(7)), Some(1), false),
            lesson(4, "Person lesson", Audience::Person(group(9)), None, false),
            tombstone(5),
        ]
    }

    pub fn all(lib: &[Record]) -> String {
        records(&lib.iter().collect::<Vec<_>>())
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;
    use repertoire_wasm::{lessons, lookup};

    fn found_ids(v: &Value) -> Vec<String> {
        v["found"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["id"].as_str().unwrap().to_owned())
            .collect()
    }

    #[test]
    fn given_each_viewer_when_lessons_are_read_then_only_their_audiences_lessons_come_back_in_order()
     {
        let lib = library();
        let refs: Vec<&Record> = lib.iter().collect();
        let asked = [5, 4, 3, 2, 1];
        for (viewer_wire, viewer, expected) in [
            (CHAT.to_owned(), Viewer::Chat, vec![5, 1]),
            (
                visitor(&[7]),
                Viewer::Visitor {
                    groups: [group(7)].into(),
                },
                vec![5, 3, 1],
            ),
            (
                visitor(&[7, 9]),
                Viewer::Visitor {
                    groups: [group(7), group(9)].into(),
                },
                vec![5, 4, 3, 1],
            ),
            (OWNER.to_owned(), Viewer::Owner, vec![5, 4, 3, 2, 1]),
        ] {
            let v = value(&lessons(
                &viewer_wire,
                &ids(&asked),
                &all(&lib),
                TODAY,
                "local",
            ));
            let want: Vec<String> = expected.iter().map(|n| id(*n).to_string()).collect();
            assert_eq!(found_ids(&v), want, "{viewer_wire}");
            let ask: Vec<LessonId> = asked.iter().map(|n| id(*n)).collect();
            assert_eq!(
                v["text"],
                render_lessons(&viewer, &ask, &refs, date(TODAY)),
                "{viewer_wire}"
            );
        }
    }

    #[test]
    fn given_a_superseding_lesson_the_viewer_cant_see_then_its_link_is_dropped() {
        let lib = library();
        let chat = value(&lessons(CHAT, &ids(&[1]), &all(&lib), TODAY, "local"));
        assert_eq!(chat["found"][0]["superseded_by"], json!([]));
        let owner = value(&lessons(OWNER, &ids(&[1]), &all(&lib), TODAY, "local"));
        assert_eq!(
            owner["found"][0]["superseded_by"],
            json!([{"id": id(2).to_string(), "kind": "narrows"}, {"id": id(3).to_string(), "kind": "narrows"}])
        );
    }

    #[test]
    fn given_no_ids_when_lessons_are_read_then_the_answer_is_the_framing_alone() {
        let v = value(&lessons(CHAT, "[]", "[]", TODAY, "local"));
        assert_eq!(v, json!({"found": [], "text": LIBRARY_FRAMING}));
        let v = value(&lessons(OWNER, "[]", &all(&library()), TODAY, "local"));
        assert_eq!(v, json!({"found": [], "text": LIBRARY_FRAMING}));
    }

    #[test]
    fn given_a_hidden_lesson_when_looked_up_then_the_answer_is_the_same_as_for_a_missing_one() {
        let lib = library();
        let missing = lookup(CHAT, &id(99).to_string(), &all(&lib), "local");
        assert_eq!(value(&missing), json!({"result": "not_found"}));
        for hidden in [2, 3, 4] {
            let out = lookup(CHAT, &id(hidden).to_string(), &all(&lib), "local");
            assert_eq!(out, missing, "{hidden}");
        }
        let out = lookup(&visitor(&[7]), &id(4).to_string(), &all(&lib), "local");
        assert_eq!(out, missing);
        let found = value(&lookup(
            &visitor(&[9]),
            &id(4).to_string(),
            &all(&lib),
            "local",
        ));
        assert_eq!(found["result"], "found");
        assert_eq!(found["state"], "published");
        assert_eq!(found["text"]["title"], "Person lesson");
    }

    #[test]
    fn given_a_withdrawn_lesson_when_looked_up_then_only_its_id_date_and_reason_come_back() {
        let v = value(&lookup(CHAT, &id(5).to_string(), &all(&library()), "local"));
        assert_eq!(
            v,
            json!({"result": "found", "state": "withdrawn", "id": id(5).to_string(),
                   "withdrawn": "2026-12-20", "reason": "mistaken"})
        );
    }

    #[test]
    fn given_non_synthetic_records_when_read_in_production_then_they_come_back() {
        let v = value(&lessons(
            CHAT,
            &ids(&[1]),
            &all(&library()),
            TODAY,
            "production",
        ));
        assert_eq!(v["found"][0]["id"], id(1).to_string());
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use repertoire_wasm::{
        MAX_RECORDS_PER_CALL, MAX_VIEWER_GROUPS, lessons, limits, lookup, oversized,
    };

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    /// Nothing of a hidden Lesson, not its title, text or id, is anywhere
    /// in the answer: not in `found`, not in the framed text.
    #[test]
    fn given_a_viewer_outside_a_lessons_audience_then_nothing_of_it_is_in_the_answer() {
        let lib = library();
        let out = lessons(CHAT, &ids(&[1, 2, 3, 4]), &all(&lib), TODAY, "local");
        for absent in [
            "zq",
            "Group lesson",
            "Person lesson",
            &id(2).to_string(),
            &id(3).to_string(),
            &id(4).to_string(),
        ] {
            assert!(!out.contains(absent), "{absent} in {out}");
        }
    }

    #[test]
    fn given_a_synthetic_record_when_read_in_production_then_refused_naming_its_position_only() {
        let lib = library();
        let fake = lesson(6, "Synthetic zq lesson", Audience::Public, None, true);
        let list = records(&[&lib[0], &fake]);
        let want = json!({"type": "Refused", "detail": {"argument": "records",
                          "problems": [{"path": "$[1]", "rule": "synthetic_in_deployed"}]}});
        assert_eq!(
            error(&lessons(CHAT, &ids(&[1]), &list, TODAY, "production")),
            want
        );
        assert_eq!(
            error(&lookup(CHAT, &id(1).to_string(), &list, "production")),
            want
        );
        for env in ["local", "staging"] {
            assert_eq!(
                parse(&lessons(CHAT, &ids(&[6]), &list, TODAY, env))["ok"],
                true
            );
        }
    }

    /// A stored Lesson whose title or Audience was edited no longer matches
    /// its hash: refused as `StoredInvalid` with its position, nothing shown.
    #[test]
    fn given_a_stored_lesson_edited_after_publishing_then_stored_invalid_and_nothing_shown() {
        let lib = library();
        let good = stored(&lib[0]);
        let retitled = good.replace("Public lesson", "Public zq lesson");
        let owner = stored(&lib[1]);
        let opened = owner.replace("\"audience\":\"owner\"", "\"audience\":\"public\"");
        assert_ne!(opened, owner, "the stored Audience spelling changed");
        let reordered = format!(" {good}");
        for bad in [
            retitled,
            opened,
            reordered,
            "{}".to_owned(),
            "not json".to_owned(),
        ] {
            let list = json!([good, bad]).to_string();
            for out in [
                lessons(OWNER, &ids(&[1, 2]), &list, TODAY, "local"),
                lookup(OWNER, &id(1).to_string(), &list, "local"),
            ] {
                assert_eq!(
                    error(&out),
                    json!({"type": "StoredInvalid", "detail": {"argument": "records", "index": 1}})
                );
                assert!(!out.contains("zq") && !out.contains("lesson"), "{out}");
            }
        }
    }

    #[test]
    fn given_the_same_lesson_twice_in_the_records_then_stored_invalid() {
        let lib = library();
        let list = records(&[&lib[0], &lib[1], &lib[0]]);
        assert_eq!(
            error(&lessons(CHAT, &ids(&[1]), &list, TODAY, "local")),
            json!({"type": "StoredInvalid", "detail": {"argument": "records", "index": 2}})
        );
    }

    #[test]
    fn given_records_that_arent_a_list_of_strings_then_invalid_wire() {
        let lib = library();
        let object = format!("[{}]", stored(&lib[0]));
        for bad in ["", "{}", "[1]", "null", &object] {
            assert_eq!(
                error(&lessons(CHAT, "[]", bad, TODAY, "local")),
                json!({"type": "InvalidWire", "detail": {"argument": "records"}}),
                "{bad}"
            );
        }
    }

    #[test]
    fn given_more_records_or_ids_than_one_call_takes_then_too_large() {
        let lib: Vec<Record> = (0..=MAX_RECORDS_PER_CALL as u64)
            .map(|n| lesson(100 + n, "Many", Audience::Public, None, false))
            .collect();
        let over = all(&lib);
        assert!(over.len() <= cap("lessons", "records"));
        assert_eq!(
            error(&lessons(CHAT, "[]", &over, TODAY, "local")),
            json!({"type": "TooLarge", "detail": {"argument": "records"}})
        );
        let at = all(&lib[..MAX_RECORDS_PER_CALL]);
        assert_eq!(parse(&lessons(CHAT, "[]", &at, TODAY, "local"))["ok"], true);
        let many: Vec<u64> = (0..=MAX_RECORDS_PER_CALL as u64).collect();
        assert_eq!(
            error(&lessons(CHAT, &ids(&many), "[]", TODAY, "local")),
            json!({"type": "TooLarge", "detail": {"argument": "ids"}})
        );
        let short: Vec<&str> = vec![""; MAX_RECORDS_PER_CALL + 1];
        assert_eq!(
            error(&lessons(
                CHAT,
                &json!(short).to_string(),
                "[]",
                TODAY,
                "local"
            )),
            json!({"type": "TooLarge", "detail": {"argument": "ids"}})
        );
    }

    #[test]
    fn given_an_id_the_core_couldnt_have_made_then_invalid_wire_naming_the_argument() {
        for bad in [
            "",
            "L-",
            "L-000000000I",
            "S-0000000001",
            "l-0000000001",
            " L-0000000001",
        ] {
            assert_eq!(
                error(&lookup(CHAT, bad, "[]", "local")),
                json!({"type": "InvalidWire", "detail": {"argument": "id"}}),
                "{bad}"
            );
            assert_eq!(
                error(&lessons(
                    CHAT,
                    &json!([bad]).to_string(),
                    "[]",
                    TODAY,
                    "local"
                )),
                json!({"type": "InvalidWire", "detail": {"argument": "ids"}}),
                "{bad}"
            );
        }
        // The same id twice would show the Lesson twice; refused like a
        // repeated Record.
        assert_eq!(
            error(&lessons(CHAT, &ids(&[1, 1]), "[]", TODAY, "local")),
            json!({"type": "InvalidWire", "detail": {"argument": "ids"}})
        );
    }

    /// The viewer is exactly one of the three forms, or `InvalidViewer`,
    /// and the error holds nothing from it.
    #[test]
    fn given_a_viewer_in_any_other_form_then_invalid_viewer_naming_nothing() {
        let g = group(7).to_string();
        for bad in [
            String::new(),
            "{}".to_owned(),
            r#""owner""#.to_owned(),
            r#"{"Owner":{}}"#.to_owned(),
            r#"{"owner":null}"#.to_owned(),
            r#"{"owner":{"zq":1}}"#.to_owned(),
            r#"{"owner":{},"chat":{}}"#.to_owned(),
            r#"{"chat":{},"chat":{}}"#.to_owned(),
            r#"{"visitor":{}}"#.to_owned(),
            r#"{"visitor":{"groups":["zq"]}}"#.to_owned(),
            json!({"visitor": {"groups": [g, g]}}).to_string(),
            json!({"visitor": {"groups": [g], "groups2": []}}).to_string(),
            json!({"visitor": {"groups": ["L-0000000001"]}}).to_string(),
            visitor(&(0..=MAX_VIEWER_GROUPS as u64).collect::<Vec<_>>()),
            // serde reads a struct from an array too; these are not forms.
            r#"{"chat":[]}"#.to_owned(),
            r#"{"owner":[]}"#.to_owned(),
            r#"{"visitor":[[]]}"#.to_owned(),
            json!({"visitor": [[g]]}).to_string(),
            json!([{"chat": {}}]).to_string(),
        ] {
            for out in [
                lessons(&bad, "[]", "[]", TODAY, "local"),
                lookup(&bad, &id(1).to_string(), "[]", "local"),
            ] {
                assert_eq!(error(&out), json!({"type": "InvalidViewer"}), "{bad}");
                assert!(!out.contains("zq"), "{out}");
            }
        }
        let most = visitor(&(0..MAX_VIEWER_GROUPS as u64).collect::<Vec<_>>());
        assert!(most.len() <= cap("lessons", "viewer"));
        assert_eq!(
            parse(&lessons(&most, "[]", "[]", TODAY, "local"))["ok"],
            true
        );
    }

    #[test]
    fn given_a_day_that_isnt_yyyy_mm_dd_then_invalid_date() {
        for bad in [
            "",
            "2026-02-30",
            "2026-1-01",
            "20261221",
            "1999-12-31",
            "2026-12-21T00:00",
        ] {
            assert_eq!(
                error(&lessons(CHAT, "[]", "[]", bad, "local")),
                json!({"type": "InvalidDate"}),
                "{bad}"
            );
        }
    }

    /// One byte over each cap gives the same answer as `oversized`, before
    /// anything is read; at the cap the argument is read.
    #[test]
    fn given_each_argument_one_byte_over_its_cap_then_the_answer_is_oversizeds() {
        let base = [CHAT, "[]", "[]", TODAY, "local"];
        let names = ["viewer", "ids", "records", "today", "environment"];
        for (i, name) in names.iter().enumerate() {
            let over = " ".repeat(cap("lessons", name) + 1);
            let mut args = base.map(str::to_owned);
            args[i] = over;
            let out = lessons(&args[0], &args[1], &args[2], &args[3], &args[4]);
            assert_eq!(out, oversized("lessons", name), "{name}");
        }
        let base = [CHAT, "L-0000000001", "[]", "local"];
        let names = ["viewer", "id", "records", "environment"];
        for (i, name) in names.iter().enumerate() {
            let over = " ".repeat(cap("lookup", name) + 1);
            let mut args = base.map(str::to_owned);
            args[i] = over;
            let out = lookup(&args[0], &args[1], &args[2], &args[3]);
            assert_eq!(out, oversized("lookup", name), "{name}");
        }
        assert_eq!(cap("lookup", "id"), id(1).to_string().len());
        assert_eq!(cap("lessons", "today"), TODAY.len());
    }
}
