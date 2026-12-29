//! CTR-0007 parity fixtures: every health export's cases, each with the
//! answer native Counterpoint gives, as the JSON envelope the WASM wrapper
//! answers with (`{"ok": true, "value": ...}` or `{"ok": false, "error":
//! ...}`). Committed under
//! `edge/packages/counterpoint/test/fixtures/health_parity.json`; the TS
//! suite runs each case through its export and requires the same JSON.
//!
//! By default the test compares the built fixtures with the committed file
//! byte for byte. To refresh it, run
//!
//! ```text
//! COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test health_parity
//! ```
//!
//! which writes it and still fails if it changed anything; it is refused when
//! `CI` is set.

#[cfg(test)]
mod health_parity {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::{
        BoundMotifs, CONTRACT_VERSION, CallContext, CallFailure, CallGate, CallTexts,
        CounterpointError, GrantId, HealthEvent, HealthPolicy, HealthPolicyFields, IsolateBreakers,
        Issuer, LockdownGate, ManifestDigest, MotifHealth, MotifId, OwnTools, OwnerAction,
        OwnerPageCall, OwnerSubject, OwnerVia, ProbeAnswer, ProbeOutcome, Reason, Registry,
        RequestId, Scope, ScopeSet, Subject, SubjectId, ToolManifest, ToolName, UnixSeconds, fold,
        judge_probe, motif_status_for, snapshot_use, visible_tools_available,
    };
    use serde::Serialize;
    use serde_json::{Value, json};
    use std::collections::BTreeMap;

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test health_parity";
    const ISSUER: &str = "https://cadence.example.test/mcp";
    const SUBJECT: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const NOW: u64 = 1_765_000_000;

    fn envelope<T: Serialize>(r: Result<T, CounterpointError>) -> Value {
        match r {
            Ok(v) => json!({"ok": true, "value": v}),
            Err(e) => json!({"ok": false, "error": e}),
        }
    }

    fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    fn fields() -> HealthPolicyFields {
        HealthPolicyFields {
            open_after_failures: 3,
            close_after_successes: 2,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 2,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: 60,
        }
    }

    fn policy() -> HealthPolicy {
        HealthPolicy::new(fields()).unwrap()
    }

    /// A policy that is refused, as JSON, and its refusal.
    fn bad_policy() -> (Value, CounterpointError) {
        let f = HealthPolicyFields {
            slow_probe_ms: 5_000,
            ..fields()
        };
        let error = HealthPolicy::new(f).unwrap_err();
        (serde_json::to_value(f).unwrap(), error)
    }

    fn manifest_json(motif_id: &str, tools: &[(&str, &str)]) -> String {
        let tools: Vec<Value> = tools
            .iter()
            .map(|(name, scope)| {
                json!({"name": name, "description": "A tool.",
                    "input_schema": {"type": "object"}, "required_scope": scope})
            })
            .collect();
        json!({"motif": motif_id, "contract": CONTRACT_VERSION.to_string(), "tools": tools})
            .to_string()
    }

    fn echo() -> String {
        manifest_json(
            "echo",
            &[("echo.say", "echo:read"), ("echo.shout", "echo:write")],
        )
    }

    fn fugue() -> String {
        manifest_json("fugue", &[("fugue.read", "fugue:read")])
    }

    fn parsed(json: &str) -> ToolManifest {
        ToolManifest::from_json(json).unwrap()
    }

    fn accepted(latency_ms: u32) -> HealthEvent {
        HealthEvent::Probe(ProbeOutcome::Accepted {
            digest: ManifestDigest::of(&parsed(&echo())),
            latency_ms,
        })
    }

    fn events() -> Vec<HealthEvent> {
        vec![
            accepted(10),
            accepted(2_500),
            HealthEvent::Probe(ProbeOutcome::Failed(Reason::ProbeTimeout)),
            HealthEvent::Probe(ProbeOutcome::Refused(Reason::ManifestWrongMotif)),
            HealthEvent::Owner {
                action: OwnerAction::Disable,
                via: OwnerVia::Tool,
            },
            HealthEvent::Owner {
                action: OwnerAction::Enable,
                via: OwnerVia::CommandLine,
            },
        ]
    }

