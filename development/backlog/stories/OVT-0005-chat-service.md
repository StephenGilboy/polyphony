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
depends_on: [OVT-0003]
decisions: [D-06, D-12, D-13, D-24, D-27, D-29, D-30, D-33, D-35, D-37, D-38, D-42, D-46, D-82, D-83, D-84, D-85]
blocked_by_oq: []
acceptance:
  - "Given a visitor passes Turnstile, when they start a chat, then Overture sets a __Host-overture-chat cookie (HttpOnly, Secure, SameSite=Strict, Path=/) holding a signed session id and expiry, and Fermata and Cadence ignore it"
  - "Given a chat turn with a valid session, then Overture asks PublicChat.status(), checks every D-83 limit, then the daily cap for the chosen model, before calling the model"
  - "Given the model asks for a Tool, then Overture calls PublicChat.callTool and passes the result back as data, up to the per-turn Tool call limit"
  - "the answer streams back as Server-Sent Events of plain text, with events naming each Tool called"
  - "the model list (id, label, callable) is a domain constant; only callable Workers AI models with Tool calling can be chosen, and each has its own daily cap (D-85)"
  - "Given the cap for a model is reached, then the turn is refused without calling the model, and the reply points to /connect"
  - "the cap is a Durable Object counter of requests and tokens per model per day (D-29): the request is counted in the same atomic call that checks the cap, and tokens are added afterwards on every path; tests at, below and past the cap"
  - "chat responses carry Cache-Control: no-store"
  - "nothing of the message text, Tool arguments or answers is stored; the one log line per turn has request id, hashed session id, model, token counts, Tools called, outcome and duration (D-84)"
  - "Workers AI and Turnstile are faked in tests (D-27); spending needs an explicit live setting (D-13)"
  - "development/threat-model.md gains B11 Internet to Overture"
security:
  - "Given a chat request from another origin, or without the session cookie, or with a form or text content type, then it is refused before any model or Tool call"
  - "Given a forged, expired or tampered session cookie, then it is refused and Turnstile is asked for again"
  - "Given a valid Turnstile token, when it is replayed for a second session, then it is refused (Siteverify checks it once)"
  - "Given a Turnstile token issued for another hostname or another action, then the session is refused"
  - "Given one session sending turns past its rate, or many sessions from one IP, then further turns are refused without calling the model"
  - "Given rotating IPv6 addresses within one /64, then the per-IP limit still applies"
  - "Given a visitor who closes the page mid-answer, then the tokens used are still counted against the cap"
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
tasks:
  - "domain - limit checks, cap decisions, model list, Tool-loop step function, SSE event encoding (pure)"
  - shell - Turnstile Siteverify, session cookie signing with Web Crypto, Rate Limiting binding, cap DO, Workers AI binding, PublicChat binding
  - research (D-42) - Workers AI Tool-calling models and limits, Turnstile, OWASP LLM Top 10 entries for prompt injection and unbounded consumption
---

## Intent
Answer questions about Stephen in the browser with a Workers AI model that can read only what is public, while making it impossible for anyone to run up cost, reach beyond the Public scope, or leave a trace of what they typed.

## Notes
- The system prompt is not a security boundary (D-38); nothing depends on it.
- B5 and the new B11 apply.

## Out of scope
The page and rendering (OVT-0006). Motif UIs (OVT-0008).
