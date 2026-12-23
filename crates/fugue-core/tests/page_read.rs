//! FUG-0014 PR 3: what readers get of a Page (D-383, D-393). `fugue.page`
//! reads one published Page by slug or by Slot, only through the signed
//! Page index. Security scenarios first, then acceptance, then properties
//! (D-32, D-35).
//!
//! Every fixture is synthetic: example.com and made-up slugs.

#[cfg(test)]
mod support {
    pub use counterpoint::{MAX_PAGE_BLOCKS_BYTES, PanelVocabulary};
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
                "cursor_future_skew_secs": 60, "push_edits_default": false
            },
            "retention": {
                "held_days": 30, "collected_days": 60, "handled_days": 10,
                "duplicate_key_hours": 24, "drop_count_days": 7
            }
        })
    }

    pub fn frame() -> PublicFrame {
        check_config(&bytes(&config_json()))
            .unwrap()
            .frame()
            .clone()
    }

    /// 2027-01-03T00:00:00Z.
    pub const NOW: u64 = 1_798_934_400;

    pub fn rules() -> OwnerRules<'static> {
        OwnerRules {
            environment: Environment::Staging,
            now: UnixSeconds::new(NOW).unwrap(),
            date_skew_secs: 300,
            own_credentials: &[],
        }
    }

    pub fn page_json(slug: &str, revision: u64) -> Value {
        json!({
            "slug": slug,
            "title": "Welcome",
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": format!("Page {slug}, revision {revision}.")},
                {"kind": "panel", "panel": "fugue.read", "args": {"slug": "hello-world"}},
                {"kind": "panel", "panel": "fugue.latest", "args": {}}
            ]
        })
    }

    pub fn draft_of(v: &Value) -> PageDraft {
        check_page_draft(&bytes(v), &rules()).unwrap()
    }

    pub fn draft(slug: &str, revision: u64) -> PageDraft {
        draft_of(&page_json(slug, revision))
    }

    pub fn slug(s: &str) -> PostSlug {
        PostSlug::try_from(s).unwrap()
    }

    pub fn next(previous: Option<&PageIndex>, change: PageIndexChange<'_>) -> PageIndex {
        match next_page_index(
            previous,
            previous.map(PageIndex::generation),
            change,
            &rules(),
        )
        .unwrap()
        {
            NextPageIndex::Next(s) => s.index().clone(),
            NextPageIndex::Unchanged => panic!("expected a next index"),
        }
    }

    pub fn publish(d: &PageDraft, slot: SlotChoice) -> PageIndexChange<'_> {
        PageIndexChange::Publish {
            slug: d.page().slug(),
            version: d.version(),
            bytes: d.bytes(),
            slot,
        }
    }

    pub fn by_slug(s: &str) -> PageAddress {
        PageAddress::parse(Some(s), None).unwrap()
    }

    pub fn home() -> PageAddress {
        PageAddress::parse(None, Some("home")).unwrap()
    }

    /// The refusal of a read, which never carries a sample or a hint.
    pub fn refused(index: &PageIndex, at: &PageAddress, b: &[u8]) -> Vec<(String, Rule)> {
        let e = public_page(index, at, b, &frame()).unwrap_err();
        assert!(
            e.iter().all(|e| e.sample.is_none() && e.hint.is_none()),
            "{e:?}"
        );
        e.into_iter().map(|e| (e.path, e.rule)).collect()
    }

    pub fn answer(index: &PageIndex, at: &PageAddress, b: &[u8]) -> Value {
        serde_json::to_value(public_page(index, at, b, &frame()).unwrap().answer()).unwrap()
    }

    /// Whether the read says a Panel was left out.
    pub fn left_out(index: &PageIndex, at: &PageAddress, b: &[u8]) -> bool {
        public_page(index, at, b, &frame())
            .unwrap()
            .panel_left_out()
    }

    /// `v` as a stored version this Fugue would not make, listed in Slot
    /// `home` as the Fugue that signed it listed it: bytes and index.
    pub fn stored_by_another_fugue(v: &Value) -> (Vec<u8>, PageIndex) {
        let mut own = v.clone();
        own["blocks"] = json!([{"kind": "text", "text": "Any Page."}]);
        let d = draft_of(&own);
        let real = next(None, publish(&d, SlotChoice::Take(Slot::Home)));
        let b = bytes(v);
        let mut index = serde_json::to_value(&real).unwrap();
        index["pages"][0]["version"] = serde_json::to_value(ContentHash::of(&b)).unwrap();
        (
            b,
            accept_page_index(&bytes(&index), Environment::Staging).unwrap(),
        )
    }

    /// A Panel of a kind this Fugue's list doesn't have.
    pub fn unknown_panel() -> Value {
        json!({"kind": "panel", "panel": "site.later", "args": {"any": [1, "thing"]}})
    }

    pub fn with_blocks(blocks: &Value) -> Value {
        let mut v = page_json("welcome", 1);
        v["blocks"] = blocks.clone();
        v
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    // security: fugue.page with both or neither of slug and slot, or an
    // unknown Slot, answers invalid_arguments and reads nothing.
    #[test]
    fn given_both_neither_or_an_unknown_slot_when_addressed_then_there_is_no_address() {
        assert_eq!(PageAddress::parse(None, None), None);
        assert_eq!(PageAddress::parse(Some("about"), Some("home")), None);
        for word in ["none", "keep", "Home", "footer", "", "home ", "../home"] {
            assert_eq!(PageAddress::parse(None, Some(word)), None, "{word:?}");
        }
        for s in [
            "",
            "About",
            "a/b",
            "a..b",
            "a%2fb",
            "a--b",
            "-a",
            "\u{0430}bout",
            &"a".repeat(MAX_SLUG_CHARS + 1),
        ] {
            assert_eq!(PageAddress::parse(Some(s), None), None, "{s:?}");
        }
    }

    // security: a Page row planted without a signed index entry is never
    // served: the index is the only way in.
    #[test]
    fn given_a_stored_page_the_index_does_not_list_when_read_then_it_is_not_listed() {
        let listed = draft("welcome", 1);
        let index = next(None, publish(&listed, SlotChoice::Keep));
        let planted = draft("about", 1);
        assert_eq!(
            refused(&index, &by_slug("about"), planted.bytes()),
            [("$".to_owned(), Rule::NotListed)]
        );
        // No Page holds home, so nothing is served there either.
        assert_eq!(
            refused(&index, &home(), listed.bytes()),
            [("$".to_owned(), Rule::NotListed)]
        );
    }

    #[test]
    fn given_stored_bytes_that_are_not_the_listed_version_when_read_then_they_are_refused() {
        let listed = draft("welcome", 2);
        let index = next(None, publish(&listed, SlotChoice::Take(Slot::Home)));
        // Another revision of the same Page, a different Page, and changed bytes.
        let older = draft("welcome", 1);
        assert_eq!(
            refused(&index, &home(), older.bytes()),
            [("$".to_owned(), Rule::HashMismatch)]
        );
        let mut changed = listed.bytes().to_vec();
        changed.push(b' ');
        assert_eq!(
            refused(&index, &by_slug("welcome"), &changed),
            [("$".to_owned(), Rule::HashMismatch)]
        );
    }

    #[test]
    fn given_a_page_index_whose_entry_names_another_revision_when_read_then_it_is_refused() {
        let d = draft("welcome", 1);
        let real = next(None, publish(&d, SlotChoice::Keep));
        // The same version under a revision the bytes don't hold: an index
        // the core would never sign, read as if it had been.
        let mut v = serde_json::to_value(&real).unwrap();
        v["pages"][0]["revision"] = json!(2);
        let forged = accept_page_index(&bytes(&v), Environment::Staging).unwrap();
        assert_eq!(
            refused(&forged, &by_slug("welcome"), d.bytes()),
            [("$.revision".to_owned(), Rule::RevisionMismatch)]
        );
    }
}

