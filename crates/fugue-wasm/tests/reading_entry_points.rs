//! FUG-0003 behaviour of the raw entry points, natively: the signed Post
//! index, the floor, search and the page texts. Security scenarios first,
//! then acceptance, named for what each protects (D-32, D-35). The
//! TypeScript package's own tests cover the same through the package, with
//! Web Crypto doing the signature.
//!
//! Every fixture is synthetic: "Example Owner", "Example Site", example.com
//! and example.org, keys from fixed made-up seeds, made-up limits.

#[cfg(test)]
mod support {
    pub use fugue_core::limits::*;
    pub use fugue_wasm::*;
    pub use serde_json::{Value, json};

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
        v["error"].clone()
    }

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

    pub fn config() -> Config {
        let c = json!({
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
                "response_max_chars": 600, "display_name_max_chars": 40,
                "featured_max_chars": 120,
                "protected_names": ["Example Owner", "Example Site"],
                "chat_subject": format!("{}A", "C".repeat(42))
            },
            "limits": {
                "post_per_hour": 3, "post_per_day": 7, "total_per_hour": 5, "total_per_day": 11,
                "ip_per_hour": 13, "ip_per_day": 17, "tally_per_hour": 19, "daily_stored_cap": 23
            },
            "moderation": {
                "drop_set": ["S1", "S2", "S3", "S4", "S10"],
                "spam_drop_at": 80, "spam_collect_below": 30,
                "on_topic_min": 60, "constructive_min": 50,
                "mute_after_drops": 3, "daily_call_cap": 29, "sorter_harassment_drops": true
            },
            "flood": {"flood_on": 31, "flood_off": 20},
            "owner": {"subject": format!("{}A", "O".repeat(42)), "date_skew_secs": 300},
            "feed": {"page_size": 3, "cursor_lifetime_secs": 3600,
                     "cursor_future_skew_secs": 60, "push_edits_default": false},
            "retention": {"held_days": 30, "collected_days": 60, "handled_days": 10,
                          "duplicate_key_hours": 24, "drop_count_days": 7}
        });
        Config::new(&c.to_string())
    }

    pub fn post_text(slug: &str) -> String {
        json!({
            "slug": slug, "title": format!("About {slug}"), "summary": "A synthetic Post.",
            "tags": [], "published": "2027-01-01T10:00:00Z", "updated": "2027-01-01T10:00:00Z",
            "revision": 1,
            "blocks": [{"kind": "text", "text": format!("Words about {slug}.")}]
        })
        .to_string()
    }

    pub fn hash(s: &str) -> String {
        fugue_core::ContentHash::of(s.as_bytes())
            .as_str()
            .to_owned()
    }

    pub fn index_text(env: &str, generation: u64, slugs: &[&str]) -> String {
        let posts: Vec<Value> = slugs
            .iter()
            .map(|s| {
                json!({"slug": s, "version": hash(&post_text(s)), "revision": 1,
                       "feed_revision": 1, "feed_at": "2027-01-01T10:00:00Z"})
            })
            .collect();
        json!({"environment": env, "generation": generation, "posts": posts, "unpublished": []})
            .to_string()
    }

    pub fn b64(bytes: &[u8]) -> String {
        use base64::Engine;
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    }

    pub fn signing(seed: u8) -> ed25519_dalek::SigningKey {
        ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
    }

    pub fn index_keys(pairs: &[(&str, u8)]) -> IndexKeys {
        let list: Vec<Value> = pairs
            .iter()
            .map(|(k, s)| json!({"kid": k, "key": b64(&signing(*s).verifying_key().to_bytes())}))
            .collect();
        IndexKeys::new(&Value::Array(list).to_string())
    }

    pub fn signed(kid: &str, seed: u8, index: &str) -> String {
        use ed25519_dalek::Signer;
        let k = counterpoint::KeyId::try_from(kid).unwrap();
        let input = fugue_core::signing_input(&k, index.as_bytes());
        let sig = signing(seed).sign(input.as_bytes()).to_bytes();
        fugue_core::assemble(&input, &sig)
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use proptest::prelude::*;

    #[test]
    fn given_a_signed_index_then_split_names_the_kid_the_bytes_signed_and_the_signature() {
        let text = signed("idx-1", 7, &index_text("staging", 1, &["alpha"]));
        let parts = value(&split_signed_index(&text));
        assert_eq!(parts["kid"], json!("idx-1"));
        let n = usize::try_from(parts["input_len"].as_u64().unwrap()).unwrap();
        assert_eq!(text.rfind('.').unwrap(), n);
        assert_eq!(parts["signature"].as_array().unwrap().len(), 64);
        assert_eq!(
            rules(&split_signed_index("not an index")),
            ["malformed_envelope"]
        );
    }

    #[test]
    fn given_an_index_under_an_unknown_kid_for_the_other_environment_or_below_the_floor_then_its_handle_is_refused()
     {
        let keys = index_keys(&[("idx-1", 7)]);
        let unknown = signed("idx-9", 7, &index_text("staging", 3, &[]));
        let i = accept_signed_index(&keys, &unknown, "staging", 0.0);
        assert_eq!(rules(&i.status()), ["unknown_key"]);
        let other = signed("idx-1", 7, &index_text("production", 3, &[]));
        let i = accept_signed_index(&keys, &other, "staging", 0.0);
        assert_eq!(rules(&i.status()), ["wrong_environment"]);
        let low = signed("idx-1", 7, &index_text("staging", 2, &[]));
        let i = accept_signed_index(&keys, &low, "staging", 3.0);
        assert_eq!(rules(&i.status()), ["index_went_back"]);
        let i = accept_signed_index(&keys, &low, "staging", 2.0);
        assert_eq!(value(&i.status())["generation"], json!(2));
        // The same rule on a held index.
        assert_eq!(value(&index_at_least(&i, 2.0)), json!(null));
        assert_eq!(value(&index_at_least(&i, 0.0)), json!(null));
        assert_eq!(rules(&index_at_least(&i, 3.0)), ["index_went_back"]);
        for bad in [-1.0, 0.5, f64::NAN] {
            assert_eq!(error(&index_at_least(&i, bad))["type"], json!("WireShape"));
        }
    }

    #[test]
    fn given_index_keys_with_a_weak_or_repeated_key_or_a_bad_kid_then_the_set_is_refused_and_names_no_key()
     {
        let honest = b64(&signing(1).verifying_key().to_bytes());
        let cases = [
            json!([]),
            json!([{"kid": "a", "key": b64(&[0u8; 32])}]),
            json!([{"kid": "a", "key": honest}, {"kid": "a", "key": b64(&signing(2).verifying_key().to_bytes())}]),
            json!([{"kid": "a", "key": honest}, {"kid": "b", "key": honest}]),
            json!([{"kid": "A B", "key": honest}]),
            json!([{"kid": "a", "key": "short"}]),
            json!([{"kid": "a", "key": honest, "d": "private"}]),
        ];
        for c in cases {
            let k = IndexKeys::new(&c.to_string());
            let s = k.status();
            assert_eq!(parse(&s)["ok"], json!(false), "{c}");
            assert!(!s.contains(&honest), "{s}");
        }
        assert_eq!(
            value(&index_keys(&[("a", 1), ("b", 2)]).status()),
            json!({"kids": ["a", "b"]})
        );
    }

    #[test]
    fn given_search_words_with_fts5_syntax_then_one_quoted_string_per_word() {
        assert_eq!(
            value(&search_words("NEAR( \"x\" OR")),
            json!(r#""NEAR(" """x""" "OR""#)
        );
        assert_eq!(rules(&search_words("  ")), ["empty"]);
        let over = "a".repeat(WIRE_SEARCH_WORDS_BYTES + 1);
        assert_eq!(rules(&search_words(&over)), ["too_large"]);
    }

    #[test]
    fn given_a_note_whose_body_does_not_hash_to_its_stored_sha256_then_it_is_never_indexed() {
        let body = json!({"published": "2027-01-02T08:00:00Z",
                          "blocks": [{"kind": "text", "text": "Words."}]})
        .to_string();
        assert_eq!(
            rules(&note_search_row(&body, &hash("other"), &config())),
            ["hash_mismatch"]
        );
        assert_eq!(
            value(&note_search_row(&body, &hash(&body), &config())),
            json!("Words.\n")
        );
    }

    #[test]
    fn given_page_texts_then_a_post_is_kept_only_if_it_is_the_listed_version() {
        let i = Index::new(&index_text("staging", 1, &["alpha"]), "staging");
        let mut t = page_texts(&i);
        assert_eq!(
            value(&page_texts_add_post(&mut t, "alpha", &post_text("alpha"))),
            json!(null)
        );
        let changed = post_text("alpha").replace("Words", "Other words");
        assert_eq!(
            rules(&page_texts_add_post(&mut t, "alpha", &changed)),
            ["hash_mismatch"]
        );
        assert_eq!(
            rules(&page_texts_add_post(&mut t, "beta", &post_text("beta"))),
            ["not_listed"]
        );
        let mut none = page_texts_without_index();
        assert_eq!(
            error(&page_texts_add_post(
                &mut none,
                "alpha",
                &post_text("alpha")
            ))["type"],
            json!("WireShape")
        );
    }

    proptest! {
        #[test]
        fn any_string_and_number_to_every_fug_0003_entry_point_gives_an_envelope(
            s in ".{0,200}", n in proptest::num::f64::ANY
        ) {
            let c = config();
            let i = Index::new(&s, &s);
            let k = IndexKeys::new(&s);
            let mut t = page_texts(&i);
            for out in [
                split_signed_index(&s),
                accept_signed_index(&k, &s, &s, n).status(),
                index_at_least(&i, n),
                search_words(&s),
                search_batch(&c),
                search_sync(&i, Some(s.clone()), &s, &c),
                post_search_text(&i, &s, &s),
                note_search_sync(Some(s.clone()), &s, &s, &c),
                note_search_row(&s, &s, &c),
                page_texts_add_post(&mut t, &s, &s),
                page_texts_add_note(&mut t, &s, &s, &s, true),
                search_page(&s, &t, &c),
                k.status(),
            ] {
                let v = parse(&out);
                prop_assert!(v["ok"].is_boolean(), "{out}");
            }
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn the_largest_valid_value_of_each_new_wire_type_fits_its_cap() {
        let slug = "a".repeat(MAX_SLUG_CHARS);
        let id = "b".repeat(64);
        let h = "f".repeat(64);
        let page = usize::try_from(MAX_PAGE_SIZE).unwrap();
        let stored = Value::Array(vec![json!({"slug": slug, "version": h}); page]).to_string();
        assert!(stored.len() <= WIRE_STORED_POSTS_BYTES);
        let notes = Value::Array(vec![
            json!({"id": id, "body_sha256": h, "published": false});
            page
        ])
        .to_string();
        assert!(notes.len() <= WIRE_NOTE_STATES_BYTES);
        let indexed = Value::Array(vec![json!({"id": id, "body_sha256": h}); page]).to_string();
        assert!(indexed.len() <= WIRE_INDEXED_NOTES_BYTES);
        let hits = Value::Array(vec![
            json!({"kind": "note", "key": slug, "version": h});
            page
        ])
        .to_string();
        assert!(hits.len() <= WIRE_HITS_BYTES);
        let keys = Value::Array(vec![
            json!({"kid": "k".repeat(MAX_KEY_ID_BYTES), "key": "A".repeat(43)});
            WIRE_INDEX_KEYS
        ])
        .to_string();
        assert!(keys.len() <= WIRE_INDEX_KEYS_BYTES);
    }

    #[test]
    fn given_a_verified_signed_index_then_its_handle_serves_posts_like_any_accepted_index() {
        let keys = index_keys(&[("idx-1", 7)]);
        let text = signed("idx-1", 7, &index_text("staging", 5, &["alpha"]));
        let i = accept_signed_index(&keys, &text, "staging", 4.0);
        let p = value(&public_post(
            &i,
            "alpha",
            &post_text("alpha"),
            &json!({"polls": {}, "reactions": {"verified": {}, "web": {}}, "featured": []})
                .to_string(),
            &config(),
        ));
        assert_eq!(p["body"]["slug"], json!("alpha"));
        assert_eq!(p["body"]["how_to_answer"], json!(fugue_core::HOW_TO_ANSWER));
    }

    #[test]
    fn given_a_sync_window_then_unlisted_rows_go_and_listed_posts_come_in_batches() {
        let i = Index::new(
            &index_text("staging", 1, &["alpha", "beta", "delta", "gamma"]),
            "staging",
        );
        let stored = json!([
            {"slug": "alpha", "version": hash(&post_text("alpha"))},
            {"slug": "beta", "version": hash("an old version")},
            {"slug": "charlie", "version": hash("withdrawn")}
        ])
        .to_string();
        let s = value(&search_sync(&i, None, &stored, &config()));
        assert_eq!(s["remove"], json!(["beta", "charlie"]));
        assert_eq!(s["add"], json!(["beta"]));
        assert_eq!(s["next_after"], json!("charlie"));
        let s = value(&search_sync(
            &i,
            Some("charlie".to_owned()),
            "[]",
            &config(),
        ));
        assert_eq!(s["add"], json!(["delta", "gamma"]));
        assert_eq!(s["next_after"], json!(null));
        assert_eq!(
            value(&post_search_text(&i, "alpha", &post_text("alpha"))),
            json!("About alpha\nA synthetic Post.\nWords about alpha.\n")
        );
        assert_eq!(value(&search_batch(&config())), json!(3));
    }

    #[test]
    fn given_hits_and_texts_then_the_search_page_keeps_only_listed_versions_and_shown_notes() {
        let i = Index::new(&index_text("staging", 1, &["alpha"]), "staging");
        let mut t = page_texts(&i);
        value(&page_texts_add_post(&mut t, "alpha", &post_text("alpha")));
        let body = json!({"published": "2027-01-02T08:00:00Z",
                          "blocks": [{"kind": "text", "text": "A note."}]})
        .to_string();
        value(&page_texts_add_note(
            &mut t,
            "n1",
            &body,
            &hash(&body),
            true,
        ));
        value(&page_texts_add_note(
            &mut t,
            "n2",
            &body,
            &hash(&body),
            false,
        ));
        let hits = json!([
            {"kind": "post", "key": "alpha", "version": hash("old")},
            {"kind": "note", "key": "n2", "version": hash(&body)},
            {"kind": "note", "key": "n1", "version": hash(&body)},
            {"kind": "post", "key": "alpha", "version": hash(&post_text("alpha"))}
        ])
        .to_string();
        let p = value(&search_page(&hits, &t, &config()));
        let items = p["body"]["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["id"], json!("n1"));
        assert_eq!(items[1]["slug"], json!("alpha"));
        assert_eq!(p["licence"]["name"], json!("Example Licence 1.0"));
    }
}
