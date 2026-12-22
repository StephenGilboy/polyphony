//! repertoire-wasm's REP-0005 curation exports as behaviour (PR 1): the
//! Owner's list shows likely duplicates and no proposed text; a Proposal
//! reaches a model only framed; decline takes D-345's reasons; the
//! Approval form carries the exact text and only choices; an Audience
//! narrows at once and widens only on the hash of the exact text; a
//! tombstone's Audience never changes. Every argument is held to its cap,
//! and a synthetic value is refused in production.

#[cfg(test)]
mod owner_curation {
    use counterpoint::Sha256Digest;
    use repertoire_core::{
        Audience, Date, FlagInput, LessonId, NetInput, Record, RepertoireError, Rule,
        WithdrawalReason, check_config, check_proposal, publish, read_record, withdraw,
    };
    use repertoire_wasm::{
        approval_form, audience_change, decline, duplicate_words, framed_proposal, limits,
        oversized, proposal_summary, propose, rewiden,
    };
    use serde_json::{Value, json};

    const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");
    const HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";

    fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    fn value(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], true, "{envelope}");
        v["value"].clone()
    }

    fn error(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], false, "{envelope}");
        v["error"].clone()
    }

    fn refused(argument: &str, rule: Rule) -> Value {
        let problems = vec![RepertoireError {
            path: "$".to_owned(),
            rule,
        }];
        json!({"type": "Refused", "detail": {"argument": argument, "problems": problems}})
    }

    fn deployed_config() -> String {
        let mut v = parse(CONFIG);
        v.as_object_mut().unwrap().remove("synthetic");
        v.to_string()
    }

    fn proposal() -> Value {
        json!({
            "title": "Baseline before removing a check",
            "what_happened": "The local gate took 40 minutes.",
            "what_we_learned": "Record a baseline first.",
            "applies_when": "when a check is about to be removed",
            "themes": ["ci"],
            "basis": "measured",
            "evidence": [{"link": "https://github.com/example/repo/pull/1"}],
            "source_label": "Example project",
            "happened": "2026-12",
            "audience": "public",
            "review_note": "Worth a look before Friday."
        })
    }

    fn stored(p: &Value, random: &str, env: &str) -> String {
        let config = if env == "production" {
            deployed_config()
        } else {
            CONFIG.to_owned()
        };
        let ctx = json!({
            "tool_names": [],
            "client_name": "Claude Code",
            "client_id": "c_9",
            "random": random,
            "today": "2026-12-21",
            "environment": env,
        });
        value(&propose(&config, &p.to_string(), "[]", &ctx.to_string()))["stored"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    fn lesson(audience: Audience, synthetic: bool) -> String {
        lesson_of(proposal(), 4, audience, synthetic)
    }

    fn lesson_of(mut v: Value, n: u64, audience: Audience, synthetic: bool) -> String {
        let config = check_config(CONFIG.as_bytes()).unwrap();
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

    fn tombstone() -> String {
        let Ok(Record::Published(l)) = read_record(lesson(Audience::Public, false).as_bytes())
        else {
            unreachable!()
        };
        let day = Date::parse("2026-12-21").unwrap();
        String::from_utf8(
            Record::Withdrawn(withdraw(l, WithdrawalReason::Mistaken, day)).to_bytes(),
        )
        .unwrap()
    }

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    /// A Lesson with nothing but its Theme in common with [`proposal`].
    fn other(n: u64) -> String {
        let mut v = proposal();
        v["title"] = json!("Paint the fence twice");
        v["what_we_learned"] = json!("Brush wood along its grain.");
        v["applies_when"] = json!("when gardening");
        lesson_of(v, n, Audience::Public, false)
    }

    #[test]
    fn given_the_closest_lessons_then_the_owners_list_tells_likely_duplicates_from_the_rest_and_shows_no_text()
     {
        let s = stored(&proposal(), "00000000000000ff", "local");
        let summary =
            |found: &Value| proposal_summary(CONFIG, &s, "[]", &found.to_string(), "local");
        let same = lesson_of(proposal(), 2, Audience::Owner, false);
        let out = value(&summary(&json!([other(3), same, other(1)])));
        let id = |n| LessonId::from_random(n).to_string();
        assert_eq!(out["likely_duplicates"], json!([id(2)]));
        assert_eq!(out["closest_lessons"], json!([id(3), id(1)]));
        for words in ["Baseline", "Worth a look", "Paint", "Brush"] {
            assert!(!out.to_string().contains(words), "{words}");
        }
        let gone = value(&summary(&json!([tombstone()])));
        assert_eq!(gone["likely_duplicates"], json!([]));
        assert_eq!(gone["closest_lessons"], json!([]));
    }

    #[test]
    fn given_found_lessons_not_as_stored_then_the_owners_list_is_refused() {
        let s = stored(&proposal(), "00000000000000ff", "local");
        let refusal = |found: Value| {
            error(&proposal_summary(
                CONFIG,
                &s,
                "[]",
                &found.to_string(),
                "local",
            ))
        };
        assert_eq!(
            refusal(json!([other(1), other(2), other(3), other(4)])),
            json!({"type": "TooLarge", "detail": {"argument": "duplicates"}})
        );
        let invalid = |i: u64| json!({"type": "StoredInvalid", "detail": {"argument": "duplicates", "index": i}});
        assert_eq!(refusal(json!([other(1), other(1)])), invalid(1));
        assert_eq!(
            refusal(json!([LessonId::from_random(1).to_string()])),
            invalid(0)
        );
        assert_eq!(
            refusal(json!([1])),
            json!({"type": "InvalidWire", "detail": {"argument": "duplicates"}})
        );
    }

    #[test]
    fn given_a_stored_proposal_then_its_duplicate_words_come_from_the_title_and_themes() {
        let s = stored(&proposal(), "00000000000000ff", "local");
        assert_eq!(
            value(&duplicate_words(&s, "local")),
            json!({"match": r#""baseline" OR "removing" OR "check" OR "ci""#})
        );
    }

    #[test]
    fn given_a_stored_proposal_then_a_model_reads_it_framed_as_labelled_data() {
        let s = stored(&proposal(), "00000000000000ff", "local");
        let text = value(&framed_proposal(CONFIG, &s, "[]", "local"))["text"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(text.starts_with(repertoire_core::PROPOSAL_FRAMING));
        assert!(text.contains("\nReview note (the proposer's, never published):\n  Worth a look"));
        assert!(text.contains("\nTitle:\n  Baseline before removing a check"));
    }

    #[test]
    fn given_a_decline_then_only_the_five_reasons_are_taken() {
        let s = stored(&proposal(), "00000000000000ff", "local");
        let reference = value(&decline(&s, "not_now", "local"))["reference"].clone();
        assert_eq!(
            value(&decline(&s, "duplicate", "local")),
            json!({"reference": reference, "reason": "duplicate"})
        );
        assert_eq!(
            error(&decline(&s, "privacy", "local")),
            refused("reason", Rule::WrongType)
        );
    }

    #[test]
    fn given_proposals_then_the_form_binds_each_ones_stored_bytes_and_defaults_to_no() {
        let a = stored(&proposal(), "00000000000000f1", "local");
        let mut flagged = proposal();
        flagged["themes"] = json!(["security-checks"]);
        let b = stored(&flagged, "00000000000000f2", "local");
        let form = value(&approval_form(
            CONFIG,
            &json!([a, b]).to_string(),
            "[]",
            "local",
        ));
        let message = form["message"].as_str().unwrap();
        assert!(message.starts_with(repertoire_core::APPROVAL_FRAMING));
        assert!(message.contains("github.com/example/repo/pull/1"));
        assert!(!message.contains("://"));
        assert_eq!(
            form["items"][0]["stored_sha256"],
            json!(Sha256Digest::of(a.as_bytes()).to_string())
        );
        assert_eq!(
            form["items"][1]["stored_sha256"],
            json!(Sha256Digest::of(b.as_bytes()).to_string())
        );
        assert_eq!(form["items"][1]["security"], json!("security_2"));
        let props = &form["requested_schema"]["properties"];
        for name in ["publish_1", "publish_2", "security_2"] {
            assert_eq!(props[name]["type"], json!("boolean"), "{name}");
            assert_eq!(props[name]["default"], json!(false), "{name}");
        }
        assert_eq!(props["audience_1"]["default"], json!("public"));
        assert_eq!(props["security_1"], Value::Null);
        assert_eq!(
            error(&approval_form(
                CONFIG,
                &json!([a, a]).to_string(),
                "[]",
                "local"
            )),
            json!({"type": "StoredInvalid", "detail": {"argument": "proposals", "index": 1}})
        );
    }

    #[test]
    fn given_a_proposal_whose_text_counterpoints_form_check_refuses_then_the_form_names_it() {
        let a = stored(&proposal(), "00000000000000f1", "local");
        let mut odd = proposal();
        odd["evidence"] = json!([{"link": "https://github.com/x?u=mailto:a"}]);
        let b = stored(&odd, "00000000000000f2", "local");
        let problems = vec![RepertoireError {
            path: "$[1]".to_owned(),
            rule: Rule::LinkOutsideEvidence,
        }];
        assert_eq!(
            error(&approval_form(
                CONFIG,
                &json!([a, b]).to_string(),
                "[]",
                "local"
            )),
            json!({"type": "Refused", "detail": {"argument": "proposals", "problems": problems}})
        );
        let form = value(&approval_form(
            CONFIG,
            &json!([a]).to_string(),
            "[]",
            "local",
        ));
        assert_eq!(
            form["requested_schema"]["properties"]["audience_1"]["oneOf"],
            json!([{"const": "public", "title": "Public"}, {"const": "owner", "title": "Only me"}])
        );
    }

    #[test]
    fn given_a_lesson_then_narrowing_stores_at_once_and_widening_asks_with_the_exact_text() {
        let public = lesson(Audience::Public, false);
        let out = value(&audience_change(&public, "owner", "local"));
        assert_eq!(out["change"], json!("narrows"));
        assert_eq!(out["changed"], json!(true));
        let narrowed = out["stored_record"].as_str().unwrap();
        assert_eq!(
            read_record(narrowed.as_bytes()).map(|r| *r.audience()),
            Ok(Audience::Owner)
        );
        let same = value(&audience_change(&public, "public", "local"));
        assert_eq!(
            same,
            json!({"change": "narrows", "stored_record": public, "changed": false})
        );

        let widen = value(&audience_change(narrowed, "public", "local"));
        assert_eq!(widen["change"], json!("widens"));
        let form = &widen["form"];
        assert_eq!(
            form["record_sha256"],
            json!(Sha256Digest::of(narrowed.as_bytes()).to_string())
        );
        assert_eq!(
            form["requested_schema"]["properties"]["widen"]["default"],
            json!(false)
        );
        let hash = form["hash"].as_str().unwrap();
        let widened = value(&rewiden(narrowed, "public", hash, "local"))["stored_record"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(
            read_record(widened.as_bytes()).map(|r| *r.audience()),
            Ok(Audience::Public)
        );
        assert_eq!(
            error(&rewiden(narrowed, "public", HASH, "local")),
            refused("confirmed", Rule::HashMismatch)
        );
    }

    #[test]
    fn given_a_tombstone_then_its_audience_never_changes() {
        let t = tombstone();
        assert_eq!(
            error(&audience_change(&t, "owner", "local")),
            json!({"type": "AlreadyWithdrawn"})
        );
        assert_eq!(
            error(&rewiden(&t, "public", HASH, "local")),
            json!({"type": "AlreadyWithdrawn"})
        );
    }

    #[test]
    fn given_synthetic_values_in_production_then_every_curation_export_refuses_them() {
        let config = deployed_config();
        let mut p = proposal();
        p["synthetic"] = json!(true);
        let s = stored(&p, "00000000000000ff", "local");
        let synthetic = refused("stored", Rule::SyntheticInDeployed);
        assert_eq!(error(&decline(&s, "wrong", "production")), synthetic);
        assert_eq!(error(&duplicate_words(&s, "production")), synthetic);
        assert_eq!(
            error(&framed_proposal(&config, &s, "[]", "production")),
            synthetic
        );
        let list = error(&approval_form(
            &config,
            &json!([s]).to_string(),
            "[]",
            "production",
        ));
        assert_eq!(
            list["detail"]["problems"][0]["rule"],
            json!("synthetic_in_deployed")
        );
        let l = lesson(Audience::Owner, true);
        let synthetic = refused("record", Rule::SyntheticInDeployed);
        assert_eq!(
            error(&audience_change(&l, "public", "production")),
            synthetic
        );
        assert_eq!(error(&rewiden(&l, "public", HASH, "production")), synthetic);
        // Real values pass.
        let real = stored(&proposal(), "00000000000000ff", "production");
        assert!(parse(&decline(&real, "wrong", "production"))["ok"] == true);
    }

    #[test]
    fn given_each_argument_one_byte_over_its_cap_then_the_answer_is_oversizeds() {
        let s = stored(&proposal(), "00000000000000ff", "local");
        let l = lesson(Audience::Owner, false);
        type Call = fn(&[String]) -> String;
        let entries: [(&str, Vec<&str>, Vec<String>, Call); 6] = [
            (
                "decline",
                vec!["stored", "reason", "environment"],
                vec![s.clone(), "wrong".into(), "local".into()],
                |a| decline(&a[0], &a[1], &a[2]),
            ),
            (
                "duplicate_words",
                vec!["stored", "environment"],
                vec![s.clone(), "local".into()],
                |a| duplicate_words(&a[0], &a[1]),
            ),
            (
                "framed_proposal",
                vec!["config", "stored", "records", "environment"],
                vec![CONFIG.into(), s.clone(), "[]".into(), "local".into()],
                |a| framed_proposal(&a[0], &a[1], &a[2], &a[3]),
            ),
            (
                "approval_form",
                vec!["config", "proposals", "records", "environment"],
                vec![
                    CONFIG.into(),
                    json!([s]).to_string(),
                    "[]".into(),
                    "local".into(),
                ],
                |a| approval_form(&a[0], &a[1], &a[2], &a[3]),
            ),
            (
                "audience_change",
                vec!["record", "audience", "environment"],
                vec![l.clone(), "public".into(), "local".into()],
                |a| audience_change(&a[0], &a[1], &a[2]),
            ),
            (
                "rewiden",
                vec!["record", "audience", "confirmed", "environment"],
                vec![l.clone(), "public".into(), HASH.into(), "local".into()],
                |a| rewiden(&a[0], &a[1], &a[2], &a[3]),
            ),
        ];
        for (entry, names, base, call) in entries {
            assert!(parse(&call(&base))["ok"].is_boolean(), "{entry}");
            for (i, name) in names.iter().enumerate() {
                let mut args = base.clone();
                args[i] = " ".repeat(cap(entry, name) + 1);
                assert_eq!(call(&args), oversized(entry, name), "{entry}.{name}");
            }
        }
    }
}