/// OVT-0011, D-402: a stored Page outlives a Panel kind. After a rollback the
/// list can lack a kind a published Page holds; the public read leaves that
/// Panel out, and nothing else about the Page is checked less.
#[cfg(test)]
mod unknown_panel_kinds {
    use super::support::*;

    #[test]
    fn given_a_published_page_with_an_unknown_kind_when_read_then_it_is_the_page_without_it() {
        let own = json!({"kind": "text", "text": "Words."});
        let known = json!({"kind": "panel", "panel": "fugue.latest", "args": {}});
        let gone = unknown_panel();
        for (mixed, plain) in [
            (json!([gone, own, known]), json!([own, known])),
            (json!([own, gone, known]), json!([own, known])),
            (json!([own, known, gone, gone]), json!([own, known])),
        ] {
            let (b, index) = stored_by_another_fugue(&with_blocks(&mixed));
            let (b2, index2) = stored_by_another_fugue(&with_blocks(&plain));
            for at in [home(), by_slug("welcome")] {
                let a = answer(&index, &at, &b);
                assert_eq!(a, answer(&index2, &at, &b2));
                assert!(!a.to_string().contains("site.later"));
            }
        }
    }

    #[test]
    fn given_a_page_of_only_unknown_kinds_when_read_then_it_has_no_blocks() {
        let (b, index) = stored_by_another_fugue(&with_blocks(&json!([unknown_panel()])));
        let a = answer(&index, &home(), &b);
        assert_eq!(a["body"]["blocks"], json!([]));
        assert_eq!(a["body"]["panels"], json!({"place": "home", "blocks": []}));
    }

