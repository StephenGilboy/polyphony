//! FUG-0014 PR 1: Pages in the core (D-383, D-393): a Page checked and made
//! canonical, its Panel Blocks checked against Counterpoint's closed list,
//! its Page Blocks for planning, and its diff. Security scenarios first,
//! then acceptance, then properties (D-32, D-35).
//!
//! Every fixture is synthetic: example.com and made-up shapes built at test
//! time, never a whole secret written down.

#[cfg(test)]
mod support {
    pub use counterpoint::PagePlace;
    pub use fugue_core::limits::*;
    pub use fugue_core::*;
    pub use serde_json::{Value, json};

    pub fn bytes(v: &Value) -> Vec<u8> {
        serde_json::to_vec(v).unwrap()
    }

    /// 2027-01-03T00:00:00Z.
    pub const NOW: u64 = 1_798_934_400;

    pub fn rules_in<'a>(env: Environment, own: &'a [&'a str]) -> OwnerRules<'a> {
        OwnerRules {
            environment: env,
            now: UnixSeconds::new(NOW).unwrap(),
            date_skew_secs: 300,
            own_credentials: own,
        }
    }

    pub fn rules() -> OwnerRules<'static> {
        rules_in(Environment::Staging, &[])
    }

    pub fn panel(kind: &str, args: Value) -> Value {
        json!({"kind": "panel", "panel": kind, "args": args})
    }

