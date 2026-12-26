//! repertoire-wasm's curation exports as behaviour (REP-0002 PR 3c): the
//! Owner sees a stored Proposal in full only in the app view, confirms the
//! exact text by its hash, and publishes through the core's `publish`,
//! which refuses a flagged Lesson without the Owner's security tick,
//! whatever an earlier `approval` answered. A Lesson leaves only by the
//! core's `withdraw`.

#[cfg(test)]
mod support {

    /// Nothing in use, as an `InUseWire`.
    #[allow(dead_code)]
    pub const IN_USE: &str = r#"{"themes":[],"labels":[],"sites":[]}"#;

    /// Nothing in use, as a `LabelsWire`.
    #[allow(dead_code)]
    pub const LABELS: &str = r#"{"used":[],"public":[],"used_sites":[],"public_sites":[]}"#;

    /// A `ConfirmedWire`: the hash the Owner saw and the security tick.
    #[allow(dead_code)]
    pub fn confirmed(hash: &str, security: bool) -> String {
        serde_json::json!({"hash": hash, "security": security, "source": false, "sites": []})
            .to_string()
    }
    pub use repertoire_core::{
        Audience, Date, FlagInput, LessonId, NetInput, Record, RepertoireError, Rule,
        WithdrawalReason, check_config, check_proposal, publish, read_record, read_stored_proposal,
        withdraw,
    };
    pub use serde_json::{Value, json};

    pub const CONFIG: &str =
        include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");
    pub const TODAY: &str = "2026-12-21";
    pub const RANDOM: &str = "00000000000000ff";
    /// A marker no answer but the proposer's own may echo.
    pub const MARK: &str = "zqmark";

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

    pub fn refused(argument: &str, problems: &[RepertoireError]) -> Value {
        json!({"type": "Refused", "detail": {"argument": argument, "problems": problems}})
    }

    pub fn deployed_config() -> String {
        let mut v = parse(CONFIG);
        v.as_object_mut().unwrap().remove("synthetic");
        v.to_string()
    }

    /// The config with `ci` made a security Theme too.
    pub fn ci_is_security() -> String {
        let mut v = parse(CONFIG);
        v["security_themes"] = json!(["security-checks", "ci"]);
        v.to_string()
    }

    /// A Proposal that touches no security control.
    pub fn proposal() -> Value {
        json!({
            "title": "Baseline before removing a check",
            "what_happened": "The local gate took 40 minutes.",
            "what_we_learned": "Record a baseline first.",
            "applies_when": "when a check is about to be removed",
            "themes": ["ci"],
            "basis": "measured",
            "evidence": [{"described": "A private run log."}],
            "source_label": "Example project",
            "happened": "2026-12",
            "supersedes": [],
            "review_note": "Worth a look before Friday."
        })
    }

    /// `proposal()` with a marker in every text field an agent writes.
    pub fn marked() -> Value {
        let mut v = proposal();
        for key in ["title", "what_happened", "what_we_learned", "applies_when"] {
            let text = v[key].as_str().unwrap().to_owned();
            v[key] = json!(format!("{text} {MARK}"));
        }
        v["review_note"] = json!(format!("Note {MARK}"));
        v["evidence"] = json!([{"described": format!("A run log {MARK}.")}]);
        v
    }

    pub fn context(random: &str, env: &str) -> Value {
        json!({
            "tool_names": ["antiphon.send", "repertoire.read"],
            "client_name": "Planning laptop",
            "client_id": "c_9",
            "random": random,
            "today": TODAY,
            "environment": env,
            "made_by": "import",
        })
    }

    /// The records argument: a JSON array of stored bytes.
    pub fn list(stored: &[&str]) -> String {
        json!(stored).to_string()
    }

    /// A Proposal the export stored: its stored bytes.
    pub fn proposed(p: &Value, random: &str) -> String {
        let out = repertoire_wasm::propose(
            CONFIG,
            &p.to_string(),
            "[]",
            IN_USE,
            &context(random, "local").to_string(),
        );
        value(&out)["stored"].as_str().unwrap().to_owned()
    }

    /// A stored public Lesson `n` made by the core, with `themes`.
    pub fn lesson(n: u64, themes: Value) -> String {
        let mut v = proposal();
        v["themes"] = themes;
        lesson_from(&v, n)
    }

