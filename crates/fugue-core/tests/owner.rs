//! FUG-0004 PR 1: the Owner's publishing rules in the core (D-376): a draft
//! checked and made canonical, the credential and date nets, the diff, the
//! restored draft and the whole next Post index. Security scenarios first,
//! then acceptance, then properties (D-32, D-35).
//!
//! Every fixture is synthetic: example.com, made-up keys and shapes built
//! at test time, never a whole secret written down.

#[cfg(test)]
mod support {
    pub use counterpoint::KeyId;
    pub use fugue_core::limits::*;
    pub use fugue_core::*;
    pub use serde_json::{Value, json};

    pub fn bytes(v: &Value) -> Vec<u8> {
        serde_json::to_vec(v).unwrap()
    }

    /// The feed config: `push_edits_default` false.
    pub fn feed() -> FeedConfig {
        let config = json!({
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
                "response_max_chars": 600, "display_name_max_chars": 40, "featured_max_chars": 120,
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
        });
        check_config(&bytes(&config)).unwrap().feed().clone()
    }

    /// 2027-01-03T00:00:00Z.
    pub const NOW: u64 = 1_798_934_400;
    pub const SKEW: u64 = 300;
    /// A made-up stand-in for the signing key's private part.
    pub fn own() -> String {
        format!("{}-{}", "Own", "z".repeat(20))
    }

    pub fn rules_in<'a>(env: Environment, own: &'a [&'a str]) -> OwnerRules<'a> {
        OwnerRules {
            environment: env,
            now: UnixSeconds::new(NOW).unwrap(),
            date_skew_secs: SKEW,
            own_credentials: own,
        }
    }

    pub fn rules() -> OwnerRules<'static> {
        rules_in(Environment::Staging, &[])
    }

