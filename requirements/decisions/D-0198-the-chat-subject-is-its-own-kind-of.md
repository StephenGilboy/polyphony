---
group: "2026-12-07 Access policy (CTR-0005)"
---

### D-198 The chat Subject is its own kind of Subject, spelled `chat`; SubjectIds stay HMACs [PROPOSED 2026-12-07; refines D-82 (FU-084); D-11 unchanged]
- Counterpoint's `Subject` is either a verified `SubjectId` (the 43-character HMAC of D-11, unchanged) or the reserved chat Subject. Scope claims carry a `Subject`, on the wire one string: a SubjectId, or exactly `chat`, which no SubjectId can equal because of its length.
- **The token path never yields the chat Subject.** The call context built from a token (Fermata's token props, `claims_for_call`) always holds a SubjectId, and `chat` (or any other spelling that isn't a SubjectId) is refused there. A chat call context is built only by `CallContext::chat` (exported as `chat_claims_for_call`), which refuses any Scope `check_held_scopes` doesn't allow the chat Subject, so a chat call holds the Public scope set at most. `ScopeClaims` keep the same rule: claims whose Subject is `chat` and that hold any other Scope are refused (`ScopesNotGrantable`) when built, deserialised or verified, so nothing signed or accepted carries more.
- Scope claims and the call context hold a `Subject`. Code that needs a verified Subject (Fermata, per-Subject limits, `my_messages`, a Board's owner, an Owner check) asks for one and gets nothing for the chat Subject, so a chat call can't be mistaken for a person's.
- The chat Subject is never the Owner, and the Owner's configured SubjectId can't be spelled `chat`: it is parsed as a SubjectId, which refuses that spelling.
*Why:* a reserved value inside `SubjectId` would let every existing `SubjectId` field (a verified Sender, a Board's owner, an Owner check) hold the chat Subject silently; a separate variant makes each consumer choose.
*Alternatives:* a reserved spelling accepted by `SubjectId` itself (smaller change, but every `SubjectId` field could then hold it); a reserved 43-character value (could be the HMAC of some address).
