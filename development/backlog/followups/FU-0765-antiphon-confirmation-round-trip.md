---
id: FU-765
picked_up_by: "An ANT story after FU-090's CTR and CAD stories"
status: "open"
---

Antiphon's confirmation round trip (D-92; ANT-0003's plan, drift 1). Once FU-090 carries client capabilities, `requestState` and `inputResponses` to a Motif and Counterpoint has an `InputRequiredResult`, wire ANT-0002's `confirmRequest`/`acceptConfirmed` into Antiphon's `call()`; add `REQUEST_STATE_KEY` to the deploy secrets with a pre-flight; record each `requestState` nonce with an atomic insert-if-absent (FU-098's nonce half); render the form with the wording FU-190 asks for; and flip ANT-0003's "Until FU-090 lands ... stored unconfirmed" acceptance line. Lines moved here word for word from ANT-0003:

- acceptance: "Given a complete Message and a request whose _meta io.modelcontextprotocol/clientCapabilities declares elicitation (an empty object meaning form), when antiphon.send is called, then it returns an InputRequiredResult with a form-mode elicitation/create: the chosen Category's Intake form rendered by antiphon-core as a flat, pre-filled form of primitives with no clickable links, and a signed requestState"
- acceptance: "Given the retried call with an accept, when received, then the accepted content (which the person may have edited) is checked again by antiphon-core and stored as confirmed; on decline or cancel nothing is stored and the answer says so"
- acceptance: "The elicitation form gives every Field a title from its label and, where its kind needs one, a description saying the format; choices are titled enums (oneOf with const and title); a refused answer names the Field by its label and says what is accepted (D-123, FU-190)"
- security: "Given an elicitation response without the requestState the Worker issued, with a tampered or expired one, one issued to another Subject, or one already used, when received, then it is refused and nothing is stored, so a replay never stores twice"
- security: "Given an accepted form whose content was edited into something invalid (refused characters, over a limit, unknown field), when received, then it is refused like a direct send"

`development/threat-proofs.toml` has B13's "a request form is used once" as `unproven` under this follow-up. `antiphon-core`'s own test is told that the form was used, so it can't show that the Worker remembers it. Name the test that sends the same form twice through the Worker.
