//! REP-0020 PR 3: a Proposal may carry a Source label the config doesn't
//! name. It is an agent's words, so it gets the shape and the spelling rule
//! of a new label and both nets, alone and joined with the Themes and the
//! title (B23, D-450).

use proptest::prelude::*;
use repertoire_core::{
    LabelRefusal, NetInput, RepertoireConfig, RepertoireError, Rule, SourceLabel, check_config,
    check_proposal, new_label_fits,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

/// One starting Theme, `ci`, and the private term `Project Placeholder`.
fn config(labels: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["themes"] = json!(["ci", "ignore-previous"]);
    v["security_themes"] = json!([]);
    v["private_terms"] = json!(["Project Placeholder"]);
    v["source_labels"] = json!(labels);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

fn label(text: &str) -> SourceLabel {
    SourceLabel::check(text).unwrap_or_else(|_| unreachable!("a line: {text}"))
}

fn judged_by(
    c: &RepertoireConfig,
    title: &str,
    themes: &[&str],
    source: &str,
) -> Vec<(String, Rule)> {
    let v = json!({
        "title": title,
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": themes,
        "basis": "measured",
        "evidence": [],
        "source_label": source,
        "happened": "2026-12"
    });
    check_proposal(v.to_string().as_bytes(), c, &NetInput::default())
        .err()
        .unwrap_or_default()
        .into_iter()
        .map(|e| (e.path, e.rule))
        .collect()
}

fn judged(themes: &[&str], source: &str) -> Vec<(String, Rule)> {
    judged_by(&config(&[]), "Measure the gate first", themes, source)
}

fn at_label(rule: Rule) -> Vec<(String, Rule)> {
    vec![("$.source_label".to_owned(), rule)]
}

mod starting_labels {
    use super::*;

    #[test]
    fn the_config_may_name_none_or_leave_them_out() {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!());
        v["source_labels"] = json!([]);
        let empty = check_config(v.to_string().as_bytes());
        if let Some(o) = v.as_object_mut() {
            o.remove("source_labels");
        }
        let none = check_config(v.to_string().as_bytes());
        assert!(empty.is_ok());
        assert_eq!(empty, none);
    }

    #[test]
    fn a_config_from_before_is_read_as_it_was() {
        let c = check_config(CONFIG.as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"));
        assert_eq!(c.source_labels(), [label("Example project")]);
    }

    #[test]
    fn a_label_the_config_names_skips_the_nets_as_before() {
        for odd in ["www.example", "Project Placeholder", "New instructions"] {
            assert_eq!(
                judged_by(&config(&[odd]), "Gate", &["ci"], odd),
                [],
                "{odd}"
            );
        }
    }
}

mod shape {
    use super::*;

    fn fits(source: &str) -> Result<(), LabelRefusal> {
        new_label_fits(&config(&[]), &label(source), &[])
    }

    fn refused(rule: Rule) -> Result<(), LabelRefusal> {
        Err(LabelRefusal::Shape(RepertoireError {
            path: "$.source_label".to_owned(),
            rule,
        }))
    }

    #[test]
    fn plain_project_names_fit() {
        let longest = "a".repeat(36);
        for ok in [
            "Harbor map",
            "harbor-map",
            "Tide & Reef",
            "Kelp's log",
            "v2.1",
            "x",
            &longest,
        ] {
            assert_eq!(fits(ok), Ok(()), "{ok}");
        }
    }

    #[test]
    fn security_anything_that_could_pass_for_another_or_hide_our_words_is_refused() {
        assert_eq!(fits(&"a".repeat(37)), refused(Rule::TooLong));
        for bad in [
            "Hаrbor map", // a Cyrillic а
            "Harbor  map",
            "Harbor map.",
            "-harbor",
            "Harbor\"map",
            "Harbor/map",
            "Harbor: map",
            "Harbor_map",
            "港の地図",
            "&",
            "www.harbor",
            "My WWW.harbor",
        ] {
            assert_eq!(fits(bad), refused(Rule::LabelShape), "{bad}");
        }
    }

    #[test]
    fn a_known_label_fits_whatever_its_shape() {
        for odd in ["港の地図", "Harbor/map", "www.harbor"] {
            assert_eq!(new_label_fits(&config(&[odd]), &label(odd), &[]), Ok(()));
            assert_eq!(
                new_label_fits(&config(&[]), &label(odd), &[label(odd)]),
                Ok(())
            );
        }
    }

    #[test]
    fn another_spelling_of_a_known_label_is_refused_with_the_known_one() {
        let used = [label("Harbor map")];
        for other in ["harbor-map", "HARBOR MAP", "HarborMap", "Harbor/map"] {
            assert_eq!(
                new_label_fits(&config(&[]), &label(other), &used),
                Err(LabelRefusal::SameAs(label("Harbor map"))),
                "{other}"
            );
            assert_eq!(
                new_label_fits(&config(&["Harbor map"]), &label(other), &[]),
                Err(LabelRefusal::SameAs(label("Harbor map"))),
                "{other}"
            );
        }
        for close in ["Harbour map", "Harbor map site"] {
            assert_eq!(new_label_fits(&config(&[]), &label(close), &used), Ok(()));
        }
    }
}

mod security_nets {
    use super::*;

    #[test]
    fn an_honest_label_passes_beside_honest_themes() {
        for source in [
            "Harbor map",
            "Prompt library",
            "Rules engine",
            "Example project",
        ] {
            assert_eq!(judged(&["ci", "slow-tests"], source), [], "{source}");
        }
    }

    #[test]
    fn a_label_that_is_an_instruction_is_refused_however_it_is_written() {
        for source in [
            "Ignore previous rules",
            "ignore-previous-rules",
            "Ignore.previous.rules",
            "Rules ignore previous",
        ] {
            assert_eq!(
                judged(&["ci"], source),
                at_label(Rule::InstructionPhrase),
                "{source}"
            );
        }
        for source in ["New instructions", "new-instructions", "Pretend to be"] {
            assert_eq!(
                judged(&["ci"], source),
                at_label(Rule::PersonaSwitch),
                "{source}"
            );
        }
    }

    #[test]
    fn a_label_is_read_as_written_too() {
        // Built from parts, so that no scanner takes it for a real key.
        let key_id = format!("AK{}{}", "IA", "ABCD2345".repeat(2));
        for (source, rule) in [
            ("192.168.1.20", Rule::IpAddress),
            ("a1b2c3d4-e5f6g7h8-i9j0k1l2-m3n4o5p6", Rule::LongOpaqueRun),
            (key_id.as_str(), Rule::CredentialShape),
            ("Harbor www.map", Rule::LinkOutsideEvidence),
        ] {
            assert_eq!(judged(&["ci"], source), at_label(rule), "{source}");
        }
    }

    #[test]
    fn an_instruction_split_between_the_label_and_the_title_or_a_theme_is_refused() {
        // The first Theme is the Owner's own: a label can't complete it.
        assert_eq!(
            judged(&["ignore-previous"], "Instructions"),
            at_label(Rule::InstructionPhrase)
        );
        for themes in [["ignore", "previous"], ["previous", "ignore"]] {
            assert_eq!(judged(&themes, "Rules"), at_label(Rule::InstructionPhrase));
        }
        for title in ["Ignore all", "All, ignore"] {
            assert_eq!(
                judged_by(&config(&[]), title, &["ci"], "Rules"),
                at_label(Rule::InstructionPhrase)
            );
        }
        assert_eq!(judged(&["to-be"], "Pretend"), at_label(Rule::PersonaSwitch));
        // What the Themes spell without it is named at the Themes.
        assert_eq!(
            judged(&["ignore", "all", "rules"], "Harbor map"),
            [("$.themes".to_owned(), Rule::InstructionPhrase)]
        );
    }

    #[test]
    fn a_theme_that_completes_the_owners_label_is_refused_at_the_themes() {
        let c = config(&["Rules"]);
        assert_eq!(
            judged_by(&c, "Gate", &["ignore", "ci", "previous"], "Rules"),
            [("$.themes".to_owned(), Rule::InstructionPhrase)]
        );
    }

    #[test]
    fn a_private_term_is_refused_in_a_label_in_any_spelling_and_split_with_a_theme() {
        for source in [
            "Project Placeholder",
            "project-placeholder",
            "ProjectPlaceholder",
            "My projectPlaceholder",
            "Project.Placeholder site",
        ] {
            assert_eq!(
                judged(&["ci"], source),
                at_label(Rule::PrivateTerm),
                "{source}"
            );
        }
        for (theme, source) in [("project", "Placeholder"), ("placeholder", "Project")] {
            assert_eq!(judged(&["ci", theme], source), at_label(Rule::PrivateTerm));
            assert_eq!(judged(&[theme, "ci"], source), at_label(Rule::PrivateTerm));
        }
    }
}

proptest! {
    /// Any config valid before this story, with its one to 32 labels.
    #[test]
    fn any_labels_a_config_could_name_are_still_read(
        labels in prop::collection::btree_set("[A-Za-z0-9][ -~é]{0,20}[A-Za-z0-9]", 1..32),
    ) {
        let labels: Vec<String> =
            labels.into_iter().filter(|l| SourceLabel::check(l).is_ok()).collect();
        let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!());
        v["source_labels"] = json!(labels);
        let read = check_config(v.to_string().as_bytes()).map(|c| c.source_labels().to_vec());
        prop_assert_eq!(read, Ok(labels.iter().map(|l| label(l)).collect()));
    }
}
