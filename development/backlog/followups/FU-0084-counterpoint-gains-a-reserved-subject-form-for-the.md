---
id: FU-084
picked_up_by: "CTR-0005"
status: "closed: CTR-0005 (D-198: `Subject::Chat`, spelled `chat`, with its property test)"
---

Counterpoint gains a reserved-Subject form for the chat (D-82): today's `SubjectId` accepts only a 43-character HMAC (D-11), so the chat's Subject needs its own variant or constant that no email-derived id can equal, with a property test. OVT-0003 depends on it.
