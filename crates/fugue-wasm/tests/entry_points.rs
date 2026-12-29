//! FUG-0002 behaviour of the raw entry points, natively: security scenarios
//! first, then acceptance, named for what each protects (D-32, D-35). The
//! TypeScript package's own tests cover the same lines through the package.
//!
//! Every fixture is synthetic: "Example Owner", "Example Site", example.com
//! and example.org, made-up ids and keys, and made-up limits in the config.

// Everything sits in cfg(test) modules so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod support {
    pub use fugue_core::limits::*;
    pub use fugue_wasm::*;
    pub use serde_json::{Value, json};

    pub const NOW: f64 = 1_800_000_000.0;

    pub fn parse(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }

    pub fn value(s: &str) -> Value {
        let v = parse(s);
        assert_eq!(v["ok"], json!(true), "expected ok, got {v}");
        v["value"].clone()
    }

    pub fn error(s: &str) -> Value {
        let v = parse(s);
        assert_eq!(v["ok"], json!(false), "expected an error, got {v}");
        assert!(
            v.get("value").is_none(),
            "an error must come with no value: {v}"
        );
        v["error"].clone()
    }

    /// The rules of a `Refused` error.
    pub fn rules(s: &str) -> Vec<String> {
        let e = error(s);
        assert_eq!(e["type"], json!("Refused"), "{e}");
        e["detail"]["problems"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["rule"].as_str().unwrap().to_owned())
            .collect()
    }

    pub fn shape_path(s: &str) -> String {
        let e = error(s);
        assert_eq!(e["type"], json!("WireShape"), "{e}");
        e["detail"]["path"].as_str().unwrap().to_owned()
    }

    /// 43-character keyed hashes: 42 letters and a final `A`.
    pub fn hash43(c: char) -> String {
        format!("{}A", c.to_string().repeat(42))
    }

    pub fn config_json() -> Value {
        json!({
            "notes": {"note_max_chars": 280},
            "frame": {
                "licence": {
                    "name": "Example Licence 1.0",
                    "url": "https://licence.example.org/1.0",
                    "notice": "Free to read and share; other uses need the Owner's permission.",
                    "requests": "Ask your agent to get in touch; reason: licence request."
                },
                "about": "Example Site, the writing of Example Owner, whose source code is public.",
                "source": "https://code.example.com/example-site"
            },
            "readers": {
                "response_max_chars": 600,
                "display_name_max_chars": 40,
                "featured_max_chars": 120,
                "protected_names": ["Example Owner", "Example Site"],
                "chat_subject": hash43('C')
            },
            "limits": {
                "post_per_hour": 3, "post_per_day": 7, "total_per_hour": 5, "total_per_day": 11,
                "ip_per_hour": 13, "ip_per_day": 17, "tally_per_hour": 19, "daily_stored_cap": 23
            },
            "moderation": {
                "drop_set": ["S1", "S2", "S3", "S4", "S10"],
                "spam_drop_at": 80, "spam_collect_below": 30,
                "on_topic_min": 60, "constructive_min": 50,
                "mute_after_drops": 3, "daily_call_cap": 29,
                "sorter_harassment_drops": true
            },
            "flood": {"flood_on": 31, "flood_off": 20},
            "owner": {"subject": format!("{}A", "O".repeat(42)), "date_skew_secs": 300},
            "feed": {
                "page_size": 3, "cursor_lifetime_secs": 3600,
                "cursor_future_skew_secs": 60, "push_edits_default": false
            },
            "retention": {
                "held_days": 30, "collected_days": 60, "handled_days": 10,
                "duplicate_key_hours": 24, "drop_count_days": 7
            }
        })
    }

    pub fn config() -> Config {
        let c = Config::new(&config_json().to_string());
        value(&c.status());
        c
    }

    pub fn post_text_at(slug: &str, revision: u64) -> String {
        json!({
            "slug": slug,
            "title": "A first post",
            "summary": "What this site is for.",
            "tags": ["writing"],
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": "Some *plain* words."},
                {"kind": "prompt", "id": "what_next", "question": "What should the next post be about?"},
                {"kind": "poll", "id": "favourite", "question": "Which part was most useful?",
                 "choices": [{"id": "intro", "label": "The introduction"},
                             {"id": "code", "label": "The code"}]}
            ]
        })
        .to_string()
    }

    pub fn post_text() -> String {
        post_text_at("first-post", 2)
    }

    pub fn hash(text: &str) -> String {
        fugue_core::ContentHash::of(text.as_bytes())
            .as_str()
            .to_owned()
    }

    pub fn listed(text: &str, slug: &str, revision: u64) -> Value {
        json!({"slug": slug, "version": hash(text), "revision": revision,
               "feed_revision": revision, "feed_at": "2027-01-02T09:30:00Z"})
    }

    pub fn index_json(
        env: &str,
        generation: u64,
        posts: &[Value],
        unpublished: &[Value],
    ) -> String {
        json!({"environment": env, "generation": generation, "posts": posts, "unpublished": unpublished})
            .to_string()
    }

    /// An index listing `first-post` (revision 2) and `second-post`.
    pub fn index() -> Index {
        let i = Index::new(
            &index_json(
                "staging",
                3,
                &[
                    listed(&post_text(), "first-post", 2),
                    listed(&post_text_at("second-post", 1), "second-post", 1),
                ],
                &[],
            ),
            "staging",
        );
        value(&i.status());
        i
    }

    pub fn b64(bytes: [u8; 32]) -> String {
        use base64::Engine;
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    }

    pub fn cursor_keys(current: [u8; 32], accepted: &[(&str, [u8; 32])]) -> String {
        let accepted: Vec<Value> = accepted
            .iter()
            .map(|(kid, b)| json!({"kid": kid, "secret": b64(*b)}))
            .collect();
        json!({"current": {"kid": "k2", "secret": b64(current)}, "accepted": accepted}).to_string()
    }

    pub fn keys() -> Keys {
        let k = Keys::new(&b64([9; 32]), &cursor_keys([7; 32], &[("k1", [5; 32])]));
        value(&k.status());
        k
    }

    pub fn verified_wire() -> Value {
        json!({"subject": hash43('V')})
    }

    pub fn chat_wire() -> Value {
        json!({"subject": hash43('C'), "session": hash43('S'), "ip": hash43('I')})
    }

    pub fn call(sender: &Value, confirmation: &str) -> String {
        json!({"sender": sender, "confirmation": confirmation}).to_string()
    }

    pub fn response_text(text: &str) -> String {
        json!({"post": "first-post", "kind": "thought", "text": text, "feature_consent": true})
            .to_string()
    }

    pub fn verified_key() -> String {
        format!("v1:verified:{}", hash43('V'))
    }

    pub fn other_key() -> String {
        format!("v1:chat:{}", hash43('S'))
    }

    pub fn open_facts() -> String {
        json!({"muted": false, "drops_in_window": 0, "model_calls_today": 0,
               "flood": {"on": false, "alert_sent": false}})
        .to_string()
    }

    pub fn muted_facts() -> String {
        json!({"muted": true, "drops_in_window": 0, "model_calls_today": 0,
               "flood": {"on": false, "alert_sent": false}})
        .to_string()
    }

    pub fn safe() -> String {
        json!({"safe": true}).to_string()
    }

    pub fn constructive() -> String {
        json!({"spam": 1, "on_topic": 90, "constructive": 90,
               "summary": "A reader writes about the post."})
        .to_string()
    }

    pub fn row(text: &str) -> String {
        json!({"disposition": "collected", "consent": "person_confirmed", "kind": "thought", "text": text})
            .to_string()
    }

    pub fn answers(featured: &[String]) -> String {
        json!({"polls": {}, "reactions": {"verified": {}, "web": {}}, "featured": featured})
            .to_string()
    }

    pub fn page_wire(expected: &Value, fetched: &[Value]) -> String {
        json!({"expected": expected, "fetched": fetched}).to_string()
    }

    pub fn note_entry(seq: u64) -> Value {
        json!({"seq": seq, "feed_time": 1_700_000_000 + seq, "item": {"kind": "note", "id": format!("n{seq}")}})
    }

    /// Texts for the index, with a published Note `n<seq>` for each seq.
    pub fn note_texts(seqs: &[u64]) -> PageTexts {
        let mut t = page_texts(&index());
        for seq in seqs {
            let body = json!({"published": "2027-01-02T08:00:00Z",
                              "blocks": [{"kind": "text", "text": format!("Note {seq}.")}]})
            .to_string();
            let hash = fugue_core::ContentHash::of(body.as_bytes());
            value(&page_texts_add_note(
                &mut t,
                &format!("n{seq}"),
                &body,
                hash.as_str(),
                true,
            ));
        }
        t
    }

    pub fn append(id: &str, at: u64) -> Value {
        json!({"id": id, "at": at})
    }

    pub fn list(items: &[Value]) -> String {
        Value::Array(items.to_vec()).to_string()
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use proptest::prelude::*;

    // -- Any input gives an envelope, never a panic.

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        #[test]
        fn given_any_string_and_number_when_passed_to_every_entry_point_then_an_envelope_comes_back(s in any::<String>(), n in any::<f64>()) {
            let c = config();
            let i = index();
            let k = keys();
            let some = Some(s.clone());
            let outs = vec![
                Config::new(&s).status(),
                Index::new(&s, &s).status(),
                Index::new(&s, "staging").status(),
                Keys::new(&s, &s).status(),
                accept_post(&i, &s, &s),
                check_post(&s),
                check_page(&s),
                check_note(&s, &c),
                index_entry(&i, &s, &s, &s, &s, &c),
                first_index_entry(&s, &s, &s, &s, &c),
                unpublish_entry(&i, &s),
                next_index_generation(&i),
                first_index_generation(),
                public_post(&i, "first-post", &post_text(), &s, &c),
                public_post(&i, &s, &s, &s, &c),
                public_note(&s, &c),
                not_found(&c),
                latest_empty(&c),
                acknowledgement(&c),
                featured_list(&s, &c),
                feature(&s, &c),
                latest_query(some.clone(), n, &s, &k, &c),
                latest_query(some.clone(), NOW, "staging", &k, &c),
                latest_page(some.clone(), n, "staging", &k, &c, &s, &page_texts(&i)),
                feed_append(&i, &s, &s, &s, some.clone(), n),
                feed_append_without_index(&s, &s, some.clone(), n),
                accept_response(&i, "first-post", &post_text(), &s, &s, &k, &c),
                response_limits(&s, &s, n, &c),
                call_sender(&s, &c),
                pending_disposition(),
                listing_since(n, &c),
                reaction_answer(&s, &s, &c),
                poll_answer(&i, "first-post", &post_text(), &s, &s, &c),
                my_responses(&s, n, &c),
                withdrawn(&c),
                limit_message(&s),
                tally_limits(&s, n, Some(n), &c),
                reaction_change(some.clone(), &s),
                vote_change(&i, "first-post", &post_text(), some.clone(), &s),
                reaction_tallies(&s),
                poll_tallies(&i, "first-post", &post_text(), &s, &s),
                moderation_gate(&s, &s, &c),
                moderate(&s, &s, &s, some.clone(), some.clone(), &c),
                moderate(&open_facts(), &verified_key(), &verified_key(), some.clone(), some.clone(), &c),
                flood_step(&s, n, &c),
                retention(&s, n, &c),
                duplicate_key_expired(n, n, &c),
                drop_count_expired(n, n, &c),
                text_markdown(&i, &s, &s),
                note_markdown(&s, &c),
                check_draft(&s, &s, n, &s, &c),
                check_draft(&post_text(), "staging", NOW, &s, &c),
                post_diff(&i, &s, &s, &s, n, &s, &c),
                post_diff(&i, &s, &post_text(), "staging", NOW, "", &c),
                post_diff_without_index(&s, &s, n, &s, &c),
                is_owner(&s, &c),
                OwnerRun::new(&s, n, &s, &c).status(),
                next_index_status(&publish_index(&i, &s, &s, &s, &s, n, &OwnerRun::new("staging", NOW, "", &c))),
                next_index_status(&publish_first_index(&s, &s, &s, &s, n, &OwnerRun::new(&s, n, &s, &c))),
                next_index_status(&unpublish_index(&i, &s, n, &OwnerRun::new("staging", NOW, "", &c))),
                index_signing_input(&publish_first_index(&s, &s, &s, &s, n, &OwnerRun::new("staging", NOW, "", &c)), &s),
                next_index_question(&publish_index(&i, &s, &s, &s, &s, n, &OwnerRun::new("staging", NOW, "", &c)), &s, &s),
                draft_page_host(&s),
                unpublish_question(&s, &s, &s),
                withdraw_question(&s, &s, &s),
                asks_first(&s),
                assemble_signed_index(&s, s.as_bytes()),
                restore_draft(&i, &s, &s, &s, &OwnerRun::new("staging", NOW, "", &c)),
                restore_draft_without_index(&s, &s, &s, &OwnerRun::new(&s, n, &s, &c)),
                oversized(&s, &s),
            ];
            for out in outs {
                let v: Value = serde_json::from_str(&out).unwrap();
                prop_assert!(v["ok"].is_boolean());
            }
        }
    }

    // -- Byte caps: every argument has one, and over it the answer is Rust's.

    /// Every core-capped argument, with a call that copies an over-cap value
    /// into it, and the core checker's own answer for the same bytes.
    #[test]
    fn given_text_over_the_cores_cap_then_the_entry_point_and_oversized_give_the_cores_own_too_large()
     {
        let c = config();
        let i = index();
        let k = keys();
        let over = |cap: usize| " ".repeat(cap + 1);
        let core_post = serde_json::to_value(
            fugue_core::check_post(over(MAX_POST_BYTES).as_bytes()).unwrap_err(),
        )
        .unwrap();
        let core_page = serde_json::to_value(
            fugue_core::check_page(over(MAX_PAGE_BYTES).as_bytes()).unwrap_err(),
        )
        .unwrap();
        let core_note = serde_json::to_value(
            fugue_core::check_note(
                over(MAX_NOTE_BYTES).as_bytes(),
                &fugue_core::check_config(config_json().to_string().as_bytes()).unwrap(),
            )
            .unwrap_err(),
        )
        .unwrap();
        let core_config = serde_json::to_value(
            fugue_core::check_config(over(MAX_CONFIG_BYTES).as_bytes()).unwrap_err(),
        )
        .unwrap();
        let core_index = serde_json::to_value(
            fugue_core::accept_post_index(
                over(MAX_INDEX_BYTES).as_bytes(),
                fugue_core::Environment::Staging,
            )
            .unwrap_err(),
        )
        .unwrap();
        let core_row = serde_json::to_value(
            fugue_core::feature(
                over(MAX_FEATURED_ROW_BYTES).as_bytes(),
                &fugue_core::check_config(config_json().to_string().as_bytes()).unwrap(),
            )
            .unwrap_err(),
        )
        .unwrap();
        let core_tally = serde_json::to_value(
            fugue_core::check_reaction(over(MAX_TALLY_BYTES).as_bytes()).unwrap_err(),
        )
        .unwrap();
        let cases: Vec<(&str, &str, String, &Value)> = vec![
            (
                "Config",
                "text",
                Config::new(&over(MAX_CONFIG_BYTES)).status(),
                &core_config,
            ),
            (
                "Index",
                "text",
                Index::new(&over(MAX_INDEX_BYTES), "staging").status(),
                &core_index,
            ),
            (
                "accept_post",
                "text",
                accept_post(&i, "first-post", &over(MAX_POST_BYTES)),
                &core_post,
            ),
            (
                "check_post",
                "text",
                check_post(&over(MAX_POST_BYTES)),
                &core_post,
            ),
            (
                "check_page",
                "text",
                check_page(&over(MAX_PAGE_BYTES)),
                &core_page,
            ),
            (
                "check_note",
                "text",
                check_note(&over(MAX_NOTE_BYTES), &c),
                &core_note,
            ),
            (
                "index_entry",
                "post_text",
                index_entry(
                    &i,
                    "first-post",
                    &hash("x"),
                    &over(MAX_POST_BYTES),
                    "push",
                    &c,
                ),
                &core_post,
            ),
            (
                "first_index_entry",
                "post_text",
                first_index_entry("first-post", &hash("x"), &over(MAX_POST_BYTES), "push", &c),
                &core_post,
            ),
            (
                "public_post",
                "post_text",
                public_post(&i, "first-post", &over(MAX_POST_BYTES), &answers(&[]), &c),
                &core_post,
            ),
            (
                "public_note",
                "text",
                public_note(&over(MAX_NOTE_BYTES), &c),
                &core_note,
            ),
            (
                "feature",
                "row",
                feature(&over(MAX_FEATURED_ROW_BYTES), &c),
                &core_row,
            ),
            (
                "accept_response",
                "post_text",
                accept_response(
                    &i,
                    "first-post",
                    &over(MAX_POST_BYTES),
                    &response_text("Hi."),
                    &call(&verified_wire(), "person_confirmed"),
                    &k,
                    &c,
                ),
                &core_post,
            ),
            (
                "reaction_change",
                "text",
                reaction_change(None, &over(MAX_TALLY_BYTES)),
                &core_tally,
            ),
            (
                "reaction_change",
                "previous",
                reaction_change(Some(over(MAX_TALLY_BYTES)), r#"{"reaction":"useful"}"#),
                &core_tally,
            ),
            (
                "vote_change",
                "post_text",
                vote_change(&i, "first-post", &over(MAX_POST_BYTES), None, "{}"),
                &core_post,
            ),
            (
                "vote_change",
                "text",
                vote_change(&i, "first-post", &post_text(), None, &over(MAX_TALLY_BYTES)),
                &core_tally,
            ),
            (
                "vote_change",
                "previous",
                vote_change(
                    &i,
                    "first-post",
                    &post_text(),
                    Some(over(MAX_TALLY_BYTES)),
                    "{}",
                ),
                &core_tally,
            ),
            (
                "poll_tallies",
                "post_text",
                poll_tallies(&i, "first-post", &over(MAX_POST_BYTES), "favourite", "{}"),
                &core_post,
            ),
            (
                "text_markdown",
                "post_text",
                text_markdown(&i, "first-post", &over(MAX_POST_BYTES)),
                &core_post,
            ),
            (
                "note_markdown",
                "text",
                note_markdown(&over(MAX_NOTE_BYTES), &c),
                &core_note,
            ),
        ];
        for (entry, argument, out, core) in cases {
            let e = error(&out);
            assert_eq!(
                e,
                json!({"type": "Refused", "detail": {"problems": core}}),
                "{entry}.{argument}"
            );
            assert_eq!(e, error(&oversized(entry, argument)), "{entry}.{argument}");
        }
        // A reader's Response gets the core's reader hint, as check_response does.
        let r = accept_response(
            &i,
            "first-post",
            &post_text(),
            &over(MAX_RESPONSE_BYTES),
            &call(&verified_wire(), "person_confirmed"),
            &k,
            &c,
        );
        let e = error(&r);
        assert_eq!(e["detail"]["problems"][0]["rule"], json!("too_large"));
        assert!(e["detail"]["problems"][0]["hint"].is_string());
        assert!(e["detail"]["problems"][0].get("sample").is_none());
        assert_eq!(e, error(&oversized("accept_response", "text")));
    }

    #[test]
    fn given_a_wire_input_over_its_cap_then_too_large_with_its_path_only() {
        let limits = parse(&limits());
        let bytes = limits["bytes"].as_object().unwrap();
        let mut seen = 0;
        for (entry, args) in bytes {
            for (argument, _) in args.as_object().unwrap() {
                let e = error(&oversized(entry, argument));
                if e["type"] == json!("TooLarge") {
                    seen += 1;
                    assert_eq!(
                        e,
                        json!({"type": "TooLarge", "detail": {"path": argument}}),
                        "{entry}.{argument}"
                    );
                } else {
                    assert_eq!(e["type"], json!("Refused"), "{entry}.{argument}");
                }
            }
        }
        assert!(seen > 30, "{seen}");
        // And the entry points themselves refuse an over-cap wire the same way.
        let c = config();
        let i = index();
        let big = |n: usize| "x".repeat(n + 1);
        let cap = |e: &str, a: &str| bytes[e][a].as_u64().unwrap() as usize;
        assert_eq!(
            error(&response_limits(
                &big(cap("response_limits", "sender_wire")),
                "{}",
                0.0,
                &c
            )),
            json!({"type": "TooLarge", "detail": {"path": "sender_wire"}})
        );
        assert_eq!(
            error(&feed_append(
                &i,
                &big(cap("feed_append", "logged")),
                "[]",
                "[]",
                None,
                NOW
            )),
            json!({"type": "TooLarge", "detail": {"path": "logged"}})
        );
        assert_eq!(
            error(&moderation_gate(
                &big(cap("moderation_gate", "facts")),
                &verified_key(),
                &c
            )),
            json!({"type": "TooLarge", "detail": {"path": "facts"}})
        );
        assert_eq!(
            error(&reaction_answer(
                "first-post",
                &big(cap("reaction_answer", "counts")),
                &c
            )),
            json!({"type": "TooLarge", "detail": {"path": "counts"}})
        );
        assert_eq!(
            error(&poll_answer(
                &i,
                "first-post",
                &post_text(),
                "favourite",
                &big(cap("poll_answer", "counts")),
                &c
            )),
            json!({"type": "TooLarge", "detail": {"path": "counts"}})
        );
        assert_eq!(
            error(&my_responses(&big(cap("my_responses", "rows")), NOW, &c)),
            json!({"type": "TooLarge", "detail": {"path": "rows"}})
        );
    }

    /// The largest valid value of each wire type, built from the core's
    /// limits, fits its cap.
    #[test]
    fn given_the_largest_valid_value_of_each_wire_type_then_it_fits_its_cap() {
        let int = 9_007_199_254_740_991_u64;
        let slug = "a".repeat(MAX_SLUG_CHARS);
        let id = "a".repeat(MAX_ID_CHARS);
        let item = "a".repeat(64);
        let tally_side: serde_json::Map<String, Value> = (0..MAX_COUNT_KEYS)
            .map(|n| (format!("{}{n:02}", &id[..MAX_ID_CHARS - 2]), json!(int)))
            .collect();
        let tallies = json!({"verified": tally_side, "web": tally_side});
        let row = "\u{1}".repeat(MAX_FEATURED_ROW_BYTES);
        let polls: serde_json::Map<String, Value> = (0..MAX_INTERACTIVE_BLOCKS)
            .map(|n| {
                (
                    format!("{}{n:02}", &id[..MAX_ID_CHARS - 2]),
                    tallies.clone(),
                )
            })
            .collect();
        let pair = json!({"slug": slug, "feed_revision": int});
        let cursor_key = json!({"kid": "k".repeat(MAX_KEY_ID_BYTES), "secret": b64([255; 32])});
        let post_entry = json!({"seq": int, "feed_time": int, "item": {"kind": "post", "slug": slug, "feed_revision": int, "generation": int}});
        let featured_entry =
            json!({"seq": int, "feed_time": int, "item": {"kind": "featured", "id": item}});
        let fetched_entry = if post_entry.to_string().len() > featured_entry.to_string().len() {
            post_entry
        } else {
            featured_entry
        };
        let cases: Vec<(usize, String)> = vec![
            (WIRE_SENDER_BYTES, chat_wire_full()),
            (wire_call_bytes(), json!({"sender": parse(&chat_wire_full()), "confirmation": "person_confirmed"}).to_string()),
            (WIRE_COUNTS_BYTES, json!({"post_hour": int, "post_day": int, "all_hour": int, "all_day": int, "ip_hour": int, "ip_day": int}).to_string()),
            (WIRE_TALLY_MAP_BYTES, tallies.to_string()),
            (WIRE_FEATURED_LIST_BYTES, json!(vec![row.clone(); WIRE_FEATURED_ROWS]).to_string()),
            (WIRE_ANSWERS_BYTES, json!({"polls": polls, "reactions": tallies, "featured": vec![row; WIRE_FEATURED_ROWS]}).to_string()),
            (WIRE_FACTS_BYTES, json!({"muted": false, "drops_in_window": int, "model_calls_today": int, "flood": {"on": false, "alert_sent": false}}).to_string()),
            (WIRE_FLOOD_STATE_BYTES, json!({"on": false, "alert_sent": false}).to_string()),
            (WIRE_RETENTION_BYTES, json!({"disposition": "collected", "featured": false, "arrived": int, "handled": int}).to_string()),
            (WIRE_TAIL_BYTES, json!({"seq": int, "feed_time": int}).to_string()),
            (WIRE_LOGGED_BYTES, json!(vec![pair; MAX_INDEX_POSTS]).to_string()),
            (WIRE_APPEND_BYTES, json!(vec![append(&item, int); WIRE_APPEND_ITEMS]).to_string()),
            (WIRE_PAGE_BYTES, json!({"expected": {"range": {"above": int, "below": int}, "limit": int, "restarted": false}, "fetched": vec![fetched_entry; WIRE_FETCHED_ITEMS]}).to_string()),
            (WIRE_CURSOR_KEYS_BYTES, json!({"current": cursor_key, "accepted": vec![cursor_key.clone(); MAX_ACCEPTED_CURSOR_KEYS]}).to_string()),
            (WIRE_SECRET_BYTES, b64([255; 32])),
            (WIRE_SENDER_KEY_BYTES, verified_key()),
            (WIRE_SLUG_BYTES, slug.clone()),
            (WIRE_POLL_BYTES, id.clone()),
            (WIRE_MY_RESPONSES_BYTES, json!(vec![json!({"reference": "f".repeat(36), "post": slug, "arrived": int, "handled": false}); fugue_core::MAX_LISTED_RESPONSES]).to_string()),
            (wire_environment_bytes(), "production".to_owned()),
            (wire_version_bytes(), hash("x")),
            (wire_push_bytes(), "use_default".to_owned()),
            (wire_confirmation_bytes(), "person_confirmed".to_owned()),
        ];
        for (cap, largest) in cases {
            assert!(
                largest.len() <= cap,
                "{} > {cap}: {}",
                largest.len(),
                &largest[..largest.len().min(80)]
            );
        }
    }

    fn chat_wire_full() -> String {
        json!({"subject": hash43('C'), "session": hash43('S'), "ip": hash43('I')}).to_string()
    }

    #[test]
    fn given_one_byte_over_a_wire_cap_at_an_entry_point_then_it_is_refused_before_it_is_read() {
        let c = config();
        let at = |n: usize| {
            let mut s = open_facts();
            s.push_str(&" ".repeat(n - s.len()));
            s
        };
        // Whitespace pads the facts to exactly the cap: read; one more: refused.
        value(&moderation_gate(&at(WIRE_FACTS_BYTES), &verified_key(), &c));
        assert_eq!(
            error(&moderation_gate(
                &at(WIRE_FACTS_BYTES + 1),
                &verified_key(),
                &c
            )),
            json!({"type": "TooLarge", "detail": {"path": "facts"}})
        );
    }

    /// The committed export list equals the `#[wasm_bindgen]` items in the
    /// source, and every string argument of every export has a cap.
    #[test]
    fn every_string_argument_of_every_export_has_a_cap_in_limits() {
        let found = exported_from_source();
        let committed =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/exports.txt")).unwrap();
        let committed: Vec<String> = committed
            .lines()
            .filter(|l| !l.trim().is_empty() && !l.starts_with('#'))
            .map(str::to_owned)
            .collect();
        let found_lines: Vec<String> = found
            .iter()
            .map(|(entry, args)| format!("{entry}: {}", args.join(" ")).trim_end().to_owned())
            .collect();
        assert_eq!(
            found_lines, committed,
            "exports.txt must list every export and its string arguments"
        );
        let limits = parse(&limits());
        for (entry, args) in &found {
            for a in args {
                assert!(
                    limits["bytes"][entry][a].is_u64(),
                    "{entry}.{a} has no cap in limits()"
                );
            }
        }
    }

    /// `(entry, string arguments)` for every `#[wasm_bindgen]` function, by
    /// reading the crate's source; a constructor is named by its type.
    fn exported_from_source() -> Vec<(String, Vec<String>)> {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        files.sort();
        let mut out = Vec::new();
        for f in files {
            let text = std::fs::read_to_string(&f).unwrap();
            let mut impl_of: Option<String> = None;
            let mut pending = false;
            let mut constructor = false;
            let lines: Vec<&str> = text.lines().collect();
            let mut n = 0;
            while n < lines.len() {
                let line = lines[n].trim();
                if let Some(rest) = line.strip_prefix("impl ") {
                    impl_of = Some(rest.trim_end_matches(" {").to_owned());
                }
                if line.starts_with("#[wasm_bindgen") {
                    pending = true;
                    constructor = line.contains("constructor");
                } else if pending && line.starts_with("pub fn ") {
                    let mut sig = String::new();
                    let mut m = n;
                    loop {
                        sig.push_str(lines[m].trim());
                        sig.push(' ');
                        if lines[m].contains('{') {
                            break;
                        }
                        m += 1;
                    }
                    let name = sig["pub fn ".len()..sig.find('(').unwrap()].to_owned();
                    let params = &sig[sig.find('(').unwrap() + 1..sig.rfind(')').unwrap()];
                    let strings: Vec<String> = params
                        .split(',')
                        .map(str::trim)
                        .filter(|p| {
                            p.ends_with("&str")
                                || p.ends_with("String")
                                || p.ends_with("Option<String>")
                        })
                        .map(|p| p.split(':').next().unwrap().trim().to_owned())
                        .collect();
                    let entry = if constructor {
                        impl_of.clone().unwrap()
                    } else {
                        name
                    };
                    // Methods on a handle (`status`) take no strings and are
                    // not entry points of their own.
                    if constructor || !params.contains("self") {
                        out.push((entry, strings));
                    }
                    pending = false;
                    n = m;
                } else if pending
                    && !line.starts_with("#[")
                    && !line.starts_with("///")
                    && !line.is_empty()
                {
                    pending = false;
                }
                n += 1;
            }
        }
        out.sort();
        out
    }

    // -- Keys: two separate secrets; a set reusing bytes is refused.

    #[test]
    fn given_the_duplicate_key_key_equal_to_a_cursor_key_then_same_key_bytes() {
        let k = Keys::new(&b64([7; 32]), &cursor_keys([7; 32], &[]));
        assert_eq!(error(&k.status()), json!({"type": "SameKeyBytes"}));
        let k = Keys::new(&b64([5; 32]), &cursor_keys([7; 32], &[("k1", [5; 32])]));
        assert_eq!(error(&k.status()), json!({"type": "SameKeyBytes"}));
    }

    #[test]
    fn given_two_cursor_keys_with_equal_bytes_under_different_kids_then_same_key_bytes() {
        let k = Keys::new(&b64([9; 32]), &cursor_keys([7; 32], &[("k1", [7; 32])]));
        assert_eq!(error(&k.status()), json!({"type": "SameKeyBytes"}));
    }

    #[test]
    fn given_accepted_keys_then_their_status_holds_neither_key() {
        let k = keys();
        assert_eq!(value(&k.status()), Value::Null);
        assert!(!k.status().contains(&b64([9; 32])));
    }

    #[test]
    fn given_a_secret_that_is_not_32_bytes_of_strict_base64url_then_wire_shape() {
        let short = b64([9; 32])[..42].to_owned();
        assert_eq!(
            shape_path(&Keys::new(&short, &cursor_keys([7; 32], &[])).status()),
            "duplicate_key_secret"
        );
        let not_base64 = format!("{}!", &b64([9; 32])[..42]);
        assert_eq!(
            shape_path(&Keys::new(&not_base64, &cursor_keys([7; 32], &[])).status()),
            "duplicate_key_secret"
        );
    }

    // -- Moderation: one gate per moderate; Skip stays Skip.

    #[test]
    fn given_a_gate_that_skips_when_moderate_gets_real_model_outputs_then_the_gates_own_disposition()
     {
        let c = config();
        assert_eq!(
            value(&moderation_gate(&muted_facts(), &verified_key(), &c)),
            json!({"run_models": false})
        );
        let d = value(&moderate(
            &muted_facts(),
            &verified_key(),
            &verified_key(),
            Some(safe()),
            Some(constructive()),
            &c,
        ));
        assert_eq!(d["disposition"], json!("dropped"));
        assert_eq!(d["reason"], json!("muted"));
        assert_ne!(d["disposition"], json!("collected"));
    }

    #[test]
    fn given_an_open_gate_then_it_answers_only_whether_to_run_the_models() {
        let c = config();
        assert_eq!(
            value(&moderation_gate(&open_facts(), &verified_key(), &c)),
            json!({"run_models": true})
        );
    }

    #[test]
    fn given_an_oversized_model_output_then_moderate_treats_it_as_missing_which_is_held() {
        let c = config();
        let big_safety = format!("{}{}", safe(), " ".repeat(MAX_SAFETY_BYTES));
        let big_sorter = format!("{}{}", constructive(), " ".repeat(MAX_SORTER_BYTES));
        let over = value(&moderate(
            &open_facts(),
            &verified_key(),
            &verified_key(),
            Some(big_safety),
            Some(big_sorter),
            &c,
        ));
        let none = value(&moderate(
            &open_facts(),
            &verified_key(),
            &verified_key(),
            None,
            None,
            &c,
        ));
        assert_eq!(over, none);
        assert_eq!(over["disposition"], json!("held"));
        assert_eq!(over["reason"], json!("schema_miss"));
    }

    #[test]
    fn given_a_gate_made_for_another_sender_key_then_gate_mismatch_and_no_decision() {
        let c = config();
        let out = moderate(
            &open_facts(),
            &other_key(),
            &verified_key(),
            Some(safe()),
            Some(constructive()),
            &c,
        );
        assert_eq!(error(&out), json!({"type": "GateMismatch"}));
    }

    #[test]
    fn given_sender_keys_that_are_not_well_formed_then_wire_shape_even_when_they_are_equal() {
        let c = config();
        for bad in ["", "garbage", "v1:verified:", "v1:other:AAAA"] {
            assert_eq!(
                shape_path(&moderate(&open_facts(), bad, bad, None, None, &c)),
                "gate_sender_key",
                "{bad:?}"
            );
            assert_eq!(
                shape_path(&moderation_gate(&open_facts(), bad, &c)),
                "sender_key",
                "{bad:?}"
            );
        }
        assert_eq!(
            shape_path(&moderate(
                &open_facts(),
                &verified_key(),
                "garbage",
                None,
                None,
                &c
            )),
            "sender_key"
        );
    }

    // -- Wire inputs are strict and refusals hold a path only.

    #[test]
    fn given_a_wire_input_with_the_wrong_shape_then_wire_shape_with_its_path_and_no_echo() {
        let c = config();
        let secret = "SECRETVALUE";
        let facts = |extra: &str| {
            format!(
                r#"{{"muted":false,"drops_in_window":0,"model_calls_today":0,"flood":{{"on":false,"alert_sent":false}}{extra}}}"#
            )
        };
        let bad = [
            facts(&format!(r#","{secret}":1"#)),
            format!(
                r#"{{"muted":false,"muted":true,"drops_in_window":0,"model_calls_today":0,"flood":{{"on":false,"alert_sent":false}},"x":"{secret}"}}"#
            ),
            facts("").replace(r#""drops_in_window":0"#, r#""drops_in_window":1.5"#),
            facts("").replace(r#""drops_in_window":0"#, r#""drops_in_window":1e3"#),
            facts("").replace(r#""drops_in_window":0"#, r#""drops_in_window":-1"#),
            facts("").replace(
                r#""drops_in_window":0"#,
                r#""drops_in_window":18446744073709551616"#,
            ),
            format!(r#"["{secret}"]"#),
        ];
        for b in bad {
            let out = moderation_gate(&b, &verified_key(), &c);
            assert_eq!(
                error(&out),
                json!({"type": "WireShape", "detail": {"path": "facts"}}),
                "{b}"
            );
            assert!(!out.contains(secret));
        }
    }

    #[test]
    fn given_a_tally_map_with_a_key_twice_then_wire_shape() {
        let out = reaction_tallies(r#"{"verified": {"useful": 1, "useful": 2}, "web": {}}"#);
        assert_eq!(shape_path(&out), "counts");
    }

    #[test]
    fn given_a_number_that_is_not_a_whole_safe_count_then_wire_shape_at_its_name() {
        let c = config();
        for n in [-1.0, 0.5, f64::NAN, f64::INFINITY, 9_007_199_254_740_992.0] {
            assert_eq!(
                shape_path(&flood_step(r#"{"on":false,"alert_sent":false}"#, n, &c)),
                "arrivals_in_hour",
                "{n}"
            );
            assert_eq!(
                shape_path(&duplicate_key_expired(n, NOW, &c)),
                "stored_at",
                "{n}"
            );
        }
    }

    // -- call_sender (FUG-0005): the key and kind every fugue:respond Tool uses.

    #[test]
    fn given_a_verified_subject_then_call_sender_gives_its_key_and_the_verified_kind() {
        let out = value(&call_sender(&verified_wire().to_string(), &config()));
        assert_eq!(
            out,
            json!({"sender_key": verified_key(), "kind": "verified"})
        );
    }

    #[test]
    fn given_the_chat_subject_with_session_and_ip_then_call_sender_gives_the_sessions_key_and_the_chat_kind()
     {
        let out = value(&call_sender(&chat_wire().to_string(), &config()));
        assert_eq!(out, json!({"sender_key": other_key(), "kind": "chat"}));
    }

    #[test]
    fn given_the_chat_subject_without_a_session_then_call_sender_refuses_with_sender_mismatch_only()
    {
        let bare = json!({"subject": hash43('C')}).to_string();
        let out = call_sender(&bare, &config());
        assert_eq!(rules(&out), vec!["sender_mismatch".to_owned()]);
        assert!(!out.contains(&hash43('C')));
    }

    #[test]
    fn given_a_subject_of_the_wrong_shape_then_call_sender_names_its_path_and_no_echo() {
        let out = call_sender(r#"{"subject": "NOT-A-SUBJECT"}"#, &config());
        assert_eq!(shape_path(&out), "sender_wire.subject");
        assert!(!out.contains("NOT-A-SUBJECT"));
    }

    #[test]
    fn each_limit_answer_word_gives_the_cores_fixed_wording_and_allowed_none() {
        assert_eq!(value(&limit_message("allowed")), json!(null));
        assert_eq!(
            value(&limit_message("slow_down")),
            json!(fugue_core::SLOW_DOWN_MESSAGE)
        );
        assert_eq!(
            value(&limit_message("full")),
            json!(fugue_core::INBOX_FULL_MESSAGE)
        );
        assert_eq!(shape_path(&limit_message("SlowDown")), "answer_word");
    }

    #[test]
    fn the_pending_disposition_is_the_cores_constant_and_no_disposition() {
        let out = value(&pending_disposition());
        assert_eq!(out, json!(fugue_core::PENDING_DISPOSITION));
        for d in ["dropped", "held", "collected"] {
            assert_ne!(out, json!(d));
        }
    }

    #[test]
    fn given_no_rows_then_my_responses_is_exactly_an_empty_list_in_the_public_frame() {
        let c = config();
        let out = value(&my_responses("[]", NOW, &c));
        assert_eq!(out["body"], json!({"responses": []}));
        assert!(!out["licence"].is_null());
    }

    #[test]
    fn given_rows_then_my_responses_lists_them_newest_first_received_or_seen_and_the_shell_selects_from_listing_since()
     {
        let c = config();
        let now = NOW;
        let since = value(&listing_since(now, &c)).as_u64().unwrap();
        let day = 86_400_u64;
        assert!(since <= now as u64 && now as u64 - since <= 31 * day);
        let rows = json!([
            {"reference": "a", "post": "first-post", "arrived": since, "handled": false},
            {"reference": "b", "post": "first-post", "arrived": now as u64 - 10, "handled": true},
            {"reference": "old", "post": "first-post", "arrived": since - day, "handled": false},
        ])
        .to_string();
        let out = value(&my_responses(&rows, now, &c));
        let refs: Vec<&str> = out["body"]["responses"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["reference"].as_str().unwrap())
            .collect();
        assert_eq!(refs, vec!["b", "a"]);
        assert_eq!(out["body"]["responses"][0]["state"], json!("seen"));
        assert_eq!(out["body"]["responses"][1]["state"], json!("received"));
    }

    #[test]
    fn given_a_row_with_a_disposition_then_my_responses_refuses_it_by_path_only() {
        let c = config();
        let rows = json!([{"reference": "a", "post": "first-post", "arrived": 1, "handled": false, "disposition": "dropped"}]).to_string();
        let out = my_responses(&rows, NOW, &c);
        assert!(shape_path(&out).starts_with("rows"));
        assert!(!out.contains("dropped"));
    }

    #[test]
    fn withdrawn_is_the_cores_fixed_wording_in_the_public_frame() {
        assert_eq!(
            value(&withdrawn(&config()))["body"]["message"],
            json!(fugue_core::WITHDRAWN_MESSAGE)
        );
    }

    #[test]
    fn given_a_sender_id_of_the_wrong_shape_then_its_path_and_no_echo() {
        let c = config();
        let out = response_limits(
            r#"{"subject": "NOT-A-SUBJECT"}"#,
            r#"{"post_hour": 0, "post_day": 0, "all_hour": 0, "all_day": 0}"#,
            0.0,
            &c,
        );
        assert_eq!(shape_path(&out), "sender_wire.subject");
        assert!(!out.contains("NOT-A-SUBJECT"));
    }

    // -- latest: phase two must compute phase one's query.

    fn phase_one(cursor: Option<String>, now: f64, k: &Keys) -> Value {
        value(&latest_query(cursor, now, "staging", k, &config()))
    }

    fn first_cursor(k: &Keys, now: f64) -> String {
        let q = phase_one(None, now, k);
        let fetched: Vec<Value> = (1..=4).rev().map(note_entry).collect();
        let p = value(&latest_page(
            None,
            now,
            "staging",
            k,
            &config(),
            &page_wire(&q, &fetched),
            &page_texts(&index()),
        ));
        p["body"]["cursor"].as_str().unwrap().to_owned()
    }

    #[test]
    fn given_a_phase_two_at_a_now_past_the_cursors_lifetime_then_query_mismatch_and_no_page() {
        let k = keys();
        let cursor = first_cursor(&k, NOW);
        let q = phase_one(Some(cursor.clone()), NOW, &k);
        assert_eq!(q["restarted"], json!(false));
        // An hour and a second later the cursor has expired: phase two would
        // compute the restart's open range, which must not take these rows.
        let later = NOW + 3_601.0;
        let out = latest_page(
            Some(cursor),
            later,
            "staging",
            &k,
            &config(),
            &page_wire(&q, &[note_entry(5)]),
            &page_texts(&index()),
        );
        assert_eq!(error(&out), json!({"type": "QueryMismatch"}));
        assert!(!out.contains("cursor"));
    }

    #[test]
    fn given_a_phase_two_with_other_keys_or_another_expected_query_then_query_mismatch() {
        let k = keys();
        let cursor = first_cursor(&k, NOW);
        let q = phase_one(Some(cursor.clone()), NOW, &k);
        let other = Keys::new(&b64([9; 32]), &cursor_keys([3; 32], &[]));
        let out = latest_page(
            Some(cursor.clone()),
            NOW,
            "staging",
            &other,
            &config(),
            &page_wire(&q, &[]),
            &page_texts(&index()),
        );
        assert_eq!(error(&out), json!({"type": "QueryMismatch"}));
        let mut changed = q.clone();
        changed["range"]["above"] = json!(0);
        let out = latest_page(
            Some(cursor),
            NOW,
            "staging",
            &k,
            &config(),
            &page_wire(&changed, &[]),
            &page_texts(&index()),
        );
        assert_eq!(error(&out), json!({"type": "QueryMismatch"}));
    }

    #[test]
    fn given_a_phase_two_that_computes_the_same_query_then_it_pages() {
        let k = keys();
        let cursor = first_cursor(&k, NOW);
        let q = phase_one(Some(cursor.clone()), NOW, &k);
        let p = value(&latest_page(
            Some(cursor),
            NOW,
            "staging",
            &k,
            &config(),
            &page_wire(&q, &[note_entry(5)]),
            &note_texts(&[5]),
        ));
        assert_eq!(p["body"]["items"][0]["kind"], json!("note"));
        assert_eq!(p["body"]["items"][0]["id"], json!("n5"));
    }

    #[test]
    fn given_an_oversized_cursor_then_latest_query_restarts_as_the_core_does_with_one() {
        let k = keys();
        let big = "A".repeat(MAX_CURSOR_CHARS + 1);
        assert_eq!(phase_one(Some(big), NOW, &k), phase_one(None, NOW, &k));
    }

    // -- feedAppend: what is already logged is filtered in Rust.

    fn post_slugs(entries: &Value) -> Vec<String> {
        entries
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["item"]["kind"] == json!("post"))
            .map(|e| e["item"]["slug"].as_str().unwrap().to_owned())
            .collect()
    }

    #[test]
    fn given_an_index_of_two_posts_and_one_logged_then_only_the_other_is_appended() {
        let i = index();
        let logged = list(&[json!({"slug": "first-post", "feed_revision": 2})]);
        let out = value(&feed_append(&i, &logged, "[]", "[]", None, NOW));
        assert_eq!(post_slugs(&out), vec!["second-post"]);
        let both = list(&[
            json!({"slug": "first-post", "feed_revision": 2}),
            json!({"slug": "second-post", "feed_revision": 1}),
        ]);
        assert_eq!(
            value(&feed_append(&i, &both, "[]", "[]", None, NOW)),
            json!([])
        );
    }

    /// The trap in FUG-0017's plan: the shell sends the log's line of every
    /// published Post, so a line of one turned off must not refuse the append.
    #[test]
    fn given_the_log_holds_a_post_now_off_when_another_is_published_then_the_new_one_is_still_appended()
     {
        let marked = |slug: &str, on: bool| {
            let mut e = listed(&post_text_at(slug, 1), slug, 1);
            if !on {
                e["discoverable"] = json!(false);
            }
            e
        };
        let i = Index::new(
            &index_json(
                "staging",
                3,
                &[
                    marked("quiet-post", false),
                    marked("never-shown", false),
                    marked("new-post", true),
                ],
                &[],
            ),
            "staging",
        );
        let quiet = json!({"slug": "quiet-post", "feed_revision": 1});
        let out = value(&feed_append(
            &i,
            &list(std::slice::from_ref(&quiet)),
            "[]",
            "[]",
            None,
            NOW,
        ));
        assert_eq!(post_slugs(&out), vec!["new-post"]);
        // Its line may still come only once, and only at its own feed revision.
        for logged in [
            list(&[quiet.clone(), quiet]),
            list(&[json!({"slug": "quiet-post", "feed_revision": 2})]),
        ] {
            shape_path(&feed_append(&i, &logged, "[]", "[]", None, NOW));
        }
    }

    #[test]
    fn given_a_logged_pair_the_index_does_not_hold_or_twice_then_refused() {
        let i = index();
        for (logged, path) in [
            (
                list(&[json!({"slug": "unknown-post", "feed_revision": 1})]),
                "logged[0]",
            ),
            // An older feed revision of a listed slug is not in this index.
            (
                list(&[json!({"slug": "first-post", "feed_revision": 1})]),
                "logged[0]",
            ),
            (
                list(&[
                    json!({"slug": "second-post", "feed_revision": 1}),
                    json!({"slug": "second-post", "feed_revision": 1}),
                ]),
                "logged[1]",
            ),
        ] {
            assert_eq!(
                shape_path(&feed_append(&i, &logged, "[]", "[]", None, NOW)),
                path,
                "{logged}"
            );
        }
    }

    #[test]
    fn given_no_index_then_there_is_no_way_to_pass_logged_pairs_and_no_post_is_appended() {
        let out = value(&feed_append_without_index(
            &list(&[append("n1", 1_700_000_000)]),
            "[]",
            None,
            NOW,
        ));
        assert_eq!(out.as_array().unwrap().len(), 1);
        assert!(post_slugs(&out).is_empty());
    }

    #[test]
    fn given_two_batches_of_notes_with_the_first_batchs_last_entry_as_tail_then_seq_and_feed_time_never_go_back()
     {
        let first: Vec<Value> = (0..3)
            .map(|n| append(&format!("a{n}"), 1_700_000_000 + n * 10))
            .collect();
        let a = value(&feed_append_without_index(&list(&first), "[]", None, NOW));
        let last = a.as_array().unwrap().last().unwrap().clone();
        let tail = json!({"seq": last["seq"], "feed_time": last["feed_time"]}).to_string();
        // The second batch has an item older than the first batch's last.
        let second = vec![append("b0", 1_700_000_005), append("b1", 1_700_000_100)];
        let b = value(&feed_append_without_index(
            &list(&second),
            "[]",
            Some(tail),
            NOW,
        ));
        let all: Vec<&Value> = a
            .as_array()
            .unwrap()
            .iter()
            .chain(b.as_array().unwrap())
            .collect();
        for w in all.windows(2) {
            assert!(w[1]["seq"].as_u64() > w[0]["seq"].as_u64());
            assert!(w[1]["feed_time"].as_u64() >= w[0]["feed_time"].as_u64());
        }
    }

    #[test]
    fn given_posts_carried_in_the_last_batch_then_no_note_is_moved_past_a_later_post() {
        // The README's order: Notes in batches first, oldest first; the
        // index's Posts with the last batch.
        let i = index();
        let notes1: Vec<Value> = (0..2)
            .map(|n| append(&format!("a{n}"), 1_700_000_000 + n))
            .collect();
        let a = value(&feed_append_without_index(&list(&notes1), "[]", None, NOW));
        let last = a.as_array().unwrap().last().unwrap().clone();
        let tail = json!({"seq": last["seq"], "feed_time": last["feed_time"]}).to_string();
        let notes2 = vec![append("b0", 1_700_000_010)];
        let b = value(&feed_append(
            &i,
            "[]",
            &list(&notes2),
            "[]",
            Some(tail),
            NOW,
        ));
        let notes: Vec<u64> = a
            .as_array()
            .unwrap()
            .iter()
            .chain(b.as_array().unwrap())
            .filter(|e| e["item"]["kind"] == json!("note"))
            .map(|e| e["feed_time"].as_u64().unwrap())
            .collect();
        // Every Note keeps its own time: none was clamped forward to a Post's.
        assert_eq!(notes, vec![1_700_000_000, 1_700_000_001, 1_700_000_010]);
    }

    #[test]
    fn given_a_tail_later_than_now_then_the_cores_feed_tail_after_now() {
        let tail = json!({"seq": 1, "feed_time": NOW as u64 + 1}).to_string();
        assert_eq!(
            rules(&feed_append_without_index("[]", "[]", Some(tail), NOW)),
            vec!["feed_tail_after_now"]
        );
    }

    // -- Featured rows: over the ceiling, no partial answer.

    #[test]
    fn given_more_featured_rows_than_the_ceiling_then_too_large_and_no_answer() {
        let c = config();
        let i = index();
        let rows = vec![row("A useful thought."); WIRE_FEATURED_ROWS + 1];
        assert_eq!(
            error(&public_post(
                &i,
                "first-post",
                &post_text(),
                &answers(&rows),
                &c
            )),
            json!({"type": "TooLarge", "detail": {"path": "answers.featured"}})
        );
        assert_eq!(
            error(&featured_list(&serde_json::to_string(&rows).unwrap(), &c)),
            json!({"type": "TooLarge", "detail": {"path": "rows"}})
        );
        // At the ceiling, every row is shown.
        let at = vec![row("A useful thought."); WIRE_FEATURED_ROWS];
        let v = value(&featured_list(&serde_json::to_string(&at).unwrap(), &c));
        assert_eq!(
            v["body"]["featured"].as_array().unwrap().len(),
            WIRE_FEATURED_ROWS
        );
    }

    // -- Publishing private material and other environments.

    #[test]
    fn given_an_index_for_another_environment_then_refused_as_the_core_does() {
        let text = index_json("production", 1, &[], &[]);
        assert_eq!(
            rules(&Index::new(&text, "staging").status()),
            vec!["wrong_environment"]
        );
        assert_eq!(
            shape_path(&Index::new(&text, "prod").status()),
            "environment"
        );
    }

    #[test]
    fn given_a_post_version_the_index_does_not_list_then_refused() {
        let i = index();
        assert_eq!(
            rules(&accept_post(
                &i,
                "first-post",
                &post_text_at("first-post", 3)
            )),
            vec!["hash_mismatch"]
        );
        assert_eq!(
            rules(&accept_post(
                &i,
                "third-post",
                &post_text_at("third-post", 1)
            )),
            vec!["not_listed"]
        );
    }

    #[test]
    fn given_a_post_unpublished_in_a_newer_index_then_every_post_call_refuses_its_stale_text() {
        let newer = Index::new(
            &index_json(
                "staging",
                4,
                &[listed(&post_text_at("second-post", 1), "second-post", 1)],
                &[
                    json!({"slug": "first-post", "revision": 2, "feed_revision": 2, "feed_at": "2027-01-02T09:30:00Z"}),
                ],
            ),
            "staging",
        );
        let c = config();
        let k = keys();
        let p = post_text();
        assert_eq!(
            rules(&accept_post(&newer, "first-post", &p)),
            vec!["not_listed"]
        );
        assert_eq!(
            rules(&public_post(&newer, "first-post", &p, &answers(&[]), &c)),
            vec!["not_listed"]
        );
        assert_eq!(
            rules(&accept_response(
                &newer,
                "first-post",
                &p,
                &response_text("Hi."),
                &call(&verified_wire(), "person_confirmed"),
                &k,
                &c
            )),
            vec!["not_listed"]
        );
        assert_eq!(
            rules(&vote_change(
                &newer,
                "first-post",
                &p,
                None,
                r#"{"poll":"favourite","choice":"code"}"#
            )),
            vec!["not_listed"]
        );
        assert_eq!(
            rules(&text_markdown(&newer, "first-post", &p)),
            vec!["not_listed"]
        );
    }

    // -- Supply chain.

    #[test]
    fn the_wasm_crate_never_turns_on_serde_jsons_raw_value() {
        let out = std::process::Command::new(env!("CARGO"))
            .args([
                "tree",
                "--offline",
                "--locked",
                "-p",
                "fugue-wasm",
                "-e",
                "features,normal",
                "-i",
                "serde_json",
            ])
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        let tree = String::from_utf8(out.stdout).unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(tree.contains("serde_json"), "{tree}");
        assert!(!tree.contains("raw_value"), "{tree}");
    }

    #[test]
    fn the_wasm_crate_does_not_turn_on_counterpoints_edge_feature() {
        let out = std::process::Command::new(env!("CARGO"))
            .args([
                "tree",
                "--offline",
                "--locked",
                "-p",
                "fugue-wasm",
                "-e",
                "features,normal",
                "-i",
                "counterpoint",
            ])
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        let tree = String::from_utf8(out.stdout).unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(!tree.contains("\"edge\""), "{tree}");
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_the_limits_then_every_cap_is_listed_by_entry_and_argument_with_the_cores_own_numbers()
    {
        let l = parse(&limits());
        assert_eq!(l["bytes"]["check_post"]["text"], json!(MAX_POST_BYTES));
        assert_eq!(
            l["bytes"]["accept_response"]["text"],
            json!(MAX_RESPONSE_BYTES)
        );
        assert_eq!(
            l["bytes"]["latest_query"]["cursor"],
            json!(MAX_CURSOR_CHARS)
        );
        assert_eq!(
            l["items"]["public_post"]["answers.featured"],
            json!(WIRE_FEATURED_ROWS)
        );
        assert_eq!(
            l["items"]["public_post"]["answers.reactions"],
            json!(2 * MAX_COUNT_KEYS)
        );
        assert_eq!(
            l["items"]["public_post"]["answers.polls"],
            json!(MAX_INTERACTIVE_BLOCKS * 2 * MAX_COUNT_KEYS)
        );
        assert_eq!(l["items"]["feed_append"]["logged"], json!(MAX_INDEX_POSTS));
        assert_eq!(
            l["missing_over_cap"]["moderate"],
            json!(["safety", "sorter"])
        );
        assert_eq!(l["missing_over_cap"]["latest_query"], json!(["cursor"]));
    }

    #[test]
    fn given_a_config_post_and_index_then_the_post_comes_back_as_the_core_checked_it() {
        let i = index();
        let p = value(&accept_post(&i, "first-post", &post_text()));
        assert_eq!(
            p,
            serde_json::to_value(fugue_core::check_post(post_text().as_bytes()).unwrap()).unwrap()
        );
        assert_eq!(value(&check_post(&post_text())), p);
        assert_eq!(value(&i.status())["generation"], json!(3));
    }

    #[test]
    fn given_request_text_with_duplicate_keys_or_floats_then_the_core_refuses_it_unchanged() {
        let c = config();
        let i = index();
        let k = keys();
        let dup = r#"{"post": "first-post", "kind": "thought", "kind": "question", "text": "Hi.", "feature_consent": true}"#;
        assert!(
            rules(&accept_response(
                &i,
                "first-post",
                &post_text(),
                dup,
                &call(&verified_wire(), "person_confirmed"),
                &k,
                &c
            ))
            .contains(&"duplicate_key".to_owned())
        );
        let float = post_text().replace("\"revision\":2", "\"revision\":2.0");
        assert!(!rules(&check_post(&float)).is_empty());
        let proto = r#"{"__proto__": {}, "reaction": "useful"}"#;
        assert!(!rules(&reaction_change(None, proto)).is_empty());
    }

    #[test]
    fn given_a_response_then_it_comes_back_with_its_duplicate_sender_and_ip_keys() {
        let c = config();
        let i = index();
        let k = keys();
        let v = value(&accept_response(
            &i,
            "first-post",
            &post_text(),
            &response_text("A thought."),
            &call(&verified_wire(), "person_confirmed"),
            &k,
            &c,
        ));
        assert_eq!(v["sender_key"], json!(verified_key()));
        assert!(v.get("ip_key").is_none());
        assert_eq!(v["duplicate_key"].as_str().unwrap().len(), 64);
        let chat = value(&accept_response(
            &i,
            "first-post",
            &post_text(),
            &response_text("A thought."),
            &call(&chat_wire(), "chat_send_card"),
            &k,
            &c,
        ));
        assert_eq!(chat["ip_key"], json!(format!("v1:ip:{}", hash43('I'))));
        // The same words from the same sender give the same duplicate key.
        let again = value(&accept_response(
            &i,
            "first-post",
            &post_text(),
            &response_text("A  thought."),
            &call(&verified_wire(), "person_confirmed"),
            &k,
            &c,
        ));
        assert_eq!(again["duplicate_key"], v["duplicate_key"]);
        // A chat sender whose call mixes subject and session wrongly.
        let mixed = json!({"subject": hash43('V'), "session": hash43('S'), "ip": hash43('I')});
        assert_eq!(
            rules(&accept_response(
                &i,
                "first-post",
                &post_text(),
                &response_text("Hi."),
                &call(&mixed, "chat_send_card"),
                &k,
                &c
            )),
            vec!["sender_mismatch"]
        );
    }

    #[test]
    fn given_counts_at_the_edge_of_each_limit_then_the_cores_answer_passes_through() {
        let c = config();
        let counts = |post_hour: u64| {
            json!({"post_hour": post_hour, "post_day": 0, "all_hour": 0, "all_day": 0}).to_string()
        };
        let v = verified_wire().to_string();
        assert_eq!(
            value(&response_limits(&v, &counts(2), 0.0, &c)),
            json!("allowed")
        );
        assert_eq!(
            value(&response_limits(&v, &counts(3), 0.0, &c)),
            json!("slow_down")
        );
        assert_eq!(
            value(&response_limits(&v, &counts(0), 23.0, &c)),
            json!("full")
        );
        assert_eq!(value(&tally_limits(&v, 18.0, None, &c)), json!("allowed"));
        assert_eq!(value(&tally_limits(&v, 19.0, None, &c)), json!("slow_down"));
        assert_eq!(
            rules(&tally_limits(&v, 0.0, Some(1.0), &c)),
            vec!["counts_mismatch"]
        );
    }

    #[test]
    fn given_reactions_and_votes_then_the_change_and_tallies_are_the_cores() {
        let i = index();
        assert_eq!(
            value(&reaction_change(None, r#"{"reaction":"useful"}"#)),
            json!({"change": "added", "to": "useful"})
        );
        assert_eq!(
            value(&reaction_change(
                Some(r#"{"reaction":"useful"}"#.to_owned()),
                r#"{"reaction":"disagree"}"#
            )),
            json!({"change": "moved", "from": "useful", "to": "disagree"})
        );
        let vote = r#"{"poll":"favourite","choice":"code"}"#;
        assert_eq!(
            value(&vote_change(
                &i,
                "first-post",
                &post_text(),
                Some(vote.to_owned()),
                vote
            )),
            json!({"change": "unchanged"})
        );
        assert_eq!(
            rules(&reaction_change(None, r#"{"reaction":"love"}"#)),
            vec!["unknown_reaction"]
        );
        let t = value(&reaction_tallies(
            r#"{"verified": {"useful": 2}, "web": {"disagree": 1, "useful": 0}}"#,
        ));
        assert_eq!(
            t,
            json!({"verified": {"useful": 2}, "web": {"disagree": 1}})
        );
        let p = value(&poll_tallies(
            &i,
            "first-post",
            &post_text(),
            "favourite",
            r#"{"verified": {"code": 1}, "web": {}}"#,
        ));
        assert_eq!(p, json!({"verified": {"code": 1}, "web": {}}));
        // FU-366: a choice an earlier revision had is left out, not refused.
        let stale = value(&poll_tallies(
            &i,
            "first-post",
            &post_text(),
            "favourite",
            r#"{"verified": {"code": 1, "gone": 4}, "web": {"gone": 2}}"#,
        ));
        assert_eq!(stale, json!({"verified": {"code": 1}, "web": {}}));
        assert_eq!(
            rules(&poll_tallies(
                &i,
                "first-post",
                &post_text(),
                "other",
                r#"{"verified": {}, "web": {}}"#
            )),
            vec!["unknown_poll"]
        );
    }

    #[test]
    fn given_reaction_and_poll_counts_when_answered_then_each_is_in_the_public_frame() {
        let c = config();
        let r = value(&reaction_answer(
            "first-post",
            r#"{"verified": {"useful": 2}, "web": {}}"#,
            &c,
        ));
        assert_eq!(
            r["body"],
            json!({"post": "first-post", "reactions": {"verified": {"useful": 2}, "web": {}}})
        );
        let p = value(&poll_answer(
            &index(),
            "first-post",
            &post_text(),
            "favourite",
            r#"{"verified": {"code": 1, "gone": 3}, "web": {}}"#,
            &c,
        ));
        assert_eq!(
            p["body"],
            json!({"post": "first-post", "poll": "favourite", "tallies": {"verified": {"code": 1}, "web": {}}})
        );
        for a in [&r, &p] {
            for key in ["licence", "about", "source"] {
                assert!(a.get(key).is_some(), "{key} missing: {a}");
            }
        }
        assert_eq!(
            rules(&poll_answer(
                &index(),
                "first-post",
                &post_text(),
                "other",
                r#"{"verified": {}, "web": {}}"#,
                &c
            )),
            vec!["unknown_poll"]
        );
    }

    #[test]
    fn given_votes_for_a_poll_or_choice_the_served_revision_lacks_when_public_post_is_built_then_it_is_ok_without_them()
     {
        // FU-366: leftover votes from an earlier revision never refuse the Post.
        let answers = json!({
            "polls": {
                "favourite": {"verified": {"code": 2, "gone": 1}, "web": {}},
                "removed": {"verified": {"a": 3}, "web": {"b": 1}}
            },
            "reactions": {"verified": {}, "web": {}},
            "featured": []
        })
        .to_string();
        let p = value(&public_post(
            &index(),
            "first-post",
            &post_text(),
            &answers,
            &config(),
        ));
        assert_eq!(
            p["body"]["polls"],
            json!({"favourite": {"verified": {"code": 2}, "web": {}}})
        );
    }

    #[test]
    fn given_the_public_answers_then_each_carries_the_public_frame() {
        let c = config();
        let i = index();
        let rows = vec![row("A useful thought.")];
        let p = value(&public_post(
            &i,
            "first-post",
            &post_text(),
            &answers(&rows),
            &c,
        ));
        assert_eq!(p["source"], json!("https://code.example.com/example-site"));
        assert_eq!(p["body"]["featured"][0]["text"], json!("A useful thought."));
        let ans = json!({"polls": {"favourite": {"verified": {"code": 3}, "web": {}}}, "reactions": {"verified": {"useful": 1}, "web": {}}, "featured": []}).to_string();
        let p = value(&public_post(&i, "first-post", &post_text(), &ans, &c));
        assert_eq!(
            p["body"]["polls"]["favourite"]["verified"]["code"],
            json!(3)
        );
        assert_eq!(
            value(&not_found(&c))["body"]["message"],
            json!(fugue_core::NOT_FOUND_MESSAGE)
        );
        // FUG-0011: nothing published yet is an empty page with no cursor.
        assert_eq!(value(&latest_empty(&c))["body"], json!({"items": []}));
        assert_eq!(
            value(&acknowledgement(&c))["body"]["message"],
            json!(fugue_core::ACKNOWLEDGEMENT_MESSAGE)
        );
        let note = json!({"published": "2027-01-03T08:00:00Z", "blocks": [{"kind": "text", "text": "Short *and* sweet."}]}).to_string();
        assert!(value(&public_note(&note, &c))["body"]["text"].is_object());
        assert_eq!(rules(&feature(&json!({"disposition": "dropped", "consent": "person_confirmed", "kind": "thought", "text": "x"}).to_string(), &c)), vec!["dropped"]);
    }

    #[test]
    fn given_a_post_and_a_note_then_their_markdown_twins_are_the_cores_to_subset_markdown() {
        let c = config();
        let i = index();
        let post = fugue_core::check_post(post_text().as_bytes()).unwrap();
        let fugue_core::Block::Text { text } = &post.blocks()[0] else {
            panic!()
        };
        assert_eq!(
            value(&text_markdown(&i, "first-post", &post_text())),
            json!([{"block": 0, "markdown": fugue_core::to_subset_markdown(text.nodes())}])
        );
        let note = json!({"published": "2027-01-03T08:00:00Z", "blocks": [{"kind": "text", "text": "Short *and* sweet."}]}).to_string();
        let checked = fugue_core::check_note(
            note.as_bytes(),
            &fugue_core::check_config(config_json().to_string().as_bytes()).unwrap(),
        )
        .unwrap();
        assert_eq!(
            value(&note_markdown(&note, &c)),
            json!(fugue_core::to_subset_markdown(checked.text().nodes()))
        );
    }

    #[test]
    fn given_the_publish_commands_index_rules_then_entries_and_generations_are_the_cores() {
        let c = config();
        let i = index();
        assert_eq!(value(&first_index_generation()), json!(1));
        assert_eq!(value(&next_index_generation(&i)), json!(4));
        let text = post_text_at("first-post", 3);
        let e = value(&index_entry(
            &i,
            "first-post",
            &hash(&text),
            &text,
            "dont_push",
            &c,
        ));
        assert_eq!(e["revision"], json!(3));
        assert_eq!(e["feed_revision"], json!(2));
        let e = value(&index_entry(
            &i,
            "first-post",
            &hash(&text),
            &text,
            "push",
            &c,
        ));
        assert_eq!(e["feed_revision"], json!(3));
        let f = value(&first_index_entry(
            "first-post",
            &hash(&post_text()),
            &post_text(),
            "use_default",
            &c,
        ));
        assert_eq!(f["feed_at"], json!("2027-01-01T10:00:00Z"));
        assert_eq!(
            rules(&index_entry(
                &i,
                "first-post",
                &hash(&post_text_at("first-post", 1)),
                &post_text_at("first-post", 1),
                "push",
                &c
            )),
            vec!["revision_went_back"]
        );
        let u = value(&unpublish_entry(&i, "second-post"));
        assert_eq!(u["slug"], json!("second-post"));
        assert_eq!(
            rules(&unpublish_entry(&i, "third-post")),
            vec!["not_listed"]
        );
        assert_eq!(
            shape_path(&index_entry(
                &i,
                "first-post",
                &hash(&text),
                &text,
                "sometimes",
                &c
            )),
            "push"
        );
    }

    #[test]
    fn given_moderation_flood_and_retention_then_the_cores_answers_pass_through() {
        let c = config();
        let d = value(&moderate(
            &open_facts(),
            &verified_key(),
            &verified_key(),
            Some(safe()),
            Some(constructive()),
            &c,
        ));
        assert_eq!(d["disposition"], json!("collected"));
        let s = value(&flood_step(r#"{"on":false,"alert_sent":false}"#, 32.0, &c));
        assert_eq!(
            s,
            json!({"state": {"on": true, "alert_sent": true}, "alert": true})
        );
        let r = |f: Value, today: f64| value(&retention(&f.to_string(), today, &c));
        assert_eq!(
            r(
                json!({"disposition": "dropped", "featured": false, "arrived": 100}),
                100.0
            ),
            json!("purge")
        );
        assert_eq!(
            r(
                json!({"disposition": "held", "featured": false, "arrived": 100}),
                130.0
            ),
            json!("keep")
        );
        assert_eq!(
            r(
                json!({"disposition": "held", "featured": false, "arrived": 100}),
                131.0
            ),
            json!("purge")
        );
        assert_eq!(
            value(&duplicate_key_expired(NOW, NOW + 86_400.0, &c)),
            json!(false)
        );
        assert_eq!(
            value(&duplicate_key_expired(NOW, NOW + 86_401.0, &c)),
            json!(true)
        );
        assert_eq!(value(&drop_count_expired(10.0, 18.0, &c)), json!(true));
        let schema = value(&sorter_schema());
        assert_eq!(schema["title"], json!("SorterSchema"));
    }

    #[test]
    fn given_any_refusal_then_it_is_a_typed_value_never_a_thrown_string() {
        let e = error(&check_post("not json"));
        assert_eq!(e["type"], json!("Refused"));
        assert!(e["detail"]["problems"][0]["path"].is_string());
        assert!(e["detail"]["problems"][0]["rule"].is_string());
        assert_eq!(
            error(&oversized("no_such_entry", "x"))["type"],
            json!("WireShape")
        );
    }
}

/// FUG-0004 PR 2: the Owner's draft entry points. The draft check, the diff
/// and the Owner check are the core's; these pin what the binding adds: the
/// skew read from config, the run's credential passed in, the served text
/// re-accepted from the index, and no sample in any refusal.
#[cfg(test)]
mod drafts {
    use super::support::*;

    /// Made-up, 43 characters, the shape of an Ed25519 `d`.
    fn own() -> String {
        format!("{}{}", "Own", "q".repeat(40))
    }

    fn owner() -> String {
        format!("{}A", "O".repeat(42))
    }

    fn draft(text: &str) -> Value {
        value(&check_draft(text, "staging", NOW, &own(), &config()))
    }

    // -- Security first.

    #[test]
    fn given_a_draft_holding_the_runs_credential_when_checked_then_it_is_refused_by_path_and_rule_without_a_sample()
     {
        let mut v = parse(&post_text());
        v["blocks"][0]["text"] = json!(format!("The key is {}", own()));
        let out = check_draft(&v.to_string(), "staging", NOW, &own(), &config());
        assert_eq!(rules(&out), vec!["run_credential"]);
        assert!(!out.contains(&own()), "the credential is echoed: {out}");
        let e = error(&out);
        assert_eq!(
            e["detail"]["problems"][0]["path"],
            json!("$.blocks[0].text")
        );
        assert!(e["detail"]["problems"][0].get("sample").is_none());
        // Without the credential passed (a missing secret), the other nets
        // still run: this one is a long opaque run.
        let without = check_draft(&v.to_string(), "staging", NOW, "", &config());
        assert_eq!(rules(&without), vec!["long_opaque_run"]);
    }

    #[test]
    fn given_a_date_past_now_plus_the_configured_skew_when_checked_then_it_is_refused() {
        // The config's skew is 300 seconds; the fixture's updated time is
        // 2027-01-02T09:30:00Z.
        let updated = 1_798_882_200.0;
        let at = |now: f64| check_draft(&post_text(), "staging", now, "", &config());
        value(&at(updated - 300.0));
        assert_eq!(rules(&at(updated - 301.0)), vec!["date_in_future"]);
    }

    #[test]
    fn given_an_own_credential_over_its_cap_when_checked_then_too_large_before_the_draft_is_read() {
        let out = check_draft(&post_text(), "staging", NOW, &"q".repeat(44), &config());
        assert_eq!(error(&out)["type"], json!("TooLarge"));
    }

    #[test]
    fn given_a_served_text_that_is_not_the_listed_version_when_diffed_then_the_core_refuses_it() {
        let mut changed = parse(&post_text());
        changed["title"] = json!("Changed in storage");
        let out = post_diff(
            &index(),
            &changed.to_string(),
            &post_text(),
            "staging",
            NOW,
            "",
            &config(),
        );
        assert_eq!(rules(&out), vec!["hash_mismatch"]);
    }

    #[test]
    fn given_an_index_for_another_environment_when_diffed_then_it_is_refused() {
        let out = post_diff(
            &index(),
            &post_text(),
            &post_text(),
            "production",
            NOW,
            "",
            &config(),
        );
        assert_eq!(shape_path(&out), "environment");
    }

    #[test]
    fn given_claims_subject_when_checked_then_only_the_configured_owner_is_the_owner() {
        assert_eq!(value(&is_owner(&owner(), &config())), json!(true));
        let other = format!("{}A", "C".repeat(42));
        assert_eq!(value(&is_owner(&other, &config())), json!(false));
        assert_eq!(shape_path(&is_owner("not a subject", &config())), "subject");
    }

    // -- Acceptance.

    #[test]
    fn given_an_accepted_draft_when_checked_then_its_canonical_text_hashes_to_its_version() {
        let d = draft(&post_text());
        let text = d["text"].as_str().unwrap();
        assert_eq!(d["slug"], json!("first-post"));
        assert_eq!(d["version"], json!(hash(text)));
        // Canonical: checking the stored text again gives the same draft.
        assert_eq!(draft(text), d);
    }

    #[test]
    fn given_a_draft_when_diffed_then_it_is_new_a_revision_or_the_same_as_listed() {
        let none = value(&post_diff_without_index(
            &post_text(),
            "staging",
            NOW,
            "",
            &config(),
        ));
        assert_eq!(none["status"], json!("new"));
        let unlisted = value(&post_diff(
            &index(),
            "",
            &post_text_at("third-post", 1),
            "staging",
            NOW,
            "",
            &config(),
        ));
        assert_eq!(unlisted["status"], json!("new"));
        let same = value(&post_diff(
            &index(),
            &post_text(),
            &post_text(),
            "staging",
            NOW,
            "",
            &config(),
        ));
        assert_eq!(same["status"], json!("same"));
        let mut revised = parse(&post_text());
        revised["revision"] = json!(3);
        revised["blocks"][0]["text"] = json!("Other words.");
        let rev = value(&post_diff(
            &index(),
            &post_text(),
            &revised.to_string(),
            "staging",
            NOW,
            "",
            &config(),
        ));
        assert_eq!(rev["status"], json!("revision"));
        assert_eq!(rev["blocks"][0]["change"], json!("changed"));
    }
}

/// FUG-0004 PR 3: the Owner's publishing through the binding. The rules are
/// the core's (`next_post_index`, `stored_version`, `restored_draft`); these
/// pin what the binding adds: the run's facts read once, the bytes to sign
/// kept in the handle, the envelope, and refusals by path and rule.
#[cfg(test)]
mod owner_publishing {
    use super::support::*;
    use ed25519_dalek::Signer;

    fn run() -> OwnerRun {
        let r = OwnerRun::new("staging", NOW, "", &config());
        value(&r.status());
        r
    }

    /// The canonical draft text for `text`, as `check_draft` stores it.
    fn canonical(text: &str) -> (String, String) {
        let d = value(&check_draft(text, "staging", NOW, "", &config()));
        (
            d["text"].as_str().unwrap().to_owned(),
            d["version"].as_str().unwrap().to_owned(),
        )
    }

    fn signing() -> ed25519_dalek::SigningKey {
        ed25519_dalek::SigningKey::from_bytes(&[9; 32])
    }

    /// Signs `next` the way the shell does, through the binding.
    fn sign(next: &NextIndex) -> String {
        let input: String =
            serde_json::from_value(value(&index_signing_input(next, "idx-1"))).unwrap();
        let sig = signing().sign(input.as_bytes()).to_bytes();
        serde_json::from_value(value(&assemble_signed_index(&input, &sig))).unwrap()
    }

    fn verify(text: &str, floor: Option<u64>) -> fugue_core::PostIndex {
        let kid = counterpoint::KeyId::try_from("idx-1").unwrap();
        let keys = fugue_core::IndexVerifyingKeys::from_pairs(&[(
            kid,
            signing().verifying_key().to_bytes(),
        )])
        .unwrap();
        fugue_core::verify_signed_index(
            &keys,
            text,
            fugue_core::Environment::Staging,
            floor.and_then(fugue_core::Generation::new),
        )
        .unwrap()
    }

    // -- Security first.

    #[test]
    fn given_draft_bytes_that_are_not_the_named_version_or_not_canonical_when_published_then_refused_and_nothing_to_sign()
     {
        let (text, version) = canonical(&post_text_at("third-post", 1));
        let other = hash("something else");
        let next = publish_index(
            &index(),
            "third-post",
            &other,
            &text,
            "use_default",
            3.0,
            &run(),
        );
        assert_eq!(rules(&next_index_status(&next)), vec!["hash_mismatch"]);
        assert_eq!(
            rules(&index_signing_input(&next, "idx-1")),
            vec!["hash_mismatch"]
        );
        // Bytes that aren't the core's print (a trailing space): refused
        // even under their own hash.
        let raw = format!("{} ", post_text_at("third-post", 1));
        let next = publish_index(
            &index(),
            "third-post",
            &hash(&raw),
            &raw,
            "use_default",
            3.0,
            &run(),
        );
        assert_eq!(rules(&next_index_status(&next)), vec!["not_canonical"]);
        // Under another slug than the one named.
        let next = publish_index(
            &index(),
            "fourth-post",
            &version,
            &text,
            "use_default",
            3.0,
            &run(),
        );
        assert_eq!(rules(&next_index_status(&next)), vec!["slug_mismatch"]);
    }

    #[test]
    fn given_a_replaces_that_is_not_the_current_generation_when_published_or_unpublished_then_replaces_stale()
     {
        let (text, version) = canonical(&post_text_at("third-post", 1));
        for stale in [0.0, 2.0, 4.0] {
            let next = publish_index(
                &index(),
                "third-post",
                &version,
                &text,
                "push",
                stale,
                &run(),
            );
            assert_eq!(
                rules(&next_index_status(&next)),
                vec!["replaces_stale"],
                "{stale}"
            );
            let next = unpublish_index(&index(), "first-post", stale, &run());
            assert_eq!(
                rules(&next_index_status(&next)),
                vec!["replaces_stale"],
                "{stale}"
            );
        }
        let first = publish_first_index("third-post", &version, &text, "push", 1.0, &run());
        assert_eq!(rules(&next_index_status(&first)), vec!["replaces_stale"]);
        assert_eq!(
            shape_path(&next_index_status(&publish_first_index(
                "third-post",
                &version,
                &text,
                "push",
                0.5,
                &run()
            ))),
            "replaces"
        );
    }

    #[test]
    fn given_an_unchanged_index_or_a_bad_kid_or_signature_then_nothing_is_assembled() {
        let (text, version) = canonical(&post_text());
        let (listed, _) = canonical(&post_text());
        assert_eq!(text, listed);
        let first = publish_first_index("first-post", &version, &text, "use_default", 0.0, &run());
        assert_eq!(shape_path(&index_signing_input(&first, "not a kid")), "kid");
        assert_eq!(
            shape_path(&assemble_signed_index("x.y.z", &[0; 63])),
            "signature"
        );
        // An OwnerRun for an unknown environment refuses every call made with it.
        let bad = OwnerRun::new("elsewhere", NOW, "", &config());
        assert_eq!(shape_path(&bad.status()), "environment");
        assert_eq!(
            shape_path(&next_index_status(&publish_first_index(
                "first-post",
                &version,
                &text,
                "push",
                0.0,
                &bad
            ))),
            "environment"
        );
    }

    #[test]
    fn given_a_stored_version_that_does_not_hash_to_its_name_or_is_under_another_slug_when_restored_then_refused()
     {
        let stored = post_text();
        assert_eq!(
            rules(&restore_draft(
                &index(),
                "first-post",
                &hash("other"),
                &stored,
                &run()
            )),
            vec!["hash_mismatch"]
        );
        assert_eq!(
            rules(&restore_draft(
                &index(),
                "second-post",
                &hash(&stored),
                &stored,
                &run()
            )),
            vec!["slug_mismatch"]
        );
    }

    // -- Acceptance.

    #[test]
    fn given_no_index_when_the_first_post_is_published_and_signed_then_generation_1_verifies() {
        let (text, version) = canonical(&post_text());
        let next = publish_first_index("first-post", &version, &text, "use_default", 0.0, &run());
        assert_eq!(
            value(&next_index_status(&next)),
            json!({"unchanged": false, "generation": 1})
        );
        let index = verify(&sign(&next), None);
        assert_eq!(index.generation().get(), 1);
        assert_eq!(
            index
                .entry(&fugue_core::PostSlug::try_from("first-post").unwrap())
                .unwrap()
                .version()
                .as_str(),
            version
        );
    }

    #[test]
    fn given_a_publish_then_its_index_carries_the_question_and_an_unpublish_s_is_asked_apart() {
        let (text, version) = canonical(&post_text());
        let next = publish_first_index("first-post", &version, &text, "use_default", 0.0, &run());
        let q = value(&next_index_question(&next, "", ""));
        assert!(
            q.as_str()
                .unwrap()
                .starts_with("Publish this post on your blog?")
        );
        let gone = unpublish_index(&index(), "first-post", 3.0, &run());
        assert_eq!(shape_path(&next_index_question(&gone, "", "")), "question");
        let site = "https://www.example.com";
        assert_eq!(value(&draft_page_host(site)), "example.com");
        let q = value(&next_index_question(&next, site, "4821"));
        assert!(
            q.as_str()
                .unwrap()
                .contains(" on example.com/draft/ and show the code 4821. ")
        );
        // Half a mark, or one that isn't one, is refused: the line is never dropped.
        for (origin, code, path) in [
            (site, "", "code"),
            (site, "48a1", "code"),
            ("", "4821", "origin"),
            ("example.com", "4821", "origin"),
        ] {
            assert_eq!(shape_path(&next_index_question(&next, origin, code)), path);
        }
        assert_eq!(shape_path(&draft_page_host("")), "origin");
    }

    #[test]
    fn given_a_stored_text_that_is_missing_or_another_then_the_question_comes_without_a_title() {
        let (text, version) = canonical(&post_text());
        for ask in [unpublish_question, withdraw_question] {
            let whole = value(&ask("first-post", &version, &text));
            assert!(whole.as_str().unwrap().contains("its title is"));
            for damaged in ["", "{}", &post_text().replace("first-post", "other-post")] {
                let q = value(&ask("first-post", &version, damaged));
                assert!(q.as_str().unwrap().ends_with("Its slug is \"first-post\"."));
            }
            assert_eq!(shape_path(&ask("Bad Slug", &version, "")), "slug");
            assert_eq!(shape_path(&ask("first-post", "abc", "")), "version");
        }
    }

    #[test]
    fn given_a_tool_s_name_then_whether_it_asks_first_or_null() {
        assert_eq!(value(&asks_first("fugue.publish_post")), json!(true));
        assert_eq!(value(&asks_first("fugue.draft_post")), json!(false));
        assert_eq!(value(&asks_first("fugue.new_tool")), json!(null));
    }

    #[test]
    fn given_the_listed_version_when_published_again_then_unchanged_at_the_current_generation() {
        let (text, version) = canonical(&post_text());
        // index() lists post_text() itself; the core's print is listed only if equal.
        let listed = Index::new(
            &index_json(
                "staging",
                3,
                &[
                    json!({"slug": "first-post", "version": version, "revision": 2,
                "feed_revision": 2, "feed_at": "2027-01-02T09:30:00Z"}),
                ],
                &[],
            ),
            "staging",
        );
        let next = publish_index(&listed, "first-post", &version, &text, "push", 3.0, &run());
        assert_eq!(
            value(&next_index_status(&next)),
            json!({"unchanged": true, "generation": 3})
        );
        assert_eq!(
            shape_path(&index_signing_input(&next, "idx-1")),
            "unchanged"
        );
    }

    #[test]
    fn given_a_revision_and_an_unpublish_then_each_signs_the_next_generation() {
        let (text, version) = canonical(&post_text_at("first-post", 3));
        let next = publish_index(&index(), "first-post", &version, &text, "push", 3.0, &run());
        let four = verify(&sign(&next), Some(3));
        assert_eq!(four.generation().get(), 4);
        let gone = unpublish_index(&index(), "second-post", 3.0, &run());
        let four = verify(&sign(&gone), Some(3));
        assert_eq!(four.posts().len(), 1);
        assert_eq!(four.unpublished().len(), 1);
        assert_eq!(
            rules(&next_index_status(&unpublish_index(
                &index(),
                "third-post",
                3.0,
                &run()
            ))),
            vec!["not_listed"]
        );
    }

    #[test]
    fn given_a_stored_version_when_restored_then_a_canonical_draft_at_the_next_revision_updated_now()
     {
        let d = value(&restore_draft(
            &index(),
            "first-post",
            &hash(&post_text()),
            &post_text(),
            &run(),
        ));
        let text = d["text"].as_str().unwrap();
        assert_eq!(d["version"], json!(hash(text)));
        let post = parse(text);
        assert_eq!(post["revision"], json!(3));
        assert_eq!(post["updated"], json!("2027-01-15T08:00:00Z"));
        // Without an index, the version's own revision plus one.
        let d = value(&restore_draft_without_index(
            "first-post",
            &hash(&post_text()),
            &post_text(),
            &run(),
        ));
        assert_eq!(parse(d["text"].as_str().unwrap())["revision"], json!(3));
    }
}