    /// A registry with echo Online, fugue Offline and arpeggio Disabled.
    fn registry() -> Registry {
        let p = policy();
        let mut r = Registry::new();
        for e in [accepted(10), accepted(10), accepted(10)] {
            r = r.apply(&motif("echo"), &e, secs(NOW), &p).unwrap().0;
        }
        let fail = HealthEvent::Probe(ProbeOutcome::Failed(Reason::ProbeTransport));
        r = r.apply(&motif("fugue"), &fail, secs(NOW), &p).unwrap().0;
        let off = HealthEvent::Owner {
            action: OwnerAction::Disable,
            via: OwnerVia::Tool,
        };
        r.apply(&motif("arpeggio"), &off, secs(NOW), &p).unwrap().0
    }

    fn fold_cases() -> Vec<Value> {
        let p = policy();
        let mut cases = Vec::new();
        let mut h = MotifHealth::first_seen(secs(NOW));
        for (i, e) in events().iter().enumerate() {
            let now = NOW + i as u64;
            let out = fold(&h, e, secs(now), &p);
            cases.push(json!({
                "health": h, "event": e, "now": now, "policy": fields(),
                "out": envelope(Ok::<_, CounterpointError>(json!({"health": out.0, "transition": out.1}))),
            }));
            h = out.0;
        }
        let (bad, error) = bad_policy();
        cases.push(
            json!({"health": h, "event": accepted(1), "now": NOW, "policy": bad,
            "out": envelope::<()>(Err(error))}),
        );
        cases
    }

    fn judge_cases() -> Vec<Value> {
        let p = policy();
        let answers = [
            ("echo", ProbeAnswer::TimedOut),
            ("echo", ProbeAnswer::TransportFailed),
            (
                "echo",
                ProbeAnswer::Answered {
                    text: echo(),
                    latency_ms: 12,
                },
            ),
            (
                "echo",
                ProbeAnswer::Answered {
                    text: echo(),
                    latency_ms: 5_000,
                },
            ),
            (
                "echo",
                ProbeAnswer::Answered {
                    text: fugue(),
                    latency_ms: 12,
                },
            ),
            (
                "echo",
                ProbeAnswer::Answered {
                    text: "{\u{1b}[31m hostile".to_owned(),
                    latency_ms: 12,
                },
            ),
            (
                "cadence",
                ProbeAnswer::Answered {
                    text: manifest_json("cadence", &[]),
                    latency_ms: 12,
                },
            ),
        ];
        let mut cases: Vec<Value> = answers
            .into_iter()
            .map(|(b, a)| {
                let out = envelope(Ok::<_, CounterpointError>(judge_probe(&motif(b), &a, &p)));
                json!({"binding": b, "answer": a, "policy": fields(), "out": out})
            })
            .collect();
        cases.push(
            json!({"binding": "Echo", "answer": ProbeAnswer::TimedOut, "policy": fields(),
            "out": envelope::<()>(Err(MotifId::try_from("Echo").unwrap_err()))}),
        );
        cases
    }

    fn apply_cases() -> Vec<Value> {
        let p = policy();
        let mut cases = Vec::new();
        let mut r = Registry::new();
        for (i, e) in events().iter().enumerate() {
            let now = NOW + i as u64;
            let out = r.apply(&motif("echo"), e, secs(now), &p).unwrap();
            cases.push(json!({"registry": r, "motif": "echo", "event": e, "now": now,
                "policy": fields(),
                "out": envelope(Ok::<_, CounterpointError>(json!({"registry": out.0, "transition": out.1})))}));
            r = out.0;
        }
        let refused = r
            .apply(&motif("cadence"), &accepted(1), secs(NOW), &p)
            .map(|_| ());
        cases.push(
            json!({"registry": r, "motif": "cadence", "event": accepted(1), "now": NOW,
            "policy": fields(), "out": envelope(refused)}),
        );
        cases
    }

