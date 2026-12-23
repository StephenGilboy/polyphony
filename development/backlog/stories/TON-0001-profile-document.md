---
id: TON-0001
context: Profile
epic: TON
title: Profile document - schema, validation, sources and section answers
status: done
type: domain
wave: null   # after MOT-0001
branch: story/TON-0001-profile-document
model_tier: mid
paths:
  - edge/packages/tonic/package.json
  - edge/packages/tonic/tsconfig.json
  - edge/packages/tonic/vitest.config.ts
  - edge/packages/tonic/src/domain/**
  - edge/packages/tonic/test/**
  - edge/packages/tonic/schema/**
  - edge/packages/tonic/scripts/**
  - edge/.oxlintrc.json
  - edge/pnpm-lock.yaml
  - development/backlog/followups.md
  - GLOSSARY.md
depends_on: [MOT-0001]
decisions: [D-06, D-17, D-24, D-30, D-31, D-32, D-35, D-38, D-48, D-49, D-50, D-51, D-104, D-121, D-141]
blocked_by_oq: []
acceptance:
  - "Given the synthetic sample Profile document, when it is parsed, then every section is available and its canonical bytes are returned for the shell to hash into a ProfileVersion"
  - "Given the same document with its keys in a different order or different whitespace, when it is parsed, then its canonical bytes are identical"
  - "Given a document with a field the schema does not name, at any depth, when it is parsed, then it is rejected naming the field's path"
  - "Given a role whose end month is before its start month, when it is parsed, then it is rejected"
  - "Given a headline, summary, role, highlight, project, skill group or review finding with no source, when the document is parsed, then it is rejected naming the item"
  - "Given a role, project or skill group whose only source is the Owner's statement, when the document is parsed, then it is rejected: it also needs a public source"
  - "Given a public source, then it is an https link; given an agent-review source, then it has a month and a short description of the kind of work reviewed, and no link; given an owner source, then it has nothing else"
  - "Given a parsed document, when any Tool answers, then each item carries its sources; each agent-review source carries the fixed attribution 'agent reviews of {owner}'s private work have demonstrated this' and each owner source carries '{owner}'s own statement', {owner} being the display name from config"
  - "Given a parsed document, when tonic.profile is answered, then the answer holds the name, headline, summary, region and links, plus the version and as-of date"
  - "Given a parsed document, when tonic.work_history is answered, then roles come newest first, an ongoing role first of all, and since_year leaves out roles that ended before that year"
  - "Given a parsed document, when tonic.skills is answered with an area, then only that area's group is returned, and an unknown area returns an empty list rather than an error"
  - "Given a parsed document, when tonic.projects, tonic.review_findings or tonic.contact is answered, then the section is returned as published"
  - "Given a review finding with a source that is not an agent review, when the document is parsed, then it is rejected"
  - "Given the canonical bytes of a parsed document, when they are parsed again, then the same canonical bytes are returned"
  - "Given a link whose label is empty, a URL, the link's own address without its scheme, or a vague text such as 'here' (D-121), when the document is parsed, then it is rejected"
  - "Every answer renders as one text content block holding JSON of the section, with field names, version, as_of and the configured about and source, and nothing else"
  - "The Tool manifest is built in the domain from code: six Tools named tonic.<tool>, each requiring tonic:read, each with a closed input schema and the read-only, non-destructive, idempotent, closed-world annotations"
  - "The KV key layout (current pointer and version keys) is defined once in the domain and used by TON-0002 and TON-0003"
  - "The Profile document's JSON Schema is exported to schema/ and a test fails when it drifts from the parser"
  - "Glossary gains Profile document, Profile version, Profile section, Source, Owner's statement, Review finding, Content source and Publish under the Profile context"
security:
  - "Given a text field containing HTML or markup tags, when the document is parsed, then it is rejected naming the field's path"
  - "Given a text field containing control characters, zero-width characters or bidirectional overrides, when the document is parsed, then it is rejected"
  - "Given a link that is not https, carries a username or password, names a port, has an IP address as its host, or has a non-ASCII or punycode (xn--) host, or is not in its one canonical spelling, when the document is parsed, then it is rejected"
  - "Given an email address or a phone number anywhere in the document, including link labels and link URLs with their paths and query strings, raw and percent-decoded, when it is parsed, then it is rejected (D-51); the net refuses every 'refuse' and passes every 'pass' string of crates/arpeggio-core/tests/fixtures/pii_vectors.json"
  - "Given a contact method that is not a link, when the document is parsed, then it is rejected: the schema has no email, phone or address kind (D-51)"
  - "Given a document larger than the size limit, a field longer than its limit, or a list longer than its limit, when it is parsed, then it is rejected before any section is built"
  - "Given a document with a __proto__, constructor or prototype key, when it is parsed, then it is rejected and no object's prototype changes"
  - "Given Tool arguments with an unknown property, a wrong type, or a since_year outside a sane range, when an answer is built, then InvalidArguments is returned and no section is read"
  - "Given any rejected document, when the error is shown, then it names the path and rule and echoes at most the first 64 characters of the offending value, with control, format and non-printable characters escaped"
  - "Given a key that appears twice in one object, when the document is parsed, then it is rejected naming its path"
  - "Given text not in NFC, or with leading or trailing white space, when the document is parsed, then it is rejected"
  - "Given the configured owner name, about or source with markup, controls, an email address or a non-https link, when the frame is parsed, then it is refused"
  - "Given any answer, when its text is read, then it holds only fields from the published document and Tonic's fixed field names and attribution, and no sentence addressed to a model"
tasks:
  - create the domain-only package edge/packages/tonic (@polyphony/tonic) by hand in the template's conventions; TON-0002's Worker imports it (FU-390)
  - domain/profile.ts - ProfileDocument, sections, Source (public | agent_review | owner), YearMonth, SafeText, HttpsLink, ProfileVersion (readonly)
  - domain/parse.ts - parseProfileDocument(json) returning a result with canonical bytes; closed objects, limits, text, link, source and D-51 rules
  - domain/frame.ts - TonicFrame (owner, about, source from config) and parseFrame
  - domain/args.ts and domain/answers.ts - parseArgs(tool, args), then one pure answer per Tool from arguments, document, version and frame
  - domain/manifest.ts and domain/storage-keys.ts
  - test/fixtures/synthetic-profile.json - an invented person, marked synthetic
  - JSON Schema export and drift test; Glossary words
---

## Intent
Give Tonic a precise, closed model of what Stephen has made public about himself, so that every item can name where it comes from, nothing useful for social engineering can be expressed in it, only plain text with safe links can ever be served, and every Tool answer is a pure function of the published document.

## Interface

```ts
// src/domain/profile.ts (best guess)
type YearMonth = Brand<string, "YearMonth">;          // "2024-03"
type ProfileVersion = Brand<string, "ProfileVersion">; // base64url SHA-256 of canonical bytes (hashed by the shell)
type SafeText = Brand<string, "SafeText">;              // plain text, rules above
type HttpsLink = { readonly label: SafeText; readonly url: Brand<string, "HttpsUrl"> };

type Source =
  | { readonly kind: "public"; readonly link: HttpsLink }                       // professional profile, public repo, article
  | { readonly kind: "agent_review"; readonly reviewed: SafeText; readonly month: YearMonth }
  | { readonly kind: "owner" };                                                // the Owner's own statement (D-50, D-104)

interface ProfileDocument {
  readonly schema: 1;
  readonly synthetic: boolean;                 // true only for test fixtures (TON-0003 refuses to publish it)
  readonly as_of: string;                      // ISO date Stephen last reviewed it
  readonly person: { name; headline: Sourced; summary: Sourced; region?: SafeText; links: readonly HttpsLink[] };
  readonly roles: readonly Role[];             // organisation, title, start, end, summary, highlights: Sourced[], skills[], sources[]
  readonly skills: readonly SkillGroup[];      // area, items[], sources[]
  readonly projects: readonly Project[];       // name, summary, links[], skills[], sources[]
  readonly review_findings: readonly ReviewFinding[]; // statement, area, sources[] (agent_review)
  readonly contact: readonly HttpsLink[];      // links only (D-51)
}

type Sourced = { readonly text: SafeText; readonly sources: readonly Source[] };

type ParseResult = { ok: true; document: ProfileDocument; canonical: Uint8Array }
                 | { ok: false; error: { path: string; rule: string; sample: string } };

function parseProfileDocument(json: string): ParseResult;
function parseArgs(tool: string, args: unknown): ParsedArgs<Args>;          // invalid_arguments before any section is read
function answer(args: Args, doc: ProfileDocument, version: ProfileVersion, frame: TonicFrame): ToolResult;
```

Limits (document size, field lengths, list lengths) are constants in the domain: they are shape rules like Counterpoint's 64 KiB manifest cap, not abuse thresholds (D-06 covers rate limits and caps).

## Notes
- The validator is the one place that decides what may be published; TON-0002 runs it again on read and TON-0003 runs it before signing. Same code, so they cannot disagree.
- Hashing is async Web Crypto, so the domain returns canonical bytes and the shell hashes them (D-30).
- How each organisation is described is Stephen's choice in the content source (D-48); the schema only says `organisation` is SafeText.
- Email and phone detection are pattern checks: they catch slips, they are not the boundary. Stephen's review before publishing is (D-51).
- The sample fixture is an invented person. No real personal detail goes in the repo (D-06).
- Counterpoint's types may change while CTR-0001 to CTR-0004 are built; survey `main` first.
- The validation approach (hand-written or a small schema library) is the plan's, with any dependency justified.

## Out of scope
Storage and the Worker (TON-0002), publishing and signing (TON-0003), search (TON-0004), structuredContent and annotations (FU-011).

## Changes during build
- The domain-only package moved from `edge/workers/motif-tonic` to `edge/packages/tonic` (`@polyphony/tonic`): the environments check treats every folder under `edge/workers/` as a Worker and refuses one without a root `wrangler.jsonc` (CI on PR #73). Orchestrator ruling (b). Paths widened to `edge/.oxlintrc.json`, whose domain rule now also allows `@polyphony/tonic`; no other rule changed. TON-0002 creates the Worker under `edge/workers/motif-tonic` and imports the package (FU-390).
