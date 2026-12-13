---
id: FU-261
picked_up_by: "MUI-0001"
status: "open"
---

CTR-0008 for MUI-0001: build every view from one template that emits the canonical prologue byte for byte (`<!doctype html>`, `<html lang="..">`, `<head>`, `<meta charset="utf-8">`, then the CSP meta tag with `default-src`, `connect-src`, `base-uri` and `form-action` `'none'` and scripts and styles by `'sha256-..'` only); inline every script and style as bare `<script>`/`<style>` with no attributes; never write `integrity` or `http-equiv` anywhere, static text and comments included (the checks are text matches and over-refuse); never write `srcdoc` anywhere either (any letter case, text and comments included): the browser decodes its value once, so encoded markup in it would hide a `<script src>` from the other checks, and the check refuses the word outright (code review round 1); compute the manifest's `sha256` with `view_digest`/`viewDigest`; use the host's theme variables with system-font fallbacks, since the host's font CSS can't load under this CSP.