    /// A stored public Lesson `n` made by the core from Proposal `v`.
    pub fn lesson_from(v: &Value, n: u64) -> String {
        let config = check_config(CONFIG.as_bytes()).unwrap();
        let p = check_proposal(v.to_string().as_bytes(), &config, &NetInput::default()).unwrap();
        let (_, hash) = p.approval(Audience::Public);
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
        let l = publish(
            &p,
            Audience::Public,
            &hash,
            LessonId::from_random(n),
            day,
            flags,
        )
        .unwrap();
        String::from_utf8(Record::Published(l).to_bytes()).unwrap()
    }

    /// `proposal()` with a `kind` link to Lesson `n`.
    pub fn linking(n: u64, kind: &str) -> Value {
        let mut v = proposal();
        v["supersedes"] = json!([{"id": LessonId::from_random(n).to_string(), "kind": kind}]);
        v
    }

    /// The stored Proposal's `approval` value under `audience`.
    pub fn approved(stored: &str, audience: &str, records: &str) -> Value {
        value(&repertoire_wasm::approval(
            CONFIG, stored, audience, records, LABELS, "local",
        ))
    }

    /// Publishes `stored` under `audience` with the hash `approval` gave,
    /// on `config`, with the tick `tick`.
    pub fn publish_as(config: &str, stored: &str, records: &str, tick: bool) -> String {
        let hash = approved(stored, "public", records)["hash"]
            .as_str()
            .unwrap()
            .to_owned();
        repertoire_wasm::publish(
            config,
            stored,
            "public",
            &confirmed(&hash, tick),
            records,
            LABELS,
            &context(RANDOM, "local").to_string(),
        )
    }
}

#[cfg(test)]
mod behaviour {
    use super::support::*;
    use repertoire_wasm::{proposal_summary, proposal_view, propose, withdraw};

    /// A stored Proposal from when the config named "Harbor map".
    fn harbor() -> String {
        proposed(&proposal(), RANDOM).replace("Example project", "Harbor map")
    }

    /// `approval`'s `source` for `harbor()` under `audience`.
    fn source(audience: &str, labels: &str) -> Value {
        value(&repertoire_wasm::approval(
            CONFIG,
            &harbor(),
            audience,
            "[]",
            labels,
            "local",
        ))["source"]
            .clone()
    }

    fn publish_harbor(labels: &str, source: bool) -> String {
        let hash = approved(&harbor(), "public", "[]")["hash"].clone();
        repertoire_wasm::publish(
            CONFIG,
            &harbor(),
            "public",
            &json!({"hash": hash, "security": false, "source": source, "sites": []}).to_string(),
            "[]",
            labels,
            &context(RANDOM, "local").to_string(),
        )
    }

    const HIDDEN: &str = r#"{"used":["Harbor map"],"public":[],"used_sites":[],"public_sites":[]}"#;
    const SEEN: &str =
        r#"{"used":["Harbor map"],"public":["Harbor map"],"used_sites":[],"public_sites":[]}"#;
    const OTHER: &str = r#"{"used":["harbor-map"],"public":[],"used_sites":[],"public_sites":[]}"#;

    #[test]
    fn given_a_source_label_then_approval_says_whether_it_needs_its_box() {
        let confirm = json!({"check": "confirm"});
        let known = json!({"check": "known"});
        assert_eq!(source("public", LABELS), confirm);
        assert_eq!(source("owner", LABELS), confirm);
        assert_eq!(source("public", HIDDEN), confirm);
        assert_eq!(source("owner", HIDDEN), known);
        assert_eq!(source("public", SEEN), known);
        assert_eq!(
            source("owner", OTHER),
            json!({"check": "same_as", "known": "harbor-map"})
        );
    }

    #[test]
    fn given_a_new_source_label_then_publish_enforces_its_own_tick() {
        for labels in [LABELS, HIDDEN] {
            assert_eq!(
                error(&publish_harbor(labels, false))["detail"]["problems"][0]["rule"],
                "source_unconfirmed"
            );
            value(&publish_harbor(labels, true));
        }
        value(&publish_harbor(SEEN, false));
        assert_eq!(
            error(&publish_harbor(OTHER, true))["detail"]["problems"][0]["rule"],
            "use_known_label"
        );
    }

