//! REP-0004 PR 1 (D-465): what agents hand in can't be approved, names no
//! Audience, tells a private term last, and is recognised when imported. The
//! caps come from the Owner's config alone.

#[cfg(test)]
mod security_an_agents_proposal_is_never_approved {
    use repertoire_core::{
        ApprovalForm, Audience, FlagInput, FormRefusal, LabelsInUse, LessonId, MadeBy, Origin,
        Rule, SitesInUse, ThemesInUse, approval_form, publish,
    };

    use super::sample::{config, date, sample, stored, with};

    fn form(made_by: MadeBy) -> Result<ApprovalForm, FormRefusal> {
        approval_form(
            &config(),
            &[&stored(&sample(), 1)],
            &[],
            ThemesInUse::default(),
            LabelsInUse::default(),
            SitesInUse::default(),
            Origin {
                made_by,
                agents: &[],
            },
        )
    }

    fn published(made_by: MadeBy, audience: Audience) -> Result<LessonId, Rule> {
        let config = config();
        let proposal = stored(&with("evidence", serde_json::json!([])), 1);
        let (_, hash) = proposal.proposal().approval(audience);
        let flags = FlagInput {
            made_by,
            config: &config,
            published: &[],
            security_confirmed: true,
            labels: LabelsInUse::default(),
            source_confirmed: true,
            sites: SitesInUse::default(),
            sites_confirmed: &[],
        };
        let id = LessonId::from_random(1);
        publish(
            proposal.proposal(),
            audience,
            &hash,
            id,
            date("2026-12-26"),
            flags,
        )
        .map(|l| l.id())
    }

    #[test]
    fn given_a_proposal_an_agent_handed_in_then_no_form_is_made_for_it() {
        assert_eq!(
            form(MadeBy::Propose).err(),
            Some(FormRefusal {
                index: Some(0),
                rule: Rule::HandedInByAgent
            })
        );
        assert!(form(MadeBy::Import).is_ok());
    }

    #[test]
    fn given_the_right_hash_and_every_tick_then_an_agents_proposal_is_still_not_published() {
        for audience in [Audience::Owner, Audience::Public] {
            assert_eq!(
                published(MadeBy::Propose, audience),
                Err(Rule::HandedInByAgent)
            );
            assert!(published(MadeBy::Import, audience).is_ok());
        }
    }

    #[test]
    fn a_word_for_who_made_it_that_isnt_known_is_refused_and_never_an_import() {
        assert_eq!(MadeBy::parse("import"), Ok(MadeBy::Import));
        assert_eq!(MadeBy::parse("propose"), Ok(MadeBy::Propose));
        for word in ["", "Import", "import ", "owner", "agent", "null"] {
            assert_eq!(MadeBy::parse(word), Err(Rule::WrongType), "{word:?}");
        }
    }
}

#[cfg(test)]
mod security_what_an_agent_is_told {
    use repertoire_core::{NetInput, RepertoireError, Rule, check_agent_proposal, check_proposal};
    use serde_json::{Value, json};

    use super::sample::{config, sample, with};

    /// The sample config's private term.
    const TERM: &str = "Project Placeholder";

    fn told(v: &Value) -> Result<bool, Vec<(String, Rule)>> {
        check_agent_proposal(v.to_string().as_bytes(), &config(), &NetInput::default())
            .map(|p| p.private_term)
            .map_err(named)
    }

    fn named(problems: Vec<RepertoireError>) -> Vec<(String, Rule)> {
        problems.into_iter().map(|e| (e.path, e.rule)).collect()
    }

    #[test]
    fn given_any_audience_but_the_owners_then_an_agents_proposal_is_refused() {
        let group = format!("group:{}", repertoire_core::GroupId::from_random(1));
        for audience in ["public", group.as_str()] {
            assert_eq!(
                told(&with("audience", json!(audience))),
                Err(vec![("$.audience".to_owned(), Rule::AudienceNotYours)])
            );
        }
        assert_eq!(told(&with("audience", json!("owner"))), Ok(false));
        assert_eq!(told(&sample()), Ok(false));
    }