    pub fn page_json(slug: &str, revision: u64) -> Value {
        json!({
            "slug": slug,
            "title": "Welcome",
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": "## Principles\n\n1. Build things that leave power with people.\n2. Keep a human on anything irreversible."},
                panel("site.mcp_url", json!({})),
                {"kind": "code", "language": "text", "text": "claude mcp add example"},
                panel("fugue.latest", json!({})),
                {"kind": "quote", "text": "Tell the truth in your logs.", "attribution": "A principle"},
                panel("fugue.read", json!({"slug": "hello-world"})),
                panel("tonic.profile", json!({})),
                panel("site.chat", json!({}))
            ]
        })
    }

    pub fn with_block(mut v: Value, at: usize, block: Value) -> Value {
        v["blocks"][at] = block;
        v
    }

    pub fn draft(v: &Value) -> PageDraft {
        check_page_draft(&bytes(v), &rules()).unwrap()
    }

    /// The refusals of a draft, which never carry a sample or a hint.
    pub fn refusals(v: &Value, r: &OwnerRules<'_>) -> Vec<(String, Rule)> {
        let e = check_page_draft(&bytes(v), r).unwrap_err();
        assert!(
            e.iter().all(|e| e.sample.is_none() && e.hint.is_none()),
            "{e:?}"
        );
        e.into_iter().map(|e| (e.path, e.rule)).collect()
    }

    pub fn refused(v: &Value) -> Vec<(String, Rule)> {
        refusals(v, &rules())
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    // security 1: Page text with markup, script, a link outside the rules or
    // a credential shape is refused when drafted.
    #[test]
    fn given_page_text_with_markup_script_or_a_bad_link_when_drafted_then_it_is_refused() {
        for (text, rule) in [
            ("Hello <b>there</b>", Rule::RawHtml),
            ("Run javascript:alert(1) now", Rule::ScriptLink),
            ("[go](javascript:alert)", Rule::InvalidLink),
            ("[go](http://plain.example.com/a)", Rule::InvalidLink),
        ] {
            let v = with_block(
                page_json("welcome", 1),
                0,
                json!({"kind": "text", "text": text}),
            );
            let r = refused(&v);
            assert_eq!(r.len(), 1, "{text}: {r:?}");
            assert_eq!(r[0].0, "$.blocks[0].text", "{text}");
            assert_eq!(r[0].1, rule, "{text}");
        }
    }

    // security 1: the phone net (D-51) reads a Page's text, and it counts a
    // run of digits inside a word too: ten are refused, nine are not.
    #[test]
    fn given_page_text_with_a_phone_number_when_drafted_then_it_is_refused() {
        let page = |text: &str| {
            with_block(
                page_json("welcome", 1),
                0,
                json!({"kind": "text", "text": text}),
            )
        };
        for text in ["Call (555) 123-4567", "Page a0000000000, revision 1."] {
            assert_eq!(
                refused(&page(text)),
                [("$.blocks[0].text".to_owned(), Rule::PhoneNumber)],
                "{text}"
            );
        }
        draft(&page("Page a000000000, revision 1."));
    }

    #[test]
    fn given_a_credential_shape_or_the_runs_own_credential_in_a_page_when_drafted_then_it_is_refused()
     {
        let shape = format!("{}{}", "ghp_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8");
        let v = with_block(
            page_json("welcome", 1),
            2,
            json!({"kind": "code", "text": shape}),
        );
        assert_eq!(
            refused(&v),
            [("$.blocks[2].text".to_owned(), Rule::CredentialShape)]
        );
        let own = format!("{}-{}", "Own", "z".repeat(20));
        let mine = [own.as_str()];
        let v = with_block(
            page_json("welcome", 1),
            0,
            json!({"kind": "text", "text": format!("Key {own} here.")}),
        );
        assert_eq!(
            refusals(&v, &rules_in(Environment::Staging, &mine)),
            [("$.blocks[0].text".to_owned(), Rule::RunCredential)]
        );
        let mut v = page_json("welcome", 1);
        v["title"] = json!(format!("Title {own}"));
        assert_eq!(
            refusals(&v, &rules_in(Environment::Staging, &mine)),
            [("$.title".to_owned(), Rule::RunCredential)]
        );
    }

    // FU-790: a Page's links are read like a Post's.
    #[test]
    fn given_a_random_looking_token_in_a_page_link_when_drafted_then_it_is_refused() {
        let t = ["q7Rt", "Zk2m", "Wx9P", "b4Lc", "V8nd", "H3sy"].concat();
        let v = with_block(
            page_json("welcome", 1),
            0,
            json!({"kind": "text", "text": format!("[go](https://api.example.com/?t={t})")}),
        );
        assert_eq!(
            refused(&v),
            [("$.blocks[0].text".to_owned(), Rule::LongOpaqueRun)]
        );
    }

    // security 2: a Panel Block naming an unknown kind, an Owner or write
    // Tool, or arguments outside its bounds is refused, naming its place and
    // never echoing what the Page wrote.
    #[test]
    fn given_a_panel_block_outside_the_closed_list_when_drafted_then_it_is_refused() {
        for (block, rule) in [
            (
                panel("fugue.publish_post", json!({})),
                Rule::UnknownPanelKind,
            ),
            (panel("fugue.draft_post", json!({})), Rule::UnknownPanelKind),
            (panel("fugue.respond", json!({})), Rule::UnknownPanelKind),
            (panel("Fugue.latest", json!({})), Rule::UnknownPanelKind),
            (panel("fugue.lаtest", json!({})), Rule::UnknownPanelKind),
            (
                panel("fugue.latest", json!({"count": 5})),
                Rule::UnknownField,
            ),
            (panel("fugue.read", json!({})), Rule::MissingField),
            (panel("fugue.read", json!({"slug": 7})), Rule::WrongType),
            (
                panel("fugue.read", json!({"slug": "a".repeat(65)})),
                Rule::TooLong,
            ),
            (
                panel("fugue.read", json!({"slug": "Secret-Slug"})),
                Rule::InvalidId,
            ),
            (
                panel("fugue.read", json!({"slug": "../etc"})),
                Rule::InvalidId,
            ),
            (panel("fugue.latest", json!([])), Rule::WrongType),
        ] {
            let v = with_block(page_json("welcome", 1), 3, block.clone());
            let e = check_page_draft(&bytes(&v), &rules()).unwrap_err();
            let got: Vec<_> = e.iter().map(|e| (e.path.as_str(), e.rule)).collect();
            assert_eq!(got, [("$.blocks[3]", rule)], "{block}");
            let shown = format!("{e:?}");
            for secret in [
                "publish_post",
                "draft_post",
                "respond",
                "Secret",
                "etc",
                "lаtest",
            ] {
                assert!(!shown.contains(secret), "{block}: {shown}");
            }
        }
    }

    #[test]
    fn given_a_panel_block_with_a_repeated_or_extra_member_when_drafted_then_it_is_refused() {
        let text = String::from_utf8(bytes(&page_json("welcome", 1)))
            .unwrap()
            .replacen(
                r#"{"args":{"slug":"hello-world"}"#,
                r#"{"args":{"slug":"hello-world","slug":"other"}"#,
                1,
            );
        assert!(text.contains(r#""slug":"other""#));
        let e = check_page_draft(text.as_bytes(), &rules()).unwrap_err();
        assert!(e.iter().any(|e| e.rule == Rule::DuplicateKey), "{e:?}");
        let v = with_block(
            page_json("welcome", 1),
            1,
            json!({"kind": "panel", "panel": "site.mcp_url", "args": {}, "tool": "fugue.write"}),
        );
        assert_eq!(
            refused(&v),
            [("$.blocks[1].tool".to_owned(), Rule::UnknownField)]
        );
    }

    // security 5: a slug that looks like a path is refused.
    #[test]
    fn given_a_slug_that_looks_like_a_path_when_drafted_then_it_is_refused() {
        for slug in [
            "../home",
            "a/b",
            "a.b",
            "a%2Fb",
            "%2e%2e",
            "Home",
            "hоme",
            "a--b",
            "-a",
            "a-",
            "",
            &"a".repeat(65),
        ] {
            let mut v = page_json("welcome", 1);
            v["slug"] = json!(slug);
            let r = refused(&v);
            assert!(
                r.iter()
                    .any(|(p, rule)| p == "$.slug" && *rule == Rule::InvalidId),
                "{slug:?}: {r:?}"
            );
        }
    }

    // D-393: Pages never nest.
    #[test]
    fn given_a_page_source_as_a_panel_block_when_drafted_then_it_is_refused() {
        for args in [json!({"slot": "home"}), json!({"slug": "about"})] {
            let v = with_block(page_json("welcome", 1), 3, panel("fugue.page", args));
            assert_eq!(refused(&v), [("$.blocks[3]".to_owned(), Rule::PanelSource)]);
        }
    }

    // The Page is checked again from its stored bytes before signing: the
    // same function, so a planted draft can't skip a rule.
    #[test]
    fn given_stored_page_bytes_that_dont_hash_to_their_version_then_they_are_refused() {
        let d = draft(&page_json("welcome", 1));
        let slug = d.page().slug().clone();
        assert_eq!(
            stored_page_version(&slug, d.version(), d.bytes()).as_ref(),
            Ok(d.page())
        );
        let mut tampered = d.bytes().to_vec();
        tampered.push(b' ');
        let e = stored_page_version(&slug, d.version(), &tampered).unwrap_err();
        assert_eq!(e[0].rule, Rule::HashMismatch);
        let other = draft(&page_json("other", 1));
        let e = stored_page_version(&slug, other.version(), other.bytes()).unwrap_err();
        assert_eq!(e[0].rule, Rule::SlugMismatch);
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    // acceptance 1: a Page is a slug, a title, a revision, dates and Blocks
    // (non-interactive Blocks and Panel Blocks).
    #[test]
    fn a_page_is_a_slug_a_title_a_revision_dates_and_blocks() {
        let d = draft(&page_json("welcome", 3));
        let p = d.page();
        assert_eq!(p.slug().as_str(), "welcome");
        assert_eq!(p.title().as_str(), "Welcome");
        assert_eq!(p.revision().get(), 3);
        assert_eq!(p.published().as_str(), "2027-01-01T10:00:00Z");
        assert_eq!(p.updated().as_str(), "2027-01-02T09:30:00Z");
        assert_eq!(p.blocks().len(), 8);
        let panels: Vec<&str> = p
            .blocks()
            .iter()
            .filter_map(|b| match b {
                PageItem::Panel { kind, .. } => Some(kind.as_str()),
                PageItem::Block { .. } => None,
            })
            .collect();
        assert_eq!(
            panels,
            [
                "site.mcp_url",
                "fugue.latest",
                "fugue.read",
                "tonic.profile",
                "site.chat"
            ]
        );
    }

    #[test]
    fn a_page_has_exactly_its_documented_fields() {
        for (field, rule) in [
            ("summary", Rule::UnknownField),
            ("tags", Rule::UnknownField),
            ("slot", Rule::UnknownField),
        ] {
            let mut v = page_json("welcome", 1);
            v[field] = json!("x");
            assert_eq!(refused(&v), [(format!("$.{field}"), rule)], "{field}");
        }
        for field in [
            "slug",
            "title",
            "published",
            "updated",
            "revision",
            "blocks",
        ] {
            let mut v = page_json("welcome", 1);
            v.as_object_mut().unwrap().remove(field);
            assert_eq!(
                refused(&v),
                [(format!("$.{field}"), Rule::MissingField)],
                "{field}"
            );
        }
        let mut v = page_json("welcome", 1);
        v["blocks"] = json!([]);
        assert_eq!(refused(&v), [("$.blocks".to_owned(), Rule::TooFew)]);
    }

    // acceptance 2 (D-393): a Poll or Prompt Block on a Page is refused.
    #[test]
    fn given_a_poll_or_prompt_block_on_a_page_when_drafted_then_it_is_refused() {
        for block in [
            json!({"kind": "prompt", "id": "what_next", "question": "What next?"}),
            json!({"kind": "poll", "id": "favourite", "question": "Which?",
                   "choices": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]}),
        ] {
            let v = with_block(page_json("welcome", 1), 2, block.clone());
            assert_eq!(
                refused(&v),
                [("$.blocks[2]".to_owned(), Rule::InteractiveOnPage)],
                "{block}"
            );
        }
    }

    // The Page's own Blocks follow the Post's content rules: headings in
    // order, link texts that say where they go.
    #[test]
    fn a_pages_text_follows_the_content_rules_across_its_blocks() {
        let v = with_block(
            page_json("welcome", 1),
            4,
            json!({"kind": "text", "text": "#### Too deep"}),
        );
        assert_eq!(
            refused(&v),
            [("$.blocks[4].text".to_owned(), Rule::HeadingSkipped)]
        );
    }

    #[test]
    fn in_production_a_synthetic_slug_is_refused_and_in_staging_it_is_kept() {
        let v = page_json("synthetic-home", 1);
        assert!(check_page_draft(&bytes(&v), &rules()).is_ok());
        assert_eq!(
            refusals(&v, &rules_in(Environment::Production, &[])),
            [("$.slug".to_owned(), Rule::SyntheticSlug)]
        );
    }

    #[test]
    fn a_pages_dates_follow_the_owner_rules() {
        let mut v = page_json("welcome", 1);
        v["updated"] = json!("2027-01-04T00:00:00Z");
        assert_eq!(refused(&v), [("$.updated".to_owned(), Rule::DateInFuture)]);
        let mut v = page_json("welcome", 1);
        v["updated"] = json!("2026-12-31T00:00:00Z");
        assert_eq!(
            refused(&v),
            [("$.updated".to_owned(), Rule::UpdatedBeforePublished)]
        );
    }

    // The draft is canonical: the same Page however it was written has one
    // version, and its bytes read back to the same Page.
    #[test]
    fn a_page_draft_is_canonical_and_its_version_is_the_hash_of_its_bytes() {
        let v = page_json("welcome", 1);
        let d = draft(&v);
        assert_eq!(d.version(), &ContentHash::of(d.bytes()));
        assert_eq!(check_page(d.bytes()).as_ref(), Ok(d.page()));
        assert_eq!(page_document(d.page()), d.bytes());
        let pretty = serde_json::to_vec_pretty(&v).unwrap();
        let again = check_page_draft(&pretty, &rules()).unwrap();
        assert_eq!(again.version(), d.version());
        assert_eq!(again.bytes(), d.bytes());
    }

    // The Page Blocks Counterpoint plans: one Own per own Block, each Panel
    // Block's kind and checked arguments, in order, at the place asked for.
    #[test]
    fn a_pages_blocks_for_planning_keep_its_order_and_panels() {
        let d = draft(&page_json("welcome", 1));
        let home = d.page().page_blocks(PagePlace::Home);
        assert_eq!(home.place, PagePlace::Home);
        assert_eq!(
            serde_json::to_value(&home.blocks).unwrap(),
            json!([
                {"type": "own"},
                {"type": "panel", "kind": "site.mcp_url", "args": {}},
                {"type": "own"},
                {"type": "panel", "kind": "fugue.latest", "args": {}},
                {"type": "own"},
                {"type": "panel", "kind": "fugue.read", "args": {"slug": "hello-world"}},
                {"type": "panel", "kind": "tonic.profile", "args": {}},
                {"type": "panel", "kind": "site.chat", "args": {}}
            ])
        );
        assert_eq!(counterpoint::check_page_blocks(&home), Ok(()));
        assert_eq!(d.page().page_blocks(PagePlace::Path).place, PagePlace::Path);
    }

    // acceptance 3 (Panel part): the diff names every Panel Block added,
    // removed or changed.
    #[test]
    fn the_page_diff_names_each_panel_block_added_removed_or_changed() {
        let served = draft(&page_json("welcome", 1));
        let mut v = page_json("welcome", 2);
        let blocks = v["blocks"].as_array_mut().unwrap();
        blocks.remove(6); // tonic.profile removed
        blocks[5] = panel("fugue.read", json!({"slug": "second-post"})); // changed
        blocks.push(panel("fugue.latest", json!({}))); // added at the end
        let d = draft(&v);
        let diff = page_diff(Some(served.page()), d.page());
        assert_eq!(diff.status, DraftStatus::Revision);
        assert_eq!(
            serde_json::to_value(&diff.blocks).unwrap(),
            json!([
                {"change": "changed", "was": 5, "at": 5,
                 "before": "Panel fugue.read {\"slug\":\"hello-world\"}",
                 "after": "Panel fugue.read {\"slug\":\"second-post\"}"},
                {"change": "removed", "was": 6, "before": "Panel tonic.profile"},
                {"change": "added", "at": 7, "after": "Panel fugue.latest"}
            ])
        );
        assert_eq!(
            serde_json::to_value(&diff.fields).unwrap(),
            json!([{"field": "revision", "before": "1", "after": "2"}])
        );
    }

    #[test]
    fn a_new_page_and_the_same_page_have_their_status() {
        let d = draft(&page_json("welcome", 1));
        let new = page_diff(None, d.page());
        assert_eq!(new.status, DraftStatus::New);
        assert_eq!(new.blocks.len(), 8);
        let same = page_diff(Some(d.page()), d.page());
        assert_eq!(same.status, DraftStatus::Same);
        assert!(same.blocks.is_empty() && same.fields.is_empty());
    }

    // acceptance 7: a slug is lowercase letters, digits and single hyphens,
    // bounded in length.
    #[test]
    fn a_slug_of_lowercase_letters_digits_and_single_hyphens_up_to_the_cap_is_kept() {
        for slug in ["home", "about-me", "a", "2027", &"a".repeat(MAX_SLUG_CHARS)] {
            let mut v = page_json("welcome", 1);
            v["slug"] = json!(slug);
            assert!(check_page_draft(&bytes(&v), &rules()).is_ok(), "{slug}");
        }
    }

    #[test]
    fn the_page_cap_is_within_the_post_cap() {
        const { assert!(MAX_PAGE_BYTES <= MAX_POST_BYTES) };
        let mut v = page_json("welcome", 1);
        v["title"] = json!("x".repeat(MAX_PAGE_BYTES));
        assert_eq!(refused(&v), [("$".to_owned(), Rule::TooLarge)]);
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    fn arb_block() -> impl Strategy<Value = Value> {
        prop_oneof![
            "[a-z ]{1,40}".prop_map(|t| json!({"kind": "text", "text": format!("w{t}")})),
            "[a-z(){} ]{1,40}".prop_map(|t| json!({"kind": "code", "text": format!("x{t}")})),
            "[a-z ]{1,40}".prop_map(|t| json!({"kind": "quote", "text": format!("q{t}")})),
            Just(panel("site.mcp_url", json!({}))),
            Just(panel("site.chat", json!({}))),
            Just(panel("fugue.latest", json!({}))),
            Just(panel("tonic.profile", json!({}))),
            "[a-z0-9]{1,10}(-[a-z0-9]{1,10}){0,2}"
                .prop_map(|s| panel("fugue.read", json!({"slug": s}))),
        ]
    }

    proptest! {
        // The printer round-trips: check_page(page_document(p)) == p.
        #[test]
        fn a_checked_page_printed_reads_back_as_itself(
            blocks in proptest::collection::vec(arb_block(), 1..20),
            revision in 1u64..1000,
        ) {
            let mut v = page_json("welcome", revision);
            v["blocks"] = Value::Array(blocks);
            let d = draft(&v);
            let again = check_page(&page_document(d.page()));
            prop_assert_eq!(again.as_ref(), Ok(d.page()));
            // Every Page that passes plans: its Page Blocks pass Counterpoint.
            prop_assert_eq!(counterpoint::check_page_blocks(&d.page().page_blocks(PagePlace::Path)), Ok(()));
            // The diff against itself is empty, against nothing all added.
            prop_assert!(page_diff(Some(d.page()), d.page()).blocks.is_empty());
            prop_assert_eq!(page_diff(None, d.page()).blocks.len(), d.page().blocks().len());
        }
    }
}
