//! Motif health (CTR-0007): the fold, probe judging, the registry, the
//! isolate breakers, the ordered call check and the status answer. Every
//! health value travels as JSON and is parsed here by Counterpoint's own
//! types (the policy through `HealthPolicy::new`, the registry with its
//! history and version bounds); a value of the wrong shape is
//! `MalformedHealthValue` naming which. TypeScript decides nothing.

use std::collections::BTreeMap;

use counterpoint::{
    AllowedCall, BoundMotifs, CallFailure, CallGate, CounterpointError, HealthEvent, HealthPolicy,
    HealthPolicyFields, IsolateBreakers, LockdownGate, MotifHealth, MotifId, MotifStatus,
    ProbeAnswer, ProbeOutcome, Registry, ScopeSet, SnapshotUse, ToolManifest, ToolName, ToolSpec,
    Transition, UnixSeconds,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::calls::{Bound, CallContextWire, ChatCallContextWire, PageCallContextWire};
use crate::envelope::{answer, unix_seconds};

/// `json` as a `T`, or `MalformedHealthValue(what)`, never echoing input.
fn parse<T: DeserializeOwned>(json: &str, what: &'static str) -> Result<T, CounterpointError> {
    serde_json::from_str(json).map_err(|_| CounterpointError::MalformedHealthValue(what))
}

/// A Health policy: its fields' shape, then `HealthPolicy::new`'s checks
/// (`InvalidHealthPolicy`).
pub(crate) fn policy(json: &str) -> Result<HealthPolicy, CounterpointError> {
    HealthPolicy::new(parse::<HealthPolicyFields>(json, "health policy")?)
}

/// A registry version from JavaScript: whole, from 0 to
/// `MAX_REGISTRY_VERSION`, or `MalformedHealthValue`.
fn version(n: f64) -> Result<u64, CounterpointError> {
    // Exactly representable bound: 2^53 - 1, MAX_REGISTRY_VERSION.
    const MAX: f64 = 9_007_199_254_740_991.0;
    if (0.0..=MAX).contains(&n) && n.fract() == 0.0 {
        // In range and whole, so the cast is exact.
        Ok(n as u64)
    } else {
        Err(CounterpointError::MalformedHealthValue("registry version"))
    }
}

fn manifests(list: &[String]) -> Result<Vec<ToolManifest>, CounterpointError> {
    list.iter().map(|m| ToolManifest::from_json(m)).collect()
}

/// A Motif's health and the Transition the event made, if any.
#[derive(Serialize)]
struct Folded {
    health: MotifHealth,
    transition: Option<Transition>,
}

/// The registry after an event and the Transition it made, if any.
#[derive(Serialize)]
struct Applied {
    registry: Registry,
    transition: Option<Transition>,
}

/// Folds the event `event_json` into the Motif health `health_json` at
/// `now` under the policy `policy_json`.
#[wasm_bindgen]
pub fn fold(health_json: &str, event_json: &str, now: f64, policy_json: &str) -> String {
    answer((|| {
        let h: MotifHealth = parse(health_json, "motif health")?;
        let e: HealthEvent = parse(event_json, "health event")?;
        let now = unix_seconds(now)?;
        let p = policy(policy_json)?;
        let (health, transition) = counterpoint::fold(&h, &e, now, &p);
        Ok(Folded { health, transition })
    })())
}

/// Judges the probe answer `answer_json` of the Motif `binding` (a Motif
/// id) under the policy `policy_json`.
#[wasm_bindgen]
pub fn judge_probe(binding: &str, answer_json: &str, policy_json: &str) -> String {
    answer((|| -> Result<ProbeOutcome, CounterpointError> {
        let binding = MotifId::try_from(binding)?;
        let a: ProbeAnswer = parse(answer_json, "probe answer")?;
        let p = policy(policy_json)?;
        Ok(counterpoint::judge_probe(&binding, &a, &p))
    })())
}

/// Applies the event `event_json` to `motif` in the registry
/// `registry_json` at `now` under the policy `policy_json`.
#[wasm_bindgen]
pub fn registry_apply(
    registry_json: &str,
    motif: &str,
    event_json: &str,
    now: f64,
    policy_json: &str,
) -> String {
    answer((|| {
        let r: Registry = parse(registry_json, "registry")?;
        let motif = MotifId::try_from(motif)?;
        let e: HealthEvent = parse(event_json, "health event")?;
        let now = unix_seconds(now)?;
        let p = policy(policy_json)?;
        let (registry, transition) = r.apply(&motif, &e, now, &p)?;
        Ok(Applied {
            registry,
            transition,
        })
    })())
}

/// The isolate's breakers `breakers_json` after a call to `motif` at `now`:
/// `failure_json` is `null` for an answered call, or a call failure.
#[wasm_bindgen]
pub fn breaker_step(
    breakers_json: &str,
    motif: &str,
    failure_json: &str,
    now: f64,
    snapshot_version: f64,
    policy_json: &str,
) -> String {
    answer((|| -> Result<IsolateBreakers, CounterpointError> {
        let b: IsolateBreakers = parse(breakers_json, "isolate breakers")?;
        let motif = MotifId::try_from(motif)?;
        let f: Option<CallFailure> = parse(failure_json, "call failure")?;
        let now = unix_seconds(now)?;
        let v = version(snapshot_version)?;
        let p = policy(policy_json)?;
        Ok(b.step(&motif, f, now, v, &p))
    })())
}

/// Whether the isolate's breakers let a call to `motif` through at `now`.
#[wasm_bindgen]
pub fn breaker_allows(
    breakers_json: &str,
    motif: &str,
    now: f64,
    snapshot_version: f64,
    policy_json: &str,
) -> String {
    answer((|| -> Result<bool, CounterpointError> {
        let b: IsolateBreakers = parse(breakers_json, "isolate breakers")?;
        let motif = MotifId::try_from(motif)?;
        let now = unix_seconds(now)?;
        let v = version(snapshot_version)?;
        let p = policy(policy_json)?;
        Ok(b.allows(&motif, now, v, &p))
    })())
}

/// The Tools of `manifest_list` (JSON text each) that the OAuth scope
/// string `scopes` allows and whose Motif is routable in `registry_json`.
#[wasm_bindgen]
pub fn visible_tools_available(
    manifest_list: Vec<String>,
    registry_json: &str,
    scopes: &str,
) -> String {
    answer((|| -> Result<Vec<ToolSpec>, CounterpointError> {
        let parsed = manifests(&manifest_list)?;
        let r: Registry = parse(registry_json, "registry")?;
        let scopes = ScopeSet::parse_oauth_string(scopes)?;
        Ok(counterpoint::visible_tools_available(&parsed, &r, &scopes)
            .into_iter()
            .cloned()
            .collect())
    })())
}

/// The status answer for the OAuth scope string `scopes`.
#[wasm_bindgen]
pub fn motif_status_for(registry_json: &str, manifest_list: Vec<String>, scopes: &str) -> String {
    answer((|| -> Result<Vec<MotifStatus>, CounterpointError> {
        let r: Registry = parse(registry_json, "registry")?;
        let parsed = manifests(&manifest_list)?;
        let scopes = ScopeSet::parse_oauth_string(scopes)?;
        Ok(counterpoint::motif_status_for(&r, &parsed, &scopes))
    })())
}

/// The call gate as JSON, `{"locked_down": bool, "snapshot": null |
/// {"registry": Registry, "read_at": UnixSeconds}, "breakers":
/// IsolateBreakers}`. A gate that isn't of that shape, or breakers that
/// don't load, are `MalformedHealthValue`. A snapshot that doesn't load
/// counts as none, so the call check refuses it as `RegistryUnavailable`
/// right after Lockdown (D-392).
pub(crate) fn gate(json: &str) -> Result<ParsedGate, CounterpointError> {
    let bad = || CounterpointError::MalformedHealthValue("call gate");
    let v: serde_json::Value = serde_json::from_str(json).map_err(|_| bad())?;
    let o = v.as_object().ok_or_else(bad)?;
    if o.keys()
        .any(|k| !matches!(k.as_str(), "locked_down" | "snapshot" | "breakers"))
    {
        return Err(bad());
    }
    let locked_down = o
        .get("locked_down")
        .and_then(serde_json::Value::as_bool)
        .ok_or_else(bad)?;
    let breakers: IsolateBreakers =
        serde_json::from_value(o.get("breakers").cloned().ok_or_else(bad)?)
            .map_err(|_| CounterpointError::MalformedHealthValue("isolate breakers"))?;
    let snapshot = o.get("snapshot").and_then(|s| {
        let registry: Registry = serde_json::from_value(s.get("registry")?.clone()).ok()?;
        let at: UnixSeconds = serde_json::from_value(s.get("read_at")?.clone()).ok()?;
        Some((registry, at))
    });
    Ok(ParsedGate {
        locked_down,
        snapshot,
        breakers,
    })
}

/// How usable an isolate's snapshot read at `read_at` is at `now`, and
/// whether a read is due, with the last read attempted at
/// `last_attempt_at`, under the policy `policy_json` (CAD-0007). Leave a
/// time out when there is none.
#[wasm_bindgen]
pub fn snapshot_use(
    read_at: Option<f64>,
    last_attempt_at: Option<f64>,
    now: f64,
    policy_json: &str,
) -> String {
    answer(used(read_at, last_attempt_at, now, policy_json))
}

fn used(
    read_at: Option<f64>,
    last_attempt_at: Option<f64>,
    now: f64,
    policy_json: &str,
) -> Result<SnapshotUse, CounterpointError> {
    let read_at = read_at.map(unix_seconds).transpose()?;
    let last_attempt_at = last_attempt_at.map(unix_seconds).transpose()?;
    let now = unix_seconds(now)?;
    let p = policy(policy_json)?;
    Ok(counterpoint::snapshot_use(
        read_at,
        last_attempt_at,
        now,
        &p,
    ))
}

/// The Motifs `from_snapshot` left out.
#[derive(Serialize)]
struct Built {
    left_out: Vec<MotifId>,
}

#[wasm_bindgen]
impl Bound {
    /// Replaces this routing table with the one built from the registry
    /// `registry_json`, its stored manifest texts `manifests_json` (an
    /// object of Motif id to text) and the Motif ids the env binds
    /// `bound_json` (CAD-0007, D-392). Answers the Motifs left out; a
    /// refusal changes nothing.
    pub fn from_snapshot(
        &mut self,
        registry_json: &str,
        manifests_json: &str,
        bound_json: &str,
    ) -> String {
        answer(self.built(registry_json, manifests_json, bound_json))
    }
}

impl Bound {
    fn built(
        &mut self,
        registry_json: &str,
        manifests_json: &str,
        bound_json: &str,
    ) -> Result<Built, CounterpointError> {
        let registry: Registry = parse(registry_json, "registry")?;
        let manifests: BTreeMap<MotifId, String> = parse(manifests_json, "manifests")?;
        let bound = parse::<Vec<String>>(bound_json, "bound motifs")?
            .into_iter()
            .map(MotifId::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        let (motifs, left_out) = BoundMotifs::from_snapshot(&registry, &manifests, &bound);
        self.0 = motifs;
        Ok(Built { left_out })
    }
}

/// A call gate as `gate` read it.
pub(crate) struct ParsedGate {
    locked_down: bool,
    snapshot: Option<(Registry, UnixSeconds)>,
    breakers: IsolateBreakers,
}

impl ParsedGate {
    /// The gate as Counterpoint's call checks take it.
    pub(crate) fn as_gate(&self) -> CallGate<'_> {
        CallGate {
            lockdown: if self.locked_down {
                LockdownGate::LockedDown
            } else {
                LockdownGate::Open
            },
            snapshot: self.snapshot.as_ref().map(|(r, at)| (r, *at)),
            breakers: &self.breakers,
        }
    }
}

#[wasm_bindgen]
impl Bound {
    /// The one call check (D-60) for calling `tool` with the call context
    /// `ctx_json` at `now`: Lockdown, routing, Scope, then availability
    /// against the call gate `gate_json` (see `gate`), under the policy
    /// `policy_json`.
    pub fn check_call(
        &self,
        ctx_json: &str,
        tool: &str,
        now: f64,
        gate_json: &str,
        policy_json: &str,
    ) -> String {
        answer(self.checked(
            CallContextWire::parse(ctx_json),
            tool,
            now,
            gate_json,
            policy_json,
        ))
    }

    /// [`Bound::check_call`] for a call from the public chat, with the chat
    /// call context `ctx_json` (D-198).
    pub fn chat_check_call(
        &self,
        ctx_json: &str,
        tool: &str,
        now: f64,
        gate_json: &str,
        policy_json: &str,
    ) -> String {
        answer(self.checked(
            ChatCallContextWire::parse(ctx_json),
            tool,
            now,
            gate_json,
            policy_json,
        ))
    }

    /// [`Bound::check_call`] for a call from a page, with the page's call
    /// context `ctx_json` (D-463).
    pub fn page_check_call(
        &self,
        ctx_json: &str,
        tool: &str,
        now: f64,
        gate_json: &str,
        policy_json: &str,
    ) -> String {
        answer(self.checked(
            PageCallContextWire::parse(ctx_json),
            tool,
            now,
            gate_json,
            policy_json,
        ))
    }
}

impl Bound {
    fn checked(
        &self,
        ctx: Result<counterpoint::CallContext, CounterpointError>,
        tool: &str,
        now: f64,
        gate_json: &str,
        policy_json: &str,
    ) -> Result<AllowedCall, CounterpointError> {
        let tool = ToolName::try_from(tool)?;
        let now = unix_seconds(now)?;
        let ctx = ctx?;
        let p = policy(policy_json)?;
        let gate = gate(gate_json)?;
        self.0.check_call(&gate.as_gate(), &ctx, &tool, now, &p)
    }
}
