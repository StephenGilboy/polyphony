//! FUG-0014 PR 2a: the signed Page index and Slots (D-383, D-393). Which
//! Pages are published and which Page holds `home`, signed under its own
//! envelope tag. Security scenarios first, then acceptance, then
//! properties (D-32, D-35).
//!
//! Every fixture is synthetic: made-up slugs and keys from fixed seeds.

#[cfg(test)]
mod support {
    pub use counterpoint::KeyId;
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

    pub fn page_json(slug: &str, revision: u64) -> Value {
        json!({
            "slug": slug,
            "title": "Welcome",
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-02T09:30:00Z",
            "revision": revision,
            "blocks": [
                {"kind": "text", "text": format!("Page {slug}, revision {revision}.")},
                {"kind": "panel", "panel": "fugue.latest", "args": {}}
            ]
        })
    }

    pub fn draft(slug: &str, revision: u64) -> PageDraft {
        check_page_draft(&bytes(&page_json(slug, revision)), &rules()).unwrap()
    }

    pub fn slug(s: &str) -> PostSlug {
        PostSlug::try_from(s).unwrap()
    }

    pub fn take_home() -> SlotChoice {
        SlotChoice::Take(Slot::Home)
    }

    pub fn publish(d: &PageDraft, slot: SlotChoice) -> PageIndexChange<'_> {
        PageIndexChange::Publish {
            slug: d.page().slug(),
            version: d.version(),
            bytes: d.bytes(),
            slot,
        }
    }

    pub fn signable(
        previous: Option<&PageIndex>,
        change: PageIndexChange<'_>,
    ) -> SignablePageIndex {
        match next_page_index(
            previous,
            previous.map(PageIndex::generation),
            change,
            &rules(),
        )
        .unwrap()
        {
            NextPageIndex::Next(s) => s,
            NextPageIndex::Unchanged => panic!("expected a next index"),
        }
    }

    pub fn next(previous: Option<&PageIndex>, change: PageIndexChange<'_>) -> PageIndex {
        signable(previous, change).index().clone()
    }

    /// The refusals of a change, which never carry a sample.
    pub fn failed(
        previous: Option<&PageIndex>,
        replaces: Option<Generation>,
        change: PageIndexChange<'_>,
    ) -> Vec<(String, Rule)> {
        let e = next_page_index(previous, replaces, change, &rules()).unwrap_err();
        assert!(e.iter().all(|e| e.sample.is_none()), "{e:?}");
        e.into_iter().map(|e| (e.path, e.rule)).collect()
    }

    pub fn home(index: &PageIndex) -> Option<&str> {
        index.holder(Slot::Home).map(|e| e.slug().as_str())
    }

    pub fn accepted_rules(v: &Value) -> Vec<(String, Rule)> {
        accept_page_index(&bytes(v), Environment::Staging)
            .unwrap_err()
            .into_iter()
            .map(|e| (e.path, e.rule))
            .collect()
    }

    pub const HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";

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

    pub fn kid() -> KeyId {
        KeyId::try_from("k1").unwrap()
    }

    /// What the shell does: sign the exact bytes and assemble the envelope.
    pub fn sign_page(bytes: &[u8], seed: u8) -> String {
        use ed25519_dalek::Signer;
        let input = page_signing_input(&kid(), bytes);
        assemble(&input, &signing(seed).sign(input.as_bytes()).to_bytes())
    }

    pub fn sign_post(bytes: &[u8], seed: u8) -> String {
        use ed25519_dalek::Signer;
        let input = signing_input(&kid(), bytes);
        assemble(&input, &signing(seed).sign(input.as_bytes()).to_bytes())
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    // security (new): a Post index presented as a Page index or the reverse
    // (same key, other tag) is refused.
    #[test]
    fn given_a_signed_post_index_presented_as_a_page_index_when_verified_then_it_is_refused() {
        let post_index = br#"{"environment":"staging","generation":1,"posts":[],"unpublished":[]}"#;
        let signed = sign_post(post_index, 7);
        let e =
            verify_signed_page_index(&keys(7), &signed, Environment::Staging, None).unwrap_err();
        assert_eq!(e[0].rule, Rule::MalformedEnvelope);
        let e =
            accept_signed_page_index(&keys(7), &signed, Environment::Staging, None).unwrap_err();
        assert_eq!(e[0].rule, Rule::MalformedEnvelope);
        assert!(verify_signed_index(&keys(7), &signed, Environment::Staging, None).is_ok());
    }

    #[test]
    fn given_a_signed_page_index_presented_as_a_post_index_when_verified_then_it_is_refused() {
        let s = signable(None, publish(&draft("welcome", 1), take_home()));
        let signed = sign_page(s.bytes(), 7);
        assert!(verify_signed_page_index(&keys(7), &signed, Environment::Staging, None).is_ok());
        let e = verify_signed_index(&keys(7), &signed, Environment::Staging, None).unwrap_err();
        assert_eq!(e[0].rule, Rule::MalformedEnvelope);
        // Relabelled with the Post tag, the signature no longer covers it.
        let relabelled = signed.replacen(PAGE_INDEX_ENVELOPE_TAG, INDEX_ENVELOPE_TAG, 1);
        let e = verify_signed_index(&keys(7), &relabelled, Environment::Staging, None).unwrap_err();
        assert_eq!(e[0].rule, Rule::BadSignature);
        // And the Post tag over a Page payload is not a Post index either.
        let e = accept_signed_post_index(&keys(7), &relabelled, Environment::Staging, None)
            .unwrap_err();
        assert!(e.iter().any(|e| e.rule == Rule::UnknownField), "{e:?}");
    }

    // security 3 (signed-index part): only what the key signed is read, and
    // a stale index put back is refused by the Page index's own floor.
    #[test]
    fn given_a_page_index_signed_by_another_key_or_altered_when_verified_then_it_is_refused() {
        let s = signable(None, publish(&draft("welcome", 1), take_home()));
        let other = sign_page(s.bytes(), 8);
        let e = verify_signed_page_index(&keys(7), &other, Environment::Staging, None).unwrap_err();
        assert_eq!(e[0].rule, Rule::BadSignature);
        let signed = sign_page(s.bytes(), 7);
        let parts: Vec<&str> = signed.split('.').collect();
        let forged = bytes(&json!({
            "environment": "staging", "generation": 1,
            "pages": [{"slug": "planted", "version": HASH, "revision": 1, "slot": "home"}],
            "unpublished": []
        }));
        let forged_signed = sign_page(&forged, 7);
        let forged_payload = forged_signed.split('.').nth(2).unwrap();
        // The planted payload under the real index's signature.
        let swapped = format!("{}.{}.{}.{}", parts[0], parts[1], forged_payload, parts[3]);
        let e =
            verify_signed_page_index(&keys(7), &swapped, Environment::Staging, None).unwrap_err();
        assert_eq!(e[0].rule, Rule::BadSignature);
    }

    #[test]
    fn given_an_older_signed_page_index_put_back_when_read_then_the_floor_refuses_it() {
        let first = signable(None, publish(&draft("welcome", 1), take_home()));
        let second = signable(
            Some(first.index()),
            publish(&draft("welcome", 2), take_home()),
        );
        let old = sign_page(first.bytes(), 7);
        let floor = Some(second.index().generation());
        let e = verify_signed_page_index(&keys(7), &old, Environment::Staging, floor).unwrap_err();
        assert_eq!(e[0].rule, Rule::IndexWentBack);
        let e = accept_signed_page_index(&keys(7), &old, Environment::Staging, floor).unwrap_err();
        assert_eq!(e[0].rule, Rule::IndexWentBack);
        assert_eq!(
            page_index_at_least(first.index(), floor).unwrap_err().rule,
            Rule::IndexWentBack
        );
    }

    #[test]
    fn given_a_page_index_with_two_holders_of_one_slot_when_accepted_then_it_is_refused() {
        let v = json!({
            "environment": "staging", "generation": 3,
            "pages": [
                {"slug": "about", "version": HASH, "revision": 1, "slot": "home"},
                {"slug": "welcome", "version": HASH, "revision": 2, "slot": "home"}
            ],
            "unpublished": []
        });
        assert_eq!(
            accepted_rules(&v),
            [("$.pages[1].slot".to_owned(), Rule::DuplicateId)]
        );
    }

    #[test]
    fn given_a_malformed_page_index_when_accepted_then_each_problem_is_refused_by_path() {
        let entry = |slug: &str, slot: Value| {
            let mut e = json!({"slug": slug, "version": HASH, "revision": 1});
            if !slot.is_null() {
                e["slot"] = slot;
            }
            e
        };
        let index = |pages: Vec<Value>, unpublished: Vec<Value>| json!({"environment": "staging", "generation": 1, "pages": pages, "unpublished": unpublished});
        for (v, path, rule) in [
            (
                index(vec![entry("a", json!("sidebar"))], vec![]),
                "$.pages[0].slot",
                Rule::WrongType,
            ),
            (
                index(vec![entry("a", json!("Home"))], vec![]),
                "$.pages[0].slot",
                Rule::WrongType,
            ),
            (
                index(
                    vec![entry("a", json!(null)), entry("a", json!(null))],
                    vec![],
                ),
                "$.pages[1].slug",
                Rule::DuplicateId,
            ),
            (
                index(
                    vec![entry("a", json!(null))],
                    vec![json!({"slug": "a", "revision": 1})],
                ),
                "$.unpublished[0].slug",
                Rule::DuplicateId,
            ),
            (
                index(vec![entry("../etc", json!(null))], vec![]),
                "$.pages[0].slug",
                Rule::InvalidId,
            ),
            (
                index(
                    vec![],
                    vec![json!({"slug": "a", "revision": 1, "version": HASH})],
                ),
                "$.unpublished[0].version",
                Rule::UnknownField,
            ),
        ] {
            let r = accepted_rules(&v);
            assert!(
                r.iter().any(|(p, r)| p == path && *r == rule),
                "{path}: {r:?}"
            );
        }
        let e =
            accept_page_index(&bytes(&index(vec![], vec![])), Environment::Production).unwrap_err();
        assert_eq!(e[0].rule, Rule::WrongEnvironment);
    }

    #[test]
    fn given_stored_bytes_that_are_not_the_named_checked_canonical_page_when_published_then_nothing_is_signed()
     {
        let d = draft("welcome", 1);
        // Not canonical: the same Page with white space.
        let loose = serde_json::to_vec_pretty(&page_json("welcome", 1)).unwrap();
        let change = PageIndexChange::Publish {
            slug: d.page().slug(),
            version: d.version(),
            bytes: &loose,
            slot: take_home(),
        };
        assert_eq!(
            failed(None, None, change),
            [("$".to_owned(), Rule::NotCanonical)]
        );
        // Another version named.
        let other = draft("welcome", 2);
        let change = PageIndexChange::Publish {
            slug: d.page().slug(),
            version: other.version(),
            bytes: d.bytes(),
            slot: take_home(),
        };
        assert_eq!(
            failed(None, None, change),
            [("$".to_owned(), Rule::HashMismatch)]
        );
        // Another slug named.
        let about = slug("about");
        let change = PageIndexChange::Publish {
            slug: &about,
            version: d.version(),
            bytes: d.bytes(),
            slot: take_home(),
        };
        assert_eq!(
            failed(None, None, change),
            [("$.slug".to_owned(), Rule::SlugMismatch)]
        );
        // A planted draft holding a credential shape.
        let mut planted = page_json("welcome", 1);
        planted["blocks"][0]["text"] = json!(format!(
            "{}{}",
            "ghp_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"
        ));
        let raw = bytes(&planted);
        let hash = ContentHash::of(&raw);
        let change = PageIndexChange::Publish {
            slug: d.page().slug(),
            version: &hash,
            bytes: &raw,
            slot: take_home(),
        };
        assert_eq!(
            failed(None, None, change),
            [("$.blocks[0].text".to_owned(), Rule::CredentialShape)]
        );
    }

    // security 1 at publish (code review r1 note): a Page planted in storage
    // with a Poll or Prompt Block is refused before anything is signed.
    #[test]
    fn given_a_stored_page_with_a_poll_or_prompt_when_published_then_it_is_refused_before_signing()
    {
        let welcome = slug("welcome");
        for block in [
            json!({"kind": "prompt", "id": "what_next", "question": "What next?"}),
            json!({"kind": "poll", "id": "favourite", "question": "Which?",
                   "choices": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]}),
        ] {
            let mut planted = page_json("welcome", 1);
            planted["blocks"][1] = block;
            let raw = bytes(&planted);
            let hash = ContentHash::of(&raw);
            let change = PageIndexChange::Publish {
                slug: &welcome,
                version: &hash,
                bytes: &raw,
                slot: take_home(),
            };
            assert_eq!(
                failed(None, None, change),
                [("$.blocks[1]".to_owned(), Rule::InteractiveOnPage)]
            );
        }
    }

    #[test]
    fn given_a_page_publish_whose_replaces_is_not_the_current_generation_when_called_then_it_signs_nothing()
     {
        let first = next(None, publish(&draft("welcome", 1), take_home()));
        let d = draft("about", 1);
        assert_eq!(
            failed(Some(&first), None, publish(&d, take_home())),
            [("$.replaces".to_owned(), Rule::ReplacesStale)]
        );
        assert_eq!(
            failed(Some(&first), Generation::new(2), publish(&d, take_home())),
            [("$.replaces".to_owned(), Rule::ReplacesStale)]
        );
        assert_eq!(
            failed(None, Generation::new(1), publish(&d, take_home())),
            [("$.replaces".to_owned(), Rule::ReplacesStale)]
        );
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_no_page_index_when_the_first_page_is_published_then_generation_1_lists_it() {
        let s = signable(None, publish(&draft("welcome", 1), SlotChoice::Keep));
        let index = s.index();
        assert_eq!(index.generation(), Generation::FIRST);
        assert_eq!(index.pages().len(), 1);
        assert_eq!(index.pages()[0].slug().as_str(), "welcome");
        assert_eq!(home(index), None);
        assert!(s.slots().is_empty());
        let with_home = signable(None, publish(&draft("welcome", 1), take_home()));
        assert_eq!(home(with_home.index()), Some("welcome"));
        assert_eq!(
            with_home.slots(),
            [SlotChange {
                slot: Slot::Home,
                from: None,
                to: Some(slug("welcome")),
            }]
        );
    }

    // acceptance 6: publishing into a taken Slot moves it, and the Page that
    // held it stays published under its slug.
    #[test]
    fn given_home_held_by_one_page_when_another_takes_it_then_home_moves_and_the_first_stays_published()
     {
        let first = next(None, publish(&draft("about", 1), take_home()));
        let s = signable(Some(&first), publish(&draft("welcome", 1), take_home()));
        let index = s.index();
        assert_eq!(home(index), Some("welcome"));
        let about = index.entry(&slug("about")).unwrap();
        assert_eq!(about.slot(), None);
        assert_eq!(
            about.version(),
            first.entry(&slug("about")).unwrap().version()
        );
        assert_eq!(
            s.slots()
                .iter()
                .map(SlotChange::markdown)
                .collect::<Vec<_>>(),
            ["Slot home: from about to welcome"]
        );
    }

    // acceptance 6: the listed version published again with another Slot
    // changes only the Slot, with no new revision.
    #[test]
    fn given_the_listed_version_when_published_again_with_another_slot_then_only_the_slot_changes()
    {
        let d = draft("welcome", 3);
        let first = next(None, publish(&d, SlotChoice::Keep));
        let s = signable(Some(&first), publish(&d, take_home()));
        let index = s.index();
        assert_eq!(index.generation().get(), first.generation().get() + 1);
        let before = first.entry(&slug("welcome")).unwrap();
        let after = index.entry(&slug("welcome")).unwrap();
        assert_eq!(after.version(), before.version());
        assert_eq!(after.revision(), before.revision());
        assert_eq!(after.slot(), Some(Slot::Home));
        assert_eq!(s.slots()[0].markdown(), "Slot home: taken by welcome");
    }

    #[test]
    fn given_the_listed_version_and_the_same_slot_when_published_again_then_nothing_is_written() {
        let d = draft("welcome", 1);
        let first = next(None, publish(&d, take_home()));
        for choice in [take_home(), SlotChoice::Keep] {
            assert_eq!(
                next_page_index(
                    Some(&first),
                    Some(first.generation()),
                    publish(&d, choice),
                    &rules()
                ),
                Ok(NextPageIndex::Unchanged)
            );
        }
        let plain = next(None, publish(&d, SlotChoice::Keep));
        assert_eq!(
            next_page_index(
                Some(&plain),
                Some(plain.generation()),
                publish(&d, SlotChoice::Clear),
                &rules()
            ),
            Ok(NextPageIndex::Unchanged)
        );
    }

    // acceptance 6: `slot: none` clears it without unpublishing.
    #[test]
    fn given_a_page_holding_home_when_published_with_slot_none_then_it_gives_home_up_and_stays_listed()
     {
        let d = draft("welcome", 1);
        let first = next(None, publish(&d, take_home()));
        let s = signable(Some(&first), publish(&d, SlotChoice::Clear));
        assert_eq!(home(s.index()), None);
        assert!(s.index().entry(&slug("welcome")).is_some());
        assert_eq!(s.slots()[0].markdown(), "Slot home: given up by welcome");
    }

    #[test]
    fn given_a_new_revision_with_no_slot_argument_when_published_then_the_page_keeps_its_slot() {
        let first = next(None, publish(&draft("welcome", 1), take_home()));
        let s = signable(
            Some(&first),
            publish(&draft("welcome", 2), SlotChoice::Keep),
        );
        assert_eq!(home(s.index()), Some("welcome"));
        assert_eq!(
            s.index().entry(&slug("welcome")).unwrap().revision(),
            Revision::from_number(2).unwrap()
        );
        assert!(s.slots().is_empty());
    }

    // acceptance 6: unpublishing frees the Slot; another Page can take it.
    #[test]
    fn given_the_home_page_when_unpublished_then_home_is_free_and_another_page_can_take_it() {
        let a = next(None, publish(&draft("about", 1), take_home()));
        let b = next(Some(&a), publish(&draft("welcome", 1), SlotChoice::Keep));
        let about = slug("about");
        let s = signable(Some(&b), PageIndexChange::Unpublish { slug: &about });
        assert_eq!(home(s.index()), None);
        assert_eq!(s.slots()[0].markdown(), "Slot home: given up by about");
        assert_eq!(
            s.index().unpublished_entry(&about).unwrap().revision(),
            Revision::from_number(1).unwrap()
        );
        let c = next(Some(s.index()), publish(&draft("welcome", 1), take_home()));
        assert_eq!(home(&c), Some("welcome"));
    }

    #[test]
    fn given_a_slug_not_listed_when_unpublished_then_it_is_not_listed() {
        let a = next(None, publish(&draft("about", 1), SlotChoice::Keep));
        let other = slug("welcome");
        assert_eq!(
            failed(
                Some(&a),
                Some(a.generation()),
                PageIndexChange::Unpublish { slug: &other }
            ),
            [("$".to_owned(), Rule::NotListed)]
        );
    }

    #[test]
    fn given_a_lower_revision_when_published_listed_or_after_unpublish_then_it_went_back() {
        let a = next(None, publish(&draft("welcome", 3), SlotChoice::Keep));
        let older = draft("welcome", 2);
        assert_eq!(
            failed(Some(&a), Some(a.generation()), publish(&older, take_home())),
            [("$.revision".to_owned(), Rule::RevisionWentBack)]
        );
        let welcome = slug("welcome");
        let b = next(Some(&a), PageIndexChange::Unpublish { slug: &welcome });
        assert_eq!(
            failed(Some(&b), Some(b.generation()), publish(&older, take_home())),
            [("$.revision".to_owned(), Rule::RevisionWentBack)]
        );
        let again = next(Some(&b), publish(&draft("welcome", 3), SlotChoice::Keep));
        assert!(again.unpublished_entry(&welcome).is_none());
    }

    // acceptance 3 (Slot): the Owner sees a Slot move before publishing.
    #[test]
    fn given_a_slot_argument_when_a_page_draft_is_shown_then_its_diff_names_the_slot_change() {
        let a = next(None, publish(&draft("about", 1), take_home()));
        let d = draft("welcome", 1);
        let diff = page_publish_diff(Some(&a), None, d.page(), take_home());
        assert_eq!(diff.status, DraftStatus::New);
        assert_eq!(
            diff.slots
                .iter()
                .map(SlotChange::markdown)
                .collect::<Vec<_>>(),
            ["Slot home: from about to welcome"]
        );
        assert!(
            page_publish_diff(Some(&a), None, d.page(), SlotChoice::Keep)
                .slots
                .is_empty()
        );
        let served = draft("about", 1);
        let same = page_publish_diff(
            Some(&a),
            Some(served.page()),
            served.page(),
            SlotChoice::Clear,
        );
        assert_eq!(same.status, DraftStatus::Same);
        assert_eq!(same.slots[0].markdown(), "Slot home: given up by about");
        assert!(page_diff(None, d.page()).slots.is_empty());
        // What is shown is what publishing does.
        let s = signable(Some(&a), publish(&d, take_home()));
        assert_eq!(s.slots(), diff.slots.as_slice());
    }

    #[test]
    fn given_slot_arguments_when_read_then_only_home_none_or_nothing_is_a_choice() {
        assert_eq!(SlotChoice::parse(None), Some(SlotChoice::Keep));
        assert_eq!(SlotChoice::parse(Some("none")), Some(SlotChoice::Clear));
        assert_eq!(SlotChoice::parse(Some("home")), Some(take_home()));
        for bad in ["", "Home", "HOME", "sidebar", "home ", "none\u{0}", "/"] {
            assert_eq!(SlotChoice::parse(Some(bad)), None, "{bad:?}");
        }
        assert_eq!(Slot::WORDS, ["home"]);
        assert_eq!(Slot::parse("home"), Some(Slot::Home));
    }

    #[test]
    fn given_a_signed_page_index_when_verified_natively_or_after_web_crypto_then_both_read_the_same_index()
     {
        let a = signable(None, publish(&draft("about", 1), take_home()));
        let signed = sign_page(a.bytes(), 7);
        let native =
            verify_signed_page_index(&keys(7), &signed, Environment::Staging, None).unwrap();
        let shell =
            accept_signed_page_index(&keys(7), &signed, Environment::Staging, None).unwrap();
        assert_eq!(&native, a.index());
        assert_eq!(native, shell);
        assert!(signed.starts_with("fugue-page-index-v1.k1."));
        assert!(signed.len() <= MAX_SIGNED_PAGE_INDEX_BYTES);
        assert_eq!(
            split_signed_page_index(&signed).unwrap().input_len(),
            signed.rfind('.').unwrap()
        );
    }

    #[test]
    fn given_a_page_index_without_slots_when_written_then_no_slot_key_is_printed() {
        let a = signable(None, publish(&draft("about", 1), SlotChoice::Keep));
        let v: Value = serde_json::from_slice(a.bytes()).unwrap();
        assert_eq!(
            v,
            json!({
                "environment": "staging",
                "generation": 1,
                "pages": [{"slug": "about", "version": draft("about", 1).version().as_str(), "revision": 1}],
                "unpublished": []
            })
        );
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    const SLUGS: [&str; 3] = ["about", "welcome", "notes"];

    #[derive(Debug, Clone)]
    enum Op {
        /// Publish a slug at the given revision step with a Slot choice.
        Publish(usize, u64, u8),
        /// Publish the listed version again with a Slot choice.
        Again(usize, u8),
        Unpublish(usize),
    }

    fn choice(c: u8) -> SlotChoice {
        match c % 3 {
            0 => take_home(),
            1 => SlotChoice::Clear,
            _ => SlotChoice::Keep,
        }
    }

    fn op() -> impl Strategy<Value = Op> {
        prop_oneof![
            (0..3usize, 0..2u64, any::<u8>()).prop_map(|(s, r, c)| Op::Publish(s, r, c)),
            (0..3usize, any::<u8>()).prop_map(|(s, c)| Op::Again(s, c)),
            (0..3usize).prop_map(Op::Unpublish),
        ]
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        // acceptance 6: at most one published Page holds a Slot, over any
        // run of publishes, Slot-only publishes, `slot: none` and
        // unpublishes; the holder is always the last Page to take it that
        // hasn't given it up or been unpublished since.
        #[test]
        fn at_most_one_page_holds_home_over_any_sequence(ops in prop::collection::vec(op(), 1..24)) {
            let mut index: Option<PageIndex> = None;
            let mut model: Option<usize> = None;
            let mut revisions = [0u64; 3];
            for op in ops {
                let replaces = index.as_ref().map(PageIndex::generation);
                let (result, expected) = match op {
                    Op::Publish(s, step, c) => {
                        let revision = revisions[s].max(1) + step;
                        let d = draft(SLUGS[s], revision);
                        let listed = index.as_ref().and_then(|i| i.entry(d.page().slug())).is_some();
                        let expected = match choice(c) {
                            SlotChoice::Take(_) => Some(s),
                            SlotChoice::Clear => model.filter(|h| *h != s),
                            SlotChoice::Keep => model.filter(|h| listed || *h != s),
                        };
                        revisions[s] = revision;
                        (next_page_index(index.as_ref(), replaces, publish(&d, choice(c)), &rules()), expected)
                    }
                    Op::Again(s, c) => {
                        let d = draft(SLUGS[s], revisions[s].max(1));
                        let listed = index.as_ref().and_then(|i| i.entry(d.page().slug())).is_some();
                        let expected = match choice(c) {
                            SlotChoice::Take(_) => Some(s),
                            SlotChoice::Clear => model.filter(|h| *h != s),
                            SlotChoice::Keep => model.filter(|h| listed || *h != s),
                        };
                        revisions[s] = revisions[s].max(1);
                        (next_page_index(index.as_ref(), replaces, publish(&d, choice(c)), &rules()), expected)
                    }
                    Op::Unpublish(s) => {
                        let sl = slug(SLUGS[s]);
                        let expected = model.filter(|h| *h != s);
                        (next_page_index(index.as_ref(), replaces, PageIndexChange::Unpublish { slug: &sl }, &rules()), expected)
                    }
                };
                match result {
                    Ok(NextPageIndex::Next(s)) => {
                        let read = accept_page_index(s.bytes(), Environment::Staging).unwrap();
                        prop_assert_eq!(&read, s.index());
                        let holders = read.pages().iter().filter(|e| e.slot() == Some(Slot::Home)).count();
                        prop_assert!(holders <= 1);
                        prop_assert_eq!(home(&read), expected.map(|h| SLUGS[h]));
                        let changes = slot_changes(index.as_ref(), &read);
                        prop_assert_eq!(s.slots(), changes.as_slice());
                        if let Some(prev) = &index {
                            prop_assert_eq!(read.generation().get(), prev.generation().get() + 1);
                        }
                        model = expected;
                        index = Some(read);
                    }
                    Ok(NextPageIndex::Unchanged) => {
                        prop_assert_eq!(model, expected);
                    }
                    Err(e) => {
                        // Only an unpublish of a slug not listed is refused here.
                        prop_assert!(e.iter().all(|e| e.rule == Rule::NotListed), "{:?}", e);
                    }
                }
            }
        }
    }
}