    // FU-877: the caller is told, beside the answer, so its log can say so.
    #[test]
    fn given_a_page_when_read_then_whether_a_panel_was_left_out_is_told_beside_the_answer() {
        let own = json!({"kind": "text", "text": "Words."});
        let known = json!({"kind": "panel", "panel": "fugue.latest", "args": {}});
        let gone = unknown_panel();
        for (blocks, lost) in [
            (json!([gone]), true),
            (json!([gone, own, known]), true),
            (json!([own, known, gone]), true),
            (json!([own, gone, gone, known]), true),
            (json!([own, known]), false),
            (json!([known]), false),
            (json!([own]), false),
        ] {
            let (b, index) = stored_by_another_fugue(&with_blocks(&blocks));
            for at in [home(), by_slug("welcome")] {
                assert_eq!(left_out(&index, &at, &b), lost, "{blocks}");
            }
        }
    }

    // security: only the unknown kind is let by. The bytes must still be the
    // signed version, and every other rule still holds.
    #[test]
    fn given_any_other_fault_when_read_then_the_page_is_still_refused() {
        let own = json!({"kind": "text", "text": "Words."});
        let gone = unknown_panel();
        for (bad, rule) in [
            (
                json!({"kind": "panel", "panel": "fugue.page", "args": {"slot": "home"}}),
                Rule::PanelSource,
            ),
            (
                json!({"kind": "panel", "panel": "fugue.latest", "args": {"limit": 3}}),
                Rule::UnknownField,
            ),
            (
                json!({"kind": "panel", "panel": "site.later"}),
                Rule::MissingField,
            ),
            (
                json!({"kind": "panel", "panel": "site.later", "args": {}, "more": 1}),
                Rule::UnknownField,
            ),
            (
                json!({"kind": "panel", "panel": 7, "args": {}}),
                Rule::WrongType,
            ),
            (
                json!({"kind": "poll", "id": "a", "question": "Q?", "choices": []}),
                Rule::InteractiveOnPage,
            ),
        ] {
            let (b, index) = stored_by_another_fugue(&with_blocks(&json!([own, gone, bad])));
            let found = refused(&index, &home(), &b);
            assert_eq!(
                found.iter().map(|f| f.1).collect::<Vec<_>>(),
                [rule],
                "{bad}"
            );
            assert!(found[0].0.starts_with("$.blocks[2]"), "{found:?}");
        }
        let (b, index) = stored_by_another_fugue(&with_blocks(&json!([])));
        assert_eq!(
            refused(&index, &home(), &b),
            [("$.blocks".to_owned(), Rule::TooFew)]
        );
        let (mut b, index) = stored_by_another_fugue(&with_blocks(&json!([own, gone])));
        b.push(b' ');
        assert_eq!(
            refused(&index, &home(), &b),
            [("$".to_owned(), Rule::HashMismatch)]
        );
    }

