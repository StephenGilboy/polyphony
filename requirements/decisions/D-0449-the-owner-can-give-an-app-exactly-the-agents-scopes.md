---
group: "2026-12-23 The agents' Scopes on the consent page (FER-0017)"
---

### D-449 On the consent page the Owner can give an app exactly the agents' Scopes, and no answer starts selected [the start DECIDED 2026-12-23 by Stephen (design board, option A); the rest PROPOSED; written by FER-0017; refines D-195; applies D-34, D-345]
- **The question.** When the Owner connects an app, the page asks "Will any of your agents use this app?". Yes gives D-345's agent set in place of what the app asked for. No goes on with what it asked for. There is no question when the request already comes to exactly that set.
- **The start.** Neither answer is selected when the page opens. An approval with no answer grants nothing, and the page asks again.
- **Refresh.** A Grant that is exactly the agent set answers with all of it at a refresh, whatever the refresh names.
- **Unchanged.** The set holds Private Scopes, so it always waits for a code (D-34).

*Why:* an app such as a claude.ai connector can't ask for a narrow set. With nothing selected, no app gets more than it asked for, and none gets the wide set, unless the Owner said so.
*Accepted cost:* one more press each time an app is connected.
*Alternatives:* start with yes (gives write Scopes to an app that asked only to read, when approved unread); start with no (an agent's app gets the wide set, often with no code, when approved unread).
