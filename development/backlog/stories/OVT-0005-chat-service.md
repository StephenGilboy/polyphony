---
id: OVT-0005
context: Site
epic: OVT
title: Chat service - sessions, limits, the daily cap and the Tool loop
type: security
wave: null
branch: story/OVT-0005-chat-service
model_tier: top
paths:
  - edge/workers/overture/**
  - development/threat-model.md
  - GLOSSARY.md
  - development/backlog/followups/FU-0754-one-shared-turnstile-check.md
  - development/backlog/followups/FU-0757-ops-0008-ceiling-before-antiphon-models.md
  - development/backlog/followups/FU-0758-ops-0008-ceiling-before-fugue-models.md
depends_on: [OVT-0003]
decisions: [D-06, D-12, D-13, D-24, D-27, D-29, D-30, D-33, D-35, D-37, D-38, D-42, D-46, D-82, D-83, D-84, D-85, D-91, D-267, D-305]
blocked_by_oq: []
acceptance:
  - "Given a visitor passes Turnstile, when they start a chat, then Overture sets a __Host-overture-chat cookie (HttpOnly, Secure, SameSite=Strict, Path=/) holding a signed session id and expiry, and Fermata and Cadence ignore it"
  - "Given a chat turn with a valid session, then Overture asks PublicChat.status(), checks every D-83 limit, then the daily cap for the chosen model, before calling the model"
  - "Given the model asks for a Tool, then Overture calls PublicChat.callTool and passes the result back as data, up to the per-turn Tool call limit"
  - "the turn streams back as Server-Sent Events as it goes: one per Tool called, the answer's text in chunks, then done or a generic error; each model step runs unstreamed"
  - "the model list (id, label, callable) is a domain constant; only callable Workers AI models with Tool calling can be chosen, and each has its own daily cap (D-85)"
  - "Given the cap for a model is reached, then the turn is refused without calling the model, and the reply points to /connect"
  - "the cap is a Durable Object counter of requests and tokens per model per day (D-29): before every model call a reservation of the input estimate plus the output limit is checked and counted atomically, and settled to the reported usage after (the full reservation when none is reported); tests at, below and past the cap"
  - "chat responses carry Cache-Control: no-store"
  - "nothing of the message text, Tool arguments or answers is stored; one log line per turn through the shared logger has request id, model, the number of Tool calls, outcome and duration (each model's tokens are counted per day in Chat guard, PR 4), and one line per Tool call names the Tool (D-84, D-305)"
  - "Workers AI and Turnstile are faked in tests (D-27); spending needs an explicit live setting (D-13)"
  - "B17 and B20 in development/threat-model.md are updated to what was built"
  - "every refusal answers its exact code and message (the plan's table) and points to connecting an agent: the home page while there is no /connect page, /connect once there is"
  - "Given listTools returns no Tools, then the turn answers 'Nothing is published here yet...' with no model call"
  - "Turnstile, the session key and every limit come from config and secrets; anything missing makes every chat route unavailable and leaves the pages working"
  - "the local config binds no real Workers AI and Overture's local PublicChat; staging and production bindings come with OVT-0007"
security:
  - "Given a chat request from another origin, or without the session cookie, or with a form or text content type, then it is refused before any model or Tool call"
  - "Given a forged, expired or tampered session cookie, then it is refused and Turnstile is asked for again"
  - "Given a valid Turnstile token, when it is replayed for a second session, then it is refused: Overture records each redeemed token for its 300-second life and refuses a second use, whatever Siteverify says"
  - "Given a Turnstile token issued for another hostname or another action, then the session is refused"
  - "Given one session sending turns past its rate, or many sessions from one IP, then further turns are refused without calling the model"
  - "Given rotating IPv6 addresses within one /64, then the per-IP limit still applies"
  - "Given a visitor who closes the page mid-answer, then the tokens used are still counted, and no model or Tool call starts after the disconnect"
  - "Given Workers AI errors or times out mid-stream, then the visitor gets a generic event and nothing internal"
  - "Given a message, history or argument over its size limit, then it is refused or trimmed before the model sees it"
  - "Given a model that asks for Tools in a loop, then the turn stops at the per-turn limit and answers with what it has"
  - "Given a model choice that isn't callable or isn't in the list, including a third-party model id, then it is refused and no provider is called"
  - "Given a Tool result telling the model to call a private or writing Tool, when the model tries, then no such Tool is in its list and PublicChat refuses it"
  - "Given a visitor asking the model to reveal its system prompt or credentials, then there is no credential in its context to reveal"
  - "Given the cap Durable Object is unreachable, then the turn is refused (fail closed), not sent uncounted"
  - "Given Lockdown (D-37), then every chat turn is refused before the model is called"
  - "Given a production build, then the Workers AI and Turnstile fakes and mock mode are absent"
  - "Given any log line, then it holds no message text, cookie, Turnstile token or IP address"
  - "Given many session requests from one address, then they are refused before Siteverify; a garbage token never writes to the Durable Object"
  - "Given a Tool result over its size limit, then it is trimmed before the model sees it"
  - "Given history whose total size is over its limit, then it is trimmed oldest first"
  - "Given client history holding a system or tool role, tool_calls, or anything but user and assistant plain text, then the turn is refused"
  - "Given many concurrent turns, including messages of emoji or CJK at the size limit, then the cap is never passed, because each model call first reserves a true upper bound (UTF-8 bytes of the request plus a margin, plus max_tokens)"
  - "Given a model answer with no usage, then the full reservation is counted"
  - "Given a Turnstile test key outside local and staging, or a real key on staging, then the chat is unavailable"
  - "Given Siteverify times out or answers oddly, then no session is set"
tasks:
  - "domain - limit checks, cap decisions, model list, Tool-loop step function, SSE event encoding (pure)"
  - shell - Turnstile Siteverify, session cookie signing with Web Crypto, Rate Limiting binding, cap DO, Workers AI binding, PublicChat binding
  - research (D-42) - Workers AI Tool-calling models and limits, Turnstile, OWASP LLM Top 10 entries for prompt injection and unbounded consumption
  - "FU-754 (filed in the plan PR): one shared Turnstile check for Fermata and Overture"
---

## Intent
Answer questions about Stephen in the browser with a Workers AI model that can read only what is public, while making it impossible for anyone to run up cost, reach beyond the Public scope, or leave a trace of what they typed.

## Notes
- The system prompt is not a security boundary (D-38); nothing depends on it.
- B5, B17 and B20 apply.

## Out of scope
The page and rendering (OVT-0006). Motif UIs (OVT-0008).
