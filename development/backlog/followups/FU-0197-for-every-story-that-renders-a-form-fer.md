---
id: FU-197
picked_up_by: "FER-0007, FER-0008 and every form story"
status: "open"
---

For every story that renders a form (FER-0007, FER-0008, the OVT send cards, the accent picker), from ACC-0002: mark hints with `[data-hint]` and errors with `[data-error]`, each referenced by its control's `aria-describedby`; give the error summary `tabindex="-1"`, `autofocus` in the server's answer and an accessible name (`aria-labelledby` its heading), with a link to each refused field; register a `FormCase` with the Worker's pure `respond`. The testkit's "nothing typed is lost" (D-123) covers password and one-time-code fields, so a refused answer echoes them back and must be sent `Cache-Control: no-store`; if a form story would rather clear them, that amends D-123 and needs Stephen. Never put the summary or a message only inside `<noscript>`.
