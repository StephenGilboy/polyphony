---
id: FER-0003
context: Access
epic: FER
title: Sign-in - Turnstile, the email form, the Sign-in link and the consent screen
type: security
wave: null   # after FER-0004, ACC-0001 and ACC-0002
branch: story/FER-0003-sign-in
model_tier: top
paths:
  - edge/workers/fermata/src/domain/sign_in/**
  - edge/workers/fermata/src/shell/sign_in/**
  - edge/workers/fermata/src/shell/pages/**
  - edge/workers/fermata/test/sign_in/**
  - edge/workers/fermata/migrations/*_sign_in_links.sql
  - edge/workers/fermata/wrangler.jsonc
  - infra/**
depends_on: [FER-0004, ACC-0001, ACC-0002]
decisions: [D-06, D-07, D-08, D-10, D-11, D-30, D-32, D-34, D-35, D-39, D-42, D-46, D-47, D-86, D-87, D-104, D-120, D-123]
blocked_by_oq: [OQ-04, OQ-05]
acceptance:
  - "Given an authorization request, when the page loads, then the Visitor sees Turnstile and a form for their email"
  - "Given a passed Turnstile check and an email, when the form is sent, then a Sign-in link is emailed through Email Sending from the sender in config (OQ-04, D-104), and the page says to check the inbox whether or not the address gets mail"
  - "Given a Sign-in link record, then it holds a hash of the link's token, its expiry and a used flag (D-39), never the token"
  - "Given a Sign-in link, when it is opened, then the page asks the Visitor to continue with a button, and only that POST uses the link, so a mail scanner that fetches the link doesn't spend it"
  - "Given a used or expired Sign-in link (Counterpoint's sign_in_link_usable), when it is opened, then the page says so and offers to start again"
  - "Given a used link, when sign-in completes, then the consent screen shows the client's name, its redirect host and exactly the Scopes grant_scopes will grant (D-10), with approve and deny"
  - "Given the Visitor approves, then the Grant is made with completeAuthorization and the client is redirected with its code; given they deny, the client gets access_denied"
  - "Given sign-in completes for any purpose, then Fermata sets a short-lived __Host- session cookie that FER-0005's Grants page uses (D-87)"
  - "Until FER-0007 merges, no Grant carries a Private scope, the Owner's included"
  - "consent page, Sign-in email and page copy come from config, not code (D-104, FU-208)"
  - "the email field is a native labelled input with autocomplete email that accepts paste; an error shows a summary that takes focus and names the field; nothing typed is lost on error; the link's time limit is said up front; pages pass the a11y testkit (D-123, FU-192)"
  - "Fermata's Turnstile widget and Email Sending settings per environment are declared through INFRA-0002's modules (FU-134); on staging, mail goes only to addresses on the staging allowlist (D-46)"
security:
  - "Given a Turnstile token that failed, was used before, or was issued for another hostname or action, when the form is sent, then nothing is sent"
  - "Given many requests from one IP or for one address, when they pass the configured limits (OQ-05, numbers in config), then nothing more is sent and the page answers exactly as before"
  - "Given an attacker who starts a flow for their own client and enters a victim's email, when the victim opens the link in another browser, then it does not complete the attacker's flow: a link completes only in the browser that asked for it"
  - "Given a guessed or altered link token, when it is posted, then it is refused in constant time and counts toward the limits"
  - "Given a link token, then it has at least 128 bits from crypto.getRandomValues"
  - "Given a POST from another origin or without the form's token, then it is refused as cross-site"
  - "Given a client name or metadata with markup, bidi or control characters, when the consent screen shows it, then it is escaped text, and look-alike characters are refused (Counterpoint's refused characters)"
  - "Given the consent screen, when the requested Scopes change after it was shown, then the Grant carries only the Scopes shown"
  - "Given staging, when an address not on the allowlist signs in, then no mail is sent and the page answers the same"
  - "Given pages, then they are served with D-86's headers, frame-ancestors none, no inline script and Cache-Control no-store"
tasks:
  - research (D-42) - OWASP authentication and session guidance, magic-link phishing and login CSRF, Turnstile Siteverify, Email Sending binding restrictions
  - domain - the sign-in flow as pure transitions over a request, a link record and a clock
  - shell - pages by pure render functions (D-86), Turnstile, Email Sending binding restricted with allowed sender addresses, D1 table for Sign-in link records, session cookie
---

## Intent
A Visitor connects a client with only an email and a click (D-07, V1), and an attacker cannot use that flow to send mail floods, find out who has signed up, or trick someone into approving the attacker's client.

## Notes
- Fermata's pages use Overture's stylesheet and tokens from its stable path (D-87); if OVT-0001 hasn't merged, the plan names the path and FU-080 carries the link.
- The Owner's Sign-in link de-duplication and alerts are FER-0007's lines; this story keeps the hook for them.
- Production email needs the apex's mail records checked first (FU-135).
- Signing in on staging through a capture store (D-46) is the live suite's (OPS-0003) and the staging sign-in story's; this story only honours the allowlist.

## Out of scope
Pending owner grants and TOTP (FER-0007). The Grants page (FER-0005). Retention and the privacy note (FER-0010).