    // Drafts, publishing and the Owner Tools stay strict: the Owner is told.
    #[test]
    fn given_an_unknown_kind_when_drafted_or_read_back_for_the_owner_then_it_is_refused() {
        let v = with_blocks(&json!([unknown_panel()]));
        let b = bytes(&v);
        for e in [
            check_page(&b).unwrap_err(),
            check_page_draft(&b, &rules()).unwrap_err(),
            stored_page_version(&slug("welcome"), &ContentHash::of(&b), &b).unwrap_err(),
        ] {
            assert_eq!(
                e.iter().map(|e| e.rule).collect::<Vec<_>>(),
                [Rule::UnknownPanelKind]
            );
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    // fugue.page reads the published Page by slug or by Slot, with its
    // Blocks as structured content.
    #[test]
    fn given_a_published_page_holding_home_when_read_by_slot_or_slug_then_both_answer_it() {
        let d = draft("welcome", 3);
        let index = next(None, publish(&d, SlotChoice::Take(Slot::Home)));
        let a = answer(&index, &home(), d.bytes());
        let body = &a["body"];
        assert_eq!(body["slug"], "welcome");
        assert_eq!(body["title"], "Welcome");
        assert_eq!(body["revision"], 3);
        assert_eq!(body["published"], "2027-01-01T10:00:00Z");
        assert_eq!(body["updated"], "2027-01-02T09:30:00Z");
        assert_eq!(body["slot"], "home");
        assert_eq!(body["blocks"][0]["type"], "block");
        assert_eq!(
            body["blocks"][1],
            json!({"type": "panel", "kind": "fugue.read", "args": {"slug": "hello-world"}})
        );
        assert_eq!(
            body["panels"],
            json!({"place": "home", "blocks": [
                {"type": "own"},
                {"type": "panel", "kind": "fugue.read", "args": {"slug": "hello-world"}},
                {"type": "panel", "kind": "fugue.latest", "args": {}}
            ]})
        );
        for member in ["licence", "about", "source"] {
            assert!(a[member].is_object() || a[member].is_string(), "{member}");
        }
        // By slug the same Page reads at its path.
        let b = answer(&index, &by_slug("welcome"), d.bytes());
        assert_eq!(b["body"]["panels"]["place"], "path");
        assert_eq!(b["body"]["blocks"], body["blocks"]);
    }

    #[test]
    fn given_a_page_with_no_slot_when_read_by_slug_then_the_answer_has_no_slot_member() {
        let d = draft("about", 1);
        let index = next(None, publish(&d, SlotChoice::Keep));
        let a = answer(&index, &by_slug("about"), d.bytes());
        assert!(a["body"].get("slot").is_none(), "{a}");
    }

    #[test]
    fn given_home_moved_when_read_then_home_answers_the_new_holder_and_the_old_stays_by_slug() {
        let about = draft("about", 1);
        let welcome = draft("welcome", 1);
        let a = next(None, publish(&about, SlotChoice::Take(Slot::Home)));
        let b = next(Some(&a), publish(&welcome, SlotChoice::Take(Slot::Home)));
        assert_eq!(listed_page(&b, &home()).unwrap().slug(), &slug("welcome"));
        assert_eq!(
            answer(&b, &home(), welcome.bytes())["body"]["slug"],
            "welcome"
        );
        let old = answer(&b, &by_slug("about"), about.bytes());
        assert!(old["body"].get("slot").is_none());
    }

    // A missing, draft or unpublished Page is not listed, so the shell
    // answers the one not-found answer for each.
    #[test]
    fn given_a_missing_or_unpublished_page_when_listed_then_nothing_is_listed() {
        let d = draft("about", 1);
        let a = next(None, publish(&d, SlotChoice::Take(Slot::Home)));
        let s = slug("about");
        let b = next(Some(&a), PageIndexChange::Unpublish { slug: &s });
        assert!(listed_page(&b, &by_slug("about")).is_none());
        assert!(listed_page(&b, &home()).is_none());
        assert!(listed_page(&b, &by_slug("never")).is_none());
    }

    // The answer of the biggest Page fugue.page can serve fits the
    // fugue.page Panel kind's max_bytes, so the composer never refuses a
    // Page Fugue published (PR 1 code review note 2).
    #[test]
    fn given_the_biggest_page_when_answered_then_it_fits_the_panel_kinds_max_bytes() {
        let max = PanelVocabulary::shipped()
            .unwrap()
            .kind("fugue.page")
            .unwrap()
            .max_bytes()
            .unwrap();
        // The widest character serde writes (4 bytes) in every Block at its
        // cap, as many as fit under the Page's byte cap.
        let wide = "\u{1F3B5}".repeat(MAX_BLOCK_CHARS);
        let mut v = page_json("biggest", 1);
        v["title"] = json!("\u{1F3B5}".repeat(MAX_TITLE_CHARS));
        // Every Block is the same, so each adds the same bytes: measure one
        // and count, rather than write the whole Page again per Block.
        let block = json!({"kind": "text", "text": wide});
        let mut size = |n: usize| {
            v["blocks"] = json!(vec![&block; n]);
            bytes(&v).len()
        };
        let (one, two) = (size(1), size(2));
        let fit = MAX_BLOCKS.min(1 + (MAX_PAGE_BYTES - one) / (two - one));
        assert!(size(fit) <= MAX_PAGE_BYTES);
        assert!(fit == MAX_BLOCKS || size(fit + 1) > MAX_PAGE_BYTES);
        size(fit);
        let d = draft_of(&v);
        assert!(
            d.bytes().len() > MAX_PAGE_BYTES * 9 / 10,
            "{}",
            d.bytes().len()
        );
        let index = next(None, publish(&d, SlotChoice::Take(Slot::Home)));
        let text = serde_json::to_string(
            &public_page(&index, &home(), d.bytes(), &frame())
                .unwrap()
                .answer(),
        )
        .unwrap();
        assert!(
            u64::try_from(text.len()).unwrap() <= max,
            "{} > {max}",
            text.len()
        );
        // And the bound holds by construction, not only for this Page: the
        // Page's own cap, a `{"type":"block","block":...}` wrapper per item,
        // its Page Blocks (Counterpoint reads at most MAX_PAGE_BLOCKS_BYTES
        // of them) and the public frame (a few KiB of capped text and URLs).
        let bound = MAX_PAGE_BYTES + MAX_BLOCKS * 32 + MAX_PAGE_BLOCKS_BYTES + 64 * 1024;
        assert!(u64::try_from(bound).unwrap() <= max, "{bound} > {max}");
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    proptest! {
        // Whatever a Page index lists, the address finds the entry the
        // index names there, and the answer is exactly that Page.
        #[test]
        fn any_listed_page_answers_by_slug_and_its_slot(
            revision in 1u64..50,
            take in any::<bool>(),
            // At most nine digits: `page_json` puts the name in the Page's
            // text, where ten in a row are refused as a phone number (D-51).
            name in "[a-z][a-z0-9]{0,9}",
        ) {
            let d = draft(&name, revision);
            let slot = if take { SlotChoice::Take(Slot::Home) } else { SlotChoice::Keep };
            let index = next(None, publish(&d, slot));
            let a = answer(&index, &by_slug(&name), d.bytes());
            prop_assert_eq!(&a["body"]["slug"], &json!(name));
            prop_assert_eq!(&a["body"]["revision"], &json!(revision));
            prop_assert_eq!(listed_page(&index, &home()).is_some(), take);
            if take {
                prop_assert_eq!(&answer(&index, &home(), d.bytes())["body"]["blocks"], &a["body"]["blocks"]);
            }
        }
    }
}
