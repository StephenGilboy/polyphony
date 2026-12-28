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
        .words(None, None)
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
            "See example\u{2024}org",
            "See example\u{FE52}org",
            "See example1\u{2488}org",
            "See examplecafe\u{301}.com",
            "See example\u{2764}.ws",
            "See example-.com",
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
    fn a_title_with_ordinary_punctuation_is_shown() {
        for title in [
            "Wait... what?",
            "It works. Mostly.",
            "He said \u{2018}done.\u{2019}",
            "One (or two.) more",
            "Notes for @someone",
            "Dots \u{2026} and dashes \u{2014} too.",
        ] {
            let q = asked(
                None,
                &post("first-post", 1, title),
                PushToFeed::UseDefault,
                false,
            );
            assert!(q.ends_with(&format!("\"{title}\".")), "{title}: {q}");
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
            "fugue.draft_link",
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
             It's the version that is already published. Its versions stay stored. Its slug is \"first-post\" and its title is \"A title\"."
        );
        assert_eq!(
            unpublish_question(slug, None),
            "Take this post off your blog? Submit or Accept takes it down now. Decline changes nothing. \
             It's the version that is already published. Its versions stay stored. Its slug is \"first-post\"."
        );
        let version = ContentHash::try_from("1a2b3c4d".repeat(8).as_str()).unwrap();
        assert_eq!(
            withdraw_question(slug, &version, Some(draft.post())),
            "Delete this stored version of a post for good? Submit or Accept deletes it now. Decline changes nothing. \
             It isn't public now. It's revision 3, updated on 2026-01-02, and its version starts with 1a2b3c4d. \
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
            s.question().map(|q| q.words(None, None)),
            Some(asked(
                None,
                &post("first-post", 1, "A first title"),
                PushToFeed::UseDefault,
                false
            ))
        );
    }

    // ----------------------------------------------------------- Pages

    fn page(slug: &str, revision: u32, title: &str) -> Value {
        json!({
            "slug": slug, "title": title,
            "published": "2026-01-01T10:00:00Z", "updated": "2026-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": "Four words are here. [An example](https://example.org/a)."},
                {"kind": "panel", "panel": "fugue.latest", "args": {}},
                {"kind": "panel", "panel": "fugue.latest", "args": {}},
            ],
        })
    }

    fn page_draft(v: &Value) -> Result<PageDraft, Vec<FugueError>> {
        check_page_draft(&serde_json::to_vec(v).unwrap(), &rules())
    }

    /// `v` published over `index` with `slot`, or none when nothing would change.
    fn next_page(
        index: Option<&PageIndex>,
        v: &Value,
        slot: SlotChoice,
    ) -> Option<SignablePageIndex> {
        let draft = page_draft(v).unwrap();
        let change = PageIndexChange::Publish {
            slug: draft.page().slug(),
            version: draft.version(),
            bytes: draft.bytes(),
            slot,
        };
        match next_page_index(index, index.map(PageIndex::generation), change, &rules()).unwrap() {
            NextPageIndex::Next(s) => Some(s),
            NextPageIndex::Unchanged => None,
        }
    }

    fn page_asked(index: Option<&PageIndex>, v: &Value, slot: SlotChoice) -> String {
        next_page(index, v, slot)
            .unwrap()
            .question()
            .unwrap()
            .words(None, None)
    }

    /// The index with `v` listed, holding `slot`.
    fn page_listed(index: Option<&PageIndex>, v: &Value, slot: SlotChoice) -> PageIndex {
        next_page(index, v, slot).unwrap().index().clone()
    }

    const PAGE_START: &str = "Publish this page on your site? Submit or Accept makes it public now. Decline changes nothing. ";

    #[test]
    fn a_new_page_is_named_as_new_with_its_size_and_what_happens_to_the_home_page() {
        let welcome = page("welcome", 1, "Hello there");
        let about = page("about", 1, "About me");
        assert_eq!(
            page_asked(None, &about, SlotChoice::Keep),
            format!(
                "{PAGE_START}It's new: 6 words, 1 link, 2 panels. Your home page stays as it is. \
                 Its slug is \"about\" and its title is \"About me\"."
            )
        );
        assert_eq!(
            page_asked(None, &welcome, SlotChoice::Take(Slot::Home)),
            format!(
                "{PAGE_START}It's new: 6 words, 1 link, 2 panels. It becomes your home page. \
                 Its slug is \"welcome\" and its title is \"Hello there\"."
            )
        );
        let index = page_listed(None, &welcome, SlotChoice::Take(Slot::Home));
        assert!(
            page_asked(Some(&index), &about, SlotChoice::Take(Slot::Home)).contains(
                "It becomes your home page in place of the page \"welcome\", which stays public. "
            )
        );
    }

    #[test]
    fn a_changed_page_says_so_and_whether_it_is_the_home_page() {
        let index = page_listed(
            None,
            &page("welcome", 1, "Hello"),
            SlotChoice::Take(Slot::Home),
        );
        let v = page("welcome", 2, "Hello again");
        let change = "It changes a page that is public now: 6 words, 1 link, 2 panels. ";
        for (slot, words) in [
            (SlotChoice::Keep, "It's your home page, and stays so. "),
            (
                SlotChoice::Take(Slot::Home),
                "It's your home page, and stays so. ",
            ),
            (
                SlotChoice::Clear,
                "It stops being your home page, and no page takes its place. ",
            ),
        ] {
            let q = page_asked(Some(&index), &v, slot);
            assert!(
                q.starts_with(&format!("{PAGE_START}{change}{words}")),
                "{q}"
            );
        }
    }

    #[test]
    fn a_page_that_was_taken_down_is_named_as_coming_back() {
        let v = page("about", 1, "About me");
        let slug = PostSlug::try_from("about").unwrap();
        let index = page_listed(None, &v, SlotChoice::Keep);
        let NextPageIndex::Next(gone) = next_page_index(
            Some(&index),
            Some(index.generation()),
            PageIndexChange::Unpublish { slug: &slug },
            &rules(),
        )
        .unwrap() else {
            panic!("something to sign");
        };
        assert_eq!(gone.question(), None);
        assert!(
            page_asked(Some(gone.index()), &v, SlotChoice::Keep)
                .contains("It brings back a page you took down: 6 words, 1 link, 2 panels. ")
        );
    }

    #[test]
    fn a_publish_that_only_moves_the_home_slot_is_asked_as_that() {
        let welcome = page("welcome", 1, "Hello there");
        let about = page("about", 1, "About me");
        let one = page_listed(None, &welcome, SlotChoice::Take(Slot::Home));
        let two = page_listed(Some(&one), &about, SlotChoice::Keep);
        assert!(next_page(Some(&two), &welcome, SlotChoice::Keep).is_none());
        assert_eq!(
            page_asked(Some(&two), &about, SlotChoice::Take(Slot::Home)),
            "Change your home page? Submit or Accept changes it now. Decline changes nothing. \
             It's the version that is already published, and its text stays the same. \
             It becomes your home page in place of the page \"welcome\", which stays public. \
             Its slug is \"about\" and its title is \"About me\"."
        );
        assert_eq!(
            page_asked(Some(&two), &welcome, SlotChoice::Clear),
            "Change your home page? Submit or Accept changes it now. Decline changes nothing. \
             It's the version that is already published, and its text stays the same. \
             It stops being your home page, and no page takes its place. \
             Its slug is \"welcome\" and its title is \"Hello there\"."
        );
    }

    #[test]
    fn taking_a_page_down_says_whether_it_is_the_home_page() {
        let draft = page_draft(&page("welcome", 1, "Hello there")).unwrap();
        let slug = draft.page().slug();
        let start = "Take this page off your site? Submit or Accept takes it down now. Decline changes nothing. It's the version that is already published. ";
        assert_eq!(
            unpublish_page_question(slug, true, Some(draft.page()), None),
            format!(
                "{start}It's your home page, and no page takes its place. \
                 Its slug is \"welcome\" and its title is \"Hello there\"."
            )
        );
        assert_eq!(
            unpublish_page_question(slug, false, None, None),
            format!("{start}Your home page stays as it is. Its slug is \"welcome\".")
        );
    }

    #[test]
    fn security_a_page_s_title_can_t_show_an_address_and_its_slugs_never_stop_the_question() {
        for slug in ["www", "tel", "file", "data", "mailto", "javascript"] {
            let holder = page_listed(None, &page(slug, 1, "Hello"), SlotChoice::Take(Slot::Home));
            let q = page_asked(
                Some(&holder),
                &page("about", 1, "See example.org"),
                SlotChoice::Take(Slot::Home),
            );
            assert_eq!(check_form_text(&q), Ok(()), "{slug}");
            assert!(q.contains(&format!("\"{slug}\"")), "{slug}");
            assert!(q.ends_with(ADDRESS), "{q}");
            assert!(!q.contains("example"), "{q}");
        }
    }

    proptest! {
        /// Whatever title a Page may hold, each of its questions passes the
        /// form check, starts with the fixed words and is of bounded length.
        #[test]
        fn security_any_title_a_page_may_hold_gives_questions_that_pass(
            title in prop_oneof![
                "\\PC{1,120}",
                "[a-z .@:/\"']{1,120}",
                "[a-z ]{60,78}(tel:|file:|data:|www[.]|mailto:)[a-z ]{0,30}",
            ],
            slot in prop_oneof![Just(SlotChoice::Keep), Just(SlotChoice::Clear), Just(SlotChoice::Take(Slot::Home))],
        ) {
            let v = page("about", 1, &title);
            if let Ok(draft) = page_draft(&v) {
                let home = page_listed(None, &page("welcome", 1, "Hello"), SlotChoice::Take(Slot::Home));
                let publish = page_asked(Some(&home), &v, slot);
                prop_assert!(publish.starts_with(PAGE_START));
                let listed = page_listed(Some(&home), &v, SlotChoice::Keep);
                let moved = page_asked(Some(&listed), &v, SlotChoice::Take(Slot::Home));
                prop_assert!(moved.starts_with("Change your home page? "));
                let down = unpublish_page_question(draft.page().slug(), true, Some(draft.page()), None);
                prop_assert!(down.starts_with("Take this page off your site? "));
                for q in [publish, moved, down] {
                    prop_assert_eq!(check_form_text(&q), Ok(()));
                    prop_assert!(q.chars().count() < 500);
                    prop_assert!(!q.contains('\n'));
                }
            }
        }
    }

    // ------------------------------------------ the draft code (FUG-0019)

    fn mark(origin: &str, code: &str) -> DraftMark {
        DraftMark::new(origin, code).unwrap()
    }

    /// The question before the first publish of `v`, for a page that shows `code`.
    fn told(v: &Value, m: &DraftMark) -> String {
        let draft = checked(v).unwrap();
        let change = IndexChange::Publish {
            slug: draft.post().slug(),
            version: draft.version(),
            bytes: draft.bytes(),
            push: PushToFeed::UseDefault,
        };
        let NextIndex::Next(s) =
            next_post_index(None, None, change, &rules(), &feed(false)).unwrap()
        else {
            panic!("something to sign");
        };
        s.question().unwrap().words(Some(m), None)
    }

    #[test]
    fn security_the_question_names_the_real_host_and_the_code_in_its_second_sentence() {
        for origin in [
            "https://example.com",
            "https://www.example.com",
            "https://www.www.example.com",
        ] {
            let q = told(&post("first-post", 1, "A title"), &mark(origin, "0482"));
            assert!(
                q.starts_with(
                    "Publish this post on your blog? \
                     The page you read must be on example.com/draft/ and show the code 0482. \
                     Submit or Accept makes it public now. "
                ),
                "{q}"
            );
            assert_eq!(check_form_text(&q), Ok(()), "{origin}");
        }
        let v = page("about", 1, "About me");
        let q = next_page(None, &v, SlotChoice::Keep)
            .unwrap()
            .question()
            .unwrap()
            .words(Some(&mark("http://localhost:8787", "9999")), None);
        assert!(
            q.starts_with(
                "Publish this page on your site? \
                 The page you read must be on localhost:8787/draft/ and show the code 9999. "
            ),
            "{q}"
        );
        assert_eq!(check_form_text(&q), Ok(()));
    }

    #[test]
    fn security_a_slot_move_of_the_published_version_names_no_code_whatever_is_given() {
        let v = page("about", 1, "About me");
        let index = page_listed(None, &v, SlotChoice::Keep);
        let next = next_page(Some(&index), &v, SlotChoice::Take(Slot::Home)).unwrap();
        let q = next.question().unwrap();
        let told = q.words(Some(&mark("https://example.com", "4821")), None);
        assert_eq!(told, q.words(None, None));
        assert!(
            !told.contains("4821") && !told.contains("/draft/"),
            "{told}"
        );
        assert!(
            told.contains("It's the version that is already published"),
            "{told}"
        );
    }

    #[test]
    fn security_only_a_plain_origin_and_four_digits_make_a_mark() {
        for origin in [
            "",
            "example.com",
            "https://",
            "https://www.",
            "https://example.com/",
            "https://example.com/other",
            "https://user@example.com",
            "https://example.com?x",
            "https://example.com#x",
            "https://example..com",
            "https://-example.com",
            "https://Example.com",
            "https://example.com:",
            "https://example.com:port",
            "https://example.com:123456",
            "https://example.com and more",
            "https://ex\u{E4}mple.com",
            "ftp://example.com",
            "https://https://example.com",
            "javascript:alert",
        ] {
            assert_eq!(draft_host(origin), None, "{origin}");
            assert_eq!(DraftMark::new(origin, "4821"), None, "{origin}");
        }
        for code in ["", "482", "48211", "48a1", " 482", "\u{0664}\u{0664}"] {
            assert_eq!(DraftMark::new("https://example.com", code), None, "{code}");
        }
    }

    // ------------------------------ a published Page's address (FU-1076)

    fn site(origin: &str) -> SiteHost {
        SiteHost::new(origin).unwrap()
    }

    #[test]
    fn a_question_about_a_page_that_is_public_now_names_its_address_in_its_second_sentence() {
        let at = "See the page as it is now at example.com/pages/about before you answer.";
        let site = site("https://www.example.com");
        let v = page("about", 1, "About me");
        let index = page_listed(None, &v, SlotChoice::Keep);

        let moved = next_page(Some(&index), &v, SlotChoice::Take(Slot::Home)).unwrap();
        let moved = moved.question().unwrap().words(None, Some(&site));
        assert!(
            moved.starts_with(&format!("Change your home page? {at} Submit or Accept ")),
            "{moved}"
        );

        let draft = page_draft(&v).unwrap();
        for home in [true, false] {
            let down =
                unpublish_page_question(draft.page().slug(), home, Some(draft.page()), Some(&site));
            assert!(
                down.starts_with(&format!(
                    "Take this page off your site? {at} Submit or Accept takes it down now. "
                )),
                "{down}"
            );
            assert_eq!(check_form_text(&down), Ok(()));
        }

        // A new version of it: the draft's own page first, then the page it replaces.
        let next = next_page(
            Some(&index),
            &page("about", 2, "About me"),
            SlotChoice::Keep,
        )
        .unwrap();
        let changed = next
            .question()
            .unwrap()
            .words(Some(&mark("https://www.example.com", "0482")), Some(&site));
        assert!(
            changed.starts_with(&format!(
                "Publish this page on your site? \
                 The page you read must be on example.com/draft/ and show the code 0482. \
                 {at} Submit or Accept makes it public now. "
            )),
            "{changed}"
        );
        assert_eq!(check_form_text(&changed), Ok(()));
    }

    #[test]
    fn security_a_question_names_no_address_where_nothing_is_public() {
        let site = site("https://example.com");
        let v = page("about", 1, "About me");
        let new = next_page(None, &v, SlotChoice::Keep).unwrap();
        let q = new.question().unwrap();
        assert_eq!(q.words(None, Some(&site)), q.words(None, None));

        let index = page_listed(None, &v, SlotChoice::Keep);
        let slug = PostSlug::try_from("about").unwrap();
        let NextPageIndex::Next(gone) = next_page_index(
            Some(&index),
            Some(index.generation()),
            PageIndexChange::Unpublish { slug: &slug },
            &rules(),
        )
        .unwrap() else {
            panic!("something to sign");
        };
        let back = next_page(Some(gone.index()), &v, SlotChoice::Keep).unwrap();
        let q = back.question().unwrap();
        assert_eq!(q.words(None, Some(&site)), q.words(None, None));

        // A Post, also one that is public now, has no page of its own yet.
        let draft = checked(&post("first-post", 2, "A title")).unwrap();
        let listed = listed("first-post");
        let before = listed.previous(draft.post().slug());
        let entry = index_entry(
            before,
            draft.post().slug(),
            draft.version().clone(),
            draft.post(),
            PushToFeed::UseDefault,
            &feed(false),
        )
        .unwrap();
        let q = publish_question(listed.previous(draft.post().slug()), &entry, draft.post());
        assert_eq!(q.words(None, Some(&site)), q.words(None, None));
    }

    #[test]
    fn security_a_page_s_address_is_the_site_s_own_and_no_slug_stops_the_question() {
        for origin in [
            "",
            "example.com",
            "https://example.com/",
            "https://a b.example",
        ] {
            assert_eq!(SiteHost::new(origin), None, "{origin}");
        }
        for origin in ["https://www.example.com", "http://localhost:8787"] {
            for slug in ["www", "tel", "file", "data", "mailto", "javascript"] {
                let draft = page_draft(&page(slug, 1, "See example.org")).unwrap();
                let q = unpublish_page_question(
                    draft.page().slug(),
                    false,
                    Some(draft.page()),
                    Some(&site(origin)),
                );
                assert_eq!(check_form_text(&q), Ok(()), "{slug}");
                assert!(q.contains(&format!("/pages/{slug} before")), "{q}");
                assert!(q.ends_with(ADDRESS), "{q}");
                assert!(!q.contains("example.org"), "{q}");
            }
        }
    }

    proptest! {
        #[test]
        fn security_no_slug_or_title_hides_a_page_s_address(
            slug in "[a-z0-9]{1,12}(-[a-z0-9]{1,12}){0,3}",
            title in "\\PC{1,90}",
        ) {
            if let Ok(draft) = page_draft(&page(&slug, 1, &title)) {
                let q = unpublish_page_question(draft.page().slug(), false, Some(draft.page()), Some(&site("https://www.example.com")));
                let start = format!("Take this page off your site? See the page as it is now at example.com/pages/{slug} before you answer. ");
                prop_assert!(q.starts_with(&start));
                prop_assert_eq!(check_form_text(&q), Ok(()));
            }
        }

        #[test]
        fn security_no_title_hides_the_code_or_stops_the_question(title in "\\PC{1,90}", code in "[0-9]{4}") {
            let v = post("first-post", 1, &title);
            prop_assume!(checked(&v).is_ok());
            let q = told(&v, &mark("https://www.example.com", &code));
            let line = format!("on example.com/draft/ and show the code {code}. ");
            prop_assert_eq!(q.find(&line), Some("Publish this post on your blog? The page you read must be ".len()));
            prop_assert_eq!(check_form_text(&q), Ok(()));
        }
    }
}