    #[test]
    fn given_a_stored_proposal_then_the_view_is_the_stored_proposal_in_full() {
        let stored = proposed(&proposal(), RANDOM);
        let want = serde_json::to_value(read_stored_proposal(stored.as_bytes()).unwrap()).unwrap();
        let got = value(&proposal_view(&stored, "local"));
        assert_eq!(got, want);
        assert_eq!(
            got["proposal"]["review_note"],
            "Worth a look before Friday."
        );
    }

    #[test]
    fn given_an_audience_then_approval_is_the_cores_text_and_hash() {
        let stored = proposed(&proposal(), RANDOM);
        let p = read_stored_proposal(stored.as_bytes()).unwrap();
        for (word, audience) in [
            ("public", Audience::Public),
            ("owner", Audience::Owner),
            (
                &*format!("group:{}", repertoire_core::GroupId::from_random(5)),
                Audience::Group(repertoire_core::GroupId::from_random(5)),
            ),
        ] {
            let (text, hash) = p.proposal().approval(audience);
            let got = approved(&stored, word, "[]");
            assert_eq!(got["text"], serde_json::to_value(&text).unwrap(), "{word}");
            assert_eq!(got["hash"], hash.as_str(), "{word}");
            assert_eq!(got["security_change"], false);
            assert!(
                got["text"].get("review_note").is_none(),
                "not approved text"
            );
        }
    }

    #[test]
    fn given_the_hash_the_owner_saw_then_publish_stores_the_cores_lesson() {
        let stored = proposed(&proposal(), RANDOM);
        let out = value(&publish_as(CONFIG, &stored, "[]", false));
        let p = read_stored_proposal(stored.as_bytes()).unwrap();
        let config = check_config(CONFIG.as_bytes()).unwrap();
        let (_, hash) = p.proposal().approval(Audience::Public);
        let flags = FlagInput {
            made_by: repertoire_core::MadeBy::Import,
            config: &config,
            published: &[],
            security_confirmed: false,
            labels: repertoire_core::LabelsInUse::default(),
            source_confirmed: false,
            sites: repertoire_core::SitesInUse::default(),
            sites_confirmed: &[],
        };
        let want = Record::Published(
            publish(
                p.proposal(),
                Audience::Public,
                &hash,
                LessonId::from_random(0xff),
                Date::parse(TODAY).unwrap(),
                flags,
            )
            .unwrap(),
        );
        let bytes = out["stored_record"].as_str().unwrap();
        assert_eq!(bytes.as_bytes(), want.to_bytes());
        assert_eq!(read_record(bytes.as_bytes()).unwrap(), want);
        assert_eq!(out["id"], LessonId::from_random(0xff).to_string());
    }

    /// Flagged only by a security Theme, or only by a `contradicts` link to
    /// a flagged Lesson: the same flag in `propose`, the summary,
    /// `approval` and the published Lesson.
    #[test]
    fn given_a_proposal_flagged_by_one_input_then_every_step_carries_the_flag() {
        let flagged = lesson(1, json!(["security-checks"]));
        let mut by_theme = proposal();
        by_theme["themes"] = json!(["ci", "security-checks"]);
        for (p, records) in [
            (by_theme, list(&[])),
            (linking(1, "contradicts"), list(&[&flagged])),
        ] {
            let proposed_out = value(&propose(
                CONFIG,
                &p.to_string(),
                &records,
                IN_USE,
                &context(RANDOM, "local").to_string(),
            ));
            assert_eq!(proposed_out["security_change"], true, "{p}");
            let stored = proposed_out["stored"].as_str().unwrap();
            let summary = value(&proposal_summary(
                CONFIG, stored, &records, "[]", IN_USE, "[]", "local",
            ));
            assert_eq!(summary["security_change"], true);
            assert_eq!(
                approved(stored, "public", &records)["security_change"],
                true
            );
            let out = value(&publish_as(CONFIG, stored, &records, true));
            let record = read_record(out["stored_record"].as_str().unwrap().as_bytes()).unwrap();
            assert!(record.security_change());
        }
    }

