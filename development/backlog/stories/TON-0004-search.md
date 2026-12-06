---
id: TON-0004
context: Profile
epic: TON
title: tonic.search - find items by words
type: domain
wave: null   # after TON-0002 (same package)
branch: story/TON-0004-search
model_tier: mid
paths:
  - edge/workers/motif-tonic/src/domain/search/**
  - edge/workers/motif-tonic/src/domain/manifest.ts
  - edge/workers/motif-tonic/src/domain/answers.ts
  - edge/workers/motif-tonic/schema/**
  - edge/workers/motif-tonic/test/domain/**
  - edge/workers/motif-tonic/test/fixtures/**
depends_on: [TON-0001, TON-0002]
decisions: [D-24, D-30, D-32, D-35, D-49, D-50]
blocked_by_oq: []
acceptance:
  - "Given the sample document, when tonic.search is asked for a skill named in two roles and one project, then those three items are returned, each with its section and its sources"
  - "Given a query that matches nothing, when searched, then an empty list is returned, not an error"
  - "Given the same document and query, when searched twice, then the results and their order are identical"
  - "matching ignores case and accents, and a word matches whole words only"
  - "results are ranked by how many query words an item matches, ties broken by section order then newest first, and at most a fixed number are returned"
  - "the manifest gains tonic.search requiring tonic:read with input schema { query: string } and nothing else"
security:
  - "Given a query longer than 200 characters or with more than 10 words, when searched, then InvalidArguments is returned before any matching"
  - "Given a query with regular-expression syntax, when searched, then it is matched as plain words and cannot cause catastrophic backtracking"
  - "Given a query with control or zero-width characters, when searched, then InvalidArguments is returned"
  - "Given a query that tells the model to do something, when searched, then results contain only document items and the query is not echoed back"
tasks:
  - domain/search/tokenise.ts - normalise and split words
  - domain/search/rank.ts - pure ranking over the parsed document
  - add tonic.search to the manifest and answers; schema export
---

## Intent
Let a client or a small chat model ask "has he used Rust?" in one call, with a deterministic, sourced answer drawn only from the published document.

## Notes
No embeddings, no model, no index outside the document: the document is small and the result must be explainable. If a later story wants semantic search, that is a new decision.

## Out of scope
Fuzzy matching, synonyms, embeddings.
