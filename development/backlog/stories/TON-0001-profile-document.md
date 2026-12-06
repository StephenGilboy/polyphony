---
id: TON-0001
context: Profile
epic: TON
title: Profile document - schema, validation and section answers
type: domain
wave: null   # after MOT-0001
branch: story/TON-0001-profile-document
model_tier: mid
paths:
  - edge/workers/motif-tonic/package.json
  - edge/workers/motif-tonic/tsconfig.json
  - edge/workers/motif-tonic/src/domain/**
  - edge/workers/motif-tonic/test/domain/**
  - edge/workers/motif-tonic/test/fixtures/**
  - edge/workers/motif-tonic/schema/**
  - GLOSSARY.md
depends_on: [MOT-0001]
decisions: [D-06, D-17, D-24, D-30, D-31, D-32, D-35, D-38, D-48, D-49]
blocked_by_oq: []
acceptance:
  - "Given the synthetic sample Profile document, when it is parsed, then every section is available and its ProfileVersion is the SHA-256 of its canonical JSON"
  - "Given the same document with its keys in a different order or different whitespace, when it is parsed, then it has the same ProfileVersion"
  - "Given a document with a field the schema does not name, at any depth, when it is parsed, then it is rejected naming the field's path"
  - "Given a role whose end month is before its start month, when it is parsed, then it is rejected"
  - "Given a parsed document, when tonic.profile is answered, then the answer holds the name, headline, summary, location and links, plus the version and as-of date"
  - "Given a parsed document, when tonic.work_history is answered, then roles come newest first, an ongoing role first of all, and since_year leaves out roles that ended before that year"
  - "Given a parsed document, when tonic.skills is answered with an area, then only that area's group is returned, and an unknown area returns an empty list rather than an error"
  - "Given a parsed document, when tonic.projects or tonic.contact is answered, then the section is returned as published"
  - "Every answer renders as one text content block holding JSON of the section, with field names, version and as_of, and nothing else"
  - "The Tool manifest is built in the domain from code: five Tools named tonic.<tool>, each requiring tonic:read, each with a closed input schema"
  - "The Profile document's JSON Schema is exported to schema/ and a test fails when it drifts from the parser"
  - "Glossary gains Profile document, Profile version, Profile section, Content source and Publish under the Profile context"
security:
  - "Given a text field containing HTML or markup tags, when the document is parsed, then it is rejected naming the field's path"
  - "Given a text field containing control characters, zero-width characters or bidirectional overrides, when the document is parsed, then it is rejected"
  - "Given a link that is not https, carries a username or password, names a port, or has an IP address as its host, when the document is parsed, then it is rejected"
  - "Given a document larger than the size limit, a field longer than its limit, or a list longer than its limit, when it is parsed, then it is rejected before any section is built"
  - "Given a document with a __proto__, constructor or prototype key, when it is parsed, then it is rejected and no object's prototype changes"
  - "Given Tool arguments with an unknown property, a wrong type, or a since_year outside a sane range, when an answer is built, then InvalidArguments is returned and no section is read"
  - "Given any rejected document, when the error is shown, then it names the path and rule and echoes at most the first 64 characters of the offending value"
  - "Given any answer, when its text is read, then it holds only fields from the published document and Tonic's fixed field names, and no sentence addressed to a model"
tasks:
  - create the motif-tonic package from development/templates/motif (domain half only)
  - domain/profile.ts - ProfileDocument and section types (readonly), YearMonth, ProfileVersion, SafeText and HttpsLink newtypes
  - domain/parse.ts - parseProfileDocument(json) returning a result; closed objects, limits, text and link rules
  - domain/canonical.ts - canonical JSON and ProfileVersion (hash passed in as a function, so the domain stays pure)
  - domain/answers.ts - one pure function per Tool from document and arguments to Answer
  - domain/manifest.ts - the ToolManifest built with @polyphony/counterpoint types
  - test/fixtures/synthetic-profile.json - an invented person, marked synthetic
  - JSON Schema export and drift test; Glossary words
---

## Intent
Give Tonic a precise, closed model of what Stephen publishes about himself, so that only well-formed plain text with safe links can ever be served, and every Tool answer is a pure function of the published document.

## Interface

```ts
// src/domain/profile.ts (best guess)
type YearMonth = Brand<string, "YearMonth">;          // "2024-03"
type ProfileVersion = Brand<string, "ProfileVersion">; // base64url SHA-256 of canonical JSON
type SafeText = Brand<string, "SafeText">;              // plain text, rules above
type HttpsLink = { readonly label: SafeText; readonly url: Brand<string, "HttpsUrl"> };

interface ProfileDocument {
  readonly schema: 1;
  readonly synthetic: boolean;                 // true only for test fixtures (TON-0003 refuses to publish it)
  readonly as_of: string;                      // ISO date Stephen last reviewed it
  readonly person: { name; headline; summary; location?: SafeText; links: readonly HttpsLink[] };
  readonly roles: readonly Role[];             // organisation is SafeText: Stephen chooses how to describe it
  readonly skills: readonly SkillGroup[];
  readonly projects: readonly Project[];
  readonly contact: readonly ContactMethod[];  // { kind: "link", link } | { kind: "email", label, address }
}

type ParseResult = { ok: true; document: ProfileDocument; version: ProfileVersion }
                 | { ok: false; error: { path: string; rule: string; sample: string } };

function parseProfileDocument(json: string, sha256: (bytes: Uint8Array) => Uint8Array): ParseResult;
function answer(tool: TonicTool, args: unknown, doc: ProfileDocument, version: ProfileVersion): AnswerResult;
```

Limits (document size, field lengths, list lengths) are constants in the domain: they are shape rules like Counterpoint's 64 KiB manifest cap, not abuse thresholds (D-06 covers rate limits and caps).

## Notes
- The validator is the one place that decides what may be published; TON-0002 runs it again on read and TON-0003 runs it before writing. Same code, so they cannot disagree.
- Choice of validation approach (hand-written, or a small schema library) is the plan's, with the dependency justified; the JSON Schema export must match whichever is used.
- How an employer or the current role is described is Stephen's choice in the content source (D-48); the schema only says `organisation` is SafeText.
- The sample fixture is an invented person. No real personal detail goes in the repo (D-06).
- Counterpoint's types may change while CTR-0001 to CTR-0004 are built; survey `main` first.

## Out of scope
Storage and the Worker (TON-0002), publishing (TON-0003), search (TON-0004), structuredContent and annotations (FU-011).
