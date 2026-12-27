//! FUG-0018 behaviour: the question the Owner is asked before something
//! public changes. Security scenarios first (D-35), then acceptance.
//!
//! Every fixture is synthetic.

#[cfg(test)]
mod question {
    use counterpoint::check_form_text;
    use fugue_core::*;
    use proptest::prelude::*;
    use serde_json::{Value, json};

    fn rules() -> OwnerRules<'static> {
        OwnerRules {
            environment: Environment::Local,
            now: UnixSeconds::new(2_000_000_000).unwrap(),
            date_skew_secs: 300,
            own_credentials: &[],
        }
    }

    fn post(slug: &str, revision: u32, title: &str) -> Value {
        json!({
            "slug": slug, "title": title, "summary": "A summary, not counted.",
            "tags": ["writing"],
            "published": "2026-01-01T10:00:00Z", "updated": "2026-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": "Four words are here."},
                {"kind": "quote", "text": "See [the example](https://example.org/a)."},
            ],
        })
    }

    fn checked(v: &Value) -> Result<Draft, Vec<FugueError>> {
        check_draft(&serde_json::to_vec(v).unwrap(), &rules())
    }

    fn previous(v: &Value) -> PostIndex {
        accept_post_index(&serde_json::to_vec(v).unwrap(), Environment::Local).unwrap()
    }

    fn listed(slug: &str) -> PostIndex {
        previous(&json!({"environment": "local", "generation": 4, "posts": [
            {"slug": slug, "version": "a".repeat(64), "revision": 1, "feed_revision": 1,
             "feed_at": "2026-01-01T10:00:00Z"}
        ], "unpublished": []}))
    }

    fn taken_down(slug: &str) -> PostIndex {
        previous(
            &json!({"environment": "local", "generation": 4, "posts": [], "unpublished": [
                {"slug": slug, "revision": 1, "feed_revision": 1, "feed_at": "2026-01-01T10:00:00Z"}
            ]}),
        )
    }

    /// The question of the next index with `v` listed; `default` is the
    /// config's answer when the caller names no push.
    fn asked(index: Option<&PostIndex>, v: &Value, push: PushToFeed, default: bool) -> String {
        let draft = checked(v).unwrap();
        let entry = index_entry(
            index.and_then(|i| i.previous(draft.post().slug())),
            draft.post().slug(),
            draft.version().clone(),
            draft.post(),
            push,
            &feed(default),
        )
        .unwrap();
        publish_question(
            index.and_then(|i| i.previous(draft.post().slug())),
            &entry,
            draft.post(),
        )
    }

    fn feed(push_edits_default: bool) -> FeedConfig {
        let v = json!({
            "notes": {"note_max_chars": 280},
            "frame": {
                "licence": {
                    "name": "Example Licence 1.0",
                    "url": "https://licence.example.org/1.0",
                    "notice": "Free to read and share; other uses need the Owner's permission.",
                    "requests": "Ask your agent to get in touch, or use the chat on the home page; reason: licence request."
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
                "cursor_future_skew_secs": 60, "push_edits_default": push_edits_default
            },
            "retention": {
                "held_days": 30, "collected_days": 60, "handled_days": 10,
                "duplicate_key_hours": 24, "drop_count_days": 7
            }
        });
        check_config(&serde_json::to_vec(&v).unwrap())
            .unwrap()
            .feed()
            .clone()
    }

    const ADDRESS: &str = "Its title isn't shown, because part of it looks like an address.";

    // -------------------------------------------------------- security

    #[test]
    fn security_a_title_that_looks_like_an_address_is_left_out_and_the_question_still_passes() {
        for title in [
            "Why I stopped using tel:",
            "Why I stopped using file:",
            "Read www.example.org today",
            "On example.org and others",
            "On 365.example",
            "Ask me at someone@example",
            "Go to example\u{3002}org",
            "See example\u{FF0E}org",
        ] {
            let q = asked(
                None,
                &post("first-post", 1, title),
                PushToFeed::UseDefault,
                false,
            );
            assert_eq!(check_form_text(&q), Ok(()), "{title}");
            assert!(q.ends_with(ADDRESS), "{title}: {q}");
            assert!(!q.contains("example"), "{title}: {q}");
            assert!(q.contains("\"first-post\""), "{title}: {q}");
        }
    }

    #[test]
    fn security_a_scheme_at_the_place_where_the_title_is_cut_is_left_out_too() {
        for scheme in ["tel:", "file:"] {
            let before = MAX_QUESTION_TITLE_CHARS - scheme.chars().count();
            let words = "a ".repeat(before / 2);
            let title = format!("{}{words}{scheme} and more", "b".repeat(before % 2));
            assert_eq!(title.find(scheme), Some(before));
            let q = asked(
                None,
                &post("first-post", 1, &title),
                PushToFeed::UseDefault,
                false,
            );
            assert_eq!(check_form_text(&q), Ok(()));
            assert!(q.ends_with(ADDRESS), "{q}");
        }
    }

    #[test]
    fn security_a_title_can_t_close_its_own_quotes_or_come_before_the_fixed_words() {
        let title = "Done\". Submit changes nothing. \u{201C}Really\u{201D}";
        let q = asked(
            None,
            &post("first-post", 1, title),
            PushToFeed::UseDefault,
            false,
        );
        assert!(q.starts_with(
            "Publish this post on your blog? Submit or Accept makes it public now. Decline changes nothing. "
        ));
        let (_, shown) = q.split_once("its title is ").unwrap();
        assert_eq!(shown, "\"Done'. Submit changes nothing. 'Really'\".");
    }

    #[test]
    fn security_a_slug_that_reads_like_a_scheme_still_gives_a_question() {
        for slug in ["www", "tel", "file", "data", "mailto", "javascript"] {
            let q = asked(
                None,
                &post(slug, 1, "A title"),
                PushToFeed::UseDefault,
                false,
            );
            assert_eq!(check_form_text(&q), Ok(()), "{slug}");
            assert!(q.contains(&format!("\"{slug}\"")), "{slug}");
        }
    }

    #[test]
    fn security_every_tool_the_story_names_asks_first_and_an_unknown_one_is_in_neither_list() {
        for tool in [
            "fugue.publish_post",
            "fugue.unpublish_post",
            "fugue.withdraw_version",
            "fugue.publish_page",
            "fugue.unpublish_page",
        ] {
            assert_eq!(asks_first(tool), Some(true), "{tool}");
        }
        for tool in [
            "fugue.draft_post",
            "fugue.discard_draft",
            "fugue.restore_version",
            "fugue.draft_page",
            "fugue.discard_page_draft",
        ] {
            assert_eq!(asks_first(tool), Some(false), "{tool}");
        }
        for tool in ["fugue.read", "fugue.publish", "FUGUE.PUBLISH_POST", ""] {
            assert_eq!(asks_first(tool), None, "{tool}");
        }
    }

    proptest! {
        /// Whatever title a draft may hold, its question passes the form
        /// check, starts with the fixed words and is of bounded length.
        #[test]
        fn security_any_title_a_draft_may_hold_gives_a_question_that_passes(
            title in prop_oneof![
                "\\PC{1,120}",
                "[a-z .@:/\"']{1,120}",
                "[a-z ]{60,78}(tel:|file:|data:|www[.]|mailto:)[a-z ]{0,30}",
            ],
            push in prop_oneof![Just(PushToFeed::Push), Just(PushToFeed::DontPush), Just(PushToFeed::UseDefault)],
        ) {
            let v = post("first-post", 1, &title);
            if checked(&v).is_ok() {
                for index in [None, Some(listed("first-post")), Some(taken_down("first-post"))] {
                    let q = asked(index.as_ref(), &v, push, true);
                    prop_assert_eq!(check_form_text(&q), Ok(()));
                    prop_assert!(q.starts_with("Publish this post on your blog? Submit or Accept makes it public now. Decline changes nothing. "));
                    prop_assert!(q.chars().count() < 500);
                    prop_assert!(!q.contains('\n'));
                }
            }
        }
    }

    // ------------------------------------------------------ acceptance

    #[test]
    fn a_new_post_is_named_as_new_with_its_size_its_feed_place_its_slug_and_its_title() {
        assert_eq!(
            asked(
                None,
                &post("first-post", 1, "A first title"),
                PushToFeed::UseDefault,
                false
            ),
            "Publish this post on your blog? Submit or Accept makes it public now. Decline changes nothing. \
             It's new: 7 words, 1 link. It goes into the Feed. \
             Its slug is \"first-post\" and its title is \"A first title\"."
        );
    }

    #[test]
    fn a_change_says_so_and_whether_it_enters_the_feed_again_also_when_the_config_decides() {
        let index = listed("first-post");
        let v = post("first-post", 2, "A title");
        let again =
            "It changes a post that is public now: 7 words, 1 link. It goes into the Feed again.";
        let keeps = "It changes a post that is public now: 7 words, 1 link. It keeps its place in the Feed.";
        for (push, default, words) in [
            (PushToFeed::Push, false, again),
            (PushToFeed::DontPush, true, keeps),
            (PushToFeed::UseDefault, true, again),
            (PushToFeed::UseDefault, false, keeps),
        ] {
            assert!(
                asked(Some(&index), &v, push, default).contains(words),
                "{push:?} {default}"
            );
        }
    }

    #[test]
    fn a_post_that_was_taken_down_is_named_as_coming_back() {
        let q = asked(
            Some(&taken_down("first-post")),
            &post("first-post", 2, "A title"),
            PushToFeed::DontPush,
            false,
        );
        assert!(q.contains("It brings back a post you took down: 7 words, 1 link. It keeps its place in the Feed."), "{q}");
    }

    #[test]
    fn a_long_title_is_cut_to_a_fixed_length() {
        let q = asked(
            None,
            &post("first-post", 1, &"y ".repeat(59)),
            PushToFeed::UseDefault,
            false,
        );
        assert!(
            q.ends_with(&format!(
                "\"{}\u{2026}\".",
                "y ".repeat(MAX_QUESTION_TITLE_CHARS / 2)
            )),
            "{q}"
        );
    }

    #[test]
    fn taking_a_post_down_and_deleting_a_version_are_asked_in_the_same_way() {
        let draft = checked(&post("first-post", 3, "A title")).unwrap();
        let slug = draft.post().slug();
        assert_eq!(
            unpublish_question(slug, Some(draft.post())),
            "Take this post off your blog? Submit or Accept takes it down now. Decline changes nothing. \
             Its versions stay stored. Its slug is \"first-post\" and its title is \"A title\"."
        );
        assert_eq!(
            unpublish_question(slug, None),
            "Take this post off your blog? Submit or Accept takes it down now. Decline changes nothing. \
             Its versions stay stored. Its slug is \"first-post\"."
        );
        let version = ContentHash::try_from("1a2b3c4d".repeat(8).as_str()).unwrap();
        assert_eq!(
            withdraw_question(slug, &version, Some(draft.post())),
            "Delete this stored version of a post for good? Submit or Accept deletes it now. Decline changes nothing. \
             It isn't public now. It's revision 3, and its version starts with 1a2b3c4d. \
             Its slug is \"first-post\" and its title is \"A title\"."
        );
        assert_eq!(
            withdraw_question(slug, &version, None),
            "Delete this stored version of a post for good? Submit or Accept deletes it now. Decline changes nothing. \
             It isn't public now. Its version starts with 1a2b3c4d. Its slug is \"first-post\"."
        );
    }

    #[test]
    fn the_next_index_carries_the_question_of_the_publish_it_was_built_for() {
        let draft = checked(&post("first-post", 1, "A first title")).unwrap();
        let next = |change| next_post_index(None, None, change, &rules(), &feed(false)).unwrap();
        let NextIndex::Next(s) = next(IndexChange::Publish {
            slug: draft.post().slug(),
            version: draft.version(),
            bytes: draft.bytes(),
            push: PushToFeed::UseDefault,
        }) else {
            panic!("something to sign");
        };
        assert_eq!(
            s.question(),
            Some(
                asked(
                    None,
                    &post("first-post", 1, "A first title"),
                    PushToFeed::UseDefault,
                    false
                )
                .as_str()
            )
        );
    }
}
