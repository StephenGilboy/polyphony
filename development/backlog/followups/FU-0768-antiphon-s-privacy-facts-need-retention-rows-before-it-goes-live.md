---
id: FU-768
picked_up_by: "ANT-0007"
status: "open"
release: ANT-0008
---

Antiphon's entry in Overture's privacy facts (`edge/workers/overture/src/domain/legal/facts.ts`, added by ANT-0003 PR 1) has `retention: []` and says only that a Message is kept as long as its retention schedule allows. Before Antiphon joins `LIVE_COMPONENTS`, give it real retention rows (or kept lines with the periods antiphon-core's retention schedule holds, as ANT-0007 enforces them), so the privacy page never lists Antiphon without its periods. ANT-0007's privacy line covers the sign-in page's note, not this entry (ANT-0003 PR 1 code review round 1).