    /// Every place a private term can stand, each of them otherwise sound.
    fn holding_the_term() -> Vec<Value> {
        let sentence = format!("We saw it in {TERM} twice.");
        let mut all: Vec<Value> = [
            "title",
            "what_happened",
            "what_we_learned",
            "applies_when",
            "review_note",
        ]
        .iter()
        .map(|field| with(field, json!(sentence)))
        .collect();
        all.push(with("source_label", json!(TERM)));
        all.push(with("themes", json!(["project-placeholder"])));
        all.push(with("evidence", json!([{"described": sentence}])));
        all.push(with(
            "evidence",
            json!([{"link": "https://github.com/a/project-placeholder"}]),
        ));
        all.push(with(
            "evidence",
            json!([{"link": "https://project-placeholder.com/a"}]),
        ));
        all
    }

    #[test]
    fn given_a_private_term_and_nothing_else_wrong_then_the_answer_is_yes_wherever_it_stood() {
        for v in holding_the_term() {
            assert_eq!(told(&v), Ok(true), "{v}");
        }
    }

    #[test]
    fn given_another_fault_too_then_only_that_is_told_just_as_without_the_term() {
        let faults: [(&str, Value); 4] = [
            ("audience", json!("public")),
            ("basis", json!("guess")),
            ("happened", json!("2026")),
            ("supersedes", json!([{"id": "L-1", "kind": "replaces"}])),
        ];
        for v in holding_the_term() {
            for (field, wrong) in &faults {
                let (mut with_term, mut without) = (v.clone(), sample());
                with_term[*field] = wrong.clone();
                without[*field] = wrong.clone();
                assert!(told(&without).is_err());
                assert_eq!(told(&with_term), told(&without), "{with_term}");
            }
        }
    }

    /// A net names only the first rule a text breaks, so the term must not
    /// hide or change a fault in the same text.
    #[test]
    fn given_a_fault_in_the_same_text_as_the_term_then_the_fault_is_told() {
        let mail = "Ask someone@example.com about it.";
        let both = told(&with("what_happened", json!(format!("{TERM}. {mail}"))));
        assert_eq!(both, told(&with("what_happened", json!(mail))));
        assert_eq!(
            both,
            Err(vec![("$.what_happened".to_owned(), Rule::EmailAddress)])
        );
    }

    /// REP-0020: the Owner's import names every fault with its field at once.
    #[test]
    fn an_import_still_names_a_private_term_with_its_field_beside_every_other_fault() {
        let mut v = with("title", json!(TERM));
        v["what_happened"] = json!("Ask someone@example.com about it.");
        let problems =
            check_proposal(v.to_string().as_bytes(), &config(), &NetInput::default()).unwrap_err();
        assert_eq!(
            named(problems),
            [
                ("$.title".to_owned(), Rule::PrivateTerm),
                ("$.what_happened".to_owned(), Rule::EmailAddress)
            ]
        );
    }
}

#[cfg(test)]
mod importing_an_agents_text {
    use repertoire_core::{
        AgentText, LabelsInUse, MadeBy, Origin, ProposalRef, SitesInUse, StoredProposal,
        ThemesInUse, approval_form, close_to_agents, compare_key,
    };
    use serde_json::json;

    use super::sample::{config, sample, stored, with};

    fn agents_text(p: &StoredProposal) -> AgentText {
        let t = p.proposal().text();
        AgentText {
            reference: p.reference(),
            title: t.title.clone(),
            what_we_learned: t.what_we_learned.clone(),
            applies_when: t.applies_when.clone(),
        }
    }

    #[test]
    fn letter_case_spacing_punctuation_and_look_alikes_dont_change_a_key() {
        let key = compare_key("Record a baseline first.");
        assert_eq!(key, "recordabaselinefirst");
        for same in [
            "record a BASELINE first",
            "Record  a base-line,\nfirst!",
            "Rec\u{43e}rd \u{430} baseline first.",
            "R\u{e9}cord a baseline first",
        ] {
            assert_eq!(compare_key(same), key, "{same}");
        }
        assert_ne!(compare_key("Record a baseline early."), key);
    }

