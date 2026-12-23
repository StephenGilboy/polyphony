//! ANT-0006 PR 2: what a new Vocabulary makes public (D-446).

#[cfg(test)]
mod publication {
    use antiphon_core::*;
    use serde_json::{Value, json};

    const SAMPLE: &str = include_str!("../../../development/samples/antiphon-vocabulary.json");

    fn sample() -> Value {
        serde_json::from_str(SAMPLE).unwrap()
    }

    fn checked(v: &Value) -> Vocabulary {
        check_vocabulary(&v.to_string()).unwrap()
    }

    fn changed(old: &Value, new: &Value) -> Vec<PublicChange> {
        public_changes(Some(&checked(old)), &checked(new))
    }

    fn change(path: &str, old: Option<&str>, new: Option<&str>) -> PublicChange {
        PublicChange {
            path: path.to_owned(),
            old: old.map(str::to_owned),
            new: new.map(str::to_owned),
        }
    }

    /// Every text and number `intake` answers for any Category, each with the
    /// key it was under.
    fn shown(v: &Vocabulary) -> Vec<(String, String)> {
        fn walk(key: &str, v: &Value, out: &mut Vec<(String, String)>) {
            match v {
                Value::Object(o) => o.iter().for_each(|(k, v)| walk(k, v, out)),
                Value::Array(a) => a.iter().for_each(|v| walk(key, v, out)),
                Value::String(s) => out.push((key.to_owned(), s.clone())),
                other => out.push((key.to_owned(), other.to_string())),
            }
        }
        let mut out = Vec::new();
        let mut ask = |partial: Value| {
            let answer = intake(v, &partial.to_string()).unwrap();
            walk("", &serde_json::to_value(answer).unwrap(), &mut out);
        };
        ask(json!({}));
        for c in v.categories() {
            ask(json!({"category": c.id().as_str()}));
        }
        out
    }

    /// One Category whose form has every Field kind, each limit a number that
    /// appears nowhere else. The shipped sample has no number, money or
    /// yes/no Field.
    fn every_kind() -> Value {
        let options =
            json!([{"id": "one", "label": "Pick one"}, {"id": "two", "label": "Pick two"}]);
        json!({
            "tags": [],
            "categories": [{
                "id": "all_kinds", "label": "All kinds", "default_suggestion": "normal",
                "closing": "Thanks for all of it.", "hints": [],
                "form": [
                    {"id": "short", "label": "A line", "required": true, "kind": "short_text", "max": 117},
                    {"id": "long", "label": "A text", "required": false, "kind": "long_text", "max": 1229},
                    {"id": "whole", "label": "A number", "required": true, "kind": "whole_number", "min": 331, "max": 4447},
                    {"id": "money", "label": "A budget", "required": false, "kind": "money_range", "min": 5563, "max": 66889},
                    {"id": "day", "label": "A day", "required": false, "kind": "date"},
                    {"id": "choice", "label": "A choice", "required": false, "kind": "choice", "options": options},
                    {"id": "choices", "label": "Some choices", "required": false, "kind": "choices", "max_picks": 2, "options": options},
                    {"id": "page", "label": "A page", "required": false, "kind": "link"},
                    {"id": "sure", "label": "Sure?", "required": false, "kind": "yes_no"}
                ]
            }]
        })
    }

    #[test]
    fn given_a_first_vocabulary_then_everything_intake_answers_is_listed_as_new() {
        everything_shown_is_listed(&checked(&sample()));
        let all = checked(&every_kind());
        // The numbers really are public, so the check below has them to find.
        let shown = shown(&all);
        for n in ["117", "1229", "331", "4447", "5563", "66889"] {
            assert!(shown.iter().any(|(_, t)| t == n), "{n} isn't shown");
        }
        everything_shown_is_listed(&all);
    }

    fn everything_shown_is_listed(v: &Vocabulary) {
        let changes = public_changes(None, v);
        assert!(changes.iter().all(|c| c.old.is_none() && c.new.is_some()));
        // `step` and gap kinds are the code's own words, and a revision is a
        // hash of what is listed.
        for (key, text) in shown(v)
            .iter()
            .filter(|(k, _)| k != "step" && k != "revision")
            .filter(|(k, t)| k != "field" && t != "missing")
        {
            assert!(
                changes.iter().any(|c| {
                    let new = c.new.as_deref().unwrap();
                    let in_path = c.path.split('.').any(|part| part == text);
                    new == text || in_path || (c.path.ends_with(".answer") && new.contains(text))
                }),
                "{key}: {text} is public and isn't listed"
            );
        }
    }

    #[test]
    fn given_one_of_each_wording_changed_then_exactly_those_are_listed_old_and_new() {
        let old = sample();
        let mut new = old.clone();
        let c = &mut new["categories"][0];
        c["label"] = json!("Licence");
        c["closing"] = json!("Bye.");
        c["form"][0]["label"] = json!("Which part");
        c["form"][0]["options"][1]["label"] = json!("The words");
        c["form"][1]["max"] = json!(121);
        c["form"][2]["help"] = json!("Roughly");
        let at = "$.categories.commercial_licence";
        let form = format!("{at}.form");
        assert_eq!(
            changed(&old, &new),
            [
                change(
                    &format!("{at}.closing"),
                    Some("Thanks. Licence requests are read and answered by hand."),
                    Some("Bye.")
                ),
                change(
                    &format!("{form}.licensed_work.label"),
                    Some("What you want to license"),
                    Some("Which part")
                ),
                change(
                    &format!("{form}.licensed_work.options.writing"),
                    Some("The writing"),
                    Some("The words")
                ),
                change(
                    &format!("{form}.licensee.answer"),
                    Some(r#"{"kind":"short_text","max":120,"required":true}"#),
                    Some(r#"{"kind":"short_text","max":121,"required":true}"#)
                ),
                change(
                    &format!("{form}.org_size.help"),
                    Some("People in the organisation to be licensed"),
                    Some("Roughly")
                ),
                change(
                    &format!("{at}.label"),
                    Some("Commercial licence request"),
                    Some("Licence")
                ),
            ]
        );
    }

    #[test]
    fn given_a_category_taken_away_then_its_wording_is_listed_as_gone() {
        let old = sample();
        let mut new = old.clone();
        new["categories"].as_array_mut().unwrap().remove(0);
        let changes = changed(&old, &new);
        assert!(!changes.is_empty());
        for c in changes {
            assert!(c.path.starts_with("$.categories.commercial_licence."));
            assert!(c.old.is_some() && c.new.is_none());
        }
    }

    #[test]
    fn given_only_what_no_visitor_sees_changed_then_nothing_is_listed() {
        let old = sample();
        let mut new = old.clone();
        new["categories"][0]["default_suggestion"] = json!("low");
        new["categories"][0]["hints"] = json!([]);
        new["tags"][0]["label"] = json!("Private words");
        new["categories"].as_array_mut().unwrap().reverse();
        assert_eq!(changed(&old, &new), []);
    }

    #[test]
    fn a_categorys_form_revision_is_the_one_its_messages_carry() {
        let v = checked(&sample());
        let forms = category_forms(&v);
        assert_eq!(forms.len(), v.categories().len());
        for f in forms {
            let c = v.category(f.category.as_str()).unwrap();
            assert_eq!(f.revision, public_form(c).revision);
        }
    }
}
