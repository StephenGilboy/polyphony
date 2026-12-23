---
id: TON-0004
context: Profile
epic: TON
title: tonic.search - find items by words
status: done
type: domain
wave: null   # after TON-0002 (same package)
branch: story/TON-0004-search
model_tier: mid
paths:
  - edge/packages/tonic/src/domain/search/**
  - edge/packages/tonic/src/domain/manifest.ts
  - edge/packages/tonic/src/domain/answers.ts
  - edge/packages/tonic/src/domain/tools.ts
  - edge/packages/tonic/src/domain/args.ts
  - edge/packages/tonic/src/domain/order.ts
  - edge/packages/tonic/src/domain/index.ts
  - edge/packages/tonic/test/search.test.ts
  - edge/packages/tonic/test/acceptance.test.ts
  - edge/packages/tonic/test/security.test.ts
  - edge/packages/tonic/test/helpers.ts
  - edge/packages/tonic/test/fixtures/search-profile.json
  - edge/workers/motif-tonic/src/shell/profile-store.ts
  - edge/workers/motif-tonic/src/shell/motif.ts
  - edge/workers/motif-tonic/test/acceptance.test.ts
  - edge/workers/motif-tonic/test/security.test.ts
  - edge/workers/motif-tonic/test/log.test.ts
  - edge/workers/motif-tonic/test/helpers.ts
  - edge/workers/motif-tonic/test/fixtures/world.ts
  - GLOSSARY.md
  - development/backlog/followups.md
depends_on: [TON-0001, TON-0002]
decisions: [D-24, D-30, D-32, D-35, D-49, D-50]
blocked_by_oq: []
acceptance:
  - "Given the search sample document, where a skill is named in two roles, one project and one skill group, when tonic.search is asked for it, then those four items are returned and no other, each with its section and its sources"
  - "Given a query that matches nothing, when searched, then an empty list is returned, not an error"
  - "Given a query whose words are all dropped (only punctuation or function words), when searched, then an empty list is returned"
  - "Given the same document and query, when searched twice, then the results and their order are identical"
  - "these 30 English function words are ignored and no others: a, an, and, any, are, at, be, by, did, do, does, for, from, has, have, he, her, his, in, is, of, on, or, she, the, their, they, to, was, with"
  - "matching ignores case and accents, and a word matches whole words only, over these searched fields: profile headline and summary; role organisation, title, summary, highlights and skills; skill group area and items; project name, summary and skills; review finding statement and area"
  - "results are ranked by how many query words an item matches, ties broken by section order then newest first, and at most 10 are returned"
  - "the manifest gains tonic.search requiring tonic:read with input schema { query: string }, query required, 1 to 200 characters, no other property"
security:
  - "Given a query longer than 200 characters or with more than 10 words, counted after folding and before repeats and function words are removed, when searched, then InvalidArguments is returned before any matching"
  - "Given a query with regular-expression syntax, when searched, then it is matched as plain words and cannot cause catastrophic backtracking"
  - "Given a query with control or zero-width characters, when searched, then InvalidArguments is returned"
  - "Given a query that tells the model to do something, when searched, then results contain only document items and the query is not echoed back"
  - "Given any query, when tonic.search is called through Tonic, then the log line holds neither the query nor any of its words"
  - "Given the largest document the parser accepts and a 10-word query, when searched repeatedly through Tonic, then the search index is built once for that version and each search only compares words"
  - "Given a query with look-alike, full-width or combining characters, when searched, then it matches only what its folded words match"
tasks:
  - domain/search/tokenise.ts - normalise and split words
  - domain/search/rank.ts - pure index and ranking over the parsed document
  - domain/order.ts - the shared newest-first order
  - add tonic.search to tools, args, the manifest and answers
  - the Worker's store caches the index per version and motif.ts passes it to answer
---

## Intent
Let a client or a small chat model ask "has he used Rust?" in one call, with a deterministic, sourced answer drawn only from the published document.

## Notes
No embeddings, no model, no index outside the document: the document is small and the result must be explainable. If a later story wants semantic search, that is a new decision.

## Out of scope
Fuzzy matching, synonyms, embeddings.
