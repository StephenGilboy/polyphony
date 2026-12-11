//! ARP-0001 behaviour: security scenarios, acceptance scenarios and
//! properties, named for the rule each protects (D-32, D-35).
//!
//! Fixtures are invented: laptops, bikes and road-trip music.

// Everything sits in cfg(test) modules so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod support {
    pub use arpeggio_core::limits::*;
    pub use arpeggio_core::*;
    pub use counterpoint::{OwnerSubject, ScopeSet, Subject, SubjectId};
    pub use serde_json::{Value, json};

    /// The configured Owner's SubjectId (synthetic).
    pub fn owner_id() -> String {
        format!("{}w", "o".repeat(42))
    }

    /// Another Subject (synthetic).
    pub fn other_id() -> String {
        format!("{}A", "p".repeat(42))
    }

    pub fn subject(s: &str) -> SubjectId {
        SubjectId::try_from(s).unwrap()
    }

    /// A verified caller (D-198).
    pub fn who(s: &str) -> Subject {
        Subject::from(subject(s))
    }

    /// Counterpoint's configured Owner (FU-320).
    pub fn owner() -> OwnerSubject {
        OwnerSubject::from(subject(&owner_id()))
    }

    pub fn scopes(list: &[&str]) -> ScopeSet {
        let mut v: Vec<String> = list.iter().map(|s| (*s).to_owned()).collect();
        v.sort();
        v.dedup();
        ScopeSet::try_from(v).unwrap()
    }

    pub fn laptops() -> Value {
        json!({
            "criteria": [
                {"kind": "numeric", "id": "battery", "label": "Battery life", "weight": 30,
                 "number": "battery_hours", "zero_at": 4, "five_at": 14},
                {"kind": "numeric", "id": "lightness", "label": "Lightness", "weight": 20,
                 "number": "grams", "zero_at": 2500, "five_at": 1000},
                {"kind": "judged", "id": "keyboard", "label": "Keyboard", "weight": 25,
                 "five_means": "Comfortable for a full day of typing"},
                {"kind": "judged", "id": "screen", "label": "Screen", "weight": 25,
                 "five_means": "Bright, sharp and matte"}
            ],
            "must_haves": [
                {"id": "budget", "kind": "at_most", "number": "price_cents", "value": 150000},
                {"id": "usable_keyboard", "kind": "min_score", "criterion": "keyboard", "min": 2}
            ]
        })
    }

    pub fn score(criterion: &str, score: u8, set_by: &str, guess: bool) -> Value {
        json!({"criterion": criterion, "score": score, "guess": guess, "set_by": set_by})
    }

    /// alpha: Passing, 75. charlie: Unknown (no price), 70, lightness
    /// missing. bravo: Failing (keyboard 1), 80.
    pub fn laptop_options() -> Value {
        json!([
            {"id": "alpha", "label": "Alpha 14", "link": "https://shop.example.com/alpha-14",
             "numbers": {"battery_hours": 12, "grams": 1300, "price_cents": 129900},
             "scores": [
                {"criterion": "keyboard", "score": 3, "guess": false, "set_by": "agent",
                 "evidence": "Reviewers praise the key travel"},
                score("keyboard", 4, "person", false),
                score("screen", 3, "agent", true)
             ]},
            {"id": "bravo", "label": "Bravo Air",
             "numbers": {"battery_hours": 14, "grams": 1000, "price_cents": 99900},
             "scores": [score("keyboard", 1, "agent", false), score("screen", 5, "agent", false)]},
            {"id": "charlie", "label": "Charlie Pro",
             "numbers": {"battery_hours": 14},
             "scores": [score("keyboard", 5, "person", false), score("screen", 3, "agent", false)]}
        ])
    }

    pub fn rubric(v: &Value) -> Rubric {
        check_rubric(&v.to_string()).unwrap().0
    }

    pub fn canonical(v: &Value) -> Vec<u8> {
        check_rubric(&v.to_string()).unwrap().1.into_vec()
    }

    pub fn rubric_errors(v: &Value) -> Vec<RankingError> {
        check_rubric(&v.to_string()).unwrap_err()
    }

    pub fn options(r: &Rubric, v: &Value) -> Options {
        check_options(r, &v.to_string()).unwrap()
    }

    pub fn options_errors(r: &Rubric, v: &Value) -> Vec<RankingError> {
        check_options(r, &v.to_string()).unwrap_err()
    }

    pub fn ranking(r: &Rubric, o: &Options) -> Value {
        serde_json::to_value(rank(r, o)).unwrap()
    }

    pub fn explanation(r: &Rubric, o: &Options, id: &str) -> Value {
        let id = OptionId::try_from(id).unwrap();
        serde_json::to_value(explain(r, o, &id).unwrap()).unwrap()
    }

    pub fn order(ranking: &Value) -> Vec<String> {
        ranking["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["option"].as_str().unwrap().to_owned())
            .collect()
    }

    pub fn entry<'a>(ranking: &'a Value, id: &str) -> &'a Value {
        ranking["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["option"] == id)
            .unwrap()
    }

    pub fn line<'a>(explanation: &'a Value, criterion: &str) -> &'a Value {
        explanation["criteria"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["criterion"] == criterion)
            .unwrap()
    }

    #[track_caller]
    pub fn assert_has(errors: &[RankingError], path: &str, rule: Rule) {
        assert!(
            errors.iter().any(|e| e.path == path && e.rule == rule),
            "expected {rule} at {path}, got {errors:#?}"
        );
    }

    pub fn laptop_board(visibility: &str) -> Value {
        let mut options = laptop_options();
        options[0]["notes"] = json!("Ask about the matte screen option.");
        json!({
            "id": "0123456789abcdef0123456789abcdef",
            "owner": owner_id(),
            "title": "Which laptop",
            "summary": "A light laptop for writing on trains.\nBattery matters most.",
            "visibility": visibility,
            "revision": 3,
            "rubric": laptops(),
            "options": options
        })
    }

    pub fn board(v: &Value) -> Board {
        check_board(&v.to_string()).unwrap()
    }

    pub fn board_errors(v: &Value) -> Vec<RankingError> {
        check_board(&v.to_string()).unwrap_err()
    }

    /// How deeply `[` and `{` nest in a value.
    pub fn depth(v: &Value) -> usize {
        match v {
            Value::Array(items) => 1 + items.iter().map(depth).max().unwrap_or(0),
            Value::Object(map) => 1 + map.values().map(depth).max().unwrap_or(0),
            _ => 0,
        }
    }

    /// Every key and string value in a value.
    pub fn strings(v: &Value, keys: &mut Vec<String>, values: &mut Vec<String>) {
        match v {
            Value::String(s) => values.push(s.clone()),
            Value::Array(items) => items.iter().for_each(|i| strings(i, keys, values)),
            Value::Object(map) => {
                for (k, i) in map {
                    keys.push(k.clone());
                    strings(i, keys, values);
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_an_unknown_field_at_any_depth_when_parsed_then_it_is_rejected_naming_its_path() {
        let mut r = laptops();
        r["colour"] = json!("red");
        r["criteria"][0]["colour"] = json!("red");
        r["must_haves"][1]["colour"] = json!("red");
        let errors = rubric_errors(&r);
        assert_has(&errors, "$.colour", Rule::UnknownField);
        assert_has(&errors, "$.criteria[0].colour", Rule::UnknownField);
        assert_has(&errors, "$.must_haves[1].colour", Rule::UnknownField);

        let r = rubric(&laptops());
        let mut o = laptop_options();
        o[1]["colour"] = json!("red");
        o[2]["scores"][0]["colour"] = json!("red");
        let errors = options_errors(&r, &o);
        assert_has(&errors, "$[1].colour", Rule::UnknownField);
        assert_has(&errors, "$[2].scores[0].colour", Rule::UnknownField);

        let mut b = laptop_board("private");
        b["colour"] = json!("red");
        b["options"][0]["colour"] = json!("red");
        let errors = board_errors(&b);
        assert_has(&errors, "$.colour", Rule::UnknownField);
        assert_has(&errors, "$.options[0].colour", Rule::UnknownField);

        // notes belong to a Board, not to plain Options
        let mut o = laptop_options();
        o[0]["notes"] = json!("private");
        assert_has(&options_errors(&r, &o), "$[0].notes", Rule::UnknownField);
    }

    fn judged(i: usize) -> Value {
        json!({"kind": "judged", "id": format!("c{i}"), "label": "Fit", "weight": 1,
               "five_means": "Fits well"})
    }

    #[test]
    fn given_more_criteria_must_haves_options_numbers_or_scores_than_the_limits_when_parsed_then_they_are_rejected_before_scoring()
     {
        // Criteria: the limit is accepted, one more is refused and its items
        // aren't even read (the bad item would be another problem).
        let mut r = json!({"criteria": (0..MAX_CRITERIA).map(judged).collect::<Vec<_>>(), "must_haves": []});
        rubric(&r);
        r["criteria"]
            .as_array_mut()
            .unwrap()
            .push(json!({"kind": "nonsense"}));
        assert_eq!(
            rubric_errors(&r),
            vec![RankingError {
                path: "$.criteria".into(),
                rule: Rule::TooMany,
                sample: None
            }]
        );

        let must = |i: usize| json!({"id": format!("m{i}"), "kind": "at_least", "number": "n", "value": 1});
        let mut r = laptops();
        r["must_haves"] = json!((0..MAX_MUST_HAVES).map(must).collect::<Vec<_>>());
        rubric(&r);
        r["must_haves"]
            .as_array_mut()
            .unwrap()
            .push(must(MAX_MUST_HAVES));
        assert_has(&rubric_errors(&r), "$.must_haves", Rule::TooMany);

        let laptops = rubric(&laptops());
        let option =
            |i: usize| json!({"id": format!("o{i}"), "label": "Bike", "numbers": {}, "scores": []});
        let mut o = json!((0..MAX_OPTIONS).map(option).collect::<Vec<_>>());
        options(&laptops, &o);
        o.as_array_mut().unwrap().push(option(MAX_OPTIONS));
        assert_eq!(options_errors(&laptops, &o).len(), 1);
        assert_has(&options_errors(&laptops, &o), "$", Rule::TooMany);

        let mut numbers = serde_json::Map::new();
        for i in 0..MAX_NUMBERS {
            numbers.insert(format!("n{i}"), json!(i));
        }
        let mut o = json!([{"id": "a", "label": "Bike", "numbers": numbers, "scores": []}]);
        options(&laptops, &o);
        o[0]["numbers"]["one_more"] = json!(1);
        assert_has(&options_errors(&laptops, &o), "$[0].numbers", Rule::TooMany);

        let wide = rubric(
            &json!({"criteria": (0..MAX_CRITERIA).map(judged).collect::<Vec<_>>(), "must_haves": []}),
        );
        let mut scores = Vec::new();
        for i in 0..MAX_CRITERIA {
            scores.push(score(&format!("c{i}"), 3, "agent", false));
            scores.push(score(&format!("c{i}"), 4, "person", false));
        }
        assert_eq!(scores.len(), MAX_SCORES);
        let mut o = json!([{"id": "a", "label": "Bike", "numbers": {}, "scores": scores}]);
        options(&wide, &o);
        o[0]["scores"]
            .as_array_mut()
            .unwrap()
            .push(score("c0", 1, "agent", false));
        assert_eq!(
            options_errors(&wide, &o),
            vec![RankingError {
                path: "$[0].scores".into(),
                rule: Rule::TooMany,
                sample: None
            }]
        );
    }

    #[test]
    fn given_text_one_character_over_its_limit_when_parsed_then_it_is_rejected() {
        let cases: [(&str, usize, &str); 7] = [
            ("rubric", MAX_LABEL_CHARS, "$.rubric.criteria[0].label"),
            (
                "five_means",
                MAX_FIVE_MEANS_CHARS,
                "$.rubric.criteria[2].five_means",
            ),
            ("option", MAX_LABEL_CHARS, "$.options[1].label"),
            (
                "evidence",
                MAX_EVIDENCE_CHARS,
                "$.options[0].scores[0].evidence",
            ),
            ("title", MAX_LABEL_CHARS, "$.title"),
            ("summary", MAX_SUMMARY_CHARS, "$.summary"),
            ("notes", MAX_NOTES_CHARS, "$.options[0].notes"),
        ];
        for (what, max, path) in cases {
            for (len, ok) in [(max, true), (max + 1, false)] {
                let text = "é".repeat(len);
                let mut b = laptop_board("private");
                match what {
                    "rubric" => b["rubric"]["criteria"][0]["label"] = json!(text),
                    "five_means" => b["rubric"]["criteria"][2]["five_means"] = json!(text),
                    "option" => b["options"][1]["label"] = json!(text),
                    "evidence" => b["options"][0]["scores"][0]["evidence"] = json!(text),
                    "title" => b["title"] = json!(text),
                    "summary" => b["summary"] = json!(text),
                    _ => b["options"][0]["notes"] = json!(text),
                }
                let result = check_board(&b.to_string());
                if ok {
                    assert!(result.is_ok(), "{what} at {len}: {result:?}");
                } else {
                    assert_has(&result.unwrap_err(), path, Rule::TooLong);
                }
            }
        }
        let mut b = laptop_board("private");
        b["title"] = json!("");
        assert_has(&board_errors(&b), "$.title", Rule::Empty);
    }

    #[test]
    fn given_a_weight_score_or_number_as_a_float_string_or_beyond_its_range_when_parsed_then_it_is_rejected_naming_the_path()
     {
        let bad_weights = [
            (json!(1.5), Rule::NotAnInteger),
            (json!("30"), Rule::WrongType),
            (json!(null), Rule::WrongType),
            (json!(-1), Rule::OutOfRange),
            (json!(101), Rule::OutOfRange),
        ];
        for (w, rule) in bad_weights {
            let mut r = laptops();
            r["criteria"][2]["weight"] = w;
            assert_has(&rubric_errors(&r), "$.criteria[2].weight", rule);
        }
        let mut r = laptops();
        r["criteria"][2]["weight"] = json!(100);
        rubric(&r);

        let laptops_rubric = rubric(&laptops());
        for (s, rule) in [
            (json!(6), Rule::OutOfRange),
            (json!(-1), Rule::OutOfRange),
            (json!(2.5), Rule::NotAnInteger),
            (json!("4"), Rule::WrongType),
        ] {
            let mut o = laptop_options();
            o[1]["scores"][0]["score"] = s;
            assert_has(
                &options_errors(&laptops_rubric, &o),
                "$[1].scores[0].score",
                rule,
            );
        }
        for (n, rule) in [
            (json!(MAX_NUMBER + 1), Rule::OutOfRange),
            (json!(-MAX_NUMBER - 1), Rule::OutOfRange),
            (json!(12.5), Rule::NotAnInteger),
            (json!("12"), Rule::WrongType),
        ] {
            let mut o = laptop_options();
            o[0]["numbers"]["battery_hours"] = n;
            assert_has(
                &options_errors(&laptops_rubric, &o),
                "$[0].numbers[\"battery_hours\"]",
                rule,
            );
        }
        let mut o = laptop_options();
        o[0]["numbers"]["battery_hours"] = json!(MAX_NUMBER);
        o[1]["numbers"]["battery_hours"] = json!(-MAX_NUMBER);
        options(&laptops_rubric, &o);

        for field in ["zero_at", "five_at"] {
            let mut r = laptops();
            r["criteria"][0][field] = json!(MAX_NUMBER + 1);
            assert_has(
                &rubric_errors(&r),
                &format!("$.criteria[0].{field}"),
                Rule::OutOfRange,
            );
        }
        let mut r = laptops();
        r["must_haves"][0]["value"] = json!(-MAX_NUMBER - 1);
        assert_has(
            &rubric_errors(&r),
            "$.must_haves[0].value",
            Rule::OutOfRange,
        );
        let mut r = laptops();
        r["must_haves"][1]["min"] = json!(6);
        assert_has(&rubric_errors(&r), "$.must_haves[1].min", Rule::OutOfRange);

        // NaN is not JSON at all.
        let text = laptops()
            .to_string()
            .replace("\"weight\":30", "\"weight\":NaN");
        let errors = check_rubric(&text).unwrap_err();
        assert_eq!(errors[0].rule, Rule::MalformedJson);
        assert!(
            errors[0]
                .sample
                .as_deref()
                .unwrap()
                .starts_with("line 1 column")
        );
    }

    #[test]
    fn given_minus_zero_one_point_zero_one_e_three_or_two_to_the_sixty_four_when_parsed_then_not_an_integer()
     {
        for literal in ["-0", "1.0", "1e3", "18446744073709551616"] {
            let text = laptops()
                .to_string()
                .replace("\"weight\":30", &format!("\"weight\":{literal}"));
            let errors = check_rubric(&text).unwrap_err();
            assert_has(&errors, "$.criteria[0].weight", Rule::NotAnInteger);
        }
    }

    #[test]
    fn given_any_integer_field_above_two_to_the_fifty_three_when_parsed_then_it_is_rejected() {
        let big = (1_i64 << 53) + 1;
        let mut r = laptops();
        r["criteria"][0]["five_at"] = json!(big);
        assert_has(
            &rubric_errors(&r),
            "$.criteria[0].five_at",
            Rule::OutOfRange,
        );
        let mut b = laptop_board("private");
        b["revision"] = json!(big);
        assert_has(&board_errors(&b), "$.revision", Rule::OutOfRange);
        b["revision"] = json!(u32::MAX);
        board(&b);
    }

    #[test]
    fn given_every_weight_zero_or_zero_at_equal_to_five_at_when_the_rubric_is_checked_then_it_is_rejected()
     {
        let mut r = laptops();
        for c in r["criteria"].as_array_mut().unwrap() {
            c["weight"] = json!(0);
        }
        assert_has(&rubric_errors(&r), "$.criteria", Rule::AllWeightsZero);
        let r = json!({"criteria": [], "must_haves": []});
        assert_has(&rubric_errors(&r), "$.criteria", Rule::AllWeightsZero);
        let mut r = laptops();
        r["criteria"][0]["five_at"] = json!(4);
        assert_has(
            &rubric_errors(&r),
            "$.criteria[0].five_at",
            Rule::ZeroAtEqualsFiveAt,
        );
    }

    #[test]
    fn given_the_largest_allowed_inputs_when_ranked_then_nothing_overflows() {
        let criteria: Vec<Value> = (0..MAX_CRITERIA)
            .map(|i| {
                if i % 2 == 0 {
                    json!({"kind": "numeric", "id": format!("c{i}"), "label": "Range", "weight": MAX_WEIGHT,
                           "number": format!("n{i}"), "zero_at": -MAX_NUMBER, "five_at": MAX_NUMBER})
                } else {
                    json!({"kind": "numeric", "id": format!("c{i}"), "label": "Weight", "weight": MAX_WEIGHT,
                           "number": format!("n{i}"), "zero_at": MAX_NUMBER, "five_at": -MAX_NUMBER})
                }
            })
            .collect();
        let r = rubric(&json!({"criteria": criteria, "must_haves": []}));
        let opts: Vec<Value> = (0..MAX_OPTIONS)
            .map(|k| {
                let mut numbers = serde_json::Map::new();
                for i in 0..MAX_NUMBERS {
                    let n = match k % 4 {
                        0 => MAX_NUMBER,
                        1 => -MAX_NUMBER,
                        2 => 0,
                        _ => MAX_NUMBER - 1,
                    };
                    numbers.insert(format!("n{i}"), json!(n));
                }
                json!({"id": format!("o{k}"), "label": "Bike", "numbers": numbers, "scores": []})
            })
            .collect();
        let o = options(&r, &json!(opts));
        let ranking = rank(&r, &o);
        assert_eq!(ranking.entries.len(), MAX_OPTIONS);
        for e in &ranking.entries {
            assert!(e.total.numerator() <= 100 * e.total.denominator());
            assert!(e.total.denominator() <= 5 * MAX_CRITERIA as u64 * u64::from(MAX_WEIGHT));
            explain(&r, &o, &e.option).unwrap();
        }
        // Half the Criteria score 500 and half 0 for the extremes: 50 exactly.
        assert_eq!(
            entry(&ranking_json(&r, &o), "o0")["total"]["display"],
            "50.0"
        );
    }

    fn ranking_json(r: &Rubric, o: &Options) -> Value {
        serde_json::to_value(rank(r, o)).unwrap()
    }

    #[test]
    fn given_ids_differing_by_case_or_look_alikes_when_parsed_then_they_are_rejected() {
        for bad in [
            "Keyboard",
            "keyboarD",
            "k\u{0435}yboard",
            "keyboard\u{200b}",
            "ｋeyboard",
            "1keyboard",
            "key-board",
            "",
            &"k".repeat(33),
        ] {
            let mut r = laptops();
            r["criteria"][2]["id"] = json!(bad);
            r["must_haves"][1]["criterion"] = json!("screen");
            assert_has(&rubric_errors(&r), "$.criteria[2].id", Rule::InvalidId);
        }
        let r = rubric(&laptops());
        let mut o = laptop_options();
        o[1]["id"] = json!("Alpha");
        assert_has(&options_errors(&r, &o), "$[1].id", Rule::InvalidId);
        let mut o = laptop_options();
        o[0]["scores"][0]["criterion"] = json!("KEYBOARD");
        assert_has(
            &options_errors(&r, &o),
            "$[0].scores[0].criterion",
            Rule::InvalidId,
        );
        let mut r = laptops();
        r["must_haves"][0]["id"] = json!("Budget");
        assert_has(&rubric_errors(&r), "$.must_haves[0].id", Rule::InvalidId);
        // The same id twice is a duplicate, never merged.
        let mut r = laptops();
        r["criteria"][3]["id"] = json!("keyboard");
        assert_has(&rubric_errors(&r), "$.criteria[3].id", Rule::DuplicateId);
        let mut r = laptops();
        r["must_haves"][1]["id"] = json!("budget");
        assert_has(&rubric_errors(&r), "$.must_haves[1].id", Rule::DuplicateId);
    }

    const REFUSED_SAMPLES: [char; 9] = [
        '\u{0007}',
        '\t',
        '\u{007f}',
        '\u{0085}',
        '\u{200b}',
        '\u{202e}',
        '\u{2066}',
        '\u{feff}',
        '\u{e0041}',
    ];

    #[test]
    fn given_each_refused_character_class_in_each_text_field_when_parsed_then_it_is_rejected() {
        let fields = [
            ("$.rubric.criteria[0].label", "/rubric/criteria/0/label"),
            (
                "$.rubric.criteria[2].five_means",
                "/rubric/criteria/2/five_means",
            ),
            ("$.options[1].label", "/options/1/label"),
            (
                "$.options[0].scores[0].evidence",
                "/options/0/scores/0/evidence",
            ),
            ("$.title", "/title"),
            ("$.summary", "/summary"),
            ("$.options[0].notes", "/options/0/notes"),
        ];
        for (path, pointer) in fields {
            for c in REFUSED_SAMPLES {
                let mut b = laptop_board("private");
                *b.pointer_mut(pointer).unwrap() = json!(format!("Good {c}text"));
                assert_has(&board_errors(&b), path, Rule::RefusedCharacter);
            }
            // A line break is allowed only in the summary and notes.
            let mut b = laptop_board("private");
            *b.pointer_mut(pointer).unwrap() = json!("two\nlines");
            let result = check_board(&b.to_string());
            if path == "$.summary" || path == "$.options[0].notes" {
                assert!(result.is_ok(), "{path}: {result:?}");
            } else {
                assert_has(&result.unwrap_err(), path, Rule::RefusedCharacter);
            }
        }
    }

    #[test]
    fn given_proto_constructor_or_prototype_as_a_key_or_id_when_parsed_then_it_is_rejected() {
        for (k, path) in [
            ("__proto__", "$[\"__proto__\"]"),
            ("constructor", "$.constructor"),
            ("prototype", "$.prototype"),
        ] {
            let mut r = laptops();
            r[k] = json!({});
            assert_has(&rubric_errors(&r), path, Rule::ReservedKey);
            let mut r = laptops();
            r["criteria"][1][k] = json!(1);
            assert_has(
                &rubric_errors(&r),
                &path.replacen('$', "$.criteria[1]", 1),
                Rule::ReservedKey,
            );
        }
        for id in ["constructor", "prototype"] {
            let mut r = laptops();
            r["criteria"][2]["id"] = json!(id);
            r["must_haves"][1]["criterion"] = json!("screen");
            assert_has(&rubric_errors(&r), "$.criteria[2].id", Rule::InvalidId);
            let mut r = laptops();
            r["criteria"][0]["number"] = json!(id);
            assert_has(&rubric_errors(&r), "$.criteria[0].number", Rule::InvalidId);
            let rr = rubric(&laptops());
            let mut o = laptop_options();
            o[2]["id"] = json!(id);
            assert_has(&options_errors(&rr, &o), "$[2].id", Rule::InvalidId);
            let mut o = laptop_options();
            o[0]["numbers"][id] = json!(1);
            let errors = options_errors(&rr, &o);
            assert_has(
                &errors,
                &format!("$[0].numbers[\"{id}\"]"),
                Rule::ReservedKey,
            );
        }
        let text = r#"[{"id":"a","label":"Bike","numbers":{"__proto__":1},"scores":[]}]"#;
        assert_has(
            &check_options(&rubric(&laptops()), text).unwrap_err(),
            "$[0].numbers[\"__proto__\"]",
            Rule::ReservedKey,
        );
    }

    #[test]
    fn given_duplicate_keys_including_escaped_ones_when_parsed_then_they_are_rejected_naming_the_path()
     {
        let text = r#"{"criteria":[],"criteria":[],"must_haves":[]}"#;
        assert_has(
            &check_rubric(text).unwrap_err(),
            "$.criteria",
            Rule::DuplicateKey,
        );
        let text =
            laptops()
                .to_string()
                .replacen("\"weight\":30", "\"weight\":30,\"w\\u0065ight\":31", 1);
        assert_has(
            &check_rubric(&text).unwrap_err(),
            "$.criteria[0].weight",
            Rule::DuplicateKey,
        );
        let text = r#"[{"id":"a","label":"Bike","numbers":{"price":1,"price":2},"scores":[]}]"#;
        assert_has(
            &check_options(&rubric(&laptops()), text).unwrap_err(),
            "$[0].numbers[\"price\"]",
            Rule::DuplicateKey,
        );
        let text = laptop_board("public").to_string().replacen(
            "\"revision\":3",
            "\"revision\":3,\"revision\":4",
            1,
        );
        assert_has(
            &check_board(&text).unwrap_err(),
            "$.revision",
            Rule::DuplicateKey,
        );
    }

    #[test]
    fn given_bad_links_when_parsed_then_they_are_rejected() {
        let r = rubric(&laptops());
        let long = format!("https://shop.example.com/{}", "a".repeat(MAX_LINK_BYTES));
        let bad = [
            "http://shop.example.com/alpha",
            "HTTPS://shop.example.com/alpha",
            "javascript:alert(1)",
            "https://",
            "https:///alpha",
            "https://user@shop.example.com/alpha",
            "https://user:pw@shop.example.com/",
            "https://shop.example.com/al pha",
            "https://shop.example.com/al\tpha",
            "https://shop.example.com\\@evil.example/",
            "https://shop.example.com/\"onclick",
            "https://shop.example.com/<script>",
            "https://shöp.example.com/",
            " https://shop.example.com/",
            long.as_str(),
        ];
        for link in bad {
            let mut o = laptop_options();
            o[0]["link"] = json!(link);
            assert_has(&options_errors(&r, &o), "$[0].link", Rule::InvalidLink);
        }
        let exact = format!(
            "https://shop.example.com/{}",
            "a".repeat(MAX_LINK_BYTES - 25)
        );
        assert_eq!(exact.len(), MAX_LINK_BYTES);
        for good in [
            "https://shop.example.com/alpha?colour=grey#specs",
            "https://shop.example.com",
            exact.as_str(),
            "https://shop.example.com/a/@b",
        ] {
            let mut o = laptop_options();
            o[0]["link"] = json!(good);
            options(&r, &o);
        }
    }

    #[test]
    fn given_a_hostile_key_in_an_error_path_when_rendered_then_it_is_escaped_and_cut_to_64_characters()
     {
        let hostile = format!("\u{202e}evil\n\"]{}", "x".repeat(200));
        let mut r = laptops();
        r[&hostile] = json!(1);
        let errors = rubric_errors(&r);
        let e = errors
            .iter()
            .find(|e| e.rule == Rule::UnknownField)
            .unwrap();
        assert!(
            e.path.starts_with("$[\"\\u202eevil\\u000a\\\"]xxx"),
            "{}",
            e.path
        );
        assert!(
            e.path.bytes().all(|b| (0x20..0x7f).contains(&b)),
            "{}",
            e.path
        );
        let body = e
            .path
            .strip_prefix("$[\"")
            .unwrap()
            .strip_suffix("\"]")
            .unwrap();
        assert_eq!(body.matches('x').count(), 64 - 8);
        // The escaped path reads back as the key's first 64 characters.
        let back: String = serde_json::from_str(&format!("\"{body}\"")).unwrap();
        assert_eq!(back, hostile.chars().take(64).collect::<String>());
    }

    #[test]
    fn given_nesting_deeper_than_max_depth_when_parsed_then_too_deep_before_parsing() {
        // Unterminated, so a parser would call it malformed: too_deep wins
        // because it is decided before any parsing.
        let deep = "[".repeat(MAX_DEPTH + 1);
        let e = vec![RankingError {
            path: "$".into(),
            rule: Rule::TooDeep,
            sample: None,
        }];
        assert_eq!(check_rubric(&deep).unwrap_err(), e);
        assert_eq!(check_options(&rubric(&laptops()), &deep).unwrap_err(), e);
        assert_eq!(check_board(&deep).unwrap_err(), e);
        let huge = "[".repeat(100_000);
        assert_eq!(check_board(&huge).unwrap_err(), e);
        // At the limit it isn't too deep (it is the wrong shape instead).
        let at = format!("{}{}", "[".repeat(MAX_DEPTH), "]".repeat(MAX_DEPTH));
        assert!(
            check_rubric(&at)
                .unwrap_err()
                .iter()
                .all(|e| e.rule != Rule::TooDeep)
        );
        // Brackets inside strings don't count.
        let mut b = laptop_board("private");
        b["title"] = json!("[[[[[[[[[[{{{{{{{{{{");
        board(&b);
    }

    #[test]
    fn given_the_deepest_legal_rubric_options_and_board_when_checked_then_they_are_accepted_within_max_depth()
     {
        // The deepest legal Rubric: root, criteria, a Criterion.
        assert_eq!(depth(&laptops()), 3);
        // The deepest legal Options: root, an Option, its scores, a score.
        assert_eq!(depth(&laptop_options()), 4);
        // The deepest legal Board: root, options, an Option, its scores, a
        // score (Option fields and Must-have rules are flat).
        let b = laptop_board("private");
        assert_eq!(depth(&b), 5);
        assert!(depth(&b) <= MAX_DEPTH);
        board(&b);
        options(&rubric(&laptops()), &laptop_options());
    }

    #[test]
    fn given_input_over_its_byte_cap_when_parsed_then_it_is_too_large() {
        let pad = " ".repeat(MAX_RUBRIC_BYTES);
        let text = format!("{}{pad}", laptops());
        assert_eq!(
            check_rubric(&text).unwrap_err(),
            vec![RankingError {
                path: "$".into(),
                rule: Rule::TooLarge,
                sample: None
            }]
        );
    }

    #[test]
    fn given_board_text_that_is_not_an_object_when_checked_then_the_error_holds_no_sample() {
        let secretish = "q".repeat(43);
        for v in [json!(secretish), json!([secretish]), json!(7)] {
            assert_eq!(
                board_errors(&v),
                vec![RankingError {
                    path: "$".into(),
                    rule: Rule::WrongType,
                    sample: None
                }]
            );
        }
    }

    #[test]
    fn given_a_malformed_owner_or_board_id_when_the_error_is_rendered_then_it_holds_no_sample_and_debug_never_shows_the_owner()
     {
        let secretish = format!("{}B", "q".repeat(42)); // spare bits set: invalid
        let mut b = laptop_board("private");
        b["owner"] = json!(secretish);
        b["id"] = json!("0123456789ABCDEF0123456789ABCDEF");
        let errors = board_errors(&b);
        for path in ["$.owner", "$.id"] {
            let e = errors.iter().find(|e| e.path == path).unwrap();
            assert_eq!(e.rule, Rule::InvalidId);
            assert_eq!(e.sample, None);
        }
        let rendered = format!(
            "{errors:?} {}",
            errors.iter().map(ToString::to_string).collect::<String>()
        );
        assert!(!rendered.contains("qqqq"), "{rendered}");
        let mut b = laptop_board("private");
        b["owner"] = json!(42);
        assert_eq!(
            board_errors(&b),
            vec![RankingError {
                path: "$.owner".into(),
                rule: Rule::WrongType,
                sample: None
            }]
        );

        let good = board(&laptop_board("private"));
        let owner_text = owner_id();
        for shown in [
            format!("{good:?}"),
            format!("{:?}", owner()),
            format!(
                "{:?}",
                may_see(
                    &good,
                    &who(&owner_text),
                    &scopes(&["arpeggio:read_private"]),
                    &owner()
                )
            ),
            format!("{:?}", public_view(&good)),
        ] {
            assert!(!shown.contains(&owner_text), "{shown}");
        }
        assert!(
            !serde_json::to_string(
                &may_see(
                    &good,
                    &who(&owner_text),
                    &scopes(&["arpeggio:read_private"]),
                    &owner()
                )
                .unwrap()
            )
            .unwrap()
            .contains(&owner_text)
        );
    }

    /// Reads JSON and fails unless every object's keys strictly increase in
    /// byte order, at every depth, as written in the text.
    struct SortedKeys;

    impl<'de> serde::Deserialize<'de> for SortedKeys {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            d.deserialize_any(SortedKeysVisitor)
        }
    }

    struct SortedKeysVisitor;

    impl<'de> serde::de::Visitor<'de> for SortedKeysVisitor {
        type Value = SortedKeys;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("JSON")
        }
        fn visit_bool<E>(self, _: bool) -> Result<SortedKeys, E> {
            Ok(SortedKeys)
        }
        fn visit_i64<E>(self, _: i64) -> Result<SortedKeys, E> {
            Ok(SortedKeys)
        }
        fn visit_u64<E>(self, _: u64) -> Result<SortedKeys, E> {
            Ok(SortedKeys)
        }
        fn visit_f64<E>(self, _: f64) -> Result<SortedKeys, E> {
            Ok(SortedKeys)
        }
        fn visit_str<E>(self, _: &str) -> Result<SortedKeys, E> {
            Ok(SortedKeys)
        }
        fn visit_unit<E>(self) -> Result<SortedKeys, E> {
            Ok(SortedKeys)
        }
        fn visit_seq<A: serde::de::SeqAccess<'de>>(
            self,
            mut seq: A,
        ) -> Result<SortedKeys, A::Error> {
            while seq.next_element::<SortedKeys>()?.is_some() {}
            Ok(SortedKeys)
        }
        fn visit_map<A: serde::de::MapAccess<'de>>(
            self,
            mut map: A,
        ) -> Result<SortedKeys, A::Error> {
            let mut previous: Option<String> = None;
            while let Some(key) = map.next_key::<String>()? {
                if let Some(p) = &previous
                    && p.as_bytes() >= key.as_bytes()
                {
                    return Err(serde::de::Error::custom(format!("{p} then {key}")));
                }
                map.next_value::<SortedKeys>()?;
                previous = Some(key);
            }
            Ok(SortedKeys)
        }
    }

    #[test]
    fn given_canonical_bytes_when_read_then_object_keys_are_sorted_at_every_depth() {
        let bytes = canonical(&laptops());
        let text = std::str::from_utf8(&bytes).unwrap();
        serde_json::from_str::<SortedKeys>(text).unwrap();
        // The checker itself refuses unsorted keys.
        assert!(serde_json::from_str::<SortedKeys>(r#"{"b":1,"a":2}"#).is_err());
        assert!(serde_json::from_str::<SortedKeys>(r#"[{"a":{"d":1,"c":2}}]"#).is_err());
        assert!(
            text.starts_with(
                "{\"criteria\":[{\"five_at\":14,\"id\":\"battery\",\"kind\":\"numeric\""
            ),
            "{text}"
        );
        assert!(!text.contains('\n') && !text.contains(": "));
    }

    fn four_byte(n: usize) -> String {
        "🚲".repeat(n)
    }

    #[test]
    fn given_a_board_at_every_limit_with_four_byte_characters_when_written_then_it_fits_max_board_bytes_and_is_read_back()
     {
        let id = |prefix: &str, i: usize| {
            format!("{prefix}{i:0>width$}", width = MAX_ID_CHARS - prefix.len())
        };
        let criteria: Vec<Value> = (0..MAX_CRITERIA)
            .map(|i| {
                json!({"kind": "judged", "id": id("c", i), "label": four_byte(MAX_LABEL_CHARS),
                            "weight": MAX_WEIGHT, "five_means": four_byte(MAX_FIVE_MEANS_CHARS)})
            })
            .collect();
        let must_haves: Vec<Value> = (0..MAX_MUST_HAVES)
            .map(|i| json!({"id": id("m", i), "kind": "at_least", "number": id("n", i), "value": -MAX_NUMBER}))
            .collect();
        let rubric_json = json!({"criteria": criteria, "must_haves": must_haves});
        let link = format!("https://{}", "a".repeat(MAX_LINK_BYTES - 8));
        let evidence = format!("\"{}", four_byte(MAX_EVIDENCE_CHARS - 1));
        let notes = format!("\n{}", four_byte(MAX_NOTES_CHARS - 1));
        let opts: Vec<Value> = (0..MAX_OPTIONS)
            .map(|k| {
                let mut numbers = serde_json::Map::new();
                for i in 0..MAX_NUMBERS {
                    numbers.insert(id("n", i), json!(-MAX_NUMBER));
                }
                let mut scores = Vec::new();
                for i in 0..MAX_CRITERIA {
                    for set_by in ["agent", "person"] {
                        scores.push(json!({"criterion": id("c", i), "score": 5, "guess": false,
                                           "set_by": set_by, "evidence": evidence}));
                    }
                }
                json!({"id": id("o", k), "label": four_byte(MAX_LABEL_CHARS), "link": link,
                       "numbers": numbers, "scores": scores, "notes": notes})
            })
            .collect();
        let b = json!({
            "id": "f".repeat(32), "owner": owner_id(), "title": four_byte(MAX_LABEL_CHARS),
            "summary": four_byte(MAX_SUMMARY_CHARS), "visibility": "private", "revision": u32::MAX,
            "rubric": rubric_json, "options": opts,
        });
        let text = serde_json::to_string(&b).unwrap();
        assert!(
            text.len() <= MAX_BOARD_BYTES,
            "{} > {MAX_BOARD_BYTES}",
            text.len()
        );
        let parsed = check_board(&text).unwrap();
        // Written back by Arpeggio itself, it still fits and reads back equal.
        let again = serde_json::to_string(&parsed).unwrap();
        assert!(again.len() <= MAX_BOARD_BYTES);
        assert_eq!(check_board(&again).unwrap(), parsed);

        let rubric_text = serde_json::to_string(parsed.rubric()).unwrap();
        assert!(
            rubric_text.len() <= MAX_RUBRIC_BYTES,
            "{} > {MAX_RUBRIC_BYTES}",
            rubric_text.len()
        );
        let (r, _) = check_rubric(&rubric_text).unwrap();
        let options_text = serde_json::to_string(&parsed.options()).unwrap();
        assert!(
            options_text.len() <= MAX_OPTIONS_BYTES,
            "{} > {MAX_OPTIONS_BYTES}",
            options_text.len()
        );
        assert_eq!(check_options(&r, &options_text).unwrap(), parsed.options());
    }

    #[test]
    fn given_a_rejected_value_longer_than_64_characters_when_rendered_then_the_error_echoes_only_64_escaped()
     {
        let mut r = laptops();
        r["criteria"][0]["label"] = json!(format!("\u{202e}{}", "x".repeat(200)));
        let errors = rubric_errors(&r);
        let e = errors
            .iter()
            .find(|e| e.path == "$.criteria[0].label")
            .unwrap();
        assert_eq!(e.rule, Rule::TooLong);
        let sample = e.sample.as_deref().unwrap();
        assert_eq!(sample, format!("\\u202e{}", "x".repeat(63)));
        assert_eq!(
            e.to_string(),
            format!("too_long at $.criteria[0].label: \"{sample}\"")
        );
        assert!(!e.to_string().contains('\u{202e}'));
        let as_json = serde_json::to_string(e).unwrap();
        assert!(!as_json.contains('\u{202e}'));
    }

    #[test]
    fn given_publish_check_finds_an_email_when_rendered_then_the_error_holds_no_part_of_it() {
        let mut b = laptop_board("public");
        b["summary"] = json!("Questions to someone@example.com or (555) 123-4567");
        let view = public_view(&board(&b));
        let errors = publish_check(&view).unwrap_err();
        assert_eq!(errors.len(), 2);
        for e in &errors {
            assert_eq!(e.path, "$.summary");
            assert_eq!(e.sample, None);
            let shown = format!("{e} {e:?} {}", serde_json::to_string(e).unwrap());
            assert!(
                !shown.contains("someone") && !shown.contains("555"),
                "{shown}"
            );
        }
    }

    #[test]
    fn given_a_private_board_when_another_subject_holding_read_private_asks_then_may_see_returns_nothing()
     {
        let b = board(&laptop_board("private"));
        let all = scopes(&["arpeggio:read", "arpeggio:read_private", "arpeggio:write"]);
        assert_eq!(may_see(&b, &who(&other_id()), &all, &owner()), Ok(None));
    }

    #[test]
    fn given_a_board_when_the_caller_has_the_wrong_scope_then_may_see_returns_nothing() {
        let private = board(&laptop_board("private"));
        let public = board(&laptop_board("public"));
        let me = who(&owner_id());
        for wrong in [
            scopes(&[]),
            scopes(&["arpeggio:write"]),
            scopes(&["tonic:read", "tonic:read_private"]),
            // A case variant such as arpeggio:Read is not a Scope at all.
            scopes(&["arpeggio:read_privat"]),
            scopes(&["arpeggio:read_privates"]),
            scopes(&["arpeggio:readx"]),
        ] {
            assert_eq!(
                may_see(&private, &me, &wrong, &owner()),
                Ok(None),
                "{wrong:?}"
            );
            assert_eq!(
                may_see(&public, &who(&other_id()), &wrong, &owner()),
                Ok(None),
                "{wrong:?}"
            );
        }
        // The Owner with only arpeggio:read sees no private Board.
        assert_eq!(
            may_see(&private, &me, &scopes(&["arpeggio:read"]), &owner()),
            Ok(None)
        );
    }

    #[test]
    fn given_a_public_board_owned_by_another_subject_when_anyone_asks_then_may_see_returns_nothing()
    {
        let mut b = laptop_board("public");
        b["owner"] = json!(other_id());
        let b = board(&b);
        let all = scopes(&["arpeggio:read", "arpeggio:read_private"]);
        for caller in [owner_id(), other_id()] {
            assert_eq!(may_see(&b, &who(&caller), &all, &owner()), Ok(None));
        }
    }

    #[test]
    fn given_a_private_board_and_no_board_when_a_visitor_asks_then_both_answers_are_identical() {
        let private = board(&laptop_board("private"));
        let visitor = who(&other_id());
        let read = scopes(&["arpeggio:read"]);
        let unknown: Option<BoardView> = None; // what the shell answers for a missing Board
        let seen = may_see(&private, &visitor, &read, &owner()).unwrap();
        assert_eq!(seen, unknown);
        assert_eq!(serde_json::to_string(&seen).unwrap(), "null");
    }

    #[test]
    fn given_any_ranking_or_explanation_when_rendered_then_every_string_is_input_or_fixed_vocabulary()
     {
        let fixed_keys = [
            "entries",
            "place",
            "option",
            "label",
            "tier",
            "total",
            "numerator",
            "denominator",
            "display",
            "failed",
            "unknown",
            "missing",
            "guesses",
            "criteria",
            "criterion",
            "kind",
            "weight",
            "points",
            "score",
            "number",
            "contribution",
            "evidence",
            "guess",
            "set_by",
            "overrides_agent",
            "must_haves",
            "must_have",
            "result",
        ];
        let fixed_values = [
            "passing", "unknown", "failing", "judged", "numeric", "agent", "person", "met",
            "failed",
        ];
        let r_json = laptops();
        let o_json = laptop_options();
        let mut input_keys = Vec::new();
        let mut input_values = Vec::new();
        strings(&r_json, &mut input_keys, &mut input_values);
        strings(&o_json, &mut input_keys, &mut input_values);
        let r = rubric(&r_json);
        let o = options(&r, &o_json);
        let mut outputs = vec![ranking(&r, &o)];
        for id in ["alpha", "bravo", "charlie"] {
            outputs.push(explanation(&r, &o, id));
        }
        for out in outputs {
            let mut keys = Vec::new();
            let mut values = Vec::new();
            strings(&out, &mut keys, &mut values);
            for k in keys {
                assert!(fixed_keys.contains(&k.as_str()), "key {k}");
            }
            for v in values {
                let is_display = v.split_once('.').is_some_and(|(a, b)| {
                    a.bytes().all(|c| c.is_ascii_digit())
                        && b.len() == 1
                        && b.bytes().all(|c| c.is_ascii_digit())
                });
                assert!(
                    fixed_values.contains(&v.as_str()) || input_values.contains(&v) || is_display,
                    "value {v}"
                );
            }
        }
    }

    #[test]
    fn given_any_string_when_parsed_by_every_check_then_nothing_panics() {
        let r = rubric(&laptops());
        for text in [
            "",
            "{",
            "[]",
            "null",
            "\"x\"",
            "{\"criteria\":{}}",
            "[{}]",
            "[[]]",
            "{\"a\":1e999}",
            "\u{feff}{}",
        ] {
            let _ = check_rubric(text);
            let _ = check_options(&r, text);
            let _ = check_board(text);
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    fn one_numeric(zero_at: i64, five_at: i64) -> Rubric {
        rubric(&json!({"criteria": [
            {"kind": "numeric", "id": "range", "label": "Range", "weight": 1,
             "number": "km", "zero_at": zero_at, "five_at": five_at}
        ], "must_haves": []}))
    }

    fn points_for(r: &Rubric, km: i64) -> Value {
        let o = options(
            r,
            &json!([{"id": "bike", "label": "Bike", "numbers": {"km": km}, "scores": []}]),
        );
        line(&explanation(r, &o, "bike"), "range")["points"].clone()
    }

    #[test]
    fn given_a_judged_score_when_explained_then_its_points_are_100_times_the_score() {
        let r = rubric(&laptops());
        let o = options(&r, &laptop_options());
        let e = explanation(&r, &o, "bravo");
        assert_eq!(line(&e, "keyboard")["points"], 100);
        assert_eq!(line(&e, "keyboard")["score"], 1);
        assert_eq!(line(&e, "screen")["points"], 500);
        assert_eq!(line(&e, "screen")["kind"], "judged");
    }

    #[test]
    fn given_a_numeric_criterion_when_a_number_is_scored_then_points_are_floored_and_clamped_in_either_direction()
     {
        let up = one_numeric(4, 14);
        assert_eq!(points_for(&up, 9), 250);
        assert_eq!(points_for(&up, 4), 0);
        assert_eq!(points_for(&up, 14), 500);
        assert_eq!(points_for(&up, 3), 0);
        assert_eq!(points_for(&up, 99), 500);
        let thirds = one_numeric(0, 3);
        assert_eq!(points_for(&thirds, 1), 166);
        assert_eq!(points_for(&thirds, -1), 0);
        // Lower is better.
        let down = one_numeric(2500, 1000);
        assert_eq!(points_for(&down, 1300), 400);
        assert_eq!(points_for(&down, 2000), 166);
        assert_eq!(points_for(&down, 900), 500);
        assert_eq!(points_for(&down, 2600), 0);
        let down_thirds = one_numeric(3, 0);
        assert_eq!(points_for(&down_thirds, 2), 166);
        let r = rubric(&laptops());
        let o = options(&r, &laptop_options());
        let e = explanation(&r, &o, "alpha");
        assert_eq!(line(&e, "battery")["kind"], "numeric");
        assert_eq!(line(&e, "battery")["number"], 12);
        assert_eq!(line(&e, "battery")["points"], 400);
    }

    #[test]
    fn given_a_rubric_and_options_when_ranked_then_each_total_is_the_exact_rational_and_options_are_ordered_by_total_within_a_tier()
     {
        let r = rubric(&json!({"criteria": [
            {"kind": "judged", "id": "comfort", "label": "Comfort", "weight": 2, "five_means": "All day"},
            {"kind": "judged", "id": "looks", "label": "Looks", "weight": 1, "five_means": "Lovely"}
        ], "must_haves": []}));
        let o = options(
            &r,
            &json!([
                {"id": "cruiser", "label": "Cruiser", "numbers": {},
                 "scores": [score("comfort", 4, "agent", false), score("looks", 3, "agent", false)]},
                {"id": "racer", "label": "Racer", "numbers": {},
                 "scores": [score("comfort", 5, "agent", false), score("looks", 0, "agent", false)]}
            ]),
        );
        let ranking = ranking(&r, &o);
        // (2 × 400 + 1 × 300) / (5 × 3) = 1100 / 15 = 220 / 3
        assert_eq!(
            entry(&ranking, "cruiser")["total"],
            json!({"numerator": 220, "denominator": 3, "display": "73.3"})
        );
        // (2 × 500) / 15 = 200 / 3
        assert_eq!(
            entry(&ranking, "racer")["total"],
            json!({"numerator": 200, "denominator": 3, "display": "66.7"})
        );
        assert_eq!(order(&ranking), ["cruiser", "racer"]);
        let laptops_rubric = rubric(&laptops());
        let laptops_ranking = ranking_of(&laptops_rubric, &laptop_options());
        assert_eq!(entry(&laptops_ranking, "alpha")["total"]["display"], "75.0");
        assert_eq!(entry(&laptops_ranking, "bravo")["total"]["display"], "80.0");
        assert_eq!(
            entry(&laptops_ranking, "charlie")["total"]["display"],
            "70.0"
        );
    }

    fn ranking_of(r: &Rubric, o: &Value) -> Value {
        ranking(r, &options(r, o))
    }

    #[test]
    fn given_a_criterion_with_no_score_or_a_numeric_criterion_without_its_number_when_ranked_then_it_counts_as_zero_and_is_listed_missing()
     {
        let r = rubric(&laptops());
        let mut o = laptop_options();
        o[0]["scores"] = json!([]); // alpha: no keyboard (a Must-have's Criterion), no screen
        let ranking = ranking_of(&r, &o);
        let alpha = entry(&ranking, "alpha");
        assert_eq!(alpha["missing"], json!(["keyboard", "screen"]));
        // battery 400 × 30 + lightness 400 × 20 = 20000 / 500 = 40
        assert_eq!(alpha["total"]["display"], "40.0");
        let charlie = entry(&ranking, "charlie");
        assert_eq!(charlie["missing"], json!(["lightness"]));
        let e = explanation(&r, &options(&r, &o), "charlie");
        assert_eq!(line(&e, "lightness")["missing"], true);
        assert_eq!(line(&e, "lightness")["points"], 0);
        assert_eq!(line(&e, "lightness")["contribution"]["numerator"], 0);
    }

    #[test]
    fn given_two_options_in_the_same_tier_with_equal_totals_when_ranked_then_fewer_guesses_then_smaller_id_come_first()
     {
        let r = rubric(&json!({"criteria": [
            {"kind": "judged", "id": "fun", "label": "Fun", "weight": 1, "five_means": "Singalong"}
        ], "must_haves": []}));
        let o = json!([
            {"id": "zz_top", "label": "Track Z", "numbers": {}, "scores": [score("fun", 4, "agent", false)]},
            {"id": "abba", "label": "Track A", "numbers": {}, "scores": [score("fun", 4, "agent", true)]},
            {"id": "beatles", "label": "Track B", "numbers": {}, "scores": [score("fun", 4, "agent", false)]}
        ]);
        let ranking = ranking_of(&r, &o);
        assert_eq!(order(&ranking), ["beatles", "zz_top", "abba"]);
        let places: Vec<u64> = ranking["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["place"].as_u64().unwrap())
            .collect();
        assert_eq!(places, [1, 2, 3]);
    }

    #[test]
    fn given_guesses_when_counted_then_only_scores_in_effect_on_criteria_with_weight_above_zero_count()
     {
        let r = rubric(&json!({"criteria": [
            {"kind": "judged", "id": "fun", "label": "Fun", "weight": 1, "five_means": "Singalong"},
            {"kind": "judged", "id": "length", "label": "Length", "weight": 0, "five_means": "Short"}
        ], "must_haves": []}));
        let o = json!([
            {"id": "a", "label": "Track", "numbers": {}, "scores": [
                score("fun", 4, "agent", true),       // overridden: not in effect
                score("fun", 4, "person", false),     // in effect, not a Guess
                score("length", 2, "agent", true)     // weight 0: not counted
            ]},
            {"id": "b", "label": "Track", "numbers": {}, "scores": [score("fun", 4, "agent", true)]}
        ]);
        let ranking = ranking_of(&r, &o);
        assert_eq!(entry(&ranking, "a")["guesses"], 0);
        assert_eq!(entry(&ranking, "b")["guesses"], 1);
    }

    #[test]
    fn given_a_persons_score_and_an_agents_proposal_when_ranked_then_the_persons_score_is_in_effect_and_the_explanation_says_so()
     {
        let r = rubric(&laptops());
        let o = options(&r, &laptop_options());
        let e = explanation(&r, &o, "alpha");
        let keyboard = line(&e, "keyboard");
        assert_eq!(keyboard["score"], 4);
        assert_eq!(keyboard["set_by"], "person");
        assert_eq!(keyboard["overrides_agent"], true);
        assert!(
            keyboard.get("evidence").is_none(),
            "the agent's Evidence isn't the person's"
        );
        let screen = line(&e, "screen");
        assert_eq!(screen["set_by"], "agent");
        assert_eq!(screen["overrides_agent"], false);
        // Order doesn't matter: the person's score wins wherever it is.
        let mut swapped = laptop_options();
        swapped[0]["scores"].as_array_mut().unwrap().swap(0, 1);
        let e = explanation(&r, &options(&r, &swapped), "alpha");
        assert_eq!(line(&e, "keyboard")["score"], 4);
    }

    #[test]
    fn given_an_option_that_fails_a_must_have_when_ranked_then_it_is_failing_below_every_passing_and_unknown_option_whatever_its_total()
     {
        let ranking = ranking_of(&rubric(&laptops()), &laptop_options());
        assert_eq!(order(&ranking), ["alpha", "charlie", "bravo"]);
        let bravo = entry(&ranking, "bravo");
        assert_eq!(bravo["tier"], "failing");
        assert_eq!(bravo["failed"], json!(["usable_keyboard"]));
        assert_eq!(
            bravo["total"]["display"], "80.0",
            "the highest Total, still last"
        );
        assert_eq!(entry(&ranking, "alpha")["tier"], "passing");
    }

    #[test]
    fn given_an_option_missing_a_must_haves_data_and_failing_none_when_ranked_then_it_is_unknown_between_passing_and_failing()
     {
        let ranking = ranking_of(&rubric(&laptops()), &laptop_options());
        let charlie = entry(&ranking, "charlie");
        assert_eq!(charlie["tier"], "unknown");
        assert_eq!(charlie["unknown"], json!(["budget"]));
        assert_eq!(charlie["place"], 2);
        // A min_score Must-have whose Criterion has no score is unknown too.
        let mut o = laptop_options();
        o[0]["scores"] = json!([]);
        let e = explanation(
            &rubric(&laptops()),
            &options(&rubric(&laptops()), &o),
            "alpha",
        );
        assert_eq!(e["tier"], "unknown");
        assert_eq!(
            e["must_haves"],
            json!([
                {"must_have": "budget", "result": "met"},
                {"must_have": "usable_keyboard", "result": "unknown"}
            ])
        );
    }

    #[test]
    fn given_must_haves_with_ids_when_ranked_or_explained_then_failed_unknown_and_missing_are_sorted_by_id()
     {
        let r = rubric(&json!({"criteria": [
            {"kind": "judged", "id": "zeta", "label": "Z", "weight": 1, "five_means": "Z"},
            {"kind": "judged", "id": "alpha", "label": "A", "weight": 1, "five_means": "A"},
            {"kind": "numeric", "id": "mid", "label": "M", "weight": 1, "number": "m", "zero_at": 0, "five_at": 10}
        ], "must_haves": [
            {"id": "z_rule", "kind": "at_least", "number": "x", "value": 1},
            {"id": "a_rule", "kind": "at_least", "number": "y", "value": 1},
            {"id": "m_rule", "kind": "at_most", "number": "q", "value": 0},
            {"id": "b_rule", "kind": "at_most", "number": "q", "value": 0}
        ]}));
        let o = options(
            &r,
            &json!([{"id": "a", "label": "Bike", "numbers": {"q": 5}, "scores": []}]),
        );
        let ranking = ranking(&r, &o);
        let a = entry(&ranking, "a");
        assert_eq!(a["failed"], json!(["b_rule", "m_rule"]));
        assert_eq!(a["unknown"], json!(["a_rule", "z_rule"]));
        assert_eq!(a["missing"], json!(["alpha", "mid", "zeta"]));
        let e = explanation(&r, &o, "a");
        let ids: Vec<&str> = e["must_haves"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["must_have"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["a_rule", "b_rule", "m_rule", "z_rule"]);
        let crit: Vec<&str> = e["criteria"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["criterion"].as_str().unwrap())
            .collect();
        assert_eq!(crit, ["alpha", "mid", "zeta"]);
    }

    #[test]
    fn given_duplicate_scores_duplicate_options_unknown_or_numeric_criteria_when_parsed_then_they_are_rejected_naming_the_path()
     {
        let r = rubric(&laptops());
        let mut o = laptop_options();
        o[1]["scores"]
            .as_array_mut()
            .unwrap()
            .push(score("keyboard", 2, "agent", false));
        assert_has(
            &options_errors(&r, &o),
            "$[1].scores[2]",
            Rule::DuplicateScore,
        );
        let mut o = laptop_options();
        o[2]["id"] = json!("alpha");
        assert_has(&options_errors(&r, &o), "$[2].id", Rule::DuplicateId);
        let mut o = laptop_options();
        o[1]["scores"][0]["criterion"] = json!("trackpad");
        assert_has(
            &options_errors(&r, &o),
            "$[1].scores[0].criterion",
            Rule::UnknownCriterion,
        );
        let mut o = laptop_options();
        o[1]["scores"][0]["criterion"] = json!("battery");
        assert_has(
            &options_errors(&r, &o),
            "$[1].scores[0].criterion",
            Rule::ScoreForNumericCriterion,
        );
        let mut rj = laptops();
        rj["must_haves"][1]["criterion"] = json!("trackpad");
        assert_has(
            &rubric_errors(&rj),
            "$.must_haves[1].criterion",
            Rule::UnknownCriterion,
        );
    }

    #[test]
    fn given_options_and_a_rubric_when_check_options_reads_them_then_every_problem_is_returned_and_check_board_reads_a_board_the_same_way()
     {
        let r = rubric(&laptops());
        let mut o = laptop_options();
        o[0]["label"] = json!("");
        o[1]["scores"][1]["set_by"] = json!("robot");
        o[2]["numbers"]["Bad Name"] = json!(1);
        o[2]["scores"][0]["guess"] = json!("no");
        let errors = options_errors(&r, &o);
        assert_has(&errors, "$[0].label", Rule::Empty);
        assert_has(&errors, "$[1].scores[1].set_by", Rule::WrongType);
        assert_has(&errors, "$[2].numbers[\"Bad Name\"]", Rule::InvalidId);
        assert_has(&errors, "$[2].scores[0].guess", Rule::WrongType);
        assert_eq!(errors.len(), 4);
        let mut b = laptop_board("public");
        b["visibility"] = json!("secret");
        b["options"][2]["scores"][0]["criterion"] = json!("trackpad");
        b["rubric"]["criteria"][0]["weight"] = json!(500);
        let errors = board_errors(&b);
        assert_has(&errors, "$.visibility", Rule::WrongType);
        assert_has(&errors, "$.rubric.criteria[0].weight", Rule::OutOfRange);
        let b = laptop_board("public");
        let mut missing = b.clone();
        missing.as_object_mut().unwrap().remove("summary");
        assert_has(&board_errors(&missing), "$.summary", Rule::MissingField);
        let good = board(&b);
        assert_eq!(good.revision(), 3);
        assert_eq!(good.visibility(), Visibility::Public);
        assert_eq!(
            good.board_options()[0].notes().unwrap().as_str(),
            "Ask about the matte screen option."
        );
        assert_eq!(
            rank(good.rubric(), &good.options()),
            rank(&r, &options(&r, &laptop_options()))
        );
    }

    #[test]
    fn given_a_total_when_displayed_then_it_is_rounded_half_up_and_ordering_uses_the_exact_value() {
        // judged w=3 score 4 (1200) + numeric w=1 points 249 = 1449 / 20 = 72.45
        let r = rubric(&json!({"criteria": [
            {"kind": "judged", "id": "fit", "label": "Fit", "weight": 3, "five_means": "Perfect"},
            {"kind": "numeric", "id": "gears", "label": "Gears", "weight": 1, "number": "g", "zero_at": 0, "five_at": 500}
        ], "must_haves": []}));
        let ranking = ranking_of(
            &r,
            &json!([
                {"id": "a", "label": "Bike A", "numbers": {"g": 249}, "scores": [score("fit", 4, "agent", false)]},
                {"id": "b", "label": "Bike B", "numbers": {"g": 250}, "scores": [score("fit", 4, "agent", false)]}
            ]),
        );
        assert_eq!(
            entry(&ranking, "a")["total"],
            json!({"numerator": 1449, "denominator": 20, "display": "72.5"})
        );
        assert_eq!(entry(&ranking, "b")["total"]["display"], "72.5");
        assert_eq!(order(&ranking), ["b", "a"], "72.5 exactly beats 72.45");
    }

    #[test]
    fn given_a_rubric_when_checked_then_its_canonical_bytes_ignore_key_order_whitespace_and_list_order()
     {
        let base = canonical(&laptops());
        let mut shuffled = laptops();
        shuffled["criteria"].as_array_mut().unwrap().reverse();
        shuffled["must_haves"].as_array_mut().unwrap().reverse();
        assert_eq!(canonical(&shuffled), base);
        let pretty = serde_json::to_string_pretty(&laptops()).unwrap();
        assert_eq!(check_rubric(&pretty).unwrap().1.into_vec(), base);
        let reordered = r#"{"must_haves":[{"value":150000,"number":"price_cents","kind":"at_most","id":"budget"},
            {"min":2,"criterion":"keyboard","kind":"min_score","id":"usable_keyboard"}],
            "criteria":[{"weight":25,"label":"Screen","kind":"judged","id":"screen","five_means":"Bright, sharp and matte"},
            {"five_means":"Comfortable for a full day of typing","weight":25,"label":"Keyboard","id":"keyboard","kind":"judged"},
            {"five_at":1000,"zero_at":2500,"number":"grams","weight":20,"label":"Lightness","id":"lightness","kind":"numeric"},
            {"zero_at":4,"five_at":14,"number":"battery_hours","weight":30,"label":"Battery life","id":"battery","kind":"numeric"}]}"#;
        assert_eq!(check_rubric(reordered).unwrap().1.into_vec(), base);
        // A real change changes them.
        let mut changed = laptops();
        changed["criteria"][0]["weight"] = json!(31);
        assert_ne!(canonical(&changed), base);
    }

    #[test]
    fn given_an_invalid_rubric_when_checked_then_every_problem_is_returned_up_to_max_problems_after_which_the_last_says_there_were_more()
     {
        let mut r = laptops();
        r["criteria"][0]["weight"] = json!(-5);
        r["criteria"][2]["five_means"] = json!("");
        r["must_haves"][0]["kind"] = json!("about");
        let errors = rubric_errors(&r);
        assert_has(&errors, "$.criteria[0].weight", Rule::OutOfRange);
        assert_has(&errors, "$.criteria[2].five_means", Rule::Empty);
        assert_has(&errors, "$.must_haves[0].kind", Rule::WrongType);
        assert_eq!(errors.len(), 3, "{errors:#?}");

        let many: Vec<Value> = (0..MAX_CRITERIA)
            .map(|i| json!({"kind": "judged", "id": format!("C{i}"), "label": "", "weight": -1, "five_means": ""}))
            .collect();
        let errors = rubric_errors(&json!({"criteria": many, "must_haves": []}));
        assert_eq!(errors.len(), MAX_PROBLEMS);
        assert_eq!(errors.last().unwrap().rule, Rule::TooManyProblems);
        assert!(
            errors[..MAX_PROBLEMS - 1]
                .iter()
                .all(|e| e.rule != Rule::TooManyProblems)
        );
        assert_eq!(
            errors[0],
            RankingError {
                path: "$.criteria[0].id".into(),
                rule: Rule::InvalidId,
                sample: Some("C0".into())
            }
        );
    }

    #[test]
    fn given_a_criterion_score_marked_as_a_guess_when_explained_then_the_guess_flag_shows_beside_its_contribution()
     {
        let r = rubric(&laptops());
        let o = options(&r, &laptop_options());
        let e = explanation(&r, &o, "alpha");
        let screen = line(&e, "screen");
        assert_eq!(screen["guess"], true);
        // 25 × 300 / 500 = 15
        assert_eq!(
            screen["contribution"],
            json!({"numerator": 15, "denominator": 1, "display": "15.0"})
        );
        assert_eq!(line(&e, "keyboard")["guess"], false);
        assert_eq!(e["guesses"], 1);
        let shown: Vec<bool> = e["criteria"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| l["guess"].as_bool().unwrap())
            .collect();
        assert_eq!(shown.len(), 4);
    }

    #[test]
    fn given_an_unknown_option_when_explained_then_unknown_option_at_the_option_path() {
        let r = rubric(&laptops());
        let o = options(&r, &laptop_options());
        let e = explain(&r, &o, &OptionId::try_from("delta").unwrap()).unwrap_err();
        assert_eq!(
            e,
            RankingError {
                path: "$.option".into(),
                rule: Rule::UnknownOption,
                sample: Some("delta".into())
            }
        );
    }

    #[test]
    fn given_equal_totals_from_different_weights_when_serialised_then_they_are_equal_values_in_lowest_terms()
     {
        let make = |w1: u8, w2: u8| {
            rubric(&json!({"criteria": [
                {"kind": "judged", "id": "a", "label": "A", "weight": w1, "five_means": "A"},
                {"kind": "judged", "id": "b", "label": "B", "weight": w2, "five_means": "B"}
            ], "must_haves": []}))
        };
        let o = json!([{"id": "x", "label": "X", "numbers": {}, "scores": [score("a", 5, "agent", false), score("b", 1, "agent", false)]}]);
        let small = make(1, 1);
        let large = make(40, 40);
        let t1 = rank(&small, &options(&small, &o)).entries[0].total;
        let t2 = rank(&large, &options(&large, &o)).entries[0].total;
        assert_eq!(t1, t2);
        assert_eq!((t1.numerator(), t1.denominator()), (60, 1));
        assert_eq!(
            serde_json::to_string(&t1).unwrap(),
            serde_json::to_string(&t2).unwrap()
        );
    }

    #[test]
    fn given_a_public_board_when_a_caller_with_read_asks_then_may_see_returns_the_public_view_and_a_private_board_returns_not_found()
     {
        let public = board(&laptop_board("public"));
        let visitor = who(&other_id());
        let read = scopes(&["arpeggio:read"]);
        match may_see(&public, &visitor, &read, &owner()) {
            Ok(Some(BoardView::Public(view))) => assert_eq!(view, public_view(&public)),
            other => panic!("expected the Public view, got {other:?}"),
        }
        let private = board(&laptop_board("private"));
        assert_eq!(may_see(&private, &visitor, &read, &owner()), Ok(None));
        // The Owner asking with only arpeggio:read sees the Public view of a public Board.
        assert!(matches!(
            may_see(&public, &who(&owner_id()), &read, &owner()),
            Ok(Some(BoardView::Public(_)))
        ));
    }

    #[test]
    fn given_the_chat_subject_with_public_scopes_when_it_asks_then_at_most_the_public_view_of_the_owners_public_board()
     {
        let public = board(&laptop_board("public"));
        let private = board(&laptop_board("private"));
        let chat = Subject::chat();
        for held in [
            scopes(&["arpeggio:read"]),
            ScopeSet::public(),
            ScopeSet::chat_model(),
        ] {
            assert_eq!(
                may_see(&public, &chat, &held, &owner()),
                Ok(Some(BoardView::Public(public_view(&public)))),
                "{held:?}"
            );
            assert_eq!(may_see(&private, &chat, &held, &owner()), Ok(None));
        }
        // Without arpeggio:read, nothing, as for any caller.
        assert_eq!(may_see(&public, &chat, &scopes(&[]), &owner()), Ok(None));
    }

    #[test]
    fn given_the_chat_subject_holding_a_scope_beyond_the_public_set_when_it_asks_then_invalid_scopes_and_no_view()
     {
        let chat = Subject::chat();
        for visibility in ["public", "private"] {
            let b = board(&laptop_board(visibility));
            for held in [
                scopes(&["arpeggio:read_private"]),
                scopes(&["arpeggio:read", "arpeggio:read_private"]),
                scopes(&["arpeggio:read", "arpeggio:write"]),
                scopes(&["arpeggio:read", "tonic:read_private"]),
                // A near miss is no Public Scope either.
                scopes(&["arpeggio:read", "arpeggio:readx"]),
            ] {
                let seen = may_see(&b, &chat, &held, &owner());
                assert_eq!(seen, Err(InvalidScopes), "{visibility} {held:?}");
                // The refusal names no Scope.
                let shown = format!("{:?} {}", seen, InvalidScopes);
                assert!(
                    !shown.contains("arpeggio:") && !shown.contains("tonic:"),
                    "{shown}"
                );
            }
        }
    }

    #[test]
    fn given_a_subject_differing_from_the_owner_only_in_case_when_it_asks_then_it_is_not_the_owner()
    {
        let private = board(&laptop_board("private"));
        let near = format!("O{}", &owner_id()[1..]);
        let all = scopes(&["arpeggio:read", "arpeggio:read_private"]);
        assert_eq!(may_see(&private, &who(&near), &all, &owner()), Ok(None));
    }

    #[test]
    fn given_a_private_board_when_its_owner_asks_with_read_private_then_may_see_returns_the_owner_view_with_notes()
     {
        let private = board(&laptop_board("private"));
        let me = who(&owner_id());
        let view = may_see(&private, &me, &scopes(&["arpeggio:read_private"]), &owner())
            .unwrap()
            .unwrap();
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(json["view"], "owner");
        assert_eq!(
            json["options"][0]["notes"],
            "Ask about the matte screen option."
        );
        assert_eq!(json["revision"], 3);
        assert_eq!(json["visibility"], "private");
        assert!(json.get("owner").is_none());
        for other in [other_id(), format!("{}A", "r".repeat(42))] {
            let all = scopes(&["arpeggio:read", "arpeggio:read_private", "arpeggio:write"]);
            assert_eq!(may_see(&private, &who(&other), &all, &owner()), Ok(None));
        }
    }

    #[test]
    fn given_a_board_when_its_public_view_is_built_then_it_has_no_notes_no_proposal_history_and_only_agent_or_person()
     {
        let b = board(&laptop_board("public"));
        let view = serde_json::to_value(public_view(&b)).unwrap();
        let mut keys = Vec::new();
        let mut values = Vec::new();
        strings(&view, &mut keys, &mut values);
        for forbidden in ["notes", "owner", "revision", "visibility"] {
            assert!(
                !keys.iter().any(|k| k == forbidden),
                "{forbidden} in {view}"
            );
        }
        assert!(!values.iter().any(|v| v.contains("matte screen option")));
        assert!(!values.contains(&owner_id()));
        let alpha_scores = view["options"][0]["scores"].as_array().unwrap();
        assert_eq!(
            alpha_scores.len(),
            2,
            "the overridden agent proposal is gone: {alpha_scores:?}"
        );
        assert!(
            alpha_scores
                .iter()
                .all(|s| s["set_by"] == "agent" || s["set_by"] == "person")
        );
        assert!(
            !values
                .iter()
                .any(|v| v == "Reviewers praise the key travel")
        );
        let mut keys_of_score: Vec<&String> = alpha_scores[0].as_object().unwrap().keys().collect();
        keys_of_score.sort();
        assert_eq!(keys_of_score, ["criterion", "guess", "score", "set_by"]);
    }

    #[test]
    fn given_a_board_when_its_public_view_is_ranked_then_it_holds_only_scores_in_effect_and_gives_the_same_ranking()
     {
        let b = board(&laptop_board("public"));
        let view = public_view(&b);
        assert_eq!(
            rank(view.rubric(), view.options()),
            rank(b.rubric(), &b.options())
        );
        for o in view.options().as_slice() {
            let mut seen = std::collections::BTreeSet::new();
            for s in o.scores() {
                assert!(
                    seen.insert(s.criterion().clone()),
                    "two scores for {}",
                    s.criterion()
                );
            }
        }
    }

    #[test]
    fn given_the_public_view_when_explained_then_overrides_agent_is_false_where_the_owner_view_says_true()
     {
        let b = board(&laptop_board("public"));
        let alpha = OptionId::try_from("alpha").unwrap();
        let owner_side =
            serde_json::to_value(explain(b.rubric(), &b.options(), &alpha).unwrap()).unwrap();
        assert_eq!(line(&owner_side, "keyboard")["overrides_agent"], true);
        let view = public_view(&b);
        let public_side =
            serde_json::to_value(explain(view.rubric(), view.options(), &alpha).unwrap()).unwrap();
        assert_eq!(line(&public_side, "keyboard")["overrides_agent"], false);
        assert_eq!(line(&public_side, "keyboard")["score"], 4);
        assert_eq!(public_side["total"], owner_side["total"]);
    }

    fn public_board_with(pointer: &str, text: &str) -> Value {
        let mut b = laptop_board("public");
        let (parent, field) = pointer.rsplit_once('/').unwrap();
        b.pointer_mut(parent).unwrap()[field] = json!(text);
        b
    }

    #[test]
    fn given_an_email_address_or_phone_number_in_any_public_field_when_publish_checked_then_it_is_refused_naming_the_path_and_rule()
     {
        let fields = [
            ("/title", "$.title"),
            ("/summary", "$.summary"),
            ("/rubric/criteria/2/label", "$.rubric.criteria[1].label"),
            (
                "/rubric/criteria/2/five_means",
                "$.rubric.criteria[1].five_means",
            ),
            ("/options/1/label", "$.options[1].label"),
            ("/options/0/link", "$.options[0].link"),
            (
                "/options/0/scores/0/evidence",
                "$.options[0].scores[0].evidence",
            ),
            (
                "/options/0/scores/2/evidence",
                "$.options[0].scores[1].evidence",
            ),
        ];
        // criteria[2] (keyboard) sorts second; alpha's person score is in
        // effect, so the agent's Evidence isn't public: use the screen score.
        for (pointer, path) in fields {
            if pointer == "/options/0/scores/0/evidence" {
                continue;
            }
            let (email, phone) = if pointer.ends_with("link") {
                (
                    "https://shop.example.com/someone@example.com",
                    "https://shop.example.com/5551234567",
                )
            } else {
                ("Ask someone@example.com", "Call (555) 123-4567")
            };
            for (text, rule) in [(email, Rule::EmailAddress), (phone, Rule::PhoneNumber)] {
                let b = board(&public_board_with(pointer, text));
                let errors = publish_check(&public_view(&b)).unwrap_err();
                assert_eq!(
                    errors,
                    vec![RankingError {
                        path: path.into(),
                        rule,
                        sample: None
                    }],
                    "{pointer}"
                );
            }
        }
        // A number name is a key; it is checked too.
        let mut b = laptop_board("public");
        b["options"][1]["numbers"]["p5551234567"] = json!(1);
        let errors = publish_check(&public_view(&board(&b))).unwrap_err();
        assert_eq!(
            errors,
            vec![RankingError {
                path: "$.options[1].numbers[\"p5551234567\"]".into(),
                rule: Rule::PhoneNumber,
                sample: None
            }]
        );
        // Option ids too.
        let mut b = laptop_board("public");
        b["options"][1]["id"] = json!("tel5551234567");
        assert_has(
            &publish_check(&public_view(&board(&b))).unwrap_err(),
            "$.options[1].id",
            Rule::PhoneNumber,
        );
        // A clean view passes; the Board's own random id is never flagged.
        let mut b = laptop_board("public");
        b["id"] = json!("01234567890123456789012345678901");
        assert_eq!(publish_check(&public_view(&board(&b))), Ok(()));
    }

    #[test]
    fn given_the_shared_pii_vectors_when_checked_then_every_refuse_string_is_caught_and_every_pass_string_passes()
     {
        let text = include_str!("fixtures/pii_vectors.json");
        let vectors: Value = serde_json::from_str(text).unwrap();
        let list = |kind: &str, which: &str| -> Vec<String> {
            vectors[kind][which]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_owned())
                .collect()
        };
        for s in list("email", "refuse") {
            assert!(pii::contains_email_address(&s), "email missed: {s:?}");
        }
        for s in list("email", "pass") {
            assert!(
                !pii::contains_email_address(&s),
                "email false positive: {s:?}"
            );
        }
        for s in list("phone", "refuse") {
            assert!(pii::contains_phone_number(&s), "phone missed: {s:?}");
        }
        for s in list("phone", "pass") {
            assert!(
                !pii::contains_phone_number(&s),
                "phone false positive: {s:?}"
            );
        }
        // Each refuse string is refused by publish_check, as a title.
        for (kind, rule) in [("email", Rule::EmailAddress), ("phone", Rule::PhoneNumber)] {
            for s in list(kind, "refuse") {
                let b = board(&public_board_with("/summary", &s));
                assert_has(
                    &publish_check(&public_view(&b)).unwrap_err(),
                    "$.summary",
                    rule,
                );
            }
        }
    }

    #[test]
    fn given_random_bytes_when_a_board_id_is_made_then_it_is_32_lower_case_hex_characters() {
        let id = new_board_id([0xab; 16]);
        assert_eq!(id.as_str(), "ab".repeat(16));
        let id = new_board_id([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 255]);
        assert_eq!(id.as_str(), "000102030405060708090a0b0c0d0eff");
        assert!(BoardId::try_from(id.as_str()).is_ok());
        let e = BoardId::try_from("0123456789ABCDEF0123456789ABCDEF").unwrap_err();
        assert_eq!(e.sample, None);
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    #[derive(Debug, Clone)]
    enum CSpec {
        Judged {
            weight: u8,
        },
        Numeric {
            weight: u8,
            number: usize,
            zero_at: i64,
            five_at: i64,
        },
    }

    #[derive(Debug, Clone)]
    enum MSpec {
        MinScore { criterion: usize, min: u8 },
        AtLeast { number: usize, value: i64 },
        AtMost { number: usize, value: i64 },
    }

    #[derive(Debug, Clone)]
    struct OSpec {
        numbers: Vec<Option<i64>>,
        scores: Vec<(usize, u8, bool, bool)>,
    }

    #[derive(Debug, Clone)]
    struct Spec {
        criteria: Vec<CSpec>,
        must_haves: Vec<MSpec>,
        options: Vec<OSpec>,
    }

    const NUMBERS: usize = 3;

    fn criterion() -> impl Strategy<Value = CSpec> {
        prop_oneof![
            (0u8..=20).prop_map(|weight| CSpec::Judged { weight }),
            (0u8..=20, 0..NUMBERS, -50i64..50, -50i64..50).prop_map(
                |(weight, number, zero_at, five_at)| {
                    let five_at = if five_at == zero_at {
                        five_at + 1
                    } else {
                        five_at
                    };
                    CSpec::Numeric {
                        weight,
                        number,
                        zero_at,
                        five_at,
                    }
                }
            ),
        ]
    }

    fn must_have() -> impl Strategy<Value = MSpec> {
        prop_oneof![
            (0usize..8, 0u8..=5).prop_map(|(criterion, min)| MSpec::MinScore { criterion, min }),
            (0..NUMBERS, -50i64..50).prop_map(|(number, value)| MSpec::AtLeast { number, value }),
            (0..NUMBERS, -50i64..50).prop_map(|(number, value)| MSpec::AtMost { number, value }),
        ]
    }

    fn option() -> impl Strategy<Value = OSpec> {
        (
            prop::collection::vec(prop::option::of(-60i64..60), NUMBERS),
            prop::collection::vec((0usize..8, 0u8..=5, any::<bool>(), any::<bool>()), 0..10),
        )
            .prop_map(|(numbers, scores)| OSpec { numbers, scores })
    }

    fn spec() -> impl Strategy<Value = Spec> {
        (
            prop::collection::vec(criterion(), 1..6),
            prop::collection::vec(must_have(), 0..4),
            prop::collection::vec(option(), 0..8),
        )
            .prop_map(|(mut criteria, must_haves, options)| {
                if criteria.iter().all(|c| weight_of(c) == 0) {
                    match &mut criteria[0] {
                        CSpec::Judged { weight } | CSpec::Numeric { weight, .. } => *weight = 1,
                    }
                }
                Spec {
                    criteria,
                    must_haves,
                    options,
                }
            })
    }

    fn weight_of(c: &CSpec) -> u8 {
        match c {
            CSpec::Judged { weight } | CSpec::Numeric { weight, .. } => *weight,
        }
    }

    fn rubric_json(spec: &Spec) -> Value {
        let criteria: Vec<Value> = spec
            .criteria
            .iter()
            .enumerate()
            .map(|(i, c)| match c {
                CSpec::Judged { weight } => json!({"kind": "judged", "id": format!("c{i}"), "label": format!("Criterion {i}"),
                                                   "weight": weight, "five_means": "Excellent"}),
                CSpec::Numeric { weight, number, zero_at, five_at } => json!({"kind": "numeric", "id": format!("c{i}"),
                    "label": format!("Criterion {i}"), "weight": weight, "number": format!("n{number}"),
                    "zero_at": zero_at, "five_at": five_at}),
            })
            .collect();
        let must_haves: Vec<Value> = spec
            .must_haves
            .iter()
            .enumerate()
            .map(|(i, m)| match m {
                MSpec::MinScore { criterion, min } => json!({"id": format!("m{i}"), "kind": "min_score",
                    "criterion": format!("c{}", criterion % spec.criteria.len()), "min": min}),
                MSpec::AtLeast { number, value } => json!({"id": format!("m{i}"), "kind": "at_least", "number": format!("n{number}"), "value": value}),
                MSpec::AtMost { number, value } => json!({"id": format!("m{i}"), "kind": "at_most", "number": format!("n{number}"), "value": value}),
            })
            .collect();
        json!({"criteria": criteria, "must_haves": must_haves})
    }

    fn options_json(spec: &Spec) -> Value {
        let judged: Vec<usize> = spec
            .criteria
            .iter()
            .enumerate()
            .filter(|(_, c)| matches!(c, CSpec::Judged { .. }))
            .map(|(i, _)| i)
            .collect();
        let options: Vec<Value> = spec
            .options
            .iter()
            .enumerate()
            .map(|(k, o)| {
                let mut numbers = serde_json::Map::new();
                for (i, n) in o.numbers.iter().enumerate() {
                    if let Some(n) = n {
                        numbers.insert(format!("n{i}"), json!(n));
                    }
                }
                let mut seen = std::collections::BTreeSet::new();
                let mut scores = Vec::new();
                if !judged.is_empty() {
                    for (c, s, guess, person) in &o.scores {
                        let c = judged[c % judged.len()];
                        if seen.insert((c, *person)) {
                            scores.push(score(&format!("c{c}"), *s, if *person { "person" } else { "agent" }, *guess));
                        }
                    }
                }
                json!({"id": format!("o{k}"), "label": format!("Option {k}"), "numbers": numbers, "scores": scores})
            })
            .collect();
        json!(options)
    }

    fn build(spec: &Spec) -> (Rubric, Options) {
        let r = rubric(&rubric_json(spec));
        let o = options(&r, &options_json(spec));
        (r, o)
    }

    fn shuffled(v: &Value, seed: u64) -> Value {
        let mut items = v.as_array().unwrap().clone();
        let n = items.len();
        let mut s = seed;
        for i in (1..n).rev() {
            s = s
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let j = (s >> 33) as usize % (i + 1);
            items.swap(i, j);
        }
        json!(items)
    }

    fn tier_strength(t: &Value) -> u8 {
        match t.as_str().unwrap() {
            "passing" => 2,
            "unknown" => 1,
            _ => 0,
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

        #[test]
        fn permuting_options_criteria_or_must_haves_never_changes_the_ranking_or_rubric_version(spec in spec(), seed in any::<u64>()) {
            let rj = rubric_json(&spec);
            let oj = options_json(&spec);
            let (r, bytes) = check_rubric(&rj.to_string()).unwrap();
            let o = options(&r, &oj);
            let mut rj2 = rj.clone();
            rj2["criteria"] = shuffled(&rj["criteria"], seed);
            rj2["must_haves"] = shuffled(&rj["must_haves"], seed ^ 1);
            let (r2, bytes2) = check_rubric(&rj2.to_string()).unwrap();
            let o2 = options(&r2, &shuffled(&oj, seed ^ 2));
            prop_assert_eq!(bytes, bytes2);
            prop_assert_eq!(rank(&r, &o), rank(&r2, &o2));
        }

        #[test]
        fn multiplying_every_weight_by_the_same_whole_number_never_changes_the_ranking_or_any_total(spec in spec(), k in 1u8..=5) {
            let (r, o) = build(&spec);
            let mut scaled = spec.clone();
            for c in &mut scaled.criteria {
                match c {
                    CSpec::Judged { weight } | CSpec::Numeric { weight, .. } => *weight *= k,
                }
            }
            let (r2, o2) = build(&scaled);
            prop_assert_eq!(rank(&r, &o), rank(&r2, &o2));
        }

        #[test]
        fn raising_a_judged_score_already_present_never_lowers_the_total_or_moves_the_option_down(spec in spec(), pick in any::<prop::sample::Index>()) {
            let oj = options_json(&spec);
            let present: Vec<(usize, usize)> = oj.as_array().unwrap().iter().enumerate()
                .flat_map(|(k, o)| (0..o["scores"].as_array().unwrap().len()).map(move |j| (k, j)))
                .collect();
            prop_assume!(!present.is_empty());
            let (k, j) = present[pick.index(present.len())];
            let current = oj[k]["scores"][j]["score"].as_u64().unwrap();
            prop_assume!(current < 5);
            let r = rubric(&rubric_json(&spec));
            let before = ranking(&r, &options(&r, &oj));
            let mut raised = oj.clone();
            raised[k]["scores"][j]["score"] = json!(current + 1);
            let after = ranking(&r, &options(&r, &raised));
            let id = format!("o{k}");
            let (b, a) = (entry(&before, &id), entry(&after, &id));
            let bt = (b["total"]["numerator"].as_u64().unwrap(), b["total"]["denominator"].as_u64().unwrap());
            let at = (a["total"]["numerator"].as_u64().unwrap(), a["total"]["denominator"].as_u64().unwrap());
            prop_assert!(at.0 * bt.1 >= bt.0 * at.1, "total fell: {:?} -> {:?}", bt, at);
            prop_assert!(tier_strength(&a["tier"]) >= tier_strength(&b["tier"]));
            if a["tier"] == b["tier"] {
                prop_assert!(a["place"].as_u64() <= b["place"].as_u64());
            }
            prop_assert_eq!(&a["guesses"], &b["guesses"]);
        }

        #[test]
        fn every_passing_option_ranks_above_every_unknown_option_which_ranks_above_every_failing_option(spec in spec()) {
            let (r, o) = build(&spec);
            let ranking = ranking(&r, &o);
            let tiers: Vec<u8> = ranking["entries"].as_array().unwrap().iter().map(|e| tier_strength(&e["tier"])).collect();
            prop_assert!(tiers.windows(2).all(|w| w[0] >= w[1]), "{:?}", tiers);
        }

        #[test]
        fn a_criterion_with_weight_zero_that_no_must_have_names_changes_no_total_guess_count_or_order(spec in spec(), judged in any::<bool>()) {
            let (r, o) = build(&spec);
            let mut more = spec.clone();
            more.criteria.push(if judged { CSpec::Judged { weight: 0 } } else { CSpec::Numeric { weight: 0, number: 0, zero_at: 0, five_at: 10 } });
            let new_index = more.criteria.len() - 1;
            let mut rj = rubric_json(&more);
            // min_score Must-haves pick a Criterion modulo the count; keep
            // them on the original Criteria.
            for (i, m) in more.must_haves.iter().enumerate() {
                if let MSpec::MinScore { criterion, .. } = m {
                    rj["must_haves"][i]["criterion"] = json!(format!("c{}", criterion % spec.criteria.len()));
                }
            }
            let r2 = rubric(&rj);
            // The same Options, and for a Judged one, a score (a Guess, even)
            // on it for every other Option.
            let mut oj = options_json(&spec);
            if judged {
                for (k, o) in oj.as_array_mut().unwrap().iter_mut().enumerate() {
                    if k % 2 == 0 {
                        o["scores"].as_array_mut().unwrap().push(score(&format!("c{new_index}"), 5, "agent", true));
                    }
                }
            }
            let o2 = options(&r2, &oj);
            let a = rank(&r, &o);
            let b = rank(&r2, &o2);
            prop_assert_eq!(a.entries.len(), b.entries.len());
            for (x, y) in a.entries.iter().zip(b.entries.iter()) {
                prop_assert_eq!(&x.option, &y.option);
                prop_assert_eq!(x.total, y.total);
                prop_assert_eq!(x.guesses, y.guesses);
                prop_assert_eq!(x.tier, y.tier);
            }
        }

        #[test]
        fn checking_a_canonical_rubric_returns_it_unchanged(spec in spec()) {
            let (r, bytes) = check_rubric(&rubric_json(&spec).to_string()).unwrap();
            let text = std::str::from_utf8(bytes.as_bytes()).unwrap();
            let (r2, bytes2) = check_rubric(text).unwrap();
            prop_assert_eq!(r, r2);
            prop_assert_eq!(bytes, bytes2);
        }

        #[test]
        fn a_rubric_and_options_written_out_read_back_the_same(spec in spec()) {
            let (r, o) = build(&spec);
            let (r2, _) = check_rubric(&serde_json::to_string(&r).unwrap()).unwrap();
            prop_assert_eq!(&r, &r2);
            let o2 = check_options(&r2, &serde_json::to_string(&o).unwrap()).unwrap();
            prop_assert_eq!(o, o2);
        }

        #[test]
        fn at_the_largest_counts_weights_and_numbers_every_total_stays_in_bounds(
            weights in prop::collection::vec(0u8..=MAX_WEIGHT, MAX_CRITERIA),
            numbers in prop::collection::vec(-MAX_NUMBER..=MAX_NUMBER, 4),
            ends in prop::collection::vec((-MAX_NUMBER..=MAX_NUMBER, -MAX_NUMBER..=MAX_NUMBER), MAX_CRITERIA),
        ) {
            let mut weights = weights;
            if weights.iter().all(|w| *w == 0) { weights[0] = 1; }
            let criteria: Vec<Value> = (0..MAX_CRITERIA).map(|i| {
                let (z, f) = ends[i];
                let f = if z == f { if f < MAX_NUMBER { f + 1 } else { f - 1 } } else { f };
                json!({"kind": "numeric", "id": format!("c{i}"), "label": "L", "weight": weights[i],
                       "number": format!("n{}", i % 4), "zero_at": z, "five_at": f})
            }).collect();
            let r = rubric(&json!({"criteria": criteria, "must_haves": []}));
            let mut nums = serde_json::Map::new();
            for (i, n) in numbers.iter().enumerate() { nums.insert(format!("n{i}"), json!(n)); }
            let o = options(&r, &json!([{"id": "a", "label": "A", "numbers": nums, "scores": []}]));
            let ranking = rank(&r, &o);
            let t = ranking.entries[0].total;
            prop_assert!(t.numerator() <= 100 * t.denominator());
            prop_assert!(t.denominator() >= 1);
            prop_assert!(t.numerator() <= MAX_SAFE_INTEGER && t.denominator() <= MAX_SAFE_INTEGER);
            let e = explain(&r, &o, &OptionId::try_from("a").unwrap()).unwrap();
            for l in e.criteria {
                prop_assert!(l.points.value() <= MAX_POINTS);
            }
        }

        #[test]
        fn may_see_never_returns_a_private_board_to_anyone_but_its_owner_with_read_private_nor_notes_in_a_public_view(
            visibility in prop::sample::select(vec!["public", "private"]),
            board_owner in 0usize..3,
            // 3 is the chat Subject (D-198).
            caller in 0usize..4,
            configured in 0usize..3,
            granted in prop::collection::vec(prop::sample::select(vec!["arpeggio:read", "arpeggio:read_private", "arpeggio:write", "tonic:read_private"]), 0..4),
        ) {
            let ids = [owner_id(), other_id(), format!("{}g", "z".repeat(42))];
            let mut bj = laptop_board(visibility);
            bj["owner"] = json!(ids[board_owner]);
            let b = board(&bj);
            let set = scopes(&granted);
            let chat = caller == 3;
            let who = if chat { Subject::chat() } else { who(&ids[caller]) };
            let seen = may_see(&b, &who, &set, &OwnerSubject::from(subject(&ids[configured])));
            let has = |s: &str| granted.contains(&s);
            // Of the four, only arpeggio:read is in the Public scope set.
            let beyond_public = granted.iter().any(|s| *s != "arpeggio:read");
            let seen = match seen {
                Err(InvalidScopes) => {
                    prop_assert!(chat && beyond_public);
                    return Ok(());
                }
                Ok(seen) => seen,
            };
            prop_assert!(!(chat && beyond_public));
            match &seen {
                Some(BoardView::Owner(_)) => {
                    prop_assert!(!chat && caller == board_owner && board_owner == configured && has("arpeggio:read_private"));
                }
                Some(BoardView::Public(_)) => {
                    prop_assert!(visibility == "public" && board_owner == configured && has("arpeggio:read"));
                    let text = serde_json::to_string(&seen).unwrap();
                    prop_assert!(!text.contains("notes") && !text.contains("matte screen option"));
                }
                None => {
                    let owner_view = !chat && caller == board_owner && board_owner == configured && has("arpeggio:read_private");
                    let public = visibility == "public" && board_owner == configured && has("arpeggio:read");
                    prop_assert!(!owner_view && !public);
                }
            }
        }

        #[test]
        fn the_public_view_never_holds_notes_owner_or_an_overridden_proposal_and_ranks_like_the_board(spec in spec(), notes in "[a-z ]{1,20}") {
            let rj = rubric_json(&spec);
            let mut oj = options_json(&spec);
            for o in oj.as_array_mut().unwrap() {
                o["notes"] = json!(format!("secret {notes}"));
            }
            let bj = json!({"id": "a".repeat(32), "owner": owner_id(), "title": "Road trip songs",
                            "summary": "For the drive", "visibility": "public", "revision": 0,
                            "rubric": rj, "options": oj});
            let b = board(&bj);
            let view = public_view(&b);
            let text = serde_json::to_string(&view).unwrap();
            prop_assert!(!text.contains("secret"));
            prop_assert!(!text.contains(&owner_id()));
            prop_assert!(!text.contains("\"notes\"") && !text.contains("\"revision\"") && !text.contains("\"owner\""));
            for o in view.options().as_slice() {
                let mut seen = std::collections::BTreeSet::new();
                for s in o.scores() {
                    prop_assert!(seen.insert(s.criterion().clone()));
                }
            }
            prop_assert_eq!(rank(view.rubric(), view.options()), rank(b.rubric(), &b.options()));
        }

        #[test]
        fn no_parser_panics_on_any_string(text in ".{0,200}") {
            let r = rubric(&laptops());
            let _ = check_rubric(&text);
            let _ = check_options(&r, &text);
            let _ = check_board(&text);
        }

        #[test]
        fn no_parser_panics_on_mutated_valid_json(cut in 0usize..400, byte in any::<u8>()) {
            let r = rubric(&laptops());
            let mut bytes = laptop_board("public").to_string().into_bytes();
            let at = cut % bytes.len();
            bytes[at] = byte;
            if let Ok(text) = String::from_utf8(bytes) {
                let _ = check_rubric(&text);
                let _ = check_options(&r, &text);
                let _ = check_board(&text);
            }
        }

        #[test]
        fn every_error_echoes_at_most_64_characters_escaped_to_printable_ascii(label in "\\PC{0,200}") {
            let mut rj = laptops();
            rj["criteria"][0]["label"] = json!(label);
            if let Err(errors) = check_rubric(&rj.to_string()) {
                for e in errors {
                    prop_assert!(e.path.bytes().all(|b| (0x20..0x7f).contains(&b)));
                    if let Some(s) = e.sample {
                        prop_assert!(s.bytes().all(|b| (0x20..0x7f).contains(&b)));
                        let back: String = serde_json::from_str(&format!("\"{s}\"")).unwrap();
                        prop_assert!(back.chars().count() <= MAX_SAMPLE_CHARS);
                    }
                }
            }
        }
    }
}
