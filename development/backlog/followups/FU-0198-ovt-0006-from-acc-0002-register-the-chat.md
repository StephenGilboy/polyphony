---
id: FU-198
picked_up_by: "OVT-0006"
status: "open"
---

OVT-0006, from ACC-0002: register the chat as a `ChatCase` with an `endpoint` (the Worker's stream handler with a fixture model answer). The testkit serves it whole, `text/event-stream` to a POST only, so the page must read it with `fetch` (not `EventSource`) and still announce per D-122 when the whole answer arrives in one burst; token-by-token pacing is proven on the testkit's fixture chat. Turnstile can't load in the gate (outside origins are refused): render the a11y samples with the widget slot filled by a same-origin stub, and leave the real widget to ACC-0004's live sweep on staging. The answer's `article` is `aria-busy="true"` from the moment it appears.
