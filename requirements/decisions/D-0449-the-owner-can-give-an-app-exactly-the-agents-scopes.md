---
group: "2026-12-23 The agents' Scopes on the consent page (FER-0017)"
---

### D-449 On the consent page the Owner can give an app exactly the agents' Scopes, and no answer starts selected [the start DECIDED 2026-12-23 by Stephen (design board, option A); the rest PROPOSED; written by FER-0017; refines D-195 and D-345; applies D-34]
- **The question.** When the Owner connects an app, the page asks "Will any of your agents use this app?". Yes gives D-345's agent set in place of what the app asked for. No goes on with what it asked for. Only the Owner sees the question, never a Visitor. There is none when the request already comes to exactly that set, when Repertoire isn't live in the environment, or when no authenticator is set up. If Fermata can't read whether one is set up, the page answers "unavailable"; it never hides the question for that reason.
- **The start.** Neither answer is selected when the page opens. An approval with no answer grants nothing, and the page asks again.
- **The agent set.** D-345's Agent Grant "asks only for" the three Scopes; it now holds only them, whatever the app asked for. "The agent set" means the set as it is on that day.
- **Refresh.** A Grant that is exactly the agent set answers with all of it at a refresh that names any of its Scopes. A refresh that names none of them is refused, as today.
- **Unchanged.** The set holds Private Scopes, so it always waits for a code (D-34).

*Why:* an app such as a claude.ai connector can't ask for a narrow set. Where the question is shown, nothing selected means that no app gets more than it asked for, and none gets the wide set, unless the Owner said so.
*Accepted cost:* one more press each time an app is connected.
*Alternatives:* start with yes (gives write Scopes to an app that asked only to read, when approved unread); start with no (an agent's app gets the wide set, often with no code, when approved unread).
*Amended 2026-12-26 by D-461:* the agent set also holds `tonic:read` and `fugue:read`, and is offered only where Tonic, Fugue and Repertoire are all live.
*Amended 2026-12-26 by D-464 (PROPOSED):* from FER-0026 there is no question. claude.ai gets the agent set; every other app gets what it asked for.