    fn breaker_cases() -> (Vec<Value>, Vec<Value>) {
        let p = policy();
        let failures = [
            Some(CallFailure::Transport),
            Some(CallFailure::Timeout),
            Some(CallFailure::Timeout),
            None,
        ];
        let mut steps = Vec::new();
        let mut allows = Vec::new();
        let mut b = IsolateBreakers::default();
        for (i, f) in failures.iter().enumerate() {
            let now = NOW + i as u64;
            let next = b.step(&motif("echo"), *f, secs(now), 4, &p);
            steps.push(json!({"breakers": b, "motif": "echo", "failure": f, "now": now,
                "version": 4, "policy": fields(), "out": envelope(Ok::<_, CounterpointError>(&next))}));
            for (at, version) in [(now, 4u64), (now + 30, 4), (now, 5)] {
                allows.push(json!({"breakers": next, "motif": "echo", "now": at, "version": version,
                    "policy": fields(),
                    "out": envelope(Ok::<_, CounterpointError>(next.allows(&motif("echo"), secs(at), version, &p)))}));
            }
            b = next;
        }
        steps.push(
            json!({"breakers": b, "motif": "ECHO", "failure": null, "now": NOW,
            "version": 4, "policy": fields(),
            "out": envelope::<()>(Err(MotifId::try_from("ECHO").unwrap_err()))}),
        );
        allows.push(
            json!({"breakers": b, "motif": "echo", "now": NOW, "version": 4,
            "policy": bad_policy().0, "out": envelope::<()>(Err(bad_policy().1))}),
        );
        (steps, allows)
    }

    fn ctx(scopes: &str) -> Value {
        json!({"issuer": ISSUER, "subject": SUBJECT, "grant": "grant-1",
            "token_scopes": scopes, "request": "req-1"})
    }