    #[test]
    fn a_text_of_punctuation_alone_has_an_empty_key() {
        assert_eq!(compare_key("?! ..."), "");
    }

    /// The real edge (D-465): a word changed in each of the two compared
    /// fields gives other keys, and the rest can stay word for word.
    #[test]
    fn one_word_changed_in_each_field_passes_the_keys_and_is_close_to_the_agents() {
        let theirs = stored(&sample(), 1);
        let mut copy = with("title", json!("Measure the gate before trimming it"));
        copy["what_we_learned"] = json!("Record one baseline first.");
        let copy = stored(&copy, 2);
        let (a, b) = (theirs.proposal().text(), copy.proposal().text());
        assert_ne!(compare_key(a.title.as_str()), compare_key(b.title.as_str()));
        assert_ne!(
            compare_key(a.what_we_learned.as_str()),
            compare_key(b.what_we_learned.as_str())
        );
        let close = close_to_agents(&[b], &[agents_text(&theirs)]);
        assert_eq!(close, [vec![theirs.reference()]]);
    }

    #[test]
    fn a_copy_in_look_alike_letters_is_close_too_whichever_side_has_them() {
        let cyrillic = |s: &str| {
            s.replace('a', "\u{430}")
                .replace('e', "\u{435}")
                .replace('o', "\u{43e}")
        };
        let theirs = stored(&sample(), 1);
        let mut copy = with(
            "title",
            json!(cyrillic("Measure the gate before trimming it")),
        );
        copy["what_we_learned"] = json!(cyrillic("Record one baseline first."));
        let copy = stored(&copy, 2);
        for (mine, agents) in [(&copy, &theirs), (&theirs, &copy)] {
            let close = close_to_agents(&[mine.proposal().text()], &[agents_text(agents)]);
            assert_eq!(close, [vec![agents.reference()]]);
        }
    }

    /// `s` with each small ASCII letter as the one `to` starts its alphabet
    /// with, or as `to`'s own.
    fn in_letters(s: &str, to: &str) -> String {
        s.chars()
            .map(|c| match u32::from(c).checked_sub(u32::from('a')) {
                Some(n) if n < 26 => match to.chars().count() {
                    1 => char::from_u32(u32::from(to.chars().next().unwrap()) + n).unwrap(),
                    _ => to.chars().nth(n as usize).unwrap(),
                },
                _ => c,
            })
            .collect()
    }

    /// Small letters: mathematical bold, script bold, sans-serif and
    /// monospace; circled and in parentheses; full-width; as flags show them; outlined;
    /// raised, as "tiny text" has them; then small capitals (with a small `q` and `x`) and Cherokee, with
    /// letters of other scripts for those it lacks.
    const ALPHABETS: [&str; 12] = [
        "\u{1D41A}",
        "\u{1D4EA}",
        "\u{1D5BA}",
        "\u{1D68A}",
        "\u{24D0}",
        "\u{249C}",
        "\u{FF41}",
        "\u{1F1E6}",
        "\u{1CCD6}",
        "ᵃᵇᶜᵈᵉᶠᵍʰᶦʲᵏˡᵐⁿᵒᵖqʳˢᵗᵘᵛʷˣʸᶻ",
        "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘqʀꜱᴛᴜᴠᴡxʏᴢ",
        "ᎪᏴᏟᎠᎬꓝᏀᎻᎥᎫᏦᏞᎷⲚꓳᏢԚᏒᏚᎢꓴᏙᎳⲬᎩᏃ",
    ];

    #[test]
    fn a_copy_in_any_listed_alphabet_has_the_same_key_and_is_close_once_changed() {
        let theirs = stored(&sample(), 1);
        for to in ALPHABETS {
            let letters = |s: &str| in_letters(&s.to_lowercase(), to);
            for text in [
                "Record a baseline first.",
                "The quick brown fox jumps over a lazy dog",
            ] {
                assert_eq!(compare_key(&letters(text)), compare_key(text), "{to}");
            }
            let mut copy = with(
                "title",
                json!(letters("Measure the gate before trimming it")),
            );
            copy["what_we_learned"] = json!(letters("Record one baseline first."));
            copy["applies_when"] = json!(letters(theirs.proposal().text().applies_when.as_str()));
            let copy = stored(&copy, 2);
            for (mine, agents) in [(&copy, &theirs), (&theirs, &copy)] {
                let close = close_to_agents(&[mine.proposal().text()], &[agents_text(agents)]);
                assert_eq!(close, [vec![agents.reference()]], "{to}");
            }
        }
    }