    #[test]
    fn given_a_flagged_proposal_without_the_tick_then_security_unconfirmed() {
        let mut p = proposal();
        p["themes"] = json!(["security-checks"]);
        let stored = proposed(&p, RANDOM);
        assert_eq!(
            error(&publish_as(CONFIG, &stored, "[]", false)),
            refused(
                "confirmed",
                &[RepertoireError {
                    path: "$".to_owned(),
                    rule: Rule::SecurityUnconfirmed,
                }],
            )
        );
    }

    /// The race from plan review round 2: `approval` answers no flag, the
    /// Owner then makes `ci` a security Theme, and `publish` without the
    /// tick is refused; with it the Lesson is published flagged.
    #[test]
    fn given_a_security_theme_added_after_approval_then_publish_enforces_the_tick() {
        let stored = proposed(&proposal(), RANDOM);
        assert_eq!(approved(&stored, "public", "[]")["security_change"], false);
        let later = ci_is_security();
        let refused_out = error(&publish_as(&later, &stored, "[]", false));
        assert_eq!(refused_out["detail"]["argument"], "confirmed");
        assert_eq!(
            refused_out["detail"]["problems"][0]["rule"],
            "security_unconfirmed"
        );
        let out = value(&publish_as(&later, &stored, "[]", true));
        let record = read_record(out["stored_record"].as_str().unwrap().as_bytes()).unwrap();
        assert!(record.security_change());
    }

    #[test]
    fn given_the_tick_with_no_flag_then_the_lesson_is_published_unflagged() {
        let stored = proposed(&proposal(), RANDOM);
        let out = value(&publish_as(CONFIG, &stored, "[]", true));
        let record = read_record(out["stored_record"].as_str().unwrap().as_bytes()).unwrap();
        assert!(!record.security_change());
    }

    #[test]
    fn given_a_published_lesson_when_withdrawn_then_the_cores_tombstone_is_stored() {
        let stored = lesson(3, json!(["ci"]));
        let Record::Published(l) = read_record(stored.as_bytes()).unwrap() else {
            unreachable!()
        };
        for (word, reason) in [
            ("privacy", WithdrawalReason::Privacy),
            ("harmful", WithdrawalReason::Harmful),
            ("mistaken", WithdrawalReason::Mistaken),
            ("duplicate", WithdrawalReason::Duplicate),
        ] {
            assert_eq!(serde_json::to_value(reason).unwrap(), word);
            let out = value(&withdraw(&stored, word, TODAY, "local"));
            let want = Record::Withdrawn(withdraw_core(l.clone(), reason));
            let bytes = out["stored_record"].as_str().unwrap();
            assert_eq!(bytes.as_bytes(), want.to_bytes(), "{word}");
            assert!(!bytes.contains("Baseline before"), "{bytes}");
        }
    }

    fn withdraw_core(
        l: repertoire_core::Lesson,
        reason: WithdrawalReason,
    ) -> repertoire_core::Withdrawn {
        super::support::withdraw(l, reason, Date::parse(TODAY).unwrap())
    }

