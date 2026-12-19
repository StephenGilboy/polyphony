---
id: FU-771
picked_up_by: "A FUG story after FU-090's CTR and CAD stories"
status: "open"
---

Fugue's confirmation round trip (D-92, D-113; FUG-0005's plan, drift 1). Once FU-090 carries client capabilities, `requestState` and `inputResponses` to a Motif and Counterpoint has an `InputRequiredResult`, wire `fugue.respond`'s confirmation into Fugue's `call()`: a signed, single-use `requestState` bound to the Subject, the Response's hash and an expiry (key a Worker secret with a pre-flight; nonces recorded with an insert-if-absent), the form rendered by `fugue-core`, and the accepted content checked again and stored with `Confirmation::PersonConfirmed`. Flip FUG-0005's "Until FU-090 lands … stored unconfirmed" acceptance line. Antiphon's twin is FU-765. Lines moved here word for word from FUG-0005:

- acceptance: "Given a valid Response and a client that declares elicitation, when fugue.respond is called, then it returns a form-mode elicitation with the Response, display name and featuring consent pre-filled and a signed requestState"
- acceptance: "Given the retried call with an accept, when received, then the accepted content is checked again by fugue-core and stored as confirmed; on decline or cancel nothing is stored"
- acceptance: "Given a client without elicitation, when fugue.respond is called, then the Response is stored as unconfirmed"
- security: "Given an elicitation response with a missing, tampered, expired, used or other-Subject requestState, when received, then nothing is stored"