    #[test]
    fn a_changed_copy_with_only_some_letters_as_symbols_is_close_too() {
        let theirs = stored(&sample(), 1);
        for to in ["\u{249C}", "\u{1CCD6}", "\u{1F1E6}"] {
            // The first letter of each word, then every second letter.
            let first = |s: &str| {
                let word = |w: &str| in_letters(&w[..1], to) + &w[1..];
                let words: Vec<String> = s.to_lowercase().split(' ').map(word).collect();
                words.join(" ")
            };
            let second = |s: &str| -> String {
                let s = s.to_lowercase();
                let letter = |(i, c): (usize, char)| match i % 2 {
                    0 => c.to_string(),
                    _ => in_letters(&c.to_string(), to),
                };
                s.chars().enumerate().map(letter).collect()
            };
            for letters in [&first as &dyn Fn(&str) -> String, &second] {
                let mut copy = with(
                    "title",
                    json!(letters("Measure the gate before trimming it")),
                );
                copy["what_we_learned"] = json!(letters("Record one baseline first."));
                copy["applies_when"] =
                    json!(letters(theirs.proposal().text().applies_when.as_str()));
                let copy = stored(&copy, 2);
                for (mine, agents) in [(&copy, &theirs), (&theirs, &copy)] {
                    let close = close_to_agents(&[mine.proposal().text()], &[agents_text(agents)]);
                    assert_eq!(close, [vec![agents.reference()]], "{to}");
                }
            }
        }
    }

    #[test]
    fn a_copy_is_close_whichever_way_each_side_shows_letters_as_symbols() {
        let first = |s: &str| {
            let word = |w: &str| in_letters(&w[..1], "\u{249C}") + &w[1..];
            let words: Vec<String> = s.to_lowercase().split(' ').map(word).collect();
            words.join(" ")
        };
        let flags = |s: &str| s.replace(' ', "🇩🇪");
        let copy = |n: u64, shown: &dyn Fn(&str) -> String| {
            let mut copy = with("title", json!(shown("Measure the gate before trimming it")));
            copy["what_we_learned"] = json!(shown("Record one baseline first."));
            let applies = stored(&sample(), 1);
            copy["applies_when"] = json!(shown(applies.proposal().text().applies_when.as_str()));
            stored(&copy, n)
        };
        let copies = [
            copy(2, &first),
            copy(3, &flags),
            copy(4, &|s| flags(&first(s))),
            copy(5, &str::to_owned),
        ];
        for mine in &copies {
            for theirs in &copies {
                let close = close_to_agents(&[mine.proposal().text()], &[agents_text(theirs)]);
                assert_eq!(close, [vec![theirs.reference()]]);
            }
        }
    }

    #[test]
    fn texts_in_other_scripts_that_differ_keep_different_keys() {
        for (a, b) in [
            (
                "Сначала запишите базовое значение",
                "Сначала запишите новое значение",
            ),
            ("Καταγράψτε πρώτα τη βάση", "Καταγράψτε πρώτα τον στόχο"),
            ("سجل القياس الأول", "سجل القياس الأخير"),
            ("先に基準を記録する", "先に目標を記録する"),
        ] {
            assert_ne!(compare_key(a), compare_key(b));
        }
    }

    #[test]
    fn each_import_names_up_to_three_agents_proposals_newest_first() {
        let mut other = with("title", json!("Harbour maps need a legend"));
        other["what_we_learned"] = json!("Draw colours beside symbols.");
        other["applies_when"] = json!("when printing charts");
        let (mine, other) = (stored(&sample(), 9), stored(&other, 8));
        let agents: Vec<AgentText> = (1..=5)
            .map(|n| agents_text(&stored(&sample(), n)))
            .collect();
        let close = close_to_agents(&[other.proposal().text(), mine.proposal().text()], &agents);
        let first: Vec<ProposalRef> = (1..=3).map(ProposalRef::from_random).collect();
        assert_eq!(close, [vec![], first]);
        assert_eq!(
            close_to_agents(&[mine.proposal().text()], &[]),
            [Vec::new()]
        );
    }

