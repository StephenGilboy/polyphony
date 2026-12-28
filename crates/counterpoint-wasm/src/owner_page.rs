//! Owner page calls (CAD-0014, D-429) across WASM: the closed list, whether a
//! call could be made now, the two ways to make one, and what a Motif's fixed
//! list opens. The shell names a call and never a Tool or a Scope. It is
//! trusted to hand over Fermata's own answers.

use counterpoint::{
    AllowedCall, ConfirmationKind, CouldCall, CounterpointError, HealthPolicy, OwnerPageCall,
    OwnerPageCallFacts, UnixSeconds,
};
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::calls::{Bound, OwnerPageContextWire};
use crate::envelope::{answer, unix_seconds};
use crate::health::{ParsedGate, gate, policy};

/// What the list says of the call `name`.
#[wasm_bindgen]
pub fn owner_page_call(name: &str) -> String {
    answer::<OwnerPageCallFacts>(OwnerPageCall::try_from(name).and_then(OwnerPageCall::facts))
}

/// What the list says of the call that carries out a Confirmation of `kind`.
#[wasm_bindgen]
pub fn carry_out_call(kind: &str) -> String {
    answer::<OwnerPageCallFacts>(
        ConfirmationKind::try_from(kind)
            .map(OwnerPageCall::carrying_out)
            .and_then(OwnerPageCall::facts),
    )
}

/// Reads `text`, what a Motif answered to a call that opens a Confirmation of
/// `kind`: what to open one with, or that the list wasn't fixed.
#[wasm_bindgen]
pub fn confirmation_wanted(kind: &str, text: &str) -> String {
    answer(counterpoint::confirmation_wanted(kind, text))
}

/// The call a used Confirmation stands for, allowed, and the arguments to send
/// with it.
#[derive(Serialize)]
struct CarriedOut {
    allowed: AllowedCall,
    arguments: String,
}

/// What the call check needs besides the call.
struct Now {
    at: UnixSeconds,
    gate: ParsedGate,
    policy: HealthPolicy,
}

impl Now {
    fn read(now: f64, gate_json: &str, policy_json: &str) -> Result<Self, CounterpointError> {
        Ok(Self {
            at: unix_seconds(now)?,
            policy: policy(policy_json)?,
            gate: gate(gate_json)?,
        })
    }
}

#[wasm_bindgen]
impl Bound {
    /// Whether the listed call `name` could be made at `now`, or why not,
    /// against the call gate `gate_json` under the policy `policy_json`. It
    /// tells the Motif's state and gives no claims.
    pub fn could_call(&self, name: &str, now: f64, gate_json: &str, policy_json: &str) -> String {
        answer((|| -> Result<CouldCall, CounterpointError> {
            let call = OwnerPageCall::try_from(name)?;
            let now = Now::read(now, gate_json, policy_json)?;
            Ok(self
                .0
                .could_call(&now.gate.as_gate(), call, now.at, &now.policy))
        })())
    }

    /// [`Bound::check_call`] for the listed call `name` from one of the Owner's
    /// pages, with the context `ctx_json`. The list gives the Tool. A call that
    /// needs a used Confirmation is refused.
    pub fn owner_page_check_call(
        &self,
        ctx_json: &str,
        name: &str,
        now: f64,
        gate_json: &str,
        policy_json: &str,
    ) -> String {
        answer((|| -> Result<AllowedCall, CounterpointError> {
            let call = OwnerPageCall::try_from(name)?;
            let ctx = OwnerPageContextWire::parse(ctx_json)?.asking(call)?;
            let now = Now::read(now, gate_json, policy_json)?;
            let gate = now.gate.as_gate();
            self.0
                .check_call(&gate, &ctx, &call.tool()?, now.at, &now.policy)
        })())
    }

    /// [`Bound::check_call`] for the call that Fermata's answer `used_json` to
    /// using a Confirmation stands for, with the arguments to send.
    pub fn carry_out_check_call(
        &self,
        ctx_json: &str,
        used_json: &str,
        now: f64,
        gate_json: &str,
        policy_json: &str,
    ) -> String {
        answer((|| -> Result<CarriedOut, CounterpointError> {
            let confirmed = OwnerPageContextWire::parse(ctx_json)?.carrying_out(used_json)?;
            let (ctx, tool) = (&confirmed.context, confirmed.call.tool()?);
            let now = Now::read(now, gate_json, policy_json)?;
            let gate = now.gate.as_gate();
            Ok(CarriedOut {
                allowed: self.0.check_call(&gate, ctx, &tool, now.at, &now.policy)?,
                arguments: confirmed.arguments,
            })
        })())
    }
}
