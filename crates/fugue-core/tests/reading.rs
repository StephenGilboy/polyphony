//! FUG-0003 behaviour of the core: the signed Post index and its floor,
//! search (words, text, sync and page) and the public latest page.
//! Security scenarios first, then acceptance and properties, named for what
//! each protects (D-32, D-35).
//!
//! Every fixture is synthetic: "Example Owner", "Example Site", example.com
//! and example.org, keys from fixed made-up seeds, made-up limits.

// Everything sits in cfg(test) modules so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod support {
    pub use counterpoint::KeyId;
    pub use fugue_core::limits::*;
    pub use fugue_core::*;
    pub use serde_json::{Value, json};

    pub fn bytes(v: &Value) -> Vec<u8> {
        serde_json::to_vec(v).unwrap()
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

    pub fn config() -> FugueConfig {
        check_config(&bytes(&config_json())).unwrap()
    }

    pub fn post_json(slug: &str, text: &str) -> Value {
        json!({
            "slug": slug,
            "title": format!("About {slug}"),
            "summary": "A synthetic Post.",
            "tags": ["writing"],
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-01T10:00:00Z",
            "revision": 1,
            "blocks": [
                {"kind": "text", "text": text},
                {"kind": "code", "language": "rust", "text": "let codeword = 1;"},
                {"kind": "quote", "text": "Quoted *words*.", "attribution": "A teacher"},
                {"kind": "prompt", "id": "next", "question": "What should come next?"},
                {"kind": "poll", "id": "pick", "question": "Which part?",
                 "choices": [{"id": "a", "label": "The start"}, {"id": "b", "label": "The end"}]}
            ]
        })
    }

    pub fn post_bytes(slug: &str, text: &str) -> Vec<u8> {
        bytes(&post_json(slug, text))
    }

    pub fn entry(slug: &str, version: &[u8]) -> Value {
        json!({"slug": slug, "version": ContentHash::of(version).as_str(), "revision": 1,
               "feed_revision": 1, "feed_at": "2027-01-01T10:00:00Z"})
    }

    pub fn index_bytes(env: &str, generation: u64, posts: &[Value]) -> Vec<u8> {
        bytes(&json!({"environment": env, "generation": generation,
                      "posts": posts, "unpublished": []}))
    }

    pub fn kid(s: &str) -> KeyId {
        KeyId::try_from(s).unwrap()
    }

    /// A made-up signing key from a fixed seed.
    pub fn signing(seed: u8) -> ed25519_dalek::SigningKey {
        ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
    }

    pub fn public(seed: u8) -> [u8; 32] {
        signing(seed).verifying_key().to_bytes()
    }

    pub fn keys(pairs: &[(&str, u8)]) -> IndexVerifyingKeys {
        let pairs: Vec<(KeyId, [u8; 32])> =
            pairs.iter().map(|(k, s)| (kid(k), public(*s))).collect();
        IndexVerifyingKeys::from_pairs(&pairs).unwrap()
    }

    /// `index` signed under `id` with the key from `seed`.
    pub fn signed(id: &str, seed: u8, index: &[u8]) -> String {
        use ed25519_dalek::Signer;
        let input = signing_input(&kid(id), index);
        let sig = signing(seed).sign(input.as_bytes()).to_bytes();
        assemble(&input, &sig)
    }

    pub fn generation(n: u64) -> Option<Generation> {
        Generation::new(n)
    }

    pub fn rules<T: std::fmt::Debug>(r: Result<T, Vec<FugueError>>) -> Vec<Rule> {
        r.unwrap_err().into_iter().map(|e| e.rule).collect()
    }

    pub fn note_body(text: &str) -> Vec<u8> {
        bytes(&json!({"published": "2027-01-02T08:00:00Z",
                      "blocks": [{"kind": "text", "text": text}]}))
    }

    pub fn note_row(id: &str, text: &str, published: bool) -> NoteRow {
        let body = note_body(text);
        NoteRow {
            id: ItemId::new(id).unwrap(),
            body_sha256: ContentHash::of(&body),
            body,
            published,
        }
    }

    // Weak and malformed Ed25519 public keys (as Counterpoint's tests).
    pub const IDENTITY: [u8; 32] = {
        let mut b = [0u8; 32];
        b[0] = 1;
        b
    };
    pub const ORDER_4: [u8; 32] = [0u8; 32];
    pub const ORDER_8: [u8; 32] = [
        0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f, 0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10, 0x67,
        0x0f, 0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6, 0x4e, 0xc7, 0xfd, 0x77, 0x92, 0xac,
        0x03, 0x7a,
    ];
    pub const NON_CANONICAL_Y: [u8; 32] = [
        0xed, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0x7f,
    ];
    pub const NEGATIVE_ZERO_X: [u8; 32] = {
        let mut b = IDENTITY;
        b[31] = 0x80;
        b
    };
    /// y = 2 has no x on the curve.
    pub const NOT_A_POINT: [u8; 32] = {
        let mut b = [0u8; 32];
        b[0] = 2;
        b
    };

    /// An honest key plus a point of order 4: canonical, not of small order,
    /// but not torsion-free.
    pub fn mixed_order_key(seed: u8) -> [u8; 32] {
        let honest = signing(seed).verifying_key().to_edwards();
        let torsion = ed25519_dalek::VerifyingKey::from_bytes(&ORDER_4)
            .unwrap()
            .to_edwards();
        (honest + torsion).compress().to_bytes()
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    // "Given a Post index whose signature fails, whose key id is unknown or
    // that is signed for the other environment, … then it is not served"
    #[test]
    fn given_a_signed_index_with_a_flipped_payload_or_signature_byte_when_verified_then_bad_signature()
     {
        let ks = keys(&[("idx-1", 7)]);
        let text = signed("idx-1", 7, &index_bytes("staging", 1, &[]));
        assert!(verify_signed_index(&ks, &text, Environment::Staging, None).is_ok());
        // One character of the payload, then one of the signature.
        let payload_at = INDEX_ENVELOPE_TAG.len() + "idx-1".len() + 5;
        for at in [payload_at, text.len() - 10] {
            let mut b = text.clone().into_bytes();
            b[at] = if b[at] == b'A' { b'B' } else { b'A' };
            let flipped = String::from_utf8(b).unwrap();
            let r = verify_signed_index(&ks, &flipped, Environment::Staging, None);
            let got = rules(r);
            assert!(
                got == vec![Rule::BadSignature] || got == vec![Rule::MalformedEnvelope],
                "{got:?}"
            );
        }
    }

    #[test]
    fn given_an_index_signed_by_another_key_under_a_configured_kid_when_verified_then_bad_signature()
     {
        let ks = keys(&[("idx-1", 7)]);
        let text = signed("idx-1", 8, &index_bytes("staging", 1, &[]));
        assert_eq!(
            rules(verify_signed_index(&ks, &text, Environment::Staging, None)),
            vec![Rule::BadSignature]
        );
    }

    #[test]
    fn given_an_index_under_an_unknown_or_removed_kid_when_accepted_or_verified_then_unknown_key() {
        let ks = keys(&[("idx-2", 9)]);
        let text = signed("idx-1", 7, &index_bytes("staging", 1, &[]));
        assert_eq!(
            rules(verify_signed_index(&ks, &text, Environment::Staging, None)),
            vec![Rule::UnknownKey]
        );
        assert_eq!(
            rules(accept_signed_post_index(
                &ks,
                &text,
                Environment::Staging,
                None
            )),
            vec![Rule::UnknownKey]
        );
    }

    #[test]
    fn given_an_index_signed_for_the_other_environment_when_verified_then_wrong_environment() {
        let ks = keys(&[("idx-1", 7)]);
        let text = signed("idx-1", 7, &index_bytes("production", 1, &[]));
        assert_eq!(
            rules(verify_signed_index(&ks, &text, Environment::Staging, None)),
            vec![Rule::WrongEnvironment]
        );
    }

    // "Given a validly signed Post index whose generation is below one Fugue
    // already accepted, … then nothing in it is served"
    #[test]
    fn given_a_floor_above_a_validly_signed_index_when_accepted_then_index_went_back() {
        let ks = keys(&[("idx-1", 7)]);
        let text = signed("idx-1", 7, &index_bytes("staging", 2, &[]));
        assert_eq!(
            rules(verify_signed_index(
                &ks,
                &text,
                Environment::Staging,
                generation(3)
            )),
            vec![Rule::IndexWentBack]
        );
        assert_eq!(
            rules(accept_signed_post_index(
                &ks,
                &text,
                Environment::Staging,
                generation(3)
            )),
            vec![Rule::IndexWentBack]
        );
        let index = verify_signed_index(&ks, &text, Environment::Staging, generation(2)).unwrap();
        assert_eq!(index_at_least(&index, generation(2)), Ok(()));
        assert_eq!(index_at_least(&index, None), Ok(()));
        assert_eq!(
            index_at_least(&index, generation(3)).unwrap_err().rule,
            Rule::IndexWentBack
        );
    }

    // "Given index verifying keys holding … a small-order or non-canonical
    // key, or a repeated kid, when Fugue starts, then it loads no keys"
    #[test]
    fn given_weak_non_canonical_or_off_curve_keys_when_the_index_key_set_is_built_then_weak_key_as_counterpoint_refuses_them()
     {
        let cases = [
            ("identity", IDENTITY),
            ("order-4", ORDER_4),
            ("order-8", ORDER_8),
            ("non-canonical-y", NON_CANONICAL_Y),
            ("negative-zero-x", NEGATIVE_ZERO_X),
            ("not-a-point", NOT_A_POINT),
            ("mixed-order", mixed_order_key(3)),
        ];
        let issuer = counterpoint::Issuer::try_from("https://cadence.example.com/mcp").unwrap();
        for (id, bytes) in cases {
            let pairs = [(kid("honest"), public(1)), (kid(id), bytes)];
            let ours = IndexVerifyingKeys::from_pairs(&pairs).unwrap_err();
            assert_eq!(ours.rule, Rule::WeakKey, "{id}");
            // FU-365: the copy of Counterpoint's check refuses what it refuses.
            assert_eq!(
                counterpoint::VerifyingKeySet::from_pairs(issuer.clone(), &pairs).unwrap_err(),
                counterpoint::CounterpointError::WeakVerifyingKey(kid(id)),
                "{id}"
            );
        }
    }

    #[test]
    fn given_an_empty_set_a_repeated_kid_or_one_key_under_two_kids_when_built_then_refused() {
        assert_eq!(
            IndexVerifyingKeys::from_pairs(&[]).unwrap_err().rule,
            Rule::TooFew
        );
        let r = IndexVerifyingKeys::from_pairs(&[(kid("a"), public(1)), (kid("a"), public(2))]);
        assert_eq!(r.unwrap_err().rule, Rule::DuplicateId);
        let r = IndexVerifyingKeys::from_pairs(&[(kid("a"), public(1)), (kid("b"), public(1))]);
        assert_eq!(r.unwrap_err().rule, Rule::DuplicateId);
    }

    // "Given a Cadence claims token signed by a key that is also an index
    // verifying key, when stored as the Post index, then it is not accepted"
    #[test]
    fn given_claims_in_counterpoints_envelope_signed_by_an_index_key_when_read_as_an_index_then_malformed_envelope()
     {
        use base64::Engine;
        use ed25519_dalek::Signer;
        let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let payload = b64.encode(index_bytes("staging", 1, &[]));
        let input = format!("scope-claims-v1.idx-1.{payload}");
        let sig = b64.encode(signing(7).sign(input.as_bytes()).to_bytes());
        let token = format!("{input}.{sig}");
        let ks = keys(&[("idx-1", 7)]);
        for r in [
            verify_signed_index(&ks, &token, Environment::Staging, None),
            accept_signed_post_index(&ks, &token, Environment::Staging, None),
        ] {
            assert_eq!(rules(r), vec![Rule::MalformedEnvelope]);
        }
    }

    #[test]
    fn given_envelopes_off_the_strict_form_when_split_then_malformed_or_too_large() {
        let good = signed("idx-1", 7, &index_bytes("staging", 1, &[]));
        assert!(split_signed_index(&good).is_ok());
        let (input, sig) = good.rsplit_once('.').unwrap();
        let cases = [
            format!("{good}="),         // padding
            format!("{input}.{sig}.x"), // an extra dot
            good.replacen("fugue-post-index-v1", "fugue-post-index-v2", 1),
            good.replacen("idx-1", "IDX 1", 1), // a kid outside the charset
            format!("{input}.{}", &sig[1..]),   // 85 characters
            format!("{input}.{}B", &sig[..85]), // non-zero trailing bits
            good.replacen('-', "+", 2),         // not base64url
            format!("{}é", good),               // not ASCII
            String::new(),
        ];
        for c in cases {
            let r = split_signed_index(&c);
            assert!(r.is_err(), "{c}");
            assert_eq!(r.unwrap_err().rule, Rule::MalformedEnvelope);
        }
        let big = "a".repeat(MAX_SIGNED_INDEX_BYTES + 1);
        assert_eq!(split_signed_index(&big).unwrap_err().rule, Rule::TooLarge);
    }

    #[test]
    fn the_signature_covers_exactly_the_input_the_split_names() {
        let index = index_bytes("staging", 1, &[]);
        let text = signed("idx-1", 7, &index);
        let parts = split_signed_index(&text).unwrap();
        assert_eq!(
            &text[..parts.input_len()],
            signing_input(&kid("idx-1"), &index)
        );
        assert_eq!(parts.kid().as_str(), "idx-1");
    }

    // "Given FTS5 query syntax, quotes or SQL metacharacters in the words,
    // when searched, then they are treated as plain words"
    #[test]
    fn given_fts5_syntax_quotes_and_sql_in_the_words_when_made_a_match_then_each_word_is_one_quoted_string()
     {
        let cases = [
            ("say \"hi\"", r#""say" """hi""""#),
            ("wor*", r#""wor*""#),
            ("^start", r#""^start""#),
            ("NEAR(a b)", r#""NEAR(a" "b)""#),
            ("title: x", r#""title:" "x""#),
            ("a OR b", r#""a" "OR" "b""#),
            (
                "'; DROP TABLE notes; --",
                r#""';" "DROP" "TABLE" "notes;" "--""#,
            ),
            (")", r#"")""#),
        ];
        for (words, expected) in cases {
            assert_eq!(search_words(words).unwrap().as_str(), expected, "{words}");
        }
    }

    #[test]
    fn given_empty_over_cap_control_or_too_many_words_when_searched_then_refused_without_a_sample()
    {
        let over = "a".repeat(MAX_SEARCH_CHARS + 1);
        let many = vec!["w"; MAX_SEARCH_WORDS + 1].join(" ");
        for (words, rule) in [
            ("", Rule::Empty),
            ("   \t ", Rule::Empty),
            (over.as_str(), Rule::TooLong),
            ("a\u{0}b", Rule::RefusedCharacter),
            ("a\nb", Rule::RefusedCharacter),
            ("a\u{202E}b", Rule::RefusedCharacter),
            (many.as_str(), Rule::TooMany),
        ] {
            let e = search_words(words).unwrap_err();
            assert_eq!(e.rule, rule, "{words:?}");
            assert_eq!(e.sample, None);
        }
    }

    // "Given an FTS row for a Post the served index no longer lists at that
    // version, when searched with its words, then it is not returned"
    #[test]
    fn given_hits_for_unlisted_stale_and_unpublished_entries_when_paged_then_only_current_ones_remain_in_rank_order()
     {
        let c = config();
        let a = post_bytes("alpha", "Alpha words.");
        let b = post_bytes("beta", "Beta words.");
        let idx = accept_post_index(
            &index_bytes("staging", 2, &[entry("alpha", &a), entry("beta", &b)]),
            Environment::Staging,
        )
        .unwrap();
        let posts = vec![
            accept_post_version(&idx, &PostSlug::try_from("alpha").unwrap(), &a).unwrap(),
            accept_post_version(&idx, &PostSlug::try_from("beta").unwrap(), &b).unwrap(),
        ];
        let live = note_row("n1", "A live note.", true);
        let gone = note_row("n2", "An unpublished note.", false);
        let mut edited = note_row("n3", "Edited since.", true);
        let indexed_at = edited.body_sha256.clone();
        edited.body = note_body("Edited words now.");
        edited.body_sha256 = ContentHash::of(&edited.body);
        let hit = |s: &str, v: &[u8]| SearchHit::Post {
            slug: PostSlug::try_from(s).unwrap(),
            version: ContentHash::of(v),
        };
        let note_hit = |r: &NoteRow| SearchHit::Note {
            id: r.id.clone(),
            body_sha256: r.body_sha256.clone(),
        };
        let hits = vec![
            hit("gamma", b"never listed"),
            hit("beta", b"an old version"),
            note_hit(&gone),
            SearchHit::Note {
                id: edited.id.clone(),
                body_sha256: indexed_at,
            },
            hit("beta", &b),
            note_hit(&live),
            hit("beta", &b),
            hit("alpha", &a),
        ];
        let notes = vec![live.clone(), gone, edited];
        let page = search_page(&hits, Some(&idx), &posts, &notes, &c);
        let v = serde_json::to_value(&page).unwrap();
        let kinds: Vec<(String, String)> = v["body"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| {
                (
                    i["kind"].as_str().unwrap().to_owned(),
                    i["slug"].as_str().or(i["id"].as_str()).unwrap().to_owned(),
                )
            })
            .collect();
        // page_size 3: beta, n1, alpha; the duplicate beta is dropped.
        assert_eq!(
            kinds,
            vec![
                ("post".to_owned(), "beta".to_owned()),
                ("note".to_owned(), "n1".to_owned()),
                ("post".to_owned(), "alpha".to_owned())
            ]
        );
        // Without an index, only Note hits remain.
        let page = search_page(&hits, None, &posts, &notes, &c);
        assert_eq!(page.body().items().len(), 1);
    }

    #[test]
    fn given_a_note_row_whose_body_does_not_hash_to_its_stored_sha256_then_it_is_not_shown_or_indexed()
     {
        let c = config();
        let mut row = note_row("n1", "Words.", true);
        row.body_sha256 = ContentHash::of(b"something else");
        assert_eq!(shown_note(&row, &c), None);
        assert_eq!(
            rules(note_search_row(&row.body, &row.body_sha256, &c)),
            vec![Rule::HashMismatch]
        );
        let good = note_row("n1", "Words.", true);
        assert!(shown_note(&good, &c).is_some());
        assert_eq!(
            note_search_row(&good.body, &good.body_sha256, &c).unwrap(),
            "Words.\n"
        );
    }
}

#[cfg(test)]
mod acceptance {

    /// RFC 8032 section 7.1, TEST 2: a published test vector (the testkit's
    /// `OTHER_TEST_KEY`), never a real key.
    const RFC8032_TEST2_SEED: &str =
        "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb";
    /// The index below signed with that key under kid `test-2` by Web Crypto
    /// (`edge/packages/fugue/test/reading.test.ts` holds the same string and
    /// checks Web Crypto gives it too).
    const PARITY_INDEX: &str =
        r#"{"environment":"staging","generation":7,"posts":[],"unpublished":[]}"#;
    const PARITY_SIGNED: &str = "fugue-post-index-v1.test-2.eyJlbnZpcm9ubWVudCI6InN0YWdpbmciLCJnZW5lcmF0aW9uIjo3LCJwb3N0cyI6W10sInVucHVibGlzaGVkIjpbXX0.yN52EUzVZWKPVFQcJZXBpDkSs7hAzWkNqQ9jXtucsPvwWXE1f_E4b4CDkykyGRwOLecvXP8prnTSHOHinQgeAA";

    #[test]
    fn given_the_committed_vector_then_ed25519_dalek_signs_what_web_crypto_signed_and_verifies_it()
    {
        let seed: Vec<u8> = (0..32)
            .map(|i| u8::from_str_radix(&RFC8032_TEST2_SEED[2 * i..2 * i + 2], 16).unwrap())
            .collect();
        let key = ed25519_dalek::SigningKey::from_bytes(&seed.try_into().unwrap());
        use ed25519_dalek::Signer;
        let input = signing_input(&kid("test-2"), PARITY_INDEX.as_bytes());
        assert_eq!(
            assemble(&input, &key.sign(input.as_bytes()).to_bytes()),
            PARITY_SIGNED
        );
        let keys =
            IndexVerifyingKeys::from_pairs(&[(kid("test-2"), key.verifying_key().to_bytes())])
                .unwrap();
        let index = verify_signed_index(&keys, PARITY_SIGNED, Environment::Staging, None).unwrap();
        assert_eq!(index.generation().get(), 7);
    }
    use super::support::*;

    #[test]
    fn given_a_post_when_its_search_text_is_made_then_it_holds_its_words_and_code_but_no_url() {
        let text =
            "## Heading\n\nSee [the guide](https://docs.example.com/secret-path) and `inline`.";
        let post = check_post(&post_bytes("alpha", text)).unwrap();
        let s = post_search_text(&post);
        for want in [
            "About alpha",
            "A synthetic Post.",
            "Heading",
            "the guide",
            "inline",
            "let codeword = 1;",
            "Quoted words.",
            "A teacher",
            "What should come next?",
            "Which part?",
            "The start",
            "The end",
        ] {
            assert!(s.contains(want), "{want} missing from {s}");
        }
        assert!(!s.contains("docs.example.com"));
        assert!(!s.contains("secret-path"));
    }

    #[test]
    fn the_search_text_is_capped_below_d1s_row_size() {
        const { assert!(MAX_SEARCH_TEXT_BYTES < 2_000_000) };
        let long = "word ".repeat(4_000);
        let mut v = post_json("long", "x");
        v["blocks"] = json!(
            (0..MAX_BLOCKS.min(200))
                .map(|_| json!({"kind": "text", "text": long.trim_end()}))
                .collect::<Vec<_>>()
        );
        let post = check_post(&bytes(&v)).unwrap();
        let s = post_search_text(&post);
        assert!(s.len() <= MAX_SEARCH_TEXT_BYTES);
    }

    #[test]
    fn given_a_signed_index_when_verified_natively_then_it_is_the_index_accept_post_index_gives() {
        let a = post_bytes("alpha", "Alpha.");
        let raw = index_bytes("staging", 4, &[entry("alpha", &a)]);
        let ks = keys(&[("idx-1", 7), ("idx-2", 8)]);
        let text = signed("idx-2", 8, &raw);
        let via_signed =
            verify_signed_index(&ks, &text, Environment::Staging, generation(4)).unwrap();
        assert_eq!(
            via_signed,
            accept_post_index(&raw, Environment::Staging).unwrap()
        );
        assert_eq!(
            accept_signed_post_index(&ks, &text, Environment::Staging, None).unwrap(),
            via_signed
        );
        assert_eq!(
            ks.key_ids().map(KeyId::as_str).collect::<Vec<_>>(),
            ["idx-1", "idx-2"]
        );
    }

    fn index_of(slugs: &[&str]) -> (PostIndex, Vec<(PostSlug, ContentHash)>) {
        let entries: Vec<Value> = slugs
            .iter()
            .map(|s| entry(s, &post_bytes(s, "Text.")))
            .collect();
        let idx =
            accept_post_index(&index_bytes("staging", 1, &entries), Environment::Staging).unwrap();
        let pairs = idx
            .posts()
            .iter()
            .map(|e| (e.slug().clone(), e.version().clone()))
            .collect();
        (idx, pairs)
    }

    /// Runs the Post sync window by window against a simulated table until
    /// nothing changes, as the shell does over calls.
    fn converge(idx: &PostIndex, table: &mut Vec<(PostSlug, ContentHash)>, batch: usize) -> usize {
        let mut after: Option<PostSlug> = None;
        let mut quiet = 0;
        let mut calls = 0;
        while quiet < 3 {
            calls += 1;
            assert!(calls < 200, "did not converge");
            table.sort();
            let stored: Vec<(PostSlug, ContentHash)> = table
                .iter()
                .filter(|(s, _)| after.as_ref().is_none_or(|a| s > a))
                .take(batch)
                .cloned()
                .collect();
            let s = search_sync(idx, after.as_ref(), &stored, batch).unwrap();
            if s.add.is_empty() && s.remove.is_empty() {
                quiet += 1;
            } else {
                quiet = 0;
            }
            table.retain(|(k, _)| !s.remove.contains(&k.as_str().to_owned()));
            for k in &s.add {
                let e = idx.entry(&PostSlug::try_from(k.as_str()).unwrap()).unwrap();
                table.push((e.slug().clone(), e.version().clone()));
            }
            after = s
                .next_after
                .map(|a| PostSlug::try_from(a.as_str()).unwrap());
        }
        calls
    }

    #[test]
    fn given_more_pending_posts_than_one_batch_when_synced_call_by_call_then_the_table_converges_to_the_index()
     {
        let slugs: Vec<String> = (0..11).map(|i| format!("post-{i:02}")).collect();
        let refs: Vec<&str> = slugs.iter().map(String::as_str).collect();
        let (idx, want) = index_of(&refs);
        let mut table = vec![
            (
                PostSlug::try_from("post-03").unwrap(),
                ContentHash::of(b"old"),
            ),
            (
                PostSlug::try_from("withdrawn").unwrap(),
                ContentHash::of(b"x"),
            ),
        ];
        converge(&idx, &mut table, 3);
        table.sort();
        let mut want = want;
        want.sort();
        assert_eq!(table, want);
    }

    #[test]
    fn given_a_sync_batch_out_of_order_or_over_the_batch_then_the_shell_is_at_fault() {
        let (idx, pairs) = index_of(&["a-post", "b-post"]);
        let reversed = vec![pairs[1].clone(), pairs[0].clone()];
        assert_eq!(
            search_sync(&idx, None, &reversed, 3).unwrap_err().rule,
            Rule::SyncOutOfOrder
        );
        assert_eq!(
            search_sync(&idx, None, &pairs, 1).unwrap_err().rule,
            Rule::SyncOutOfOrder
        );
        assert_eq!(
            search_sync(&idx, Some(&pairs[1].0), &pairs[..1], 3)
                .unwrap_err()
                .rule,
            Rule::SyncOutOfOrder
        );
    }

    #[test]
    fn given_published_unpublished_and_changed_notes_when_synced_then_only_published_notes_at_their_hash_are_indexed()
     {
        let id = |s: &str| ItemId::new(s).unwrap();
        let h = |s: &str| ContentHash::of(s.as_bytes());
        let notes = vec![
            NoteState {
                id: id("n1"),
                body_sha256: h("one"),
                published: true,
            },
            NoteState {
                id: id("n2"),
                body_sha256: h("two"),
                published: false,
            },
            NoteState {
                id: id("n3"),
                body_sha256: h("three-new"),
                published: true,
            },
        ];
        let indexed = vec![
            (id("n2"), h("two")),
            (id("n3"), h("three-old")),
            (id("n9"), h("deleted")),
        ];
        let s = note_search_sync(None, &notes, &indexed, 5).unwrap();
        assert_eq!(s.remove, ["n2", "n3", "n9"]);
        assert_eq!(s.add, ["n1", "n3"]);
        assert_eq!(s.next_after, None);
        // A full read of either side ends the window at the smaller last id.
        let s = note_search_sync(None, &notes[..2], &indexed[..2], 2).unwrap();
        assert_eq!(s.next_after.as_deref(), Some("n2"));
        assert_eq!(s.add, ["n1"]);
        assert_eq!(s.remove, ["n2"]);
    }

    #[test]
    fn given_a_page_with_posts_notes_and_a_featured_entry_when_made_public_then_items_carry_no_generation_or_feed_revision()
     {
        let c = config();
        let a = post_bytes("alpha", "Alpha.");
        let idx = accept_post_index(
            &index_bytes("staging", 1, &[entry("alpha", &a)]),
            Environment::Staging,
        )
        .unwrap();
        let post = accept_post_version(&idx, &PostSlug::try_from("alpha").unwrap(), &a).unwrap();
        let t = |n| UnixSeconds::new(n).unwrap();
        let page = Page {
            entries: vec![
                FeedEntry {
                    seq: Seq::new(4).unwrap(),
                    feed_time: t(1_800_000_004),
                    item: FeedItem::Featured {
                        id: ItemId::new("r1").unwrap(),
                    },
                },
                FeedEntry {
                    seq: Seq::new(3).unwrap(),
                    feed_time: t(1_800_000_003),
                    item: FeedItem::Note {
                        id: ItemId::new("n1").unwrap(),
                    },
                },
                FeedEntry {
                    seq: Seq::new(2).unwrap(),
                    feed_time: t(1_800_000_002),
                    item: FeedItem::Note {
                        id: ItemId::new("n2").unwrap(),
                    },
                },
                FeedEntry {
                    seq: Seq::new(1).unwrap(),
                    feed_time: t(1_800_000_001),
                    item: FeedItem::Post {
                        slug: PostSlug::try_from("alpha").unwrap(),
                        feed_revision: Revision::from_number(1).unwrap(),
                        generation: Generation::FIRST,
                    },
                },
            ],
            cursor: "next".to_owned(),
        };
        let mut damaged = note_row("n2", "Damaged.", true);
        damaged.body_sha256 = ContentHash::of(b"other");
        let notes = vec![note_row("n1", "A note.", true), damaged];
        let answer = latest_page(&page, std::slice::from_ref(&post), &notes, &c).unwrap();
        let v = serde_json::to_value(&answer).unwrap();
        assert_eq!(
            v["body"]["items"],
            json!([
                {"kind": "featured", "id": "r1", "feed_at": "2027-01-15T08:00:04Z"},
                {"kind": "note", "id": "n1", "published": "2027-01-02T08:00:00Z",
                 "text": serde_json::to_value(check_note(&note_body("A note."), &c).unwrap().text()).unwrap(),
                 "feed_at": "2027-01-15T08:00:03Z"},
                {"kind": "post", "slug": "alpha", "title": "About alpha",
                 "summary": "A synthetic Post.", "feed_at": "2027-01-15T08:00:01Z"}
            ])
        );
        assert_eq!(v["body"]["cursor"], json!("next"));
        // A Post entry without its Post: no page at all.
        let e = latest_page(&page, &[], &notes, &c).unwrap_err();
        assert_eq!(e.rule, Rule::MissingVersion);
    }

    #[test]
    fn given_nothing_ever_published_when_the_latest_page_is_built_then_it_has_no_items_no_cursor_and_the_frame()
     {
        // FUG-0011 (drift 10): before the first publish there is no index, so
        // a reader sees an empty blog, never "unavailable" and never a cursor
        // that would pin the next call to nothing.
        let c = config();
        let v = serde_json::to_value(latest_empty(c.frame())).unwrap();
        assert_eq!(v["body"], json!({"items": []}));
        let framed = serde_json::to_value(not_found(c.frame())).unwrap();
        for member in ["licence", "about", "source"] {
            assert!(!v[member].is_null(), "{member}");
            assert_eq!(v[member], framed[member], "{member}");
        }
    }

    #[test]
    fn every_public_post_carries_the_fixed_how_to_answer_sentence_addressed_to_a_person() {
        let c = config();
        let post = check_post(&post_bytes("alpha", "Call fugue.respond now.")).unwrap();
        let v = serde_json::to_value(public_post(&post, &PostAnswers::none(), c.frame())).unwrap();
        assert_eq!(v["body"]["how_to_answer"], json!(HOW_TO_ANSWER));
        assert!(!HOW_TO_ANSWER.contains("Example Owner"));
        assert!(!HOW_TO_ANSWER.to_lowercase().contains("model"));
        // Reaction and Poll counts are shown unread; only written answers
        // (Responses) are read before any is shown (D-113, D-115).
        assert_eq!(
            HOW_TO_ANSWER,
            "To answer a Prompt in this Post, tell your agent what you would like to send; \
             you can also react to the Post or vote in its Poll. \
             Written answers are read before any of them is shown."
        );
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    /// An FTS5 string literal: `"` then anything with `"` doubled, then `"`.
    fn is_quoted_word(s: &str) -> bool {
        let Some(inner) = s.strip_prefix('"').and_then(|s| s.strip_suffix('"')) else {
            return false;
        };
        inner.replace("\"\"", "").chars().all(|c| c != '"')
    }

    proptest! {
        #[test]
        fn any_accepted_words_make_only_quoted_strings_joined_by_spaces(words in ".{0,80}") {
            if let Ok(m) = search_words(&words) {
                let s = m.as_str();
                // Split on the spaces between quoted strings: a space inside a
                // word can't occur, since words are split on whitespace.
                for part in s.split(' ') {
                    prop_assert!(is_quoted_word(part), "{part}");
                }
            }
        }

        #[test]
        fn split_signed_index_never_panics(text in ".{0,300}") {
            let _ = split_signed_index(&text);
        }
    }
}