    #[test]
    fn a_form_for_a_close_import_opens_with_the_warning_and_fits_a_narrow_terminal() {
        let mut v = with("themes", json!(["security-checks"]));
        v["audience"] = json!("owner");
        v["source_label"] = json!("Harbour map");
        v["evidence"] = json!([{"link": "https://new-site.dev/a"}]);
        let import = stored(&v, 2);
        let form = |agents: &[AgentText]| {
            approval_form(
                &config(),
                &[&import],
                &[],
                ThemesInUse::default(),
                LabelsInUse::default(),
                SitesInUse::default(),
                Origin {
                    made_by: MadeBy::Import,
                    agents,
                },
            )
            .unwrap()
            .message
        };
        let theirs = stored(&sample(), 1);
        let message = form(&[agents_text(&theirs)]);
        let first = message.lines().next().unwrap();
        assert_eq!(
            first,
            "Close to an agent's. Audience: Only me. Security: YES. Check boxes"
        );
        assert!(first.chars().count() <= 72);
        let line = format!(
            "\nClose to what an agent handed in: {}. Read all of this one before you publish it.",
            theirs.reference()
        );
        assert!(message.contains(&line));
        assert!(form(&[]).starts_with("Audience: Only me (yours to change)."));
        assert!(!form(&[]).contains("agent handed in"));
    }
}

#[cfg(test)]
mod a_text_that_was_deleted {
    use repertoire_core::{EmptiedProposal, read_emptied_proposal, read_stored_proposal};

    use super::sample::{sample, stored};

    #[test]
    fn leaves_the_reference_and_the_day_and_nothing_anyone_wrote() {
        let stored = stored(&sample(), 1);
        let left = EmptiedProposal::of(&stored);
        let bytes = left.to_bytes();
        assert_eq!(
            String::from_utf8(bytes.clone()).unwrap(),
            format!(
                r#"{{"reference":"{}","proposed":"2026-12-20"}}"#,
                stored.reference()
            )
        );
        assert_eq!(read_emptied_proposal(&bytes), Ok(left));
    }

    #[test]
    fn is_never_read_as_a_proposal_nor_a_proposal_as_one() {
        let stored = stored(&sample(), 1);
        assert!(read_stored_proposal(&EmptiedProposal::of(&stored).to_bytes()).is_err());
        assert!(read_emptied_proposal(&stored.to_bytes()).is_err());
        let spaced = r#"{"reference": "P-0000000001", "proposed": "2026-12-20"}"#;
        assert!(read_emptied_proposal(spaced.as_bytes()).is_err());
    }
}

#[cfg(test)]
mod the_agents_caps {
    use repertoire_core::{Rule, check_config};
    use serde_json::{Value, json};

    use super::sample::CONFIG;

    /// Synthetic numbers, not anyone's settings (D-06).
    fn caps() -> Value {
        json!({"proposals_per_day": 7, "open_proposals": 175, "tries_per_day": 7, "private_refusals_per_day": 7})
    }

    fn with_caps(caps: &Value) -> Vec<u8> {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v["agent_caps"] = caps.clone();
        v.to_string().into_bytes()
    }

    fn refused(caps: &Value) -> Vec<(String, Rule)> {
        check_config(&with_caps(caps))
            .unwrap_err()
            .into_iter()
            .map(|e| (e.path, e.rule))
            .collect()
    }

    #[test]
    fn given_none_then_the_config_is_sound_and_there_are_none() {
        let config = check_config(CONFIG.as_bytes()).unwrap();
        assert!(config.agent_caps().is_none());
        assert!(
            !serde_json::to_string(&config)
                .unwrap()
                .contains("agent_caps")
        );
    }