    fn check_cases() -> Vec<Value> {
        let p = policy();
        let manifests = [echo(), fugue()];
        let mut motifs = BoundMotifs::new();
        for m in &manifests {
            let m = parsed(m);
            motifs.accept_manifest(m.motif().clone(), m).unwrap();
        }
        let r = registry();
        let mut open = IsolateBreakers::default();
        for _ in 0..2 {
            open = open.step(
                &motif("echo"),
                Some(CallFailure::Transport),
                secs(NOW),
                r.version(),
                &p,
            );
        }
        let none = IsolateBreakers::default();
        // (scopes, chat, tool, now, locked down, snapshot?, breakers)
        let cases: Vec<(&str, bool, &str, u64, bool, bool, &IsolateBreakers)> = vec![
            ("echo:read", false, "echo.say", NOW + 1, false, true, &none),
            ("echo:read", true, "echo.say", NOW + 1, false, true, &none),
            ("echo:read", false, "echo.say", NOW + 1, true, true, &none),
            ("echo:read", false, "tonic.ask", NOW + 1, false, true, &none),
            ("fugue:read", false, "echo.say", NOW + 1, false, true, &none),
            (
                "fugue:read",
                false,
                "echo.shout",
                NOW + 1,
                false,
                true,
                &none,
            ),
            ("echo:read", false, "echo.say", NOW + 1, false, false, &none),
            ("echo:read", false, "echo.say", NOW + 61, false, true, &none),
            (
                "fugue:read",
                false,
                "fugue.read",
                NOW + 1,
                false,
                true,
                &none,
            ),
            ("echo:read", false, "echo.say", NOW + 1, false, true, &open),
        ];
        cases
            .into_iter()
            .map(|(scopes, chat, tool, now, locked, snapshot, breakers)| {
                let context = if chat {
                    CallContext::chat(
                        Issuer::try_from(ISSUER).unwrap(),
                        GrantId::try_from("grant-1").unwrap(),
                        ScopeSet::parse_oauth_string(scopes).unwrap(),
                        RequestId::try_from("req-1").unwrap(),
                    )
                    .unwrap()
                } else {
                    CallContext::verified(
                        Issuer::try_from(ISSUER).unwrap(),
                        SubjectId::try_from(SUBJECT).unwrap(),
                        GrantId::try_from("grant-1").unwrap(),
                        ScopeSet::parse_oauth_string(scopes).unwrap(),
                        RequestId::try_from("req-1").unwrap(),
                    ).unwrap()
                };
                let gate = CallGate {
                    lockdown: if locked { LockdownGate::LockedDown } else { LockdownGate::Open },
                    snapshot: snapshot.then_some((&r, secs(NOW))),
                    breakers,
                };
                let out = motifs.check_call(
                    &gate,
                    &context,
                    &ToolName::try_from(tool).unwrap(),
                    secs(now),
                    &p,
                );
                // The claims a call with these texts is signed with (D-409).
                let texts = CallTexts {
                    arguments: r#"{"text":"hé"}"#,
                    capabilities: Some(r#"{"a":1}"#),
                    request_state: Some(""),
                    input_responses: None,
                };
                let out = out.and_then(|allowed| allowed.claims_for(&texts));
                let mut ctx = ctx(scopes);
                if chat {
                    ctx.as_object_mut().unwrap().remove("subject");
                }
                json!({"manifests": manifests, "ctx": ctx, "chat": chat, "tool": tool, "now": now,
                    "gate": {"locked_down": locked,
                        "snapshot": if snapshot { json!({"registry": r, "read_at": NOW}) } else { Value::Null },
                        "breakers": breakers},
                    "policy": fields(),
                    "texts": {"argsJson": texts.arguments, "metaJson": texts.capabilities,
                        "requestState": texts.request_state, "inputResponsesJson": texts.input_responses},
                    "out": envelope(out)})
            })
            .collect()
    }

    /// `check_call` for a page call (FUG-0019, D-463), whose context names one
    /// Scope and no Subject or Grant: the page's Tool, another Tool, Scopes
    /// that aren't a page's, Lockdown and no snapshot.
    fn page_check_cases() -> Vec<Value> {
        let text = manifest_json(
            "fugue",
            &[
                ("fugue.read", "fugue:read"),
                ("fugue.shared_draft", "fugue:preview"),
            ],
        );
        let digest = ManifestDigest::of(&parsed(&text));
        let up = HealthEvent::Probe(ProbeOutcome::Accepted {
            digest,
            latency_ms: 10,
        });
        let r = Registry::new()
            .apply(&motif("fugue"), &up, secs(NOW), &policy())
            .unwrap()
            .0;
        let mut motifs = BoundMotifs::new();
        motifs
            .accept_manifest(motif("fugue"), parsed(&text))
            .unwrap();
        let breakers = IsolateBreakers::default();
        [
            ("fugue:preview", "fugue.shared_draft", false, true),
            ("fugue:preview", "fugue.read", false, true),
            ("fugue:read", "fugue.read", false, true),
            ("fugue:write", "fugue.shared_draft", false, true),
            ("repertoire:review", "fugue.shared_draft", false, true),
            ("Fugue:preview", "fugue.shared_draft", false, true),
            ("fugue:preview", "fugue.shared_draft", true, true),
            ("fugue:preview", "fugue.shared_draft", false, false),
        ]
        .into_iter()
        .map(|(scope, tool, locked, snapshot)| {
            let gate = CallGate {
                lockdown: if locked {
                    LockdownGate::LockedDown
                } else {
                    LockdownGate::Open
                },
                snapshot: snapshot.then_some((&r, secs(NOW))),
                breakers: &breakers,
            };
            let texts = CallTexts {
                arguments: "{}",
                capabilities: None,
                request_state: None,
                input_responses: None,
            };
            let name = ToolName::try_from(tool).unwrap();
            let out = Scope::try_from(scope)
                .and_then(|scope| {
                    let request = RequestId::try_from("req-1").unwrap();
                    CallContext::page_scope(Issuer::try_from(ISSUER).unwrap(), scope, request)
                })
                .and_then(|ctx| motifs.check_call(&gate, &ctx, &name, secs(NOW + 1), &policy()))
                .and_then(|allowed| allowed.claims_for(&texts));
            json!({"manifests": [text],
                "ctx": {"issuer": ISSUER, "scope": scope, "request": "req-1"},
                "tool": tool, "now": NOW + 1,
                "gate": {"locked_down": locked,
                    "snapshot": snapshot.then(|| json!({"registry": r, "read_at": NOW})),
                    "breakers": breakers},
                "policy": fields(), "texts": {"argsJson": "{}"}, "out": envelope(out)})
        })
        .collect()
    }

    /// The Owner page calls (CAD-0014, D-429): whether one could be made, and
    /// each way to make one, for the Owner, a Visitor, the chat Subject and no
    /// configured Owner, in each state of the Motif.
    fn owner_page_cases() -> [Vec<Value>; 3] {
        const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";
        let text = manifest_json(
            "repertoire",
            &[
                ("repertoire.review_carry_out", "repertoire:confirmed"),
                ("repertoire.review_continue", "repertoire:review"),
                ("repertoire.review_pile", "repertoire:review"),
            ],
        );
        let id = motif("repertoire");
        let probe = HealthEvent::Probe(ProbeOutcome::Accepted {
            digest: ManifestDigest::of(&parsed(&text)),
            latency_ms: 10,
        });
        let off = HealthEvent::Owner {
            action: OwnerAction::Disable,
            via: OwnerVia::Tool,
        };
        let step = |r: &Registry, e: &HealthEvent| r.apply(&id, e, secs(NOW), &policy()).unwrap().0;
        let up = step(&Registry::new(), &probe);
        let disabled = step(&up, &off);
        let mut motifs = BoundMotifs::new();
        motifs.accept_manifest(id.clone(), parsed(&text)).unwrap();
        let breakers = IsolateBreakers::default();
        let texts = CallTexts {
            arguments: "{}",
            capabilities: None,
            request_state: None,
            input_responses: None,
        };
        let used = json!({"ok": true, "kind": "lessons_review", "digest": "a".repeat(64)});
        let refused = json!({"ok": false});
        let mut out = [Vec::new(), Vec::new(), Vec::new()];
        for (subject, owner, call, used, registry, locked) in [
            (SUBJECT, Some(SUBJECT), "lessons_pile", &used, &up, false),
            (
                SUBJECT,
                Some(SUBJECT),
                "lessons_continue",
                &used,
                &up,
                false,
            ),
            (
                SUBJECT,
                Some(SUBJECT),
                "lessons_carry_out",
                &refused,
                &up,
                false,
            ),
            (SUBJECT, Some(SUBJECT), "lessons_fix", &used, &up, false),
            (SUBJECT, Some(SUBJECT), "lessons", &used, &up, false),
            (
                SUBJECT,
                Some(SUBJECT),
                "lessons_pile",
                &used,
                &disabled,
                false,
            ),
            (SUBJECT, Some(SUBJECT), "lessons_pile", &used, &up, true),
            (VISITOR, Some(SUBJECT), "lessons_pile", &used, &up, false),
            ("chat", Some(SUBJECT), "lessons_pile", &used, &up, false),
            (SUBJECT, None, "lessons_pile", &used, &up, false),
            (SUBJECT, Some("chat"), "lessons_pile", &used, &up, false),
        ] {
            let gate = CallGate {
                lockdown: if locked {
                    LockdownGate::LockedDown
                } else {
                    LockdownGate::Open
                },
                snapshot: Some((registry, secs(NOW))),
                breakers: &breakers,
            };
            let now = secs(NOW + 1);
            let listed = OwnerPageCall::try_from(call);
            let issuer = || Issuer::try_from(ISSUER).unwrap();
            let request = || RequestId::try_from("req-1").unwrap();
            let who = Subject::try_from(subject).unwrap();
            let configured = owner.map(OwnerSubject::try_from).transpose();
            let could = listed
                .clone()
                .map(|call| motifs.could_call(&gate, call, now, &policy()));
            let asked = listed.and_then(|call| {
                let owner = configured.clone()?;
                let ctx = CallContext::owner_page(issuer(), &who, owner.as_ref(), call, request())?;
                let allowed = motifs.check_call(&gate, &ctx, &call.tool()?, now, &policy())?;
                allowed.claims_for(&texts)
            });
            let carried = configured.and_then(|owner| {
                let answer = used.to_string();
                let made =
                    CallContext::carry_out(issuer(), &who, owner.as_ref(), &answer, request())?;
                let tool = made.call.tool()?;
                let allowed = motifs.check_call(&gate, &made.context, &tool, now, &policy())?;
                let texts = CallTexts {
                    arguments: &made.arguments,
                    ..texts
                };
                Ok(json!({"args": made.arguments, "claims": allowed.claims_for(&texts)?}))
            });
            let case = json!({"manifests": [text], "call": call, "used": used, "now": NOW + 1,
                "ctx": {"issuer": ISSUER, "subject": subject, "owner": owner, "request": "req-1"},
                "gate": {"locked_down": locked,
                    "snapshot": {"registry": registry, "read_at": NOW}, "breakers": breakers},
                "policy": fields()});
            let answers = [envelope(could), envelope(asked), envelope(carried)];
            for (list, answer) in out.iter_mut().zip(answers) {
                let mut case = case.clone();
                case["out"] = answer;
                list.push(case);
            }
        }
        out
    }

    fn list_cases() -> (Vec<Value>, Vec<Value>) {
        let r = registry();
        let manifests = [
            echo(),
            fugue(),
            manifest_json("arpeggio", &[("arpeggio.list", "arpeggio:read")]),
        ];
        let parsed_all: Vec<ToolManifest> = manifests.iter().map(|m| parsed(m)).collect();
        let mut visible = Vec::new();
        let mut status = Vec::new();
        for scopes in [
            "arpeggio:read echo:read fugue:read",
            "echo:read",
            "fugue:write",
            "cadence:read_private",
            "",
            "Echo:read",
        ] {
            let set = ScopeSet::parse_oauth_string(scopes);
            let v = set.clone().map(|s| {
                visible_tools_available(&parsed_all, &r, &s)
                    .into_iter()
                    .cloned()
                    .collect::<Vec<_>>()
            });
            let s = set.map(|s| motif_status_for(&r, &parsed_all, &s));
            visible.push(json!({"manifests": manifests, "registry": r, "scopes": scopes, "out": envelope(v)}));
            status.push(json!({"manifests": manifests, "registry": r, "scopes": scopes, "out": envelope(s)}));
        }
        (visible, status)
    }

    /// OwnTools (CAD-0008): what a caller sees, and the call check on it,
    /// with a listed Tool, an unlisted one and a Motif's (`null`: not an own
    /// Tool), in every state of the gate that changes the answer.
    fn own_cases() -> (Vec<Value>, Vec<Value>) {
        let text = manifest_json("cadence", &[("cadence.motifs", "cadence:read")]);
        let own = OwnTools::from_json(&text).unwrap();
        let visible = ["cadence:read echo:read", "echo:read", "", "Cadence:read"]
            .into_iter()
            .map(|scopes| {
                let out = ScopeSet::parse_oauth_string(scopes)
                    .map(|s| own.visible(&s).into_iter().cloned().collect::<Vec<_>>());
                json!({"manifest": text, "scopes": scopes, "out": envelope(out)})
            })
            .collect();
        let r = Registry::new();
        let breakers = IsolateBreakers::default();
        let calls = [
            ("cadence:read", "cadence.motifs", false, Some(NOW)),
            ("cadence:read", "cadence.motifs", false, Some(NOW - 61)),
            ("cadence:read", "cadence.motifs", false, None),
            ("cadence:read", "cadence.motifs", true, Some(NOW)),
            ("echo:read", "cadence.motifs", false, Some(NOW)),
            ("echo:read", "cadence.motifs", false, Some(NOW - 61)),
            ("cadence:read", "cadence.disable_motif", false, Some(NOW)),
            ("echo:read", "echo.say", true, None),
        ]
        .into_iter()
        .map(|(scopes, tool, locked, read_at)| {
            let gate = CallGate {
                lockdown: if locked {
                    LockdownGate::LockedDown
                } else {
                    LockdownGate::Open
                },
                snapshot: read_at.map(|at| (&r, secs(at))),
                breakers: &breakers,
            };
            let parsed_ctx = CallContext::verified(
                Issuer::try_from(ISSUER).unwrap(),
                SubjectId::try_from(SUBJECT).unwrap(),
                GrantId::try_from("grant-1").unwrap(),
                ScopeSet::parse_oauth_string(scopes).unwrap(),
                RequestId::try_from("req-1").unwrap(),
            )
            .unwrap();
            let name = ToolName::try_from(tool).unwrap();
            let out = own.check_call(&gate, &parsed_ctx, &name, secs(NOW), &policy());
            json!({"manifest": text, "ctx": ctx(scopes), "tool": tool, "now": NOW,
                "gate": {"locked_down": locked,
                    "snapshot": read_at.map(|at| json!({"registry": r, "read_at": at})),
                    "breakers": breakers},
                "policy": fields(), "out": envelope(out)})
        })
        .collect();
        (visible, calls)
    }

    /// snapshotUse (CAD-0007): each age band, a recent failed read, a read
    /// after now, and a refused policy.
    fn snapshot_use_cases() -> Vec<Value> {
        let mut cases = Vec::new();
        let p = serde_json::to_value(fields()).unwrap();
        for (read_at, attempt, now) in [
            (Some(NOW), Some(NOW), NOW + 5),
            (Some(NOW), Some(NOW), NOW + 10),
            (Some(NOW), Some(NOW + 30), NOW + 35),
            (Some(NOW), Some(NOW), NOW + 61),
            (None, None, NOW),
            (Some(NOW + 9), None, NOW),
        ] {
            let out = snapshot_use(read_at.map(secs), attempt.map(secs), secs(now), &policy());
            cases.push(
                json!({"read_at": read_at, "last_attempt_at": attempt, "now": now,
                "policy": p, "out": envelope(Ok::<_, CounterpointError>(out))}),
            );
        }
        let (bad, error) = bad_policy();
        cases.push(
            json!({"read_at": NOW, "last_attempt_at": NOW, "now": NOW, "policy": bad,
            "out": envelope::<()>(Err(error))}),
        );
        cases
    }

    /// BoundMotifs.fromSnapshot (CAD-0007, D-392): what routes and what is
    /// left out, as the Motifs left out and the Tools every Scope sees.
    fn from_snapshot_cases() -> Vec<Value> {
        let p = policy();
        let mut r = Registry::new();
        for (m, text) in [("echo", echo()), ("fugue", fugue())] {
            let e = HealthEvent::Probe(ProbeOutcome::Accepted {
                digest: ManifestDigest::of(&parsed(&text)),
                latency_ms: 10,
            });
            r = r.apply(&motif(m), &e, secs(NOW), &p).unwrap().0;
        }
        let all = ScopeSet::parse_oauth_string("echo:read echo:write fugue:read").unwrap();
        let mut cases = Vec::new();
        for (stored, bound) in [
            (
                vec![("echo", echo()), ("fugue", fugue())],
                vec!["echo", "fugue"],
            ),
            (
                vec![("echo", echo()), ("fugue", echo())],
                vec!["echo", "fugue"],
            ),
            (vec![("echo", echo())], vec!["echo", "fugue", "tonic"]),
            (vec![("echo", echo())], vec!["fugue"]),
        ] {
            let manifests: BTreeMap<String, String> = stored
                .iter()
                .map(|(m, t)| ((*m).to_string(), t.clone()))
                .collect();
            let ids: Vec<MotifId> = bound.iter().map(|m| motif(m)).collect();
            let typed: BTreeMap<MotifId, String> = manifests
                .iter()
                .map(|(m, t)| (motif(m), t.clone()))
                .collect();
            let (motifs, left_out) = BoundMotifs::from_snapshot(&r, &typed, &ids);
            let tools: Vec<String> = motifs
                .visible_tools(&all)
                .iter()
                .map(|t| t.name().to_string())
                .collect();
            cases.push(json!({"registry": r, "manifests": manifests, "bound": bound,
                "out": envelope(Ok::<_, CounterpointError>(json!({"left_out": left_out, "tools": tools})))}));
        }
        let error = MotifId::try_from("Not A Motif").unwrap_err();
        cases.push(
            json!({"registry": r, "manifests": {}, "bound": ["Not A Motif"],
            "out": envelope::<()>(Err(error))}),
        );
        cases
    }

    fn fixtures() -> String {
        let [could_call, owner_page_check_call, carry_out_check_call] = owner_page_cases();
        let (steps, allows) = breaker_cases();
        let (visible, status) = list_cases();
        let (own_visible, own_calls) = own_cases();
        let v = json!({
            "fold": fold_cases(),
            "judge_probe": judge_cases(),
            "registry_apply": apply_cases(),
            "breaker_step": steps,
            "breaker_allows": allows,
            "check_call": check_cases(),
            "page_check_call": page_check_cases(),
            "could_call": could_call,
            "owner_page_check_call": owner_page_check_call,
            "carry_out_check_call": carry_out_check_call,
            "visible_tools_available": visible,
            "motif_status_for": status,
            "snapshot_use": snapshot_use_cases(),
            "from_snapshot": from_snapshot_cases(),
            "own_visible": own_visible,
            "own_check_call": own_calls,
        });
        let mut text = serde_json::to_string_pretty(&v).unwrap();
        text.push('\n');
        text
    }

    fn path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../edge/packages/counterpoint/test/fixtures/health_parity.json")
    }

    #[test]
    fn the_committed_health_parity_fixtures_match_what_counterpoint_answers() {
        let built = fixtures();
        let write = std::env::var("COUNTERPOINT_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let committed = fs::read_to_string(path()).ok();
        if committed.as_deref() == Some(built.as_str()) {
            return;
        }
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            fs::create_dir_all(path().parent().unwrap()).unwrap();
            fs::write(path(), &built).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!(
            "{} differs from what Counterpoint answers; to refresh: {REFRESH}",
            path().display()
        );
    }

    #[test]
    fn every_export_has_an_accepted_case_and_a_refusal() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        for (name, cases) in v.as_object().unwrap() {
            let cases = cases.as_array().unwrap();
            assert!(
                cases.iter().any(|c| c["out"]["ok"] == json!(true)),
                "{name}"
            );
            assert!(
                cases.iter().any(|c| c["out"]["ok"] == json!(false)),
                "{name}"
            );
        }
    }
}
