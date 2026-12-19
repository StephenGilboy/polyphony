---
id: FU-786
picked_up_by: "OPS-0004 and a later story"
status: "open"
---

Dec 19 security review: the chat's per-model daily cap, Fugue's Response cap and Antiphon's daily send cap are each shared by everyone, so a handful of verified identities can use them up for all (cost stays bounded; threat model B17 accepts denial by cap). Consider a reserved slice for Known senders, the Owner and featured readers, and an alert when any cap trips (OPS-0004). How much it matters depends on how cheap a verified Subject is.