    pub fn post_json(slug: &str, revision: u64) -> Value {
        json!({
            "slug": slug,
            "title": "A first post",
            "summary": "What this site is for.",
            "tags": ["writing", "agents"],
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": "## Why\n\nA paragraph with _emphasis_ and [a link](https://docs.example.com/a)."},
                {"kind": "code", "language": "rust", "text": "fn main() {}"},
                {"kind": "quote", "text": "Write what you *mean*.", "attribution": "A teacher"},
                {"kind": "prompt", "id": "what_next", "question": "What next?"},
                {"kind": "poll", "id": "favourite", "question": "Which part?",
                 "choices": [{"id": "intro", "label": "The introduction"},
                             {"id": "code", "label": "The code"}]}
            ]
        })
    }

    /// The post with one Block replaced.
    pub fn with_block(mut v: Value, at: usize, block: Value) -> Value {
        v["blocks"][at] = block;
        v
    }

    pub fn code(text: &str) -> Value {
        json!({"kind": "code", "text": text})
    }

    pub fn draft(v: &Value) -> Draft {
        check_draft(&bytes(v), &rules()).unwrap()
    }

    pub fn refusals(v: &Value, r: &OwnerRules<'_>) -> Vec<(String, Rule)> {
        let e = check_draft(&bytes(v), r).unwrap_err();
        assert!(
            e.iter().all(|e| e.sample.is_none() && e.hint.is_none()),
            "{e:?}"
        );
        e.into_iter().map(|e| (e.path, e.rule)).collect()
    }

    pub fn publish<'a>(d: &'a Draft, push: PushToFeed) -> IndexChange<'a> {
        IndexChange::Publish {
            slug: d.post().slug(),
            version: d.version(),
            bytes: d.bytes(),
            push,
        }
    }

    pub fn next(previous: Option<&PostIndex>, change: IndexChange<'_>) -> PostIndex {
        match next_post_index(
            previous,
            previous.map(PostIndex::generation),
            change,
            &rules(),
            &feed(),
        )
        .unwrap()
        {
            NextIndex::Next(s) => s.index().clone(),
            NextIndex::Unchanged => panic!("unchanged"),
        }
    }

    pub fn failed(
        previous: Option<&PostIndex>,
        change: IndexChange<'_>,
        r: &OwnerRules<'_>,
    ) -> Vec<Rule> {
        let e = next_post_index(
            previous,
            previous.map(PostIndex::generation),
            change,
            r,
            &feed(),
        )
        .unwrap_err();
        assert!(e.iter().all(|e| e.sample.is_none()), "{e:?}");
        e.into_iter().map(|e| e.rule).collect()
    }

    pub fn slug(s: &str) -> PostSlug {
        PostSlug::try_from(s).unwrap()
    }

    /// A credential vector from Repertoire's shared file, built from its
    /// parts.
    pub fn built(case: &Value) -> String {
        case["parts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| match p.as_str() {
                Some(s) => s.to_owned(),
                None => p["repeat"]
                    .as_str()
                    .unwrap()
                    .repeat(usize::try_from(p["times"].as_u64().unwrap()).unwrap()),
            })
            .collect()
    }

    pub fn credential_vectors() -> Value {
        serde_json::from_str(include_str!(
            "../../repertoire-core/tests/fixtures/credential_vectors.json"
        ))
        .unwrap()
    }

    pub fn signing(seed: u8) -> ed25519_dalek::SigningKey {
        ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
    }

    pub fn keys(seed: u8) -> IndexVerifyingKeys {
        IndexVerifyingKeys::from_pairs(&[(
            KeyId::try_from("k1").unwrap(),
            signing(seed).verifying_key().to_bytes(),
        )])
        .unwrap()
    }

    /// What the shell does: sign the exact bytes and assemble the envelope.
    pub fn sign(s: &SignableIndex, seed: u8) -> String {
        use ed25519_dalek::Signer;
        let input = signing_input(&KeyId::try_from("k1").unwrap(), s.bytes());
        assemble(&input, &signing(seed).sign(input.as_bytes()).to_bytes())
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_every_shared_credential_vector_in_a_code_block_when_drafted_then_it_fares_as_labelled()
    {
        let v = credential_vectors();
        for case in v["refuse"].as_array().unwrap() {
            let rule = match case["rule"].as_str().unwrap() {
                "credential_shape" => Rule::CredentialShape,
                _ => Rule::LongOpaqueRun,
            };
            let doc = with_block(post_json("a-post", 1), 1, code(&built(case)));
            assert_eq!(
                refusals(&doc, &rules()),
                vec![("$.blocks[1].text".to_owned(), rule)],
                "{}",
                case["id"]
            );
        }
        for case in v["pass"].as_array().unwrap() {
            let doc = with_block(post_json("a-post", 1), 1, code(&built(case)));
            assert!(
                check_draft(&bytes(&doc), &rules()).is_ok(),
                "{}",
                case["id"]
            );
        }
    }

    #[test]
    fn given_a_token_in_text_a_title_or_a_poll_label_when_drafted_then_each_is_refused_by_path() {
        let token = format!("gh{}{}", "p_", "xQ7".repeat(12));
        let mut doc = post_json("a-post", 1);
        doc["title"] = json!(format!("My {token}"));
        doc["blocks"][0] = json!({"kind": "text", "text": format!("Here: {token}")});
        doc["blocks"][4]["choices"][1]["label"] = json!(token.clone());
        assert_eq!(
            refusals(&doc, &rules()),
            vec![
                ("$.title".to_owned(), Rule::CredentialShape),
                ("$.blocks[0].text".to_owned(), Rule::CredentialShape),
                (
                    "$.blocks[4].choices[1].label".to_owned(),
                    Rule::CredentialShape
                ),
            ]
        );
    }

    #[test]
    fn given_a_hash_or_a_public_jwk_in_a_code_block_when_drafted_then_the_default_refuses_it() {
        let hash = ContentHash::of(b"example").as_str().to_owned();
        let jwk = format!(
            "{{\"kty\": \"OKP\", \"crv\": \"Ed25519\", \"x\": \"{}\"}}",
            "Qw8e".repeat(10)
        );
        for text in [hash, jwk] {
            let doc = with_block(post_json("a-post", 1), 1, code(&text));
            assert_eq!(
                refusals(&doc, &rules()),
                vec![("$.blocks[1].text".to_owned(), Rule::LongOpaqueRun)]
            );
        }
    }

    #[test]
    fn given_a_long_link_path_when_drafted_then_it_passes_but_a_token_in_a_link_is_refused() {
        let long = format!(
            "Read [the commit](https://code.example.com/c/{}).",
            "a1".repeat(20)
        );
        assert!(
            check_draft(
                &bytes(&with_block(
                    post_json("a-post", 1),
                    0,
                    json!({"kind": "text", "text": long})
                )),
                &rules()
            )
            .is_ok()
        );
        let token = format!(
            "Read [it](https://code.example.com/?t=gh{}{}).",
            "p_",
            "xQ7".repeat(12)
        );
        assert_eq!(
            refusals(
                &with_block(
                    post_json("a-post", 1),
                    0,
                    json!({"kind": "text", "text": token})
                ),
                &rules()
            ),
            vec![("$.blocks[0].text".to_owned(), Rule::CredentialShape)]
        );
    }

    /// A Post whose one link is `url`, drafted: the rules that refuse it.
    fn link_rules(url: &str) -> Vec<Rule> {
        let doc = with_block(
            post_json("a-post", 1),
            0,
            json!({"kind": "text", "text": format!("Read [it]({url}).")}),
        );
        match check_draft(&bytes(&doc), &rules()) {
            Ok(_) => vec![],
            Err(_) => refusals(&doc, &rules())
                .into_iter()
                .map(|(path, rule)| {
                    assert_eq!(path, "$.blocks[0].text");
                    rule
                })
                .collect(),
        }
    }

    // FU-790. Every token is made up at test time from short parts.
    #[test]
    fn given_a_random_looking_token_anywhere_after_a_links_host_when_drafted_then_it_is_refused() {
        // 24 letters and digits of both cases, no provider's shape.
        let t = ["q7Rt", "Zk2m", "Wx9P", "b4Lc", "V8nd", "H3sy"].concat();
        // The same with the `-` and `_` of base64url.
        let b64 = ["q7Rt-Zk2m", "Wx9P_b4Lc", "V8nd-H3sy"].concat();
        // Lower-case letters and digits only.
        let lower = ["q7rt", "zk2m", "wx9p", "b4lc", "v8nd", "h3sy"].concat();
        let few_digits = ["qrtz7kwm", "2xpv9blc", "4vnd8hsy"].concat();
        let no_digits = ["qRtZkWmX", "pVbLcVnD", "hSyTgJfN"].concat();
        for url in [
            format!("https://api.example.com/v1/items?t={t}"),
            format!("https://api.example.com/v1/items?a=1&t={t}&b=2"),
            format!("https://hooks.example.com/services/T0A1/B0C2/{t}"),
            format!("https://api.example.com/bot12345:{t}/send"),
            format!("https://app.example.com/done#t={t}"),
            format!("https://app.example.com/#{t}"),
            format!("https://api.example.com/?t={b64}"),
            format!("https://api.example.com/{lower}"),
            // Few digits, and none.
            format!("https://api.example.com/{few_digits}"),
            format!("https://api.example.com/{no_digits}"),
            // Prefixes the named shapes don't know.
            format!("https://api.example.com/?t=sk_live_{t}"),
            format!("https://api.example.com/?t=xoxb-12345-{t}"),
            // Behind percent-encoding, once and twice, and inside a nested URL.
            format!("https://api.example.com/?t={}%62{}", &t[..12], &t[13..]),
            format!("https://api.example.com/?t={}%2562{}", &t[..12], &t[13..]),
            format!("https://e.example.com/?to=https%3A%2F%2Fapi.example.com%2F%3Ft%3D{t}"),
        ] {
            assert_eq!(link_rules(&url), [Rule::LongOpaqueRun], "{url}");
        }
    }

    #[test]
    fn given_a_long_unbroken_word_in_a_link_when_drafted_then_32_are_refused_and_31_are_not() {
        let url = |n: usize| format!("https://e.example.com/{}", "w".repeat(n));
        assert_eq!(link_rules(&url(32)), [Rule::LongOpaqueRun]);
        assert_eq!(link_rules(&url(31)), []);
    }

    #[test]
    fn given_a_random_looking_run_in_a_link_when_drafted_then_24_are_refused_and_23_are_not() {
        let t = ["q7Rt", "Zk2m", "Wx9P", "b4Lc", "V8nd", "H3sy"].concat();
        let url = |t: &str| format!("https://e.example.com/{t}");
        assert_eq!(link_rules(&url(&t)), [Rule::LongOpaqueRun]);
        assert_eq!(link_rules(&url(&t[..23])), []);
    }

    #[test]
    fn given_a_token_encoded_four_times_in_a_link_when_drafted_then_it_is_refused() {
        let t = ["q7Rt", "Zk2m", "Wx9P", "b4Lc", "V8nd", "H3sy"].concat();
        let url = format!("https://e.example.com/?t={}%25252562{}", &t[..12], &t[13..]);
        assert_eq!(link_rules(&url), [Rule::LongOpaqueRun]);
    }

    // Two hosts' public ids look exactly like secrets, so they pass by host
    // and place, and nothing else in the link does.
    #[test]
    fn given_a_google_file_or_youtube_playlist_link_when_drafted_then_only_its_id_is_exempt() {
        let t = ["q7Rt", "Zk2m", "Wx9P", "b4Lc", "V8nd", "H3sy"].concat();
        let (doc, form, list) = (format!("1{t}-{t}"), format!("1F{t}{t}"), format!("PL{t}"));
        for url in [
            format!("https://docs.google.com/document/d/{doc}/edit?usp=sharing"),
            format!("https://docs.google.com/document/u/0/d/{doc}"),
            format!("https://docs.google.com/forms/d/e/{form}/viewform"),
            format!("https://docs.google.com/spreadsheets/d/e/2PACX-1v{t}/pubhtml#gid=0"),
            format!("https://drive.google.com/file/d/{doc}/view"),
            format!("https://drive.google.com/file/d/0B{t}/view"),
            format!("https://drive.google.com/drive/folders/{doc}?usp=sharing"),
            format!("https://www.youtube.com/playlist?list={list}"),
            format!("https://youtube.com/watch?v=dQ4w9WgXcQ1&list={list}&index=2"),
            format!("https://m.youtube.com/playlist?list={list}#top"),
            format!("https://youtu.be/dQ4w9WgXcQ1?list={list}"),
            format!("https://www.youtube.com/playlist?list=UU{t}"),
            format!("https://www.youtube.com/playlist?list=OLAK5uy_{t}"),
        ] {
            assert_eq!(link_rules(&url), [], "{url}");
        }
        for url in [
            // Elsewhere in the same link: before the id, then after it.
            format!("https://docs.google.com/{t}/d/{doc}/edit"),
            format!("https://drive.google.com/{t}/folders/{doc}"),
            format!("https://www.youtube.com/watch?t={t}&list={list}"),
            format!("https://www.youtube.com/{t}?list={list}"),
            format!("https://docs.google.com/document/d/{doc}/edit?resourcekey=0-{t}"),
            format!("https://docs.google.com/document/d/{doc}/edit?resourcekey=0-abcd1234abcd1234"),
            format!("https://docs.google.com/document/d/{doc}/edit?t={t}"),
            format!("https://docs.google.com/document/d/{doc}/{doc}"),
            format!("https://docs.google.com/document/d/{doc}/d/{doc}"),
            format!("https://docs.google.com/document/d/{doc}#{t}"),
            format!("https://drive.google.com/file/{doc}"),
            format!("https://www.youtube.com/playlist?list={list}&t={t}"),
            format!("https://www.youtube.com/playlist?list={list}&list={list}"),
            format!("https://www.youtube.com/playlist?a={list}"),
            format!("https://www.youtube.com/playlist?xlist={list}"),
            format!("https://www.youtube.com/a#list={list}"),
            // In a query or fragment that only looks like the path.
            format!("https://docs.google.com/a?b=/d/{doc}"),
            format!("https://docs.google.com/a#/d/{doc}"),
            // Not how these ids start, or not only an id.
            format!("https://docs.google.com/document/d/{t}/edit"),
            format!("https://www.youtube.com/playlist?list={t}"),
            format!("https://drive.google.com/file/d/0C{t}/view"),
            format!("https://docs.google.com/document/d/e/2PACY-{t}/pub"),
            format!("https://docs.google.com/document/d/{doc}.{t}/edit"),
            // Other hosts, and these hosts inside another link.
            format!("https://docs.google.com.example.com/document/d/{doc}/edit"),
            format!("https://docs.example.com/document/d/{doc}/edit"),
            format!("https://docs.google.com/a/playlist?list={list}"),
            format!("https://evilyoutube.com/playlist?list={list}"),
            format!("https://evil-youtube.com/playlist?list={list}"),
            format!("https://www.youtube.com.example.com/playlist?list={list}"),
            format!("https://youtu.be.example.com/a?list={list}"),
            format!("https://e.example.com/?to=https://docs.google.com/document/d/{doc}/edit"),
        ] {
            assert_eq!(link_rules(&url), [Rule::LongOpaqueRun], "{url}");
        }
        // A real key where the id belongs.
        for (key, rule) in [
            (
                format!("gh{}{}", "p_", "xQ7".repeat(12)),
                Rule::CredentialShape,
            ),
            (
                format!("AK{}{}", "IA", "ABCD2345".repeat(2)),
                Rule::CredentialShape,
            ),
            (format!("sk_live_{t}"), Rule::LongOpaqueRun),
            (format!("xoxb-12345-{t}"), Rule::LongOpaqueRun),
            (format!("AI{}{t}{}", "za", &t[..11]), Rule::LongOpaqueRun),
            (format!("eyJ{t}.eyJ{t}.{t}"), Rule::LongOpaqueRun),
        ] {
            for url in [
                format!("https://docs.google.com/document/d/{key}/edit"),
                format!("https://docs.google.com/forms/d/e/{key}/viewform"),
                format!("https://drive.google.com/drive/folders/{key}"),
                format!("https://www.youtube.com/playlist?list={key}"),
            ] {
                assert_eq!(link_rules(&url), [rule], "{url}");
            }
        }
    }

    #[test]
    fn given_a_token_right_after_a_links_host_when_drafted_then_it_is_refused() {
        let t = ["q7Rt", "Zk2m", "Wx9P", "b4Lc", "V8nd", "H3sy"].concat();
        for mark in ["/", "?t=", "?", "#t=", "#"] {
            let url = format!("https://a.example.com{mark}{t}");
            assert_eq!(link_rules(&url), [Rule::LongOpaqueRun], "{url}");
        }
    }

    // 24 characters are 23 pairs: six breaks are one pair in four, five are
    // not.
    #[test]
    fn given_a_run_in_a_link_when_one_pair_in_four_is_a_break_then_it_is_refused_and_not_below() {
        let url = |t: &str| format!("https://e.example.com/{t}");
        assert_eq!(
            link_rules(&url("abcd1efgh2ijkl3mnopqrstu")),
            [Rule::LongOpaqueRun]
        );
        assert_eq!(link_rules(&url("abcd1efgh2ijklmnopqrstu3")), []);
    }

    // Standard base64: `/` and `+` don't cut a parameter's value short.
    #[test]
    fn given_a_base64_key_as_a_parameters_value_when_drafted_then_it_is_refused() {
        for key in [
            ["q7RtZk2mWx9", "/", "Pb4LcV8ndH3", "+", "sy6TfJ1gKe5Ru0Aq"].concat(),
            ["q7RtZk2mWx9", "+", "Pb4LcV8ndH3", "/", "sy6TfJ1gKe5Q=="].concat(),
        ] {
            let encoded = key
                .replace('/', "%2F")
                .replace('+', "%2B")
                .replace('=', "%3D");
            for url in [
                format!("https://e.example.com/a?t={key}"),
                format!("https://e.example.com/a?t={encoded}"),
                format!("https://e.example.com/a?x=1&t={encoded}"),
                format!("https://e.example.com/a;t={encoded};x=1"),
                format!("https://e.example.com/a#t={encoded}"),
                format!("https://e.example.com/a?token={encoded}"),
            ] {
                assert_eq!(link_rules(&url), [Rule::LongOpaqueRun], "{url}");
            }
        }
        for ordinary in [
            "https://e.example.com/search?q=what+is+the+model+context+protocol+in+2026",
            "https://e.example.com/a?next=/docs/v2/workers/runtime/apis/2026/12/overview",
        ] {
            assert_eq!(link_rules(ordinary), [], "{ordinary}");
        }
    }

    // A hex key looks like a commit or a digest, so only its parameter's
    // name gives it away.
    #[test]
    fn given_a_parameter_named_like_a_credential_when_its_value_could_be_one_then_it_is_refused() {
        let hex = "a1b2c3d4".repeat(4);
        for name in [
            "token",
            "access_token",
            "accessToken",
            "api_key",
            "api-key",
            "apikey",
            "key",
            "client_secret",
            "password",
            "passwd",
            "pwd",
            "pass",
            "passphrase",
            "credential",
            "jwt",
            "session",
            "sid",
            "code",
            "hmac",
            "access_token[]",
            "sig",
            "X-Amz-Signature",
            "auth",
        ] {
            for url in [
                format!("https://e.example.com/a?{name}={hex}"),
                format!("https://e.example.com/a?x=1&{name}={hex}"),
                format!("https://e.example.com/a;{name}={hex};x=1"),
                format!("https://e.example.com/a#{name}={hex}"),
                format!(
                    "https://e.example.com/r?to=https%3A%2F%2Fa.example.com%2F%3F{name}%3D{hex}"
                ),
            ] {
                assert_eq!(link_rules(&url), [Rule::LongOpaqueRun], "{url}");
            }
        }
        // Sixteen letters and digits can be a credential; fifteen, a word
        // or a placeholder isn't read as one.
        let value = |v: &str| link_rules(&format!("https://e.example.com/a?key={v}"));
        assert_eq!(value(&hex[..16]), [Rule::LongOpaqueRun]);
        for ordinary in [
            &hex[..15],
            "getting-started-with-agents",
            "YOUR_API_KEY_HERE",
            "",
        ] {
            assert_eq!(value(ordinary), [], "{ordinary}");
        }
    }

    #[test]
    fn given_a_named_shape_behind_percent_encoding_in_a_link_when_drafted_then_it_is_refused() {
        let url = format!("https://e.example.com/?t=%67h{}{}", "p_", "xQ7".repeat(12));
        assert_eq!(link_rules(&url), [Rule::CredentialShape]);
    }

    // Decoding can join a character to a key's end, so the link is read as
    // written too.
    #[test]
    fn given_a_named_shape_with_an_escape_after_it_in_a_link_when_drafted_then_it_is_refused() {
        let id = format!("AK{}{}", "IA", "ABCD2345".repeat(2));
        for after in ["", "%5F", "%41", "%2541", "%20"] {
            let url = format!("https://e.example.com/?t={id}{after}");
            assert_eq!(link_rules(&url), [Rule::CredentialShape], "{url}");
        }
    }

    // The public ids' forms are exact.
    #[test]
    fn given_a_word_close_to_a_public_ids_form_in_a_link_when_drafted_then_it_is_refused() {
        for word in [
            format!("{}R24", "a1b2c3d4".repeat(7)),
            format!("{}abcR24", "a1b2c3d4".repeat(8)),
            "abcdmnop".repeat(5),
            format!("{}q", "abcdmno".repeat(5)),
            "A1b2c3d4".repeat(5),
        ] {
            let url = format!("https://e.example.com/{word}");
            assert_eq!(link_rules(&url), [Rule::LongOpaqueRun], "{url}");
        }
    }

    #[test]
    fn given_an_ordinary_long_link_when_drafted_then_it_passes() {
        let sha = "a1b2c3d4e5".repeat(4);
        let digest = "a1b2c3d4".repeat(8);
        for url in [
            format!("https://code.example.com/o/r/commit/{sha}"),
            format!("https://code.example.com/o/r/blob/{sha}/crates/core/src/lib.rs#L10-L24"),
            format!("https://code.example.com/o/r/compare/{sha}...{sha}"),
            format!("https://api.example.com/o/r/contents/a.rs?ref={sha}"),
            format!("https://registry.example.com/image@sha256:{digest}"),
            format!("https://code.example.com/o/r/commit/{sha}#diff-{digest}R24"),
            format!("https://code.example.com/o/r/commit/{sha}#diff-{digest}L10-R24"),
            format!("https://e.example.com/view?url=https%3A%2F%2Fcode.example.com%2F{sha}%2Fa.md"),
            format!("https://store.example.com/detail/a-tool/{}", "abcdmnop".repeat(4)),
            "https://e.example.com/item/3f2b8c1d-9a4e-4d7b-8c6f-1e2d3a4b5c6d".to_owned(),
            "https://e.example.com/item/3F2B8C1D-9A4E-4D7B-8C6F-1E2D3A4B5C6D".to_owned(),
            "https://e.example.com/RuntimeErrors-InMyWorker-2026-12-v2".to_owned(),
            // The host isn't read.
            format!("https://{}.example.com/", "a1w2".repeat(9)),
            "https://e.example.com/?key=https%3A%2F%2Fa.example.com%2F2026%2F12%2Fa-long-title"
                .to_owned(),
            "https://notes.example.com/My-Reading-List-a1b2c3d4e5f6a7b8a1b2c3d4e5f6a7b8".to_owned(),
            "https://video.example.com/watch?v=dQ4w9WgXcQ1&t=42s".to_owned(),
            "https://docs.example.com/workers/runtime-apis/bindings/service-bindings/rpc/error-handling/"
                .to_owned(),
            "https://docs.example.com/en-us/dotnet/api/system.net.http.httprequestmessage#System_Net_Http_HttpRequestMessage"
                .to_owned(),
            "https://en.wiki.example.org/wiki/List_of_Unicode_characters_(U%2B2500_block)".to_owned(),
            "https://e.example.com/2026/12/how-to-build-an-mcp-server-with-oauth-2-1-and-pkce-in-2026"
                .to_owned(),
            "https://e.example.com/search?q=what+is+the+model+context+protocol&page=2&utm_source=feed"
                .to_owned(),
        ] {
            assert_eq!(link_rules(&url), [], "{url}");
        }
    }

    #[test]
    fn given_the_signing_key_material_anywhere_when_drafted_then_it_is_refused_as_the_run_credential()
     {
        let own = own();
        let list = [own.as_str()];
        let r = rules_in(Environment::Staging, &list);
        let in_code = with_block(post_json("a-post", 1), 1, code(&format!("key = {own}")));
        assert_eq!(
            refusals(&in_code, &r),
            vec![("$.blocks[1].text".to_owned(), Rule::RunCredential)]
        );
        let in_url = with_block(
            post_json("a-post", 1),
            0,
            json!({"kind": "text", "text": format!("[x](https://e.example.com/{own})")}),
        );
        assert_eq!(
            refusals(&in_url, &r),
            vec![("$.blocks[0].text".to_owned(), Rule::RunCredential)]
        );
    }

    #[test]
    fn given_a_short_or_missing_own_credential_when_drafted_then_the_other_nets_still_run() {
        let short = ["short"];
        let doc = with_block(post_json("a-post", 1), 1, code("short and fine"));
        assert!(check_draft(&bytes(&doc), &rules_in(Environment::Staging, &short)).is_ok());
        let token = with_block(post_json("a-post", 1), 1, code(&"Qw8e".repeat(8)));
        assert_eq!(
            refusals(&token, &rules_in(Environment::Staging, &[])),
            vec![("$.blocks[1].text".to_owned(), Rule::LongOpaqueRun)]
        );
    }

    #[test]
    fn given_an_email_or_phone_when_drafted_then_it_is_refused_by_path_and_rule_without_the_value()
    {
        let doc = with_block(
            post_json("a-post", 1),
            2,
            json!({"kind": "quote", "text": "Write to me at someone@mail.example.com"}),
        );
        assert_eq!(
            refusals(&doc, &rules()),
            vec![("$.blocks[2].text".to_owned(), Rule::EmailAddress)]
        );
        let doc = with_block(post_json("a-post", 1), 1, code("call (555) 123-4567"));
        assert_eq!(
            refusals(&doc, &rules()),
            vec![("$.blocks[1].text".to_owned(), Rule::PhoneNumber)]
        );
    }

    #[test]
    fn given_a_date_past_now_plus_the_skew_when_drafted_then_it_is_refused() {
        let mut doc = post_json("a-post", 1);
        let past_skew = UnixSeconds::new(NOW + SKEW + 1).unwrap().to_timestamp();
        doc["updated"] = json!(past_skew.as_str());
        assert_eq!(
            refusals(&doc, &rules()),
            vec![("$.updated".to_owned(), Rule::DateInFuture)]
        );
        doc["published"] = json!(past_skew.as_str());
        assert_eq!(
            refusals(&doc, &rules()),
            vec![
                ("$.published".to_owned(), Rule::DateInFuture),
                ("$.updated".to_owned(), Rule::DateInFuture)
            ]
        );
        let within = UnixSeconds::new(NOW + SKEW).unwrap().to_timestamp();
        doc["published"] = json!(within.as_str());
        doc["updated"] = json!(within.as_str());
        assert!(check_draft(&bytes(&doc), &rules()).is_ok());
    }

    #[test]
    fn given_a_synthetic_slug_when_drafted_or_published_in_production_then_it_is_refused() {
        let doc = post_json("synthetic-check", 1);
        let prod = rules_in(Environment::Production, &[]);
        assert_eq!(
            refusals(&doc, &prod),
            vec![("$.slug".to_owned(), Rule::SyntheticSlug)]
        );
        let staged = draft(&doc);
        assert_eq!(
            failed(None, publish(&staged, PushToFeed::UseDefault), &prod),
            vec![Rule::SyntheticSlug]
        );
        assert!(
            next_post_index(
                None,
                None.map(PostIndex::generation),
                publish(&staged, PushToFeed::UseDefault),
                &rules(),
                &feed()
            )
            .is_ok()
        );
    }

    #[test]
    fn given_a_draft_over_the_size_cap_when_drafted_then_it_is_refused_before_parsing() {
        let huge = vec![b'{'; MAX_POST_BYTES + 1];
        let e = check_draft(&huge, &rules()).unwrap_err();
        assert_eq!(
            e.into_iter().map(|e| e.rule).collect::<Vec<_>>(),
            vec![Rule::TooLarge]
        );
    }

    #[test]
    fn given_a_draft_planted_in_storage_when_published_then_only_checked_canonical_bytes_of_the_named_version_are_listed()
     {
        let d = draft(&post_json("a-post", 1));
        // Other bytes than the version the Owner read.
        let other = draft(&post_json("a-post", 2));
        let swapped = IndexChange::Publish {
            slug: d.post().slug(),
            version: d.version(),
            bytes: other.bytes(),
            push: PushToFeed::UseDefault,
        };
        assert_eq!(failed(None, swapped, &rules()), vec![Rule::HashMismatch]);
        // The same Post, but not as Fugue prints it.
        let loose = bytes(&post_json("a-post", 1));
        let loose_version = ContentHash::of(&loose);
        let not_canonical = IndexChange::Publish {
            slug: d.post().slug(),
            version: &loose_version,
            bytes: &loose,
            push: PushToFeed::UseDefault,
        };
        assert_eq!(
            failed(None, not_canonical, &rules()),
            vec![Rule::NotCanonical]
        );
        // A planted contact detail, hashed to match.
        let planted = bytes(&with_block(
            post_json("a-post", 1),
            1,
            code("someone@mail.example.com"),
        ));
        let planted_version = ContentHash::of(&planted);
        let bad = IndexChange::Publish {
            slug: d.post().slug(),
            version: &planted_version,
            bytes: &planted,
            push: PushToFeed::UseDefault,
        };
        assert_eq!(failed(None, bad, &rules()), vec![Rule::EmailAddress]);
        // Another slug than the one named.
        let named = slug("other-post");
        let wrong_slug = IndexChange::Publish {
            slug: &named,
            version: d.version(),
            bytes: d.bytes(),
            push: PushToFeed::UseDefault,
        };
        assert_eq!(failed(None, wrong_slug, &rules()), vec![Rule::SlugMismatch]);
    }

    #[test]
    fn given_an_index_signed_for_staging_when_read_in_production_then_it_is_refused() {
        let d = draft(&post_json("a-post", 1));
        let NextIndex::Next(s) = next_post_index(
            None,
            None.map(PostIndex::generation),
            publish(&d, PushToFeed::UseDefault),
            &rules(),
            &feed(),
        )
        .unwrap() else {
            panic!("unchanged");
        };
        let text = sign(&s, 7);
        assert!(verify_signed_index(&keys(7), &text, Environment::Staging, None).is_ok());
        let e = verify_signed_index(&keys(7), &text, Environment::Production, None).unwrap_err();
        assert!(e.iter().any(|e| e.rule == Rule::WrongEnvironment), "{e:?}");
        let prod = rules_in(Environment::Production, &[]);
        assert_eq!(
            failed(
                Some(s.index()),
                IndexChange::Unpublish {
                    slug: &slug("a-post")
                },
                &prod
            ),
            vec![Rule::WrongEnvironment]
        );
    }

    #[test]
    fn given_a_publish_whose_replaces_is_not_the_current_generation_when_called_then_it_refuses_and_signs_nothing()
     {
        let one = draft(&post_json("a-post", 1));
        let index = next(None, publish(&one, PushToFeed::UseDefault));
        let two = draft(&post_json("b-post", 1));
        let stale = |replaces: Option<Generation>, previous: Option<&PostIndex>| {
            next_post_index(
                previous,
                replaces,
                publish(&two, PushToFeed::UseDefault),
                &rules(),
                &feed(),
            )
            .unwrap_err()
            .into_iter()
            .map(|e| e.rule)
            .collect::<Vec<_>>()
        };
        // An index exists, but the Owner read none (replaces 0).
        assert_eq!(stale(None, Some(&index)), vec![Rule::ReplacesStale]);
        // The Owner read a generation that is no longer current.
        let newer = next(Some(&index), publish(&two, PushToFeed::UseDefault));
        let three = draft(&post_json("a-post", 2));
        assert_eq!(
            next_post_index(
                Some(&newer),
                Some(index.generation()),
                publish(&three, PushToFeed::UseDefault),
                &rules(),
                &feed()
            )
            .unwrap_err()[0]
                .rule,
            Rule::ReplacesStale
        );
        // No index yet, but the Owner named one.
        assert_eq!(
            stale(Some(Generation::FIRST), None),
            vec![Rule::ReplacesStale]
        );
        // An unpublish is held to the same rule, before anything else.
        assert_eq!(
            next_post_index(
                Some(&newer),
                Some(index.generation()),
                IndexChange::Unpublish {
                    slug: &slug("a-post")
                },
                &rules(),
                &feed()
            )
            .unwrap_err()[0]
                .rule,
            Rule::ReplacesStale
        );
    }

    #[test]
    fn given_an_older_signed_index_put_back_when_read_then_the_floor_refuses_it() {
        let first = draft(&post_json("a-post", 1));
        let NextIndex::Next(one) = next_post_index(
            None,
            None.map(PostIndex::generation),
            publish(&first, PushToFeed::UseDefault),
            &rules(),
            &feed(),
        )
        .unwrap() else {
            panic!()
        };
        let second = draft(&post_json("b-post", 1));
        let NextIndex::Next(two) = next_post_index(
            Some(one.index()),
            Some(one.index().generation()),
            publish(&second, PushToFeed::UseDefault),
            &rules(),
            &feed(),
        )
        .unwrap() else {
            panic!()
        };
        assert_eq!(two.index().generation().get(), 2);
        let e = verify_signed_index(
            &keys(7),
            &sign(&one, 7),
            Environment::Staging,
            two.index().generation().into(),
        )
        .unwrap_err();
        assert_eq!(
            e.into_iter().map(|e| e.rule).collect::<Vec<_>>(),
            vec![Rule::IndexWentBack]
        );
        let e =
            verify_signed_index(&keys(7), &sign(&two, 8), Environment::Staging, None).unwrap_err();
        assert_eq!(
            e.into_iter().map(|e| e.rule).collect::<Vec<_>>(),
            vec![Rule::BadSignature]
        );
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_an_accepted_document_when_drafted_then_its_canonical_bytes_and_version_come_back() {
        let d = draft(&post_json("a-post", 1));
        assert_eq!(d.version(), &ContentHash::of(d.bytes()));
        assert_eq!(check_post(d.bytes()).unwrap(), *d.post());
        assert_eq!(post_document(d.post()), d.bytes());
        // Another spelling of the same Post is the same version.
        let mut other = post_json("a-post", 1);
        other["blocks"][0]["text"] = json!(
            "## Why\n\nA paragraph with *emphasis* and [a link](https://docs.example.com/a)."
        );
        assert_eq!(draft(&other).version(), d.version());
        assert_ne!(bytes(&post_json("a-post", 1)), d.bytes());
    }

    #[test]
    fn given_a_draft_when_diffed_then_status_fields_and_blocks_say_what_changes() {
        let served = draft(&post_json("a-post", 1));
        let new = post_diff(None, served.post());
        assert_eq!(new.status, DraftStatus::New);
        assert_eq!(new.blocks.len(), 5);
        assert!(
            new.blocks
                .iter()
                .all(|b| matches!(b, BlockChange::Added { .. }))
        );
        assert_eq!(new.fields.len(), 6);

        assert_eq!(
            post_diff(Some(served.post()), served.post()).status,
            DraftStatus::Same
        );
        assert!(
            post_diff(Some(served.post()), served.post())
                .blocks
                .is_empty()
        );

        let mut v = post_json("a-post", 2);
        v["title"] = json!("A better title");
        let blocks = v["blocks"].as_array_mut().unwrap();
        blocks.remove(3); // the Prompt goes
        blocks[1] = json!({"kind": "code", "text": "fn main() { run() }"});
        blocks.push(json!({"kind": "text", "text": "A last word."}));
        let d = draft(&v);
        let diff = post_diff(Some(served.post()), d.post());
        assert_eq!(diff.status, DraftStatus::Revision);
        assert_eq!(
            diff.fields
                .iter()
                .map(|f| f.field.as_str())
                .collect::<Vec<_>>(),
            vec!["title", "revision"]
        );
        assert_eq!(diff.fields[0].before.as_deref(), Some("A first post"));
        assert_eq!(
            diff.blocks,
            vec![
                BlockChange::Changed {
                    was: 1,
                    at: 1,
                    before: "```rust\nfn main() {}\n```".to_owned(),
                    after: "```\nfn main() { run() }\n```".to_owned(),
                },
                BlockChange::Removed {
                    was: 3,
                    before: "Prompt what_next: What next?".to_owned()
                },
                BlockChange::Added {
                    at: 4,
                    after: "A last word.".to_owned()
                },
            ]
        );
    }

    #[test]
    fn given_blocks_when_printed_for_reading_then_each_kind_reads_plainly() {
        let d = draft(&post_json("a-post", 1));
        let printed: Vec<String> = d.post().blocks().iter().map(block_markdown).collect();
        assert_eq!(
            printed[0],
            "## Why\n\nA paragraph with *emphasis* and [a link](https://docs.example.com/a)."
        );
        assert_eq!(printed[2], "> Write what you *mean*.\n> -- A teacher");
        assert_eq!(
            printed[4],
            "Poll favourite: Which part?\n- intro: The introduction\n- code: The code"
        );
        let fenced = draft(&with_block(post_json("a-post", 1), 1, code("a ``` b")));
        assert_eq!(
            block_markdown(&fenced.post().blocks()[1]),
            "````\na ``` b\n````"
        );
    }

    #[test]
    fn given_no_index_when_the_first_post_is_published_then_generation_1_lists_it_at_its_published_time()
     {
        let d = draft(&post_json("a-post", 1));
        let index = next(None, publish(&d, PushToFeed::UseDefault));
        assert_eq!(index.generation().get(), 1);
        assert_eq!(index.environment(), Environment::Staging);
        let e = index.entry(&slug("a-post")).unwrap();
        assert_eq!(e.version(), d.version());
        assert_eq!(e.feed_at().as_str(), "2027-01-01T10:00:00Z");
        assert_eq!(
            accept_post_version(&index, &slug("a-post"), d.bytes()).unwrap(),
            *d.post()
        );
    }

    #[test]
    fn given_the_listed_version_when_published_again_then_nothing_is_written() {
        let d = draft(&post_json("a-post", 1));
        let index = next(None, publish(&d, PushToFeed::UseDefault));
        assert_eq!(
            next_post_index(
                Some(&index),
                Some(index.generation()),
                publish(&d, PushToFeed::Push),
                &rules(),
                &feed()
            )
            .unwrap(),
            NextIndex::Unchanged
        );
    }

    #[test]
    fn given_a_revision_when_published_then_push_follows_the_argument_or_the_owner_config() {
        let one = draft(&post_json("a-post", 1));
        let index = next(None, publish(&one, PushToFeed::UseDefault));
        let two = draft(&post_json("a-post", 2));
        let pushed = next(Some(&index), publish(&two, PushToFeed::Push));
        let e = pushed.entry(&slug("a-post")).unwrap();
        assert_eq!((e.revision().get(), e.feed_revision().get()), (2, 2));
        assert_eq!(e.feed_at().as_str(), "2027-01-02T09:30:00Z");
        for push in [PushToFeed::DontPush, PushToFeed::UseDefault] {
            let kept = next(Some(&index), publish(&two, push));
            let e = kept.entry(&slug("a-post")).unwrap();
            assert_eq!(
                (e.revision().get(), e.feed_revision().get()),
                (2, 1),
                "{push:?}"
            );
            assert_eq!(kept.generation().get(), 2);
        }
    }

    #[test]
    fn given_a_lower_revision_when_published_then_it_is_refused_as_revision_went_back() {
        let two = draft(&post_json("a-post", 2));
        let index = next(None, publish(&two, PushToFeed::UseDefault));
        let one = draft(&post_json("a-post", 1));
        assert_eq!(
            failed(
                Some(&index),
                publish(&one, PushToFeed::UseDefault),
                &rules()
            ),
            vec![Rule::RevisionWentBack]
        );
    }

    #[test]
    fn given_a_listed_post_when_unpublished_then_it_leaves_the_list_and_keeps_its_feed_record() {
        let a = draft(&post_json("a-post", 1));
        let b = draft(&post_json("b-post", 1));
        let index = next(
            Some(&next(None, publish(&a, PushToFeed::UseDefault))),
            publish(&b, PushToFeed::UseDefault),
        );
        let gone = next(
            Some(&index),
            IndexChange::Unpublish {
                slug: &slug("a-post"),
            },
        );
        assert!(gone.entry(&slug("a-post")).is_none());
        assert!(gone.entry(&slug("b-post")).is_some());
        let kept = gone.unpublished_entry(&slug("a-post")).unwrap();
        assert_eq!(
            (kept.revision().get(), kept.feed_at().as_str()),
            (1, "2027-01-01T10:00:00Z")
        );
        assert_eq!(gone.generation().get(), 3);
        // Published again, it leaves the unpublished records.
        let back = next(
            Some(&gone),
            publish(&draft(&post_json("a-post", 2)), PushToFeed::UseDefault),
        );
        assert!(back.unpublished_entry(&slug("a-post")).is_none());
        assert_eq!(
            back.entry(&slug("a-post")).unwrap().feed_revision().get(),
            1
        );
    }

    #[test]
    fn given_an_unlisted_slug_when_unpublished_then_it_is_not_listed() {
        let a = draft(&post_json("a-post", 1));
        let index = next(None, publish(&a, PushToFeed::UseDefault));
        assert_eq!(
            failed(
                Some(&index),
                IndexChange::Unpublish {
                    slug: &slug("b-post")
                },
                &rules()
            ),
            vec![Rule::NotListed]
        );
        assert_eq!(
            failed(
                None,
                IndexChange::Unpublish {
                    slug: &slug("a-post")
                },
                &rules()
            ),
            vec![Rule::NotListed]
        );
    }

    #[test]
    fn given_a_stored_earlier_version_when_restored_then_a_draft_at_the_next_revision_updated_now_publishes()
     {
        let one = draft(&post_json("a-post", 1));
        let mut v3 = post_json("a-post", 3);
        v3["title"] = json!("A third take");
        let index = next(
            Some(&next(None, publish(&one, PushToFeed::UseDefault))),
            publish(&draft(&v3), PushToFeed::UseDefault),
        );
        let now = UnixSeconds::new(NOW).unwrap();
        let restored = restored_draft(one.post(), index.previous(&slug("a-post")), now).unwrap();
        assert_eq!(restored.revision().get(), 4);
        assert_eq!(restored.updated(), &now.to_timestamp());
        assert_eq!(restored.title(), one.post().title());
        assert_eq!(restored.blocks(), one.post().blocks());
        let d = check_draft(&post_document(&restored), &rules()).unwrap();
        let back = next(Some(&index), publish(&d, PushToFeed::UseDefault));
        assert_eq!(back.entry(&slug("a-post")).unwrap().version(), d.version());
        // Restoring an unpublished Post counts from its kept revision.
        let gone = next(
            Some(&back),
            IndexChange::Unpublish {
                slug: &slug("a-post"),
            },
        );
        let again = restored_draft(one.post(), gone.previous(&slug("a-post")), now).unwrap();
        assert_eq!(again.revision().get(), 5);
        // With nothing in the index, from the version's own.
        assert_eq!(
            restored_draft(one.post(), None, now)
                .unwrap()
                .revision()
                .get(),
            2
        );
    }

    #[test]
    fn given_a_restore_before_the_published_time_when_restored_then_updated_is_never_before_published()
     {
        let one = draft(&post_json("a-post", 1));
        let early = UnixSeconds::new(0).unwrap();
        let restored = restored_draft(one.post(), None, early).unwrap();
        assert_eq!(restored.updated(), restored.published());
    }

    #[test]
    fn given_a_published_index_when_signed_by_the_shell_then_it_verifies_as_the_same_index() {
        let d = draft(&post_json("a-post", 1));
        let NextIndex::Next(s) = next_post_index(
            None,
            None.map(PostIndex::generation),
            publish(&d, PushToFeed::UseDefault),
            &rules(),
            &feed(),
        )
        .unwrap() else {
            panic!("unchanged");
        };
        let text = sign(&s, 3);
        let parts = split_signed_index(&text).unwrap();
        assert_eq!(parts.kid().as_str(), "k1");
        assert_eq!(
            verify_signed_index(&keys(3), &text, Environment::Staging, None).unwrap(),
            *s.index()
        );
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    fn block() -> impl Strategy<Value = Value> {
        prop_oneof![
            "[a-z][a-z ]{0,10}".prop_map(|t| json!({"kind": "text", "text": t})),
            "[a-z][a-z{}();]{0,10}".prop_map(|t| json!({"kind": "code", "text": t})),
            "[a-z][a-z ]{0,10}".prop_map(|t| json!({"kind": "quote", "text": t})),
        ]
    }

    fn blocks() -> impl Strategy<Value = Vec<Value>> {
        prop::collection::vec(block(), 1..8)
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        #[test]
        fn any_next_index_signs_and_verifies_back_to_itself(revs in prop::collection::vec(1u64..5, 1..6), seed in 1u8..=255) {
            let mut index: Option<PostIndex> = None;
            let mut last = 0;
            for rev in revs {
                let rev = rev.max(last);
                last = rev;
                let d = draft(&post_json("a-post", rev));
                if let NextIndex::Next(s) = next_post_index(index.as_ref(), index.as_ref().map(PostIndex::generation), publish(&d, PushToFeed::Push), &rules(), &feed()).unwrap() {
                    let text = sign(&s, seed);
                    let floor = index.as_ref().map(PostIndex::generation);
                    prop_assert_eq!(verify_signed_index(&keys(seed), &text, Environment::Staging, floor).unwrap(), s.index().clone());
                    index = Some(s.index().clone());
                }
            }
        }

        #[test]
        fn a_diff_accounts_for_every_block(a in blocks(), b in blocks()) {
            let served = draft(&json!({"slug": "a-post", "title": "T", "summary": "S", "tags": [],
                "published": "2027-01-01T10:00:00Z", "updated": "2027-01-01T10:00:00Z", "revision": 1, "blocks": a}));
            let next = draft(&json!({"slug": "a-post", "title": "T", "summary": "S", "tags": [],
                "published": "2027-01-01T10:00:00Z", "updated": "2027-01-01T10:00:00Z", "revision": 1, "blocks": b}));
            let diff = post_diff(Some(served.post()), next.post());
            let (mut removed, mut added) = (0, 0);
            for c in &diff.blocks {
                match c {
                    BlockChange::Added { .. } => added += 1,
                    BlockChange::Removed { .. } => removed += 1,
                    BlockChange::Changed { .. } => { added += 1; removed += 1; }
                }
            }
            let kept_served = served.post().blocks().len() - removed;
            let kept_next = next.post().blocks().len() - added;
            prop_assert_eq!(kept_served, kept_next);
            prop_assert_eq!(diff.blocks.is_empty(), served.post().blocks() == next.post().blocks());
        }
    }
}
