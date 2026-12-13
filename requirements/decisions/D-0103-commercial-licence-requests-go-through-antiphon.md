---
group: "2026-12-07 Licence requests and self-hosting"
---

### D-103 Commercial licence requests go through Antiphon [PROPOSED 2026-12-07; Stephen asked 2026-12-07; applies D-98, D-100; amends D-75 and D-119]
- A licence request is a Category like any other: Owner Vocabulary data (D-98), never repo code. The shipped sample Vocabulary (D-104) carries a neutral one, `commercial_licence`, whose Intake form asks what is to be licensed (the code, the writing, or both), the organisation to be licensed (short text), its size (choice), what it will be used for (long text), the scope (several choices: internal tools, in a product or service sold, hosted for others, redistributed) and an optional start date, with a Closing line saying requests are answered by hand. It needs no new Field kind.
- It gets the same caps as every Message (D-93). The Owner can tag requests with Fit hints (the sample tags redistribution); a first-time requester is Normal unless the Owner raises the first-time cap.
- Wherever the repo or a page tells readers how to ask for commercial use (the licence notice, README, Fugue's `licence` field, the about text a Motif returns), it points to the Owner's Antiphon by a configured pointer: "ask your agent to get in touch, or use the chat on the home page; reason: Commercial licence request". Never an email address (D-06). This amends D-119's fixed `licence` sentence and D-75's fixed `about` sentence: each gains the configured pointer, and their wording follows the licence actually in force.
*Why:* a noncommercial licence is only workable if asking for a commercial one is easy and structured; Antiphon already turns a stranger's request into a checked, capped, triaged Message, so a licence request needs only a form, not a new path.
