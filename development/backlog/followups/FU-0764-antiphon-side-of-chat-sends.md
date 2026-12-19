---
id: FU-764
picked_up_by: "The story that takes FU-091's Cadence method (chat sends through `PublicChat`), or a new ANT story after it"
status: "open"
---

The Antiphon side of chat sends (ANT-0003's plan, drift 2). Until it lands, `antiphon.send` and `antiphon.my_messages` refuse the reserved chat Subject (log outcome `refused_chat`). Overture's hashed chat session id is to arrive as a claims field that FU-091's Cadence method fills (verified by Counterpoint, never an argument); the domain already keeps a `Sender` with a `chat` arm (ANT-0002's Stored Message). Lines moved here word for word from ANT-0003:

- acceptance: "Given claims with the reserved chat Subject, when antiphon.send stores a Message, then it is marked unverified"
- acceptance: "Given a chat send (reserved chat Subject with a hashed chat session id), when stored, then limits and duplicate detection are keyed by the session id, not the shared Subject"
- security: "Given two chat visitors sending the same text, when stored, then they are two Messages, not one duplicate"
