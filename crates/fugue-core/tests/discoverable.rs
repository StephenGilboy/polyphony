//! FUG-0017 PR 1: the mark that keeps a published Post off the lists. The
//! signed Post index reads and keeps it; the Feed and search obey it; nothing
//! sets it yet, so every test starts from an index that already holds it.
//! Security scenarios first, then acceptance, then properties (D-32, D-35).
//!
//! Every fixture is synthetic, and marks are read as JSON, as signed.

#[cfg(test)]
mod support {
    pub use fugue_core::limits::*;
    pub use fugue_core::*;
    pub use serde_json::{Value, json};
    use std::collections::BTreeMap;

    /// 2027-03-01T00:00:00Z.
    pub const NOW: u64 = 1_803_859_200;
    pub const DAY: &str = "2027-01-01T10:00:00Z";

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

    pub fn slug(s: &str) -> PostSlug {
        PostSlug::try_from(s).unwrap()
    }

    pub fn post_json(slug: &str, revision: u64) -> Value {
        json!({
            "slug": slug, "title": format!("About {slug}"), "summary": "A synthetic Post.",
            "tags": ["writing"], "published": DAY, "updated": DAY, "revision": revision,
            "blocks": [{"kind": "text", "text": "Some plain words."}]
        })
    }

    pub fn rules() -> OwnerRules<'static> {
        OwnerRules {
            environment: Environment::Staging,
            now: UnixSeconds::new(NOW).unwrap(),
            date_skew_secs: 300,
            own_credentials: &[],
        }
    }

    pub fn draft(slug: &str, revision: u64) -> Draft {
        check_draft(&bytes(&post_json(slug, revision)), &rules()).unwrap()
    }

    /// A listed entry for the canonical text of `slug` at `revision`, which
    /// entered the Feed at revision 1.
    pub fn listed(slug: &str, revision: u64) -> Value {
        json!({"slug": slug, "version": draft(slug, revision).version().as_str(),
               "revision": revision, "feed_revision": 1, "feed_at": DAY})
    }

    pub fn record(slug: &str, revision: u64) -> Value {
        json!({"slug": slug, "revision": revision, "feed_revision": 1, "feed_at": DAY})
    }

    /// The same entry with the mark `value`.
    pub fn marked(mut entry: Value, value: Value) -> Value {
        entry["discoverable"] = value;
        entry
    }

    pub fn off(entry: Value) -> Value {
        marked(entry, json!(false))
    }

    pub fn index_value(posts: &[Value], unpublished: &[Value]) -> Value {
        json!({"environment": "staging", "generation": 3, "posts": posts, "unpublished": unpublished})
    }

    pub fn read(v: &Value) -> Result<PostIndex, Vec<FugueError>> {
        accept_post_index(&bytes(v), Environment::Staging)
    }

    pub fn index(posts: &[Value], unpublished: &[Value]) -> PostIndex {
        read(&index_value(posts, unpublished)).unwrap()
    }

    /// The index after `change`, as it is signed.
    pub fn next(index: &PostIndex, change: IndexChange<'_>) -> PostIndex {
        let next = next_post_index(
            Some(index),
            Some(index.generation()),
            change,
            &rules(),
            config().feed(),
        )
        .unwrap();
        match next {
            NextIndex::Next(s) => s.index().clone(),
            NextIndex::Unchanged => panic!("unchanged"),
        }
    }

    pub fn publish(d: &Draft, push: PushToFeed) -> IndexChange<'_> {
        IndexChange::Publish {
            slug: d.post().slug(),
            version: d.version(),
            bytes: d.bytes(),
            push,
        }
    }

    /// Each Post's mark as signed, listed or unpublished: `None` without one.
    pub fn marks(index: &PostIndex) -> BTreeMap<String, Option<Value>> {
        let v = serde_json::to_value(index).unwrap();
        ["posts", "unpublished"]
            .iter()
            .flat_map(|list| v[list].as_array().unwrap().clone())
            .map(|e| {
                (
                    e["slug"].as_str().unwrap().to_owned(),
                    e.get("discoverable").cloned(),
                )
            })
            .collect()
    }

    pub fn expected(marks: &[(&str, bool)]) -> BTreeMap<String, Option<Value>> {
        marks
            .iter()
            .map(|(s, on)| ((*s).to_owned(), (!on).then_some(Value::Bool(false))))
            .collect()
    }

    pub fn log_line(seq: u64, slug_text: &str, feed_revision: u64, generation: u64) -> FeedEntry {
        FeedEntry {
            seq: Seq::new(seq).unwrap(),
            feed_time: UnixSeconds::new(1_800_000_000 + seq).unwrap(),
            item: FeedItem::Post {
                slug: slug(slug_text),
                feed_revision: Revision::from_number(feed_revision).unwrap(),
                generation: Generation::new(generation).unwrap(),
            },
        }
    }

    /// The first page of the Feed over `fetched`, newest first.
    pub fn first_page(fetched: &[FeedEntry], index: &PostIndex) -> Result<Page, FugueError> {
        let keys = FeedCursorKeys::new(
            (
                counterpoint::KeyId::try_from("c1").unwrap(),
                FeedCursorKey::from([7; 32]),
            ),
            Vec::new(),
        )
        .unwrap();
        let now = UnixSeconds::new(NOW).unwrap();
        let query = read_cursor(None, now, Environment::Staging, &keys, &config());
        next_page(&query, fetched, now, Environment::Staging, &keys, index)
    }

    pub fn candidates(index: &PostIndex) -> Vec<String> {
        feed_candidates(index)
            .iter()
            .filter_map(|c| match c.item() {
                FeedItem::Post { slug, .. } => Some(slug.as_str().to_owned()),
                _ => None,
            })
            .collect()
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_a_log_line_for_a_post_that_is_off_when_paged_then_it_is_passed_over_and_the_rest_is_served()
     {
        let i = index(&[off(listed("quiet-post", 1)), listed("loud-post", 1)], &[]);
        let page = first_page(
            &[
                log_line(2, "quiet-post", 1, 3),
                log_line(1, "loud-post", 1, 1),
            ],
            &i,
        )
        .unwrap();
        assert_eq!(page.entries, vec![log_line(1, "loud-post", 1, 1)]);
        // Alone, it leaves an empty page that still has a cursor.
        let alone = first_page(&[log_line(2, "quiet-post", 1, 3)], &i).unwrap();
        assert!(alone.entries.is_empty() && !alone.cursor.is_empty());
        // Being off excuses no line the index can't account for.
        for (line, rule) in [
            (log_line(2, "quiet-post", 1, 4), Rule::StaleIndex),
            (log_line(2, "quiet-post", 2, 3), Rule::IndexWentBack),
        ] {
            assert_eq!(first_page(&[line], &i).unwrap_err().rule, rule);
        }
    }

    #[test]
    fn given_a_search_row_for_a_post_that_is_off_when_searched_then_its_hit_is_dropped() {
        let i = index(&[off(listed("quiet-post", 1)), listed("loud-post", 1)], &[]);
        let drafts = [draft("quiet-post", 1), draft("loud-post", 1)];
        let hits: Vec<SearchHit> = drafts
            .iter()
            .map(|d| SearchHit::Post {
                slug: d.post().slug().clone(),
                version: d.version().clone(),
            })
            .collect();
        let posts: Vec<Post> = drafts.iter().map(|d| d.post().clone()).collect();
        let page = search_page(&hits, Some(&i), &posts, &[], &config());
        let v = serde_json::to_value(&page).unwrap();
        assert_eq!(v["body"]["items"].as_array().unwrap().len(), 1);
        assert_eq!(v["body"]["items"][0]["slug"], json!("loud-post"));
        assert!(!v.to_string().contains("quiet-post"));
    }

    #[test]
    fn given_any_mark_but_false_in_either_list_when_the_index_is_read_then_all_of_it_is_refused() {
        for bad in [
            json!(true),
            json!(null),
            json!("false"),
            json!(0),
            json!([]),
        ] {
            for (v, path) in [
                (
                    index_value(&[marked(listed("a-post", 1), bad.clone())], &[]),
                    "$.posts[0].discoverable",
                ),
                (
                    index_value(&[], &[marked(record("a-post", 1), bad.clone())]),
                    "$.unpublished[0].discoverable",
                ),
            ] {
                let e = read(&v).unwrap_err();
                assert_eq!(e.len(), 1, "{bad}");
                assert_eq!((e[0].path.as_str(), e[0].rule), (path, Rule::WrongType));
            }
        }
    }

    // What a Fugue from before this story does with a mark: the steps for
    // going back to an older release rest on it.
    #[test]
    fn given_a_member_the_reader_does_not_know_in_either_list_when_read_then_the_whole_index_is_refused()
     {
        let odd = |mut e: Value| {
            e["not_known"] = json!(false);
            e
        };
        for v in [
            index_value(&[listed("fine-post", 1), odd(listed("a-post", 1))], &[]),
            index_value(&[listed("fine-post", 1)], &[odd(record("a-post", 1))]),
        ] {
            let e = read(&v).unwrap_err();
            assert_eq!(e.len(), 1);
            assert_eq!(e[0].rule, Rule::UnknownField);
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_an_index_with_nothing_turned_off_when_written_again_then_its_bytes_are_todays() {
        let v = "0".repeat(64);
        let today = format!(
            r#"{{"environment":"staging","generation":3,"posts":[{{"slug":"a-post","version":"{v}","revision":2,"feed_revision":1,"feed_at":"{DAY}"}}],"unpublished":[{{"slug":"b-post","revision":1,"feed_revision":1,"feed_at":"{DAY}"}}]}}"#
        );
        let i = accept_post_index(today.as_bytes(), Environment::Staging).unwrap();
        assert_eq!(serde_json::to_string(&i).unwrap(), today);
        assert_eq!(marks(&i), expected(&[("a-post", true), ("b-post", true)]));
    }

    #[test]
    fn given_a_mark_in_either_list_when_read_and_written_again_then_it_is_there_as_false() {
        let v = index_value(&[off(listed("a-post", 1))], &[off(record("b-post", 1))]);
        let i = read(&v).unwrap();
        assert_eq!(serde_json::to_value(&i).unwrap(), v);
    }

    #[test]
    fn given_the_fullest_index_with_every_post_off_when_written_then_it_fits_the_cap_and_reads_back()
     {
        let biggest = |prefix: &str, n: usize, mut e: Value| {
            e["slug"] = json!(format!("{prefix}{n:0>63}"));
            e["revision"] = json!(MAX_REVISION);
            e["feed_revision"] = json!(MAX_REVISION);
            off(e)
        };
        let (entry, gone) = (listed("a-post", 1), record("a-post", 1));
        let posts: Vec<Value> = (0..MAX_INDEX_POSTS)
            .map(|n| biggest("p", n, entry.clone()))
            .collect();
        let unpublished: Vec<Value> = (0..MAX_INDEX_UNPUBLISHED)
            .map(|n| biggest("u", n, gone.clone()))
            .collect();
        let mut v = index_value(&posts, &unpublished);
        v["generation"] = json!(MAX_GENERATION);
        assert!(bytes(&v).len() <= MAX_INDEX_BYTES);
        assert_eq!(read(&v).unwrap().posts().len(), MAX_INDEX_POSTS);
    }

    #[test]
    fn given_a_post_that_is_off_when_revised_unpublished_and_published_again_or_another_changes_then_it_stays_off()
     {
        let start = index(&[off(listed("quiet-post", 1)), listed("loud-post", 1)], &[]);
        let as_before = expected(&[("quiet-post", false), ("loud-post", true)]);
        // A new version, pushed or not.
        for push in [PushToFeed::Push, PushToFeed::DontPush] {
            let revised = next(&start, publish(&draft("quiet-post", 2), push));
            assert_eq!(marks(&revised), as_before);
        }
        // Another Post's new version, and a new Post, which starts discoverable.
        let other = next(&start, publish(&draft("loud-post", 2), PushToFeed::Push));
        assert_eq!(marks(&other), as_before);
        let new = next(&start, publish(&draft("new-post", 1), PushToFeed::Push));
        assert_eq!(
            marks(&new),
            expected(&[
                ("quiet-post", false),
                ("loud-post", true),
                ("new-post", true)
            ])
        );
        // Unpublished, both, and published again at the same and a higher revision.
        let quiet = slug("quiet-post");
        let gone = next(&start, IndexChange::Unpublish { slug: &quiet });
        assert_eq!(marks(&gone), as_before);
        for revision in [1, 2] {
            let back = next(
                &gone,
                publish(&draft("quiet-post", revision), PushToFeed::Push),
            );
            assert_eq!(marks(&back), as_before);
        }
        let loud = slug("loud-post");
        let gone = next(&start, IndexChange::Unpublish { slug: &loud });
        assert_eq!(marks(&gone), as_before);
        let back = next(&gone, publish(&draft("loud-post", 1), PushToFeed::Push));
        assert_eq!(marks(&back), as_before);
    }

    #[test]
    fn given_posts_that_are_off_when_the_feed_asks_what_to_log_then_only_the_discoverable_ones_are_named()
     {
        let i = index(&[off(listed("quiet-post", 1)), listed("loud-post", 1)], &[]);
        assert_eq!(candidates(&i), vec!["loud-post"]);
        let on = index(&[listed("quiet-post", 1), listed("loud-post", 1)], &[]);
        assert_eq!(candidates(&on), vec!["quiet-post", "loud-post"]);
    }

    #[test]
    fn given_a_post_is_turned_off_and_on_when_search_syncs_then_its_row_goes_and_comes_back() {
        let (quiet, version) = (slug("quiet-post"), draft("quiet-post", 1).version().clone());
        let i = index(&[off(listed("quiet-post", 1))], &[]);
        let sync = search_sync(&i, None, &[(quiet, version)], 5).unwrap();
        assert_eq!(
            (sync.remove, sync.add),
            (vec!["quiet-post".to_owned()], vec![])
        );
        assert_eq!(
            search_sync(&i, None, &[], 5).unwrap().add,
            Vec::<String>::new()
        );
        let on = index(&[listed("quiet-post", 1)], &[]);
        assert_eq!(
            search_sync(&on, None, &[], 5).unwrap().add,
            vec!["quiet-post"]
        );
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;
    use std::collections::BTreeMap;

    const SLUGS: [&str; 4] = ["post-a", "post-b", "post-c", "post-d"];

    proptest! {
        /// Publishes, edits, unpublishes and publishes again, in any order.
        #[test]
        fn after_any_sequence_of_changes_each_post_has_the_mark_it_started_with(
            start in prop::array::uniform4(any::<bool>()),
            gone in prop::array::uniform4(any::<bool>()),
            ops in prop::collection::vec((0usize..5, 0u8..3, any::<bool>()), 1..12),
        ) {
            let mut state: BTreeMap<&str, (u64, bool)> = BTreeMap::new();
            let (mut posts, mut unpublished) = (Vec::new(), Vec::new());
            for ((s, on), gone) in SLUGS.iter().zip(start).zip(gone) {
                let (e, list) = if gone { (record(s, 1), &mut unpublished) } else { (listed(s, 1), &mut posts) };
                list.push(if on { e } else { off(e) });
                state.insert(s, (1, !gone));
            }
            let mut i = index(&posts, &unpublished);
            let mut want = expected(&SLUGS.iter().copied().zip(start).collect::<Vec<_>>());
            for (which, kind, push) in ops {
                // The fifth is a Post the index has never held.
                let s = SLUGS.get(which).copied().unwrap_or("post-new");
                let (revision, is_listed) = state.get(s).copied().unwrap_or((0, false));
                let name = slug(s);
                if kind == 0 {
                    if !is_listed { continue; }
                    i = next(&i, IndexChange::Unpublish { slug: &name });
                    state.insert(s, (revision, false));
                } else {
                    let same = kind == 1 && !is_listed && revision > 0;
                    let revision = if same { revision } else { revision + 1 };
                    let push = if push { PushToFeed::Push } else { PushToFeed::DontPush };
                    i = next(&i, publish(&draft(s, revision), push));
                    state.insert(s, (revision, true));
                }
                want.entry(s.to_owned()).or_insert(None);
                prop_assert_eq!(marks(&i), want.clone());
                // Nothing that is off is ever named to the Feed.
                for c in candidates(&i) {
                    prop_assert_eq!(want.get(&c), Some(&None));
                }
            }
        }
    }
}
