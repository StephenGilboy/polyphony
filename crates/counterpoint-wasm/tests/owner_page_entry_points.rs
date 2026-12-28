//! The Owner page calls' entry points (CAD-0014, D-429): any input gives an
//! envelope, the shell can name a call and never a Tool, a Scope or a Grant,
//! and only Fermata's answer carries out a Confirmation.

#[cfg(test)]
mod owner_page_entry_points {
    use counterpoint::CONTRACT_VERSION;
    use counterpoint_wasm::{Bound, carry_out_call, confirmation_wanted, owner_page_call};
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const NOW: f64 = 1_765_000_000.0;
    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";
    const DIGEST: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const KIND: &str = "lessons_review";

    fn value(envelope: &str) -> Value {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert_eq!(v["ok"], json!(true), "{envelope}");
        v["value"].clone()
    }

    fn error(envelope: &str) -> Value {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert_eq!(v["ok"], json!(false), "{envelope}");
        v["error"].clone()
    }

    fn ctx() -> Value {
        json!({"issuer": "https://example.test/mcp", "subject": OWNER, "owner": OWNER,
            "request": "req-1"})
    }

    fn policy() -> String {
        json!({"open_after_failures": 3, "close_after_successes": 2, "probe_timeout_ms": 5000,
            "slow_probe_ms": 2000, "isolate_open_after": 3, "isolate_cool_down_secs": 30,
            "snapshot_fresh_secs": 10, "snapshot_max_age_secs": 60})
        .to_string()
    }

    /// Lockdown off and no snapshot: the call check's first two steps.
    fn gate() -> String {
        json!({"locked_down": false, "snapshot": null, "breakers": {}}).to_string()
    }

    fn used() -> Value {
        json!({"ok": true, "kind": KIND, "digest": DIGEST})
    }

    fn asked(ctx: &Value, name: &str) -> String {
        Bound::new().owner_page_check_call(&ctx.to_string(), name, NOW, &gate(), &policy())
    }

    fn carried(ctx: &Value, used: &Value) -> String {
        let (ctx, used) = (ctx.to_string(), used.to_string());
        Bound::new().carry_out_check_call(&ctx, &used, NOW, &gate(), &policy())
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>(), n in any::<f64>()) {
            let bound = Bound::new();
            for answer in [
                owner_page_call(&s),
                carry_out_call(&s),
                confirmation_wanted(&s, &s),
                confirmation_wanted(KIND, &s),
                bound.could_call(&s, n, &s, &s),
                bound.could_call("lessons_pile", n, &gate(), &policy()),
                bound.owner_page_check_call(&s, &s, n, &s, &s),
                bound.owner_page_check_call(&ctx().to_string(), "lessons_pile", n, &s, &s),
                bound.carry_out_check_call(&s, &s, n, &s, &s),
                bound.carry_out_check_call(&ctx().to_string(), &s, n, &gate(), &policy()),
            ] {
                let v: Value = serde_json::from_str(&answer).unwrap();
                prop_assert!(v["ok"].is_boolean(), "{}", answer);
            }
        }
    }

    #[test]
    fn given_the_list_then_its_facts_cross_as_counterpoint_has_them() {
        let facts = |tool: &str, call: &str, opens: Value, carries: Value| {
            json!({"call": call, "motif": "repertoire", "tool": tool, "writes": true,
                "opens": opens, "carries_out": carries})
        };
        assert_eq!(
            value(&owner_page_call("lessons_fix")),
            facts(
                "repertoire.review_fix",
                "lessons_fix",
                json!(KIND),
                Value::Null
            )
        );
        assert_eq!(
            value(&carry_out_call(KIND)),
            facts(
                "repertoire.review_carry_out",
                "lessons_carry_out",
                Value::Null,
                json!(KIND)
            )
        );
        assert_eq!(
            value(&owner_page_call("lessons_pile"))["writes"],
            json!(false)
        );
    }

    // The Owner gets as far as the missing snapshot; everyone else is refused
    // before it.
    #[test]
    fn given_anyone_but_the_owner_then_both_doors_refuse_before_the_gate() {
        let unavailable = json!({"type": "RegistryUnavailable"});
        assert_eq!(error(&asked(&ctx(), "lessons_pile")), unavailable);
        assert_eq!(error(&carried(&ctx(), &used())), unavailable);
        for (field, other) in [
            ("subject", json!(VISITOR)),
            ("subject", json!("chat")),
            ("owner", json!(VISITOR)),
            ("owner", Value::Null),
        ] {
            let mut ctx = ctx();
            ctx[field] = other;
            let refused = |scope: &str| json!({"type": "ScopesNotGrantable", "detail": scope});
            assert_eq!(
                error(&asked(&ctx, "lessons_pile")),
                refused("repertoire:review")
            );
            assert_eq!(
                error(&carried(&ctx, &used())),
                refused("repertoire:confirmed")
            );
        }
        // A broken setting is never read as another Owner, or as none.
        let mut broken = ctx();
        broken["owner"] = json!("");
        assert_eq!(
            error(&asked(&broken, "lessons_pile"))["type"],
            "InvalidOpaqueId"
        );
    }

    #[test]
    fn given_a_context_that_names_a_scope_a_grant_or_a_tool_then_refused() {
        for field in ["scope", "grant", "token_scopes", "tool", "call"] {
            let mut more = ctx();
            more[field] = json!("repertoire:confirmed");
            for answer in [asked(&more, "lessons_pile"), carried(&more, &used())] {
                assert_eq!(error(&answer)["type"], "MalformedClaims", "{field}");
            }
        }
    }

    #[test]
    fn given_no_used_confirmation_then_carrying_out_is_refused_at_both_doors() {
        assert_eq!(
            error(&asked(&ctx(), "lessons_carry_out")),
            json!({"type": "ScopesNotGrantable", "detail": "repertoire:confirmed"})
        );
        let mut more = used();
        more["counts"] = json!({});
        for answer in [json!({"ok": false}), more, json!([true, KIND, DIGEST])] {
            assert_eq!(
                error(&carried(&ctx(), &answer))["type"],
                "InvalidConfirmation"
            );
        }
        let mut other = used();
        other["kind"] = json!("another_kind");
        assert_eq!(error(&carried(&ctx(), &other))["type"], "InvalidName");
    }

    // A Tool's name is no call, also when a manifest lists it.
    #[test]
    fn given_a_tools_own_name_then_no_door_takes_it() {
        let manifest = json!({"motif": "repertoire", "contract": CONTRACT_VERSION.to_string(),
            "tools": [{"name": "repertoire.review_pile", "description": "A tool.",
                "input_schema": {"type": "object"}, "required_scope": "repertoire:review"}]});
        let mut bound = Bound::new();
        value(&bound.accept_manifest("MOTIF_REPERTOIRE", &manifest.to_string()));
        let name = "repertoire.review_pile";
        for answer in [
            owner_page_call(name),
            bound.could_call(name, NOW, &gate(), &policy()),
            bound.owner_page_check_call(&ctx().to_string(), name, NOW, &gate(), &policy()),
        ] {
            assert_eq!(error(&answer)["type"], "InvalidName");
        }
    }
}
