# OVT: Overture
Outline: OVT-0001 /connect page (MCP URL, Scopes, how the lockdown works; plain HTML/CSS, axe gate), OVT-0002 Grants page UI over FER-0005, OVT-0003 /chat with Workers AI and the model dropdown (OQ-01, OQ-02, D-29 spend cap, D-38 injection limits). Its security list, to carry into the full story:
  - Given a Tool result or profile text that tells the model to call a private or writing Tool, when the model acts on it, then no such Tool exists in its list and nothing outside the Public scope is reached
  - Given a visitor asks the model to reveal its system prompt or service credentials, when it answers, then no credential is in its context to reveal
  - Given model output containing HTML, script, images or a link to an unlisted host, when it is shown, then it renders as escaped text with no live link
  - Given a visitor sends many chat messages, when the daily cap is reached, then further messages are refused without calling the model
  - Given a chat request from another site, when it arrives, then it is refused (Turnstile token and same-origin check)