    #[test]
    fn given_four_that_fit_then_each_is_read_and_debug_shows_none() {
        let config = check_config(&with_caps(&caps())).unwrap();
        let read = config.agent_caps().unwrap();
        assert_eq!(read.proposals_per_day(), 7);
        assert_eq!(read.open_proposals(), 175);
        assert_eq!(read.tries_per_day(), 7);
        assert_eq!(read.private_refusals_per_day(), 7);
        assert_eq!(serde_json::to_value(&config).unwrap()["agent_caps"], caps());
        assert!(!format!("{config:?}").contains("175"));
    }

    /// 200 open in all, less the 25 one import may hold (D-451).
    #[test]
    fn an_open_cap_above_175_is_refused_so_an_import_always_has_room() {
        let mut v = caps();
        v["open_proposals"] = json!(176);
        assert_eq!(
            refused(&v),
            [("$.agent_caps.open_proposals".to_owned(), Rule::OutOfRange)]
        );
    }

    #[test]
    fn fewer_tries_than_proposals_or_than_private_refusals_are_refused() {
        let mut v = caps();
        v["proposals_per_day"] = json!(8);
        assert_eq!(
            refused(&v),
            [("$.agent_caps.tries_per_day".to_owned(), Rule::OutOfRange)]
        );
        let mut v = caps();
        v["private_refusals_per_day"] = json!(8);
        assert_eq!(
            refused(&v),
            [(
                "$.agent_caps.private_refusals_per_day".to_owned(),
                Rule::OutOfRange
            )]
        );
    }

    #[test]
    fn a_number_that_isnt_a_whole_one_from_one_up_is_refused_at_its_place() {
        for name in [
            "proposals_per_day",
            "open_proposals",
            "tries_per_day",
            "private_refusals_per_day",
        ] {
            let at = format!("$.agent_caps.{name}");
            for (bad, rule) in [
                (json!(0), Rule::OutOfRange),
                (json!(-1), Rule::OutOfRange),
                (json!(1.5), Rule::OutOfRange),
                (json!(4_294_967_296_u64), Rule::OutOfRange),
                (json!("7"), Rule::WrongType),
                (json!(null), Rule::WrongType),
            ] {
                let mut v = caps();
                v[name] = bad;
                assert_eq!(refused(&v), [(at.clone(), rule)]);
            }
            let mut v = caps();
            v.as_object_mut().unwrap().remove(name);
            assert_eq!(refused(&v), [(at.clone(), Rule::MissingField)]);
        }
        let mut v = caps();
        v["extra"] = json!(1);
        assert_eq!(refused(&v)[0].1, Rule::UnknownField);
        assert_eq!(
            refused(&json!(7)),
            [("$.agent_caps".to_owned(), Rule::WrongType)]
        );
    }
}

#[cfg(test)]
mod sample {
    use repertoire_core::{
        ClientLabel, Date, NetInput, ProposalRef, RepertoireConfig, StoredProposal, check_config,
        check_proposal,
    };
    use serde_json::{Value, json};

    pub const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

    pub fn config() -> RepertoireConfig {
        check_config(CONFIG.as_bytes()).unwrap()
    }

    pub fn date(s: &str) -> Date {
        Date::parse(s).unwrap()
    }

    pub fn sample() -> Value {
        json!({
            "title": "Measure the gate before cutting it",
            "what_happened": "The gate was slow, and we cut steps without a baseline.",
            "what_we_learned": "Record a baseline first.",
            "applies_when": "when a check is about to be removed",
            "themes": ["ci"],
            "basis": "measured",
            "evidence": [{"link": "https://github.com/example/repo/pull/1"}],
            "source_label": "Example project",
            "happened": "2026-09"
        })
    }

    pub fn with(key: &str, value: Value) -> Value {
        let mut v = sample();
        v[key] = value;
        v
    }

    pub fn stored(v: &Value, n: u64) -> StoredProposal {
        let nets = NetInput::default();
        StoredProposal::new(
            check_proposal(v.to_string().as_bytes(), &config(), &nets).unwrap(),
            ProposalRef::from_random(n),
            ClientLabel::from_name(Some("Claude Code"), "client-1", &nets),
            date("2026-12-20"),
        )
    }
}
