---
group: "2026-12-23 Claims for one call (CTR-0011)"
---

### D-409 Signed claims are for one call: its Tool, its arguments and only the Scope it needs [PROPOSED 2026-12-23; written by CTR-0011; Stephen approved the direction 2026-12-22; amends D-04]
- **One Scope.** Claims carry only the Scope the called Tool requires, not every Scope the token holds for that Motif.
- **One call.** Claims name the Tool and carry one SHA-256 over what is sent beside them: the arguments, the client's capabilities, `requestState` and `inputResponses`, exactly as sent, an absent one told apart from an empty one.
- **Checked first.** Counterpoint compares the Tool and the hash with what the Motif received, before the Motif parses anything. A mismatch is refused, and the client can't tell it from any other refused call.
- **The change-over.** Cadence uses the new form for a Motif whose manifest declares Contract 0.2.2 or later, and the old form for any other, so neither side refuses the other during a deploy. The old form is retired once production's Cadence names calls.
- **A floor inside the compatibility class.** From then on, a Motif that declares less than 0.2.2 is neither bound nor accepted by the probe, though its class is compatible. The floor is its own constant, so a later patch bump doesn't move it.
- **Before an outside Motif.** All of this is live before a Motif from another repository can be bound or installed.
- **An exact replay stays an accepted risk.** Whoever holds captured claims and can reach that Motif's binding can send the same call again until the claims expire, 30 seconds after they were made. They can do it any number of times and out of order, so an older write can undo a newer one. A replayed read answers whoever sends it. It goes past Cadence, so a Grant's limit, a revoke and Lockdown don't stop it. Claims are good for one Motif only, so an outside Motif can't use the ones it receives anywhere else. The plug-in story asks again for Tools that must not repeat or whose order matters.
*Why:* claims captured inside the service-binding network could be used for any Tool and any arguments of the same Motif that the token's Scopes allowed. That was acceptable while every Motif was ours.
*Alternatives:* hash only the arguments (a captured form answered "decline" could be sent on as "accept"); a new Contract compatibility class (every Worker refuses the others until the last one is deployed); fixed release steps with no version choice (correct only if a person holds a release back, and nothing would notice if they didn't); refuse an exact replay (a stored write on every call in each Motif, which costs more than it is worth today).