    #[test]
    fn given_a_withdrawn_lesson_when_withdrawn_again_then_already_withdrawn() {
        let stored = lesson(3, json!(["ci"]));
        let tomb = value(&withdraw(&stored, "privacy", TODAY, "local"))["stored_record"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(
            error(&withdraw(&tomb, "mistaken", TODAY, "local")),
            json!({"type": "AlreadyWithdrawn"})
        );
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use proptest::prelude::*;
    use repertoire_core::limits::{MAX_RECORD_BYTES, MAX_STORED_PROPOSAL_BYTES};
    use repertoire_wasm::{approval, limits, oversized, proposal_view, publish, withdraw};

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    fn rule(argument: &str, rule: Rule) -> Value {
        refused(
            argument,
            &[RepertoireError {
                path: "$".to_owned(),
                rule,
            }],
        )
    }

    fn wire(argument: &str) -> Value {
        json!({"type": "InvalidWire", "detail": {"argument": argument}})
    }

    fn stored_invalid(argument: &str) -> Value {
        json!({"type": "StoredInvalid", "detail": {"argument": argument}})
    }

    fn ctx(env: &str) -> String {
        context(RANDOM, env).to_string()
    }

    /// A Proposal stored with the synthetic marker.
    fn synthetic_stored() -> String {
        let mut p = proposal();
        p["synthetic"] = json!(true);
        proposed(&p, RANDOM)
    }

    /// A non-synthetic Proposal stored for production.
    fn deployed_stored() -> String {
        let out = repertoire_wasm::propose(
            &deployed_config(),
            &proposal().to_string(),
            "[]",
            IN_USE,
            &ctx("production"),
        );
        value(&out)["stored"].as_str().unwrap().to_owned()
    }

    #[test]
    fn given_a_hash_for_other_text_then_hash_mismatch_and_nothing_published() {
        let stored = proposed(&proposal(), RANDOM);
        // The hash of the same text under another Audience.
        let owner_hash = approved(&stored, "owner", "[]")["hash"]
            .as_str()
            .unwrap()
            .to_owned();
        let out = publish(
            CONFIG,
            &stored,
            "public",
            &confirmed(&owner_hash, true),
            "[]",
            LABELS,
            &ctx("local"),
        );
        assert_eq!(error(&out), rule("confirmed", Rule::HashMismatch));
        // The hash of other text.
        let mut other = proposal();
        other["title"] = json!("Another title");
        let other_hash = approved(&proposed(&other, RANDOM), "public", "[]")["hash"]
            .as_str()
            .unwrap()
            .to_owned();
        let out = publish(
            CONFIG,
            &stored,
            "public",
            &confirmed(&other_hash, true),
            "[]",
            LABELS,
            &ctx("local"),
        );
        assert_eq!(error(&out), rule("confirmed", Rule::HashMismatch));
    }

    #[test]
    fn given_wire_words_off_their_spelling_then_refused_naming_only_the_argument() {
        let stored = proposed(&proposal(), RANDOM);
        let hash = approved(&stored, "public", "[]")["hash"]
            .as_str()
            .unwrap()
            .to_owned();
        for (bad, why) in [
            ("", Rule::InvalidAudience),
            ("Public", Rule::InvalidAudience),
            (" public", Rule::InvalidAudience),
            ("everyone", Rule::InvalidAudience),
            ("group:", Rule::InvalidId),
            ("person:G-zzzz", Rule::InvalidId),
        ] {
            assert_eq!(
                error(&approval(CONFIG, &stored, bad, "[]", LABELS, "local")),
                rule("audience", why),
                "{bad:?}"
            );
            let out = publish(
                CONFIG,
                &stored,
                bad,
                &confirmed(&hash, true),
                "[]",
                LABELS,
                &ctx("local"),
            );
            assert_eq!(error(&out), rule("audience", why));
        }
        let full = confirmed(&hash, true);
        for bad in [
            String::new(),
            hash.clone(),
            "[]".to_owned(),
            json!([hash, true, false]).to_string(),
            full.replace("true", "\"true\""),
            full.replace("true", "1"),
            json!({"hash": hash, "security": true}).to_string(),
            json!({"hash": hash, "security": true, "source": false, "more": true}).to_string(),
        ] {
            let out = publish(CONFIG, &stored, "public", &bad, "[]", LABELS, &ctx("local"));
            assert_eq!(error(&out), wire("confirmed"), "{bad:?}");
        }
        let upper = hash.to_uppercase();
        for bad in ["", "00", &upper[..], &hash[1..], &format!("{hash} ")[..64]] {
            if bad == hash {
                continue;
            }
            let out = publish(
                CONFIG,
                &stored,
                "public",
                &confirmed(bad, true),
                "[]",
                LABELS,
                &ctx("local"),
            );
            assert_eq!(error(&out), wire("confirmed"), "{bad:?}");
        }
        let record = lesson(3, json!(["ci"]));
        for bad in ["", "Privacy", "spam", " privacy", "privacy "] {
            assert_eq!(
                error(&withdraw(&record, bad, TODAY, "local")),
                wire("reason"),
                "{bad:?}"
            );
        }
        for bad in ["", "2026-13-01", "2026-02-30", "21-12-2026"] {
            assert_eq!(
                error(&withdraw(&record, "privacy", bad, "local")),
                json!({"type": "InvalidDate"})
            );
        }
    }

    #[test]
    fn given_synthetic_values_in_production_then_refused_and_real_ones_pass() {
        let synthetic = synthetic_stored();
        let real = deployed_stored();
        assert_eq!(
            error(&proposal_view(&synthetic, "production")),
            rule("stored", Rule::SyntheticInDeployed)
        );
        assert!(parse(&proposal_view(&real, "production"))["ok"] == true);
        assert_eq!(
            error(&approval(
                &deployed_config(),
                &synthetic,
                "public",
                "[]",
                LABELS,
                "production"
            )),
            rule("stored", Rule::SyntheticInDeployed)
        );
        // A synthetic config in production.
        assert_eq!(
            parse(&approval(
                CONFIG,
                &real,
                "public",
                "[]",
                LABELS,
                "production"
            ))["error"]["detail"]["argument"],
            "config"
        );
        let hash = |s: &str| {
            approved(s, "public", "[]")["hash"]
                .as_str()
                .unwrap()
                .to_owned()
        };
        let out = publish(
            &deployed_config(),
            &synthetic,
            "public",
            &confirmed(&hash(&synthetic), false),
            "[]",
            LABELS,
            &ctx("production"),
        );
        assert_eq!(error(&out), rule("stored", Rule::SyntheticInDeployed));
        let out = publish(
            &deployed_config(),
            &real,
            "public",
            &confirmed(&hash(&real), false),
            "[]",
            LABELS,
            &ctx("production"),
        );
        assert!(parse(&out)["ok"] == true, "{out}");
        // A synthetic Lesson is not withdrawn in production.
        let mut marked_synthetic = proposal();
        marked_synthetic["synthetic"] = json!(true);
        let synthetic_lesson = lesson_from(&marked_synthetic, 3);
        assert_eq!(
            error(&withdraw(&synthetic_lesson, "privacy", TODAY, "production")),
            rule("stored_record", Rule::SyntheticInDeployed)
        );
        assert!(parse(&withdraw(&synthetic_lesson, "privacy", TODAY, "staging"))["ok"] == true);
    }

    #[test]
    fn given_stored_bytes_off_their_spelling_then_stored_invalid_naming_nothing() {
        let stored = proposed(&marked(), RANDOM);
        let record = lesson_from(&marked(), 3);
        let hash = approved(&stored, "public", "[]")["hash"]
            .as_str()
            .unwrap()
            .to_owned();
        for bad in [
            format!(" {stored}"),
            format!("{stored}\n"),
            "{}".to_owned(),
            String::new(),
            record.clone(),
        ] {
            for out in [
                proposal_view(&bad, "local"),
                approval(CONFIG, &bad, "public", "[]", LABELS, "local"),
                publish(
                    CONFIG,
                    &bad,
                    "public",
                    &confirmed(&hash, true),
                    "[]",
                    LABELS,
                    &ctx("local"),
                ),
            ] {
                assert_eq!(error(&out), stored_invalid("stored"));
                assert!(!out.contains(MARK), "{out}");
            }
        }
        let edited = record.replacen("Baseline", "Basel1ne", 1);
        for bad in [
            format!(" {record}"),
            edited,
            "{}".to_owned(),
            stored.clone(),
        ] {
            let out = withdraw(&bad, "privacy", TODAY, "local");
            assert_eq!(error(&out), stored_invalid("stored_record"));
            assert!(!out.contains(MARK), "{out}");
        }
        // Records that fail the reader are named by index, as elsewhere.
        let out = approval(CONFIG, &stored, "public", &list(&[" x"]), LABELS, "local");
        assert_eq!(
            error(&out),
            json!({"type": "StoredInvalid", "detail": {"argument": "records", "index": 0}})
        );
    }

    #[test]
    fn given_each_argument_one_byte_over_its_cap_then_the_answer_is_oversizeds() {
        for entry in ["proposal_view", "approval", "publish"] {
            assert_eq!(cap(entry, "stored"), MAX_STORED_PROPOSAL_BYTES);
        }
        assert_eq!(cap("withdraw", "stored_record"), MAX_RECORD_BYTES);
        let stored = proposed(&proposal(), RANDOM);
        let hash = approved(&stored, "public", "[]")["hash"]
            .as_str()
            .unwrap()
            .to_owned();
        let over = |e: &str, a: &str| " ".repeat(cap(e, a) + 1);
        for (i, name) in ["stored", "environment"].iter().enumerate() {
            let mut args = [stored.as_str(), "local"].map(str::to_owned);
            args[i] = over("proposal_view", name);
            assert_eq!(
                proposal_view(&args[0], &args[1]),
                oversized("proposal_view", name),
                "{name}"
            );
        }
        let base = [CONFIG, stored.as_str(), "public", "[]", LABELS, "local"];
        for (i, name) in [
            "config",
            "stored",
            "audience",
            "records",
            "labels",
            "environment",
        ]
        .iter()
        .enumerate()
        {
            let mut a = base.map(str::to_owned);
            a[i] = over("approval", name);
            let out = approval(&a[0], &a[1], &a[2], &a[3], &a[4], &a[5]);
            assert_eq!(out, oversized("approval", name), "{name}");
        }
        let c = ctx("local");
        let confirmed = confirmed(&hash, true);
        let base = [
            CONFIG,
            stored.as_str(),
            "public",
            confirmed.as_str(),
            "[]",
            LABELS,
            c.as_str(),
        ];
        for (i, name) in [
            "config",
            "stored",
            "audience",
            "confirmed",
            "records",
            "labels",
            "context",
        ]
        .iter()
        .enumerate()
        {
            let mut a = base.map(str::to_owned);
            a[i] = over("publish", name);
            let out = publish(&a[0], &a[1], &a[2], &a[3], &a[4], &a[5], &a[6]);
            assert_eq!(out, oversized("publish", name), "{name}");
        }
        let record = lesson(3, json!(["ci"]));
        let base = [record.as_str(), "privacy", TODAY, "local"];
        for (i, name) in ["stored_record", "reason", "today", "environment"]
            .iter()
            .enumerate()
        {
            let mut a = base.map(str::to_owned);
            a[i] = over("withdraw", name);
            let out = withdraw(&a[0], &a[1], &a[2], &a[3]);
            assert_eq!(out, oversized("withdraw", name), "{name}");
        }
    }

    #[test]
    fn given_the_longest_words_then_they_are_within_their_caps() {
        let g = repertoire_core::GroupId::from_random(u64::MAX).to_string();
        assert!(format!("person:{g}").len() <= cap("approval", "audience"));
        assert!(confirmed(&"a".repeat(64), false).len() <= cap("publish", "confirmed"));
        assert_eq!(cap("withdraw", "reason"), "duplicate".len());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        /// Any text in any argument: an envelope, never a panic.
        #[test]
        fn any_text_into_any_curation_export_gives_an_envelope(s in any::<String>()) {
            let c = context(RANDOM, "local").to_string();
            let h = "0".repeat(64);
            for out in [
                proposal_view(&s, "local"),
                proposal_view("{}", &s),
                approval(&s, "{}", "public", "[]", LABELS, "local"),
                approval(CONFIG, &s, "public", "[]", LABELS, "local"),
                approval(CONFIG, "{}", &s, "[]", LABELS, "local"),
                approval(CONFIG, "{}", "public", &s, LABELS, "local"),
                approval(CONFIG, "{}", "public", "[]", LABELS, &s),
                publish(&s, "{}", "public", &confirmed(&h, true), "[]", LABELS, &c),
                publish(CONFIG, &s, "public", &confirmed(&h, true), "[]", LABELS, &c),
                publish(CONFIG, "{}", &s, &confirmed(&h, true), "[]", LABELS, &c),
                publish(CONFIG, "{}", "public", &s, "[]", LABELS, &c),
                publish(CONFIG, "{}", "public", &confirmed(&h, true), &s, LABELS, &c),
                publish(CONFIG, "{}", "public", &confirmed(&h, true), "[]", &s, &c),
                publish(CONFIG, "{}", "public", &confirmed(&h, true), "[]", LABELS, &s),
                withdraw(&s, "privacy", "2026-12-21", "local"),
                withdraw("{}", &s, "2026-12-21", "local"),
                withdraw("{}", "privacy", &s, "local"),
                withdraw("{}", "privacy", "2026-12-21", &s),
            ] {
                let v: Value = serde_json::from_str(&out).unwrap();
                prop_assert!(v["ok"].is_boolean(), "{}", out);
            }
        }
    }
}
