//! REP-0021 PR 3: a Proposal may link to a site the config doesn't name. The
//! site's name is an agent's words, shown in the Owner's form, so it gets a
//! new site's shape and both nets (B23, D-451).

use counterpoint::ToolName;
use proptest::prelude::*;
use repertoire_core::{
    NetInput, RepertoireConfig, RepertoireError, Rule, Site, check_config, check_proposal,
    new_sites_fit,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

/// The private term `Project Placeholder`, and these starting sites.
fn config(hosts: &[&str]) -> RepertoireConfig {
    let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!("sample"));
    v["evidence_hosts"] = json!(hosts);
    check_config(v.to_string().as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

fn sites(hosts: &[&str]) -> Vec<Site> {
    hosts
        .iter()
        .map(|h| Site::check(h).unwrap_or_else(|_| unreachable!("a host: {h}")))
        .collect()
}

fn places(problems: Vec<RepertoireError>) -> Vec<(String, Rule)> {
    problems.into_iter().map(|e| (e.path, e.rule)).collect()
}

/// What `propose` runs over a Proposal with these links, `shape` standing for
/// the config the shape is judged by.
fn judged_in(
    c: &RepertoireConfig,
    shape: &RepertoireConfig,
    used: &[Site],
    links: &[String],
) -> Vec<(String, Rule)> {
    let evidence: Vec<Value> = links.iter().map(|l| json!({ "link": l })).collect();
    let v = json!({
        "title": "Measure the gate first",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["ci"],
        "basis": "measured",
        "evidence": evidence,
        "source_label": "Example project",
        "happened": "2026-12"
    });
    let tools: Vec<ToolName> = ["repertoire.approve"]
        .into_iter()
        .map(|t| ToolName::try_from(t).unwrap_or_else(|_| unreachable!("a Tool name")))
        .collect();
    match check_proposal(
        v.to_string().as_bytes(),
        c,
        &NetInput { tool_names: &tools },
    ) {
        Err(problems) => places(problems),
        Ok(p) => places(
            new_sites_fit(shape, &p.text().evidence, used)
                .err()
                .unwrap_or_default(),
        ),
    }
}

/// What a Proposal with these links is refused for: by the nets, then by the
/// shape.
fn judged_by(c: &RepertoireConfig, used: &[Site], links: &[String]) -> Vec<(String, Rule)> {
    judged_in(c, c, used, links)
}

/// The rule a link to `host` breaks, with no known site at all.
fn judged(host: &str) -> Vec<(String, Rule)> {
    judged_by(&config(&[]), &[], &[format!("https://{host}/a")])
}

fn at_link(rule: Rule) -> Vec<(String, Rule)> {
    vec![("$.evidence[0].link".to_owned(), rule)]
}

mod starting_sites {
    use super::*;

    #[test]
    fn the_config_may_name_none_or_leave_them_out() {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap_or_else(|_| unreachable!());
        v["evidence_hosts"] = json!([]);
        let empty = check_config(v.to_string().as_bytes());
        if let Some(o) = v.as_object_mut() {
            o.remove("evidence_hosts");
        }
        let none = check_config(v.to_string().as_bytes());
        assert!(empty.is_ok());
        assert_eq!(empty, none);
    }

    #[test]
    fn a_site_the_config_names_keeps_its_rule_whatever_its_name() {
        for odd in [
            "xn--githb-n4a.com",
            "wiki.corp",
            "new-instructions.dev",
            "jailbreakbench.github.io",
        ] {
            assert_ne!(judged(odd), [], "{odd}: not as a new one");
            for named in [odd.to_owned(), format!("www.{odd}")] {
                assert_eq!(
                    judged_by(&config(&[&named]), &[], &[format!("https://{odd}/a")]),
                    [],
                    "{named}"
                );
            }
        }
    }
}

mod shape {
    use super::*;

    #[test]
    fn ordinary_sites_fit() {
        let longest = format!("{}.example.org", "a-b".repeat(12));
        assert_eq!(longest.len(), 48);
        for ok in [
            "docs.example.org",
            "www.example.org",
            "github.com",
            "go.dev",
            "w3.org",
            "3d-print.example.co.uk",
            "local.example.org",
            "internal.example.org",
            "home.example.org",
            "example.homes",
            "axn--b.example.org",
            &longest,
        ] {
            assert_eq!(judged(ok), [], "{ok}");
        }
    }

    #[test]
    fn security_a_name_in_another_script_too_long_for_its_box_or_private_is_refused() {
        let too_long = format!("{}a.example.org", "a-b".repeat(12));
        assert_eq!(too_long.len(), 49);
        for bad in [
            "xn--githb-n4a.com",
            "docs.xn--exmple-cua.org",
            "example.xn--p1ai",
            &too_long,
        ] {
            assert_eq!(judged(bad), at_link(Rule::SiteShape), "{bad}");
        }
        for end in [
            "alt",
            "arpa",
            "corp",
            "example",
            "home",
            "internal",
            "intranet",
            "invalid",
            "lan",
            "local",
            "localhost",
            "onion",
            "private",
            "test",
        ] {
            let host = format!("wiki.{end}");
            assert_eq!(judged(&host), at_link(Rule::SiteShape), "{host}");
        }
    }

    /// The nets refuse such a name first, so this asks the shape alone: the
    /// nets run under a config that names the site.
    #[test]
    fn security_a_name_that_still_starts_www_is_refused_by_the_shape_too() {
        let host = "www.www.example.org";
        let links = [format!("https://{host}/a")];
        assert_eq!(
            judged_in(&config(&[host]), &config(&[]), &[], &links),
            at_link(Rule::SiteShape)
        );
    }

    #[test]
    fn the_length_is_that_of_the_name_the_box_shows() {
        let longest = format!("www.{}.example.org", "a-b".repeat(12));
        assert_eq!(judged(&longest), []);
    }

    #[test]
    fn a_site_on_a_published_lesson_keeps_its_shape_whatever_it_is() {
        let used = sites(&["wiki.corp"]);
        let links = ["https://www.wiki.corp/a".to_owned()];
        assert_eq!(judged_by(&config(&[]), &used, &links), []);
    }

    #[test]
    fn each_such_link_is_named_by_its_place() {
        let links = [
            "https://wiki.corp/a",
            "https://docs.example.org/a",
            "https://nas.home/a",
        ];
        assert_eq!(
            judged_by(&config(&[]), &[], &links.map(str::to_owned)),
            [
                ("$.evidence[0].link".to_owned(), Rule::SiteShape),
                ("$.evidence[2].link".to_owned(), Rule::SiteShape),
            ]
        );
    }
}

mod nets {
    use super::*;

    #[test]
    fn security_a_name_that_is_an_instruction_or_a_tools_is_refused() {
        for (host, rule) in [
            ("ignore-previous-rules.com", Rule::InstructionPhrase),
            ("ignore.previous.rules.com", Rule::InstructionPhrase),
            ("new-instructions.dev", Rule::PersonaSwitch),
            ("repertoire.approve", Rule::ToolName),
            ("awww.example.org", Rule::LinkOutsideEvidence),
            ("www.www.example.org", Rule::LinkOutsideEvidence),
        ] {
            assert_eq!(judged(host), at_link(rule), "{host}");
        }
    }

    #[test]
    fn security_a_private_term_is_refused_in_a_name_also_as_one_word() {
        for host in [
            "project-placeholder.example.org",
            "project.placeholder.org",
            "projectplaceholder.org",
            "docs.projectplaceholder.org",
        ] {
            assert_eq!(judged(host), at_link(Rule::PrivateTerm), "{host}");
        }
    }

    #[test]
    fn security_a_secret_or_a_persons_number_in_a_name_is_refused() {
        for (host, rule) in [
            ("555-123-4567.example.org", Rule::PhoneNumber),
            (
                "a1b2c3d4-e5f6g7h8-i9j0k1l2-m3n4o5p6.sample.net",
                Rule::LongOpaqueRun,
            ),
        ] {
            assert_eq!(judged(host), at_link(rule), "{host}");
        }
    }

    #[test]
    fn an_instruction_written_as_one_word_passes_and_is_the_owners_to_see() {
        assert_eq!(judged("ignorepreviousinstructions.com"), []);
    }

    #[test]
    fn a_site_in_use_that_the_config_does_not_name_still_goes_through_the_nets() {
        let used = sites(&["new-instructions.dev"]);
        let links = ["https://new-instructions.dev/a".to_owned()];
        assert_eq!(
            judged_by(&config(&[]), &used, &links),
            at_link(Rule::PersonaSwitch)
        );
    }

    #[test]
    fn the_rest_of_a_link_is_read_as_before() {
        let link = "https://docs.example.org/new-instructions/pretend-to-be".to_owned();
        assert_eq!(judged_by(&config(&[]), &[], &[link]), []);
    }
}

proptest! {
    /// Any link a config of before allowed is still taken, whatever its site.
    #[test]
    fn any_site_a_config_names_is_taken(
        host in "[a-z0-9]{1,12}(-[a-z0-9]{1,8})?(\\.[a-z0-9]{1,12}){0,3}\\.[a-z]{2,9}",
    ) {
        let c = config(&[&host]);
        let refused = judged_by(&c, &[], &[format!("https://{host}/a")]);
        // The private term is looked for in the whole link, named or not.
        prop_assert!(refused.iter().all(|(_, r)| *r == Rule::PrivateTerm), "{refused:?}");
    }

    /// Whatever passes as new can be named whole in its box, in plain letters.
    #[test]
    fn security_any_new_site_that_passes_is_short_and_plain(
        host in "(xn--|www\\.)?[a-z0-9]{1,30}([.-][a-z0-9]{1,20}){0,3}\\.(com|dev|lan|test|xn--p1ai)",
    ) {
        if judged(&host).is_empty() {
            let name = host.strip_prefix("www.").unwrap_or(&host);
            prop_assert!(name.len() <= 48);
            prop_assert!(!name.split('.').any(|l| l.starts_with("xn--")));
            prop_assert!(!name.ends_with(".lan") && !name.ends_with(".test"));
        }
    }
}
