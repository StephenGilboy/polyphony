# Glossary

The ubiquitous language of Polyphony. Use these words, and the code identifiers beside them, in code, tests, docs and commit messages. A story that adds a concept adds its word here in the same PR. Where two meanings could collide, both are listed.

Each term belongs to a bounded context (D-31): Contract (Counterpoint), Gateway (Cadence), Access (Fermata), Profile (Tonic), Ranking (Arpeggio), Contact (Antiphon), Publishing (Fugue), Library (Repertoire), Site (Overture).

## Systems (the music names)

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Polyphony** | repo `polyphony` | The public, source-available monorepo (D-130). Holds Cadence, Fermata, Counterpoint, Overture and the public Motifs. |
| **Cadence** | Worker `cadence` | The gateway. The only public MCP endpoint. Validates the access token with Fermata, lists only the tools the token's scopes allow, and forwards each tool call to a Motif over a service binding with signed Scope claims. |
| **Fermata** | Worker `fermata` | The authorization server. Runs the email sign-in, issues and refreshes tokens, expires and revokes Grants, and records last-used times. (First sketched as "revocation" only; it owns the whole token lifecycle, see D-08.) |
| **Counterpoint** | crate `counterpoint`, npm `@polyphony/counterpoint` | The contract between Cadence and Motifs, and every access rule: Tool manifests, Scopes, Scope claims, visibility, routing, claim checks and grantable Scopes (D-24). Versioned with semver; Motifs in other repositories get it inside the Motif kit (D-405). |
| **Motif** | trait `Motif` (TS interface `MotifEntrypoint`) | One module behind Cadence: its own Worker, storage, secrets and deploy, with no public route. Public Motifs live in Polyphony; private Motifs live in their own repos and are built on the Motif kit (D-405). |
| **Motif kit** | npm `@polyphony/motif-kit`, command `motif` | The one package a Motif in another repository depends on: Counterpoint, the shared call pipeline, logging, the Stand-in Cadence and the `motif` command (D-405). Not built yet. |
| **Call pipeline** | npm `@polyphony/motif`, `motifWorker`, `MotifDefinition` | The checks every call passes before a Motif's own code runs, in one order: shape, environment and configuration, claims, Tool and Scope, the Motif's own refusals, arguments. Shared by every Motif; none holds a copy (KIT-0002). |
| **Stand-in Cadence** | `@polyphony/motif-kit/testing` | The kit's test double for Cadence on an author's machine. It uses Counterpoint's own rules and a signing key made for that run (KIT-0003). Not built yet. |
| **Tonic** | Worker `motif-tonic` | The profile Motif: answers questions about Stephen and his work history. Public scope. (Not the Rust gRPC crate `tonic`; never add that dependency.) |
| **Overture** | Worker `overture` | The chat page and the MCP connection page on stephengilboy.com (D-14). |
| **Arpeggio** | crates `arpeggio_core`, `arpeggio_wasm`, Worker `motif-arpeggio` | The ranking Motif: ranks a list of Options against a weighted Rubric with Must-haves, and says why. Public use is stateless; saved Boards are the Owner's (D-70 to D-73). |
| **Antiphon** | crates `antiphon_core`, `antiphon_wasm`, Worker `motif-antiphon` | The contact Motif, Stephen's switchboard: takes a Visitor's Message, asks back for what's missing, triages it and tells the Owner at the pace its Priority deserves (D-90 to D-99). |
| **Fugue** | crates `fugue_core`, `fugue_wasm`, Worker `motif-fugue` | The writing Motif: Stephen's Posts and Notes, which readers' agents follow and answer. Hate and spam are dropped; constructive Responses are collected; only Responses Stephen features, with their sender's consent, are ever public (D-110 to D-119). |
| **Repertoire** | crates `repertoire_core`, `repertoire_wasm`, Worker `motif-repertoire` | The lessons library Motif: the Owner's published Lessons, which any Visitor's agent can read, and the Reading room where the Owner's agents keep private Sketches and propose Lessons. Only the Owner publishes, by approving the exact text (D-343 to D-350). |
| **Echo** | Worker `motif-echo` | The stub Motif used by the walking skeleton and as the template for new Motifs. Never deployed to production. |

## Access

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Visitor** | | A person who requests access with an email address. |
| **Owner** | `is_owner`, `OwnerSubject` | Whoever deploys Polyphony (for the upstream site, Stephen); their identity is config, never code (D-104). The only Subject that may be granted Private scopes. Identified by the configured Owner SubjectId; an empty or malformed value is refused, never read as "no Owner". |
| **Subject** | `Subject`, `SubjectId` | Who a token or call acts for: a verified Subject, whose `SubjectId` is derived from the Normalised email (D-11; the email itself is not in the token), or the Chat Subject (D-198). |
| **Chat Subject** | `Subject::Chat` | The Subject of calls from the public chat, spelled `chat` on the wire; no SubjectId can equal it. Never the Owner, holds the Public scope set at most, and never reaches a call context from a token: only `CallContext::chat` makes one (D-198). |
| **Normalised email** | `NormalisedEmail`, `normalise_email` | An address trimmed and ASCII lower-cased, then validated; any non-ASCII character is refused. The only form Fermata mails, stores and derives a Subject from (D-197). |
| **Subject pepper** | `importSubjectPepper`, `deriveSubjectId` | The secret key of the HMAC that turns a Normalised email into a SubjectId. Held only by Fermata as a non-extractable Web Crypto key, imported from its one spelling, never rotated (D-142); Counterpoint sees only the digest (`subject_from_digest`), never the pepper (D-241). |
| **Subject kind** | `SubjectKind`, `subject_kind` | Whether a Grant is for a Visitor or the Owner: Owner only when the SubjectId is the configured Owner's. Decides which Grant lifetime applies. |
| **Pending owner grant** | `PendingOwnerGrant` | An Owner Grant with Private scopes that exists but is not released: the client has no code or token until the Owner enters a valid TOTP code (D-34). Expires after 10 minutes. |
| **Owner code** | `CodeDecision`, `checkOwnerCode` | A code that releases a Pending owner grant or opens the Owner's all-Grants view: a 6-digit TOTP code from the Owner's authenticator or a backup code (D-353). Five failed Owner codes in an hour lock every release for the rest of the hour (D-34). |
| **Owner alert** | `OwnerAlert` | The email Fermata sends the Owner when a Pending owner grant is created or denied. |
| **Owner alert digest** | `owner_alerts` | One mail per 24-hour Owner alert window, listing the holds and locked codes that came after the alert sent at once. |
| **Sign-in mail jump** | `isJump`, `sign_in_volume_alert` | An hour in which Fermata made at least five times as many Sign-in links as the per-email limit's count, whatever that limit's window, and never fewer than a fixed floor. The hourly cron mails the Owner about one, at most once a day per environment. |
| **TOTP code** | `TotpStep` | The 6-digit code from the Owner's authenticator app, one per 30-second step. |
| **Backup code** | `BackupCode` | One of ten single-use offline codes that can stand in for a TOTP code (D-36). |
| **Backup set** | `owner_backup_sets` | The ten backup codes Fermata made at once; only the Owner's live set works, and a new set replaces it whole (D-353). |
| **Authenticator enrolment** | `owner_totp_enrolments`, `LiveEnrolment`, `OwnerTotpSource` | A TOTP secret Fermata holds for the Owner, sealed under a key only Fermata has. It is Pending when made, Live once the Owner confirms a code from it, and Replaced when a newer one goes Live. A Live enrolment made over the current deploy secret checks Owner codes in its place; a newer deploy secret from the bootstrap outranks it (D-374). |
| **Re-enrolment** | `startEnrolment`, `confirmEnrolmentRoute`, `/oauth/grants/authenticator` | The verified Owner replacing the authenticator on the Grants page: a fresh Owner code (TOTP or backup) starts a Pending Authenticator enrolment shown once, and a code from it within 10 minutes makes it Live, replacing the old one; begun with a backup code, it also makes a new backup set. The Owner is emailed at once (D-374). |
| **Lockdown** | `LockdownState`, `lockdown_events` | The state the panic button sets: Cadence refuses every call with a token, Fermata issues nothing, and no Grant made at or before its start ever works again, until the Owner clears it with a code (D-37). It is the newest row of Fermata's `lockdown_events` in D1 (D-360). |
| **Lockdown mark** | `lockdown_mark`, `lockdownMark` | The id of the latest Lockdown's `on` row, read when Lockdown was found off. Work that carries a mark makes a Grant only while that mark is still the latest, so work begun before a press never finishes after it (D-360). |
| **Forget me** | | A Visitor's one-step erasure of their email and Subject records (D-39). |
| **Retention run** | `retentionRun`, `retention_cutoff`, `subject_forgettable` | The part of Fermata's hourly cron that deletes what D-39's table says is due, by key and a batch at a time, from Counterpoint's cutoffs; it writes no Audit entry (D-364). |
| **Sign-in link** | `SignInLink`, `sign_in_link_state`, `consumeSignInLink` | The one-time link Fermata emails after a Turnstile-checked request. Single use, short-lived: usable only from its creation until its configured life after, and only unused (D-240). Its record keeps the token's keyed hash and its creation time, never an expiry; single use is one guarded consume in D1, and a used link answers the same as an unknown one (D-245). |
| **Link state** | `LinkState` | Where a Sign-in link stands: Usable, Used or Expired. |
| **Lifetimes** | `Lifetimes`, `check_lifetimes` | The four configured lives (Sign-in link, Access token, a Visitor's Grant, the Owner's Grant), deploy config never in the repo, checked against Counterpoint's bounds (D-240). |
| **Grant** | `GrantId`, `grant_expires_at`, `may_refresh` | One authorization of one MCP client for one Subject, with a Scope set and an expiry fixed when it is made by its Subject kind. What a person sees as "a connection" and can revoke. Tokens hang off a Grant; it may be refreshed only while an Access token could still be issued for it. |
| **Access token** | `AccessToken`, `access_token_lifetime` | Short-lived bearer token an MCP client sends to Cadence. Bound to Cadence's URL as its audience. Lives its configured life or what is left of its Grant, whichever is shorter. |
| **Refresh token** | `RefreshToken` | Longer-lived token the client trades for new Access tokens until the Grant expires or is revoked. |
| **Revocation** | audit entry `revoked` | Ending a Grant before its expiry. Takes effect on the next call (D-09). |
| **Audit log** | `AuditEntry` | Fermata's append-only record of Grants being granted, refreshed, revoked and expired, and of Owner grants being requested, released, denied or expired (D-26, D-34). Not the Grant's state; the OAuth library's record is. Holds SubjectIds, never emails; storage itself refuses to update, replace, back-date or delete an entry younger than a year (D-245). |
| **Audit event** | `AuditEvent` | The name of what an Audit log entry records, from a closed list: `granted`, `refreshed`, `revoked`, `expired` (D-26); `owner_grant_requested`, `owner_grant_released`, `owner_grant_denied`, `owner_grant_expired`, `owner_totp_failed` (D-34); `owner_backup_code_used`, `owner_backup_set_made` (D-36); `grants_session_started`, `revoked_by_owner` (D-325, D-326). A story that needs a new one adds it with the fields it needs. |
| **Last used** | `last_used_at`, `last_used_due`, `recordLastUsed` | When a Grant's tokens were last accepted by Cadence. Shown to the Grant's Subject and the Owner. Written at most once a minute (D-09): due when nothing was written, the last write is a minute or more old, or the last write is after now. Recorded only for a Grant Fermata made, and never moved earlier (D-245). |
| **Public scope** | `ScopeSet::public()`, `Scope::is_public` | A Scope anyone may be granted; the Public scope set holds every one. |
| **Private scope** | `Scope::is_private` | A Scope only the Owner may be granted. |
| **Scope policy** | `scope_policy`, `SCOPE_POLICY`, `Reach`, `Effect` | Counterpoint's one reviewed table of every Motif's Scopes: Public or Private (Reach), read or write (Effect). A Scope it doesn't list is neither and never grantable. Only Scopes of live Motifs are offered, granted and accepted (D-379); `cadence` is always live. |
| **Write Scope** | `Effect::Write` | A Scope that lets its holder change something; the Chat model Scope set holds none. |
| **Grantable Scopes** | `grantable_scopes`, `check_held_scopes` | The Scopes a Subject may hold: the Public scope set, plus every Private scope for the Owner. |
| **Granted Scopes** | `grant_scopes` | What a Grant gets: the Scopes asked for intersected with the Grantable Scopes; anything else is left out silently. |
| **Scope request** | `ScopeRequest`, `split_scope_request` | A client's OAuth `scope` parameter, split into Scopes and OAuth-level tokens. One naming no Scope asks for the Public scope set (D-195). |
| **OAuth-level token** | `OAUTH_LEVEL_TOKENS` | A token in a scope request that isn't a Scope and is passed to the OAuth layer as a flag: a closed list, today only `offline_access`. |
| **OAuth issuer** | `FERMATA_ISSUER`, `oauthIssuerUrl` | Fermata's issuer in one environment, `https://<host>/oauth` (D-255): the value its metadata names byte for byte, at `/.well-known/oauth-authorization-server/oauth`. Not Cadence's Issuer (Scope claims). |
| **TokenAuthority** | `TokenAuthority`, `validateToken`, `TokenAnswer` | Fermata's named entrypoint that only Cadence's service binding reaches (B4): answers an Access token with its SubjectId, Grant id, Scopes and expiry, or one refusal, and records Last used. It has no route. |
| **Sign-in seam** | `SignIn`, `signIn` | Where `/oauth/authorize` hands a validated request to the sign-in step. Until FER-0003 its production module refuses every authorization with a fixed answer; tests use the testkit's. |
| **Client label** | `clientLabel` | An MCP client's name as the client gave it, shown at sign-in and kept in the Audit log as plain text; a client with none, one nobody can see, one on more than one line, or one the Audit log can't hold, is refused before sign-in. |
| **End entry** | `endEntry`, `audit_log_one_end` | A Grant's `revoked`, `revoked_by_owner` or `expired` Audit entry: written only when the request in hand proves it, and at most once per Grant (D-255). |
| **Grants page** | `grantsView`, `renderGrants` | Fermata's page at `/oauth/grants` where a Visitor sees and revokes their own Grants, and the Owner, after a TOTP step, everyone's (D-325, D-326). |
| **Grants link** | `grants_link_requests` | A Sign-in link whose purpose is the Grants page. A link has one purpose; a Grants link never completes an authorization (D-325). |
| **Grants session** | `__Host-fermata-grants`, `grants_sessions` | The short session a Grants link starts in the browser that asked. Absolute: it ends the Sign-in link's lifetime after it started and is never renewed or extended (D-325). |

## Contract

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Motif id** | `MotifId` | A Motif's name in the contract: 1 to 32 lower-case ASCII letters, digits and `_`, starting with a letter. Look-alikes are refused, never normalised. |
| **Tool** | `ToolName` | One MCP tool, named `<motif>.<tool>` (D-17): a Motif id, one `.`, and a tool part with the same charset. |
| **Verb** | `Verb` | What a Scope lets its holder do within one Motif, e.g. `read`. Same charset as a Motif id. |
| **Scope** | `Scope` | A named permission, `<motif>:<verb>`, e.g. `tonic:read`. Exact: no hierarchy, no wildcard. Scopes sort as their strings. |
| **Scope set** | `ScopeSet` | A set of Scopes. Allows a Scope only if it holds exactly that Scope. Written for OAuth as single-space separated Scopes; in JSON as a strictly ascending array, so one set has one spelling. |
| **Scope claims** | `ScopeClaims`, `ClaimsFields` | What Cadence tells a Motif about a call: issuer, audience Motif, Subject, Grant, Scopes (at least one, all of the audience), issue and expiry times (lifetime at most 60 seconds), request id, and the Named call they are for (D-409). Signed by Cadence's Claim signing key, verified by the Motif. |
| **Named call** | `NamedCall`, `CallDigest` | The one call Scope claims are for (D-409): the Tool's name, one of the audience Motif's, and the digest of its Call texts. A Motif compares both with what it received before it parses anything; a difference is `WrongCall`, which the caller sees as any other refusal. The digest is never logged. |
| **Call texts** | `CallTexts`, `MAX_CALL_TEXT_BYTES`, `ReceivedCall` | What Cadence sends a Motif beside the claims and the Tool's name, exactly as sent: the arguments, the client's capabilities, `requestState` and `inputResponses`; an absent one is not an empty one. Hashed together as one SHA-256, never parsed for it; at most 2 MiB together. |
| **Signed claims** | `SignedClaims` | Scope claims on the wire: `scope-claims-v1.<key id>.<payload>.<signature>`, payload the canonical JSON (sorted keys, no whitespace) and signature the Ed25519 signature, both unpadded base64url; at most 4 KiB. |
| **Signing input** | `SigningInput` | The bytes a claims signature covers: everything before the last `.`. What Web Crypto signs and verifies at the edge. |
| **Verified claims** | `VerifiedClaims` | Scope claims that passed verification. Only verification makes them, and only they can authorize a Tool call (`authorize_call`). |
| **Issuer** | `Issuer` | Cadence's canonical MCP URL in one environment, as named in Scope claims. Compared byte for byte, never normalised. |
| **Key id** | `KeyId` | The name of one claim key, carried in Signed claims so several keys can be live during rotation. |
| **Claim signing key** | `SigningKey` | Cadence's Ed25519 secret for signing Scope claims, with its Key id. Never printed. |
| **Verifying key set** | `VerifyingKeySet` | The public keys a Motif trusts for one Issuer, by Key id. Refuses weak, non-canonical and mixed-order keys, so lax and strict verifiers agree. |
| **Tool spec** | `ToolSpec` | One Tool in a Tool manifest: name, description, input JSON Schema and the Scope a caller needs, which belongs to the Tool's own Motif; optionally the view it opens (`ToolUi`) and its Tool annotations. |
| **Tool manifest** | `ToolManifest` | A Motif's list of Tool specs, plus the Contract version it was built against, and its Motif views. Every Tool is named under the manifest's Motif, once; every view is under it, listed once and named by a Tool. |
| **Release file** | `release.json`, `Release`, `checkRelease` | What a release of a Motif from another repository asks for: its name and version, its Tool manifest, its Scopes with their effects, storage, timers, addresses, links, bundled packages and files with their hashes. The only thing approval and updates read; the SHA-256 of its exact bytes is the release's **fingerprint** (D-406). One judge reads it, for the author's tools and for Polyphony, and refuses anything it doesn't fully understand (KIT-0001). No approval reads it yet. |
| **Refused characters** | `refused::REFUSED` | Characters a Tool description or input schema may not hold: invisible, bidi, variation-selector, tag and control characters (one table, from Unicode). |
| **Tool result** | `ToolResult` | What a Motif returns for a Tool call: `ok` with text content, `err` with a code and message, or `input_required` with forms for the person (CTR-0010). |
| **Input-required result** | `ToolResult::InputRequired`, `InputRequired`, `check_input_required`, `mcp_input_required` | A Tool result asking the person for one to four forms before the Tool completes (MCP 2026-07-28 Multi Round-Trip Requests). Checked as it is read: flat fields, bounds, no link, control or bidi text, within `MAX_INPUT_REQUIRED_BYTES`; Counterpoint alone renders it as MCP's `InputRequiredResult`. Cadence passes it on only to a 2026-07-28 client whose request declares form-mode elicitation; any other client, and the public chat, gets the plain refusal "This tool needs a client that can show forms." (CAD-0012). A Panel never shows one (`PanelAnswerRefusal::InputRequired`). |
| **Form request** | `FormRequest`, `FormField`, `ChoiceOption`, `FormRefusal` | One form in an Input-required result, under its `InputKey`: a message and named fields (boolean, integer within the JavaScript safe range, bounded string, or titled single choice), each with a title. With no fields it asks for a plain yes or no, and only an accept that holds nothing is a yes (FUG-0018). A form that breaks a rule is refused with a fixed `FormRefusal`, never its text. |
| **Request state** | `RequestState` | The opaque handle a Motif puts in an Input-required result and the client sends back on the retried call: 1 to 512 printable ASCII bytes. The Motif treats it as attacker-controlled. |
| **Retried call** | `read_retry`, `RetryInput`, `ElicitResponse`, `check_answers`, `Answers` | The client's second call of a Tool that answered with an Input-required result: the same arguments plus the person's answers by key and the Request state. Unknown keys and entries that aren't form answers are dropped; an accepted answer is checked against the form the Motif built from its own state, giving `accepted` (only the form's fields), `declined`, `cancelled`, `missing` or `invalid`. Cadence routes it like any call (the Tool it names, fresh claims for whoever calls now) and hands its `requestState` and `inputResponses` to that Motif unchecked, as `call`'s fifth and sixth arguments (CAD-0012); the Motif does every check. |
| **Contract version** | `ContractVersion`, `CONTRACT_VERSION` | The Counterpoint semver a manifest declares. Two Contract versions are compatible when they are in the same compatibility class: equal major from 1.0, equal major and minor for 0.y, identical for 0.0.z. The rule is symmetric (not Cargo's one-way caret). Cadence refuses a Motif whose version is not compatible with its own, or is before 0.2.2 (`NAMED_CALL_SINCE`), a floor inside the class: from there on a Motif reads claims that name their call, and no others are made (D-409). The floor is its own constant, so a new Contract version doesn't move it. |
| **Visible tools** | `visible_tools`, `view_scopes`, `resolve_view` | The Tools a Scope set may see: from manifests with a compatible Contract version that isn't below the floor, whose required Scope the set allows, in Tool name order. A Scope set may read a Motif view only if it sees a Tool that names it (`view_scopes` gives those Tools' Scopes); every other read, of a missing, malformed or another Motif's view included, is the same `UnknownView` (D-62). |
| **Motif view** | `ViewUri`, `ViewSpec` | An MCP Apps view a Motif offers for its Tools: one HTML page at `ui://<motif>/<view>` (both parts with the Motif id charset, never normalised), listed in its Tool manifest with its View digest and named by at least one Tool's `ui` reference. |
| **View digest** | `view_digest`, `Sha256Digest` | The SHA-256 of a view's HTML, pinned in the Tool manifest (so it is in the Manifest digest). Served HTML must match it byte for byte. |
| **UI resource** | `UiResource`, `check_ui_resource`, `MAX_UI_RESOURCE_BYTES` | What a Motif returns when a view is read: `text/html;profile=mcp-app` HTML within the size limit, declaring no domain or permission, starting with the fixed prologue whose CSP meta tag allows nothing but hashed scripts and styles (D-63), no script attributes, for exactly the view asked for, and matching its View digest. Checked by Counterpoint every time, never trusted. |
| **App-only Tool** | `Visibility::App` | A Tool whose `ui` Visibility is `app`: the host shows it to the view, not the model. Visibility (`model`, `app` or the default `both`) never changes who may see or call a Tool (D-63). |
| **Tool annotations** | `ToolAnnotations` | MCP's hints on a Tool (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`): passed through, never read by an access rule (**May write** reads two of them, and grants nothing). Read-only and destructive together are refused; any other annotation is refused until the contract adds it. |
| **May write** | `ToolSpec::may_write`, `may_write` in `BoundMotifs.route`'s answer | Whether calling a Tool may change something (D-404): its `readOnlyHint` first, then its `destructiveHint`, then its required Scope's effect, a Scope the policy doesn't list counting as a write. Cadence holds such a call to its end, for about 30 seconds at most, and tells the client its timeout may have gone through. Never an access rule. |

## Gateway

Cadence's rules for one Tool call (D-31). Pure functions in Counterpoint (D-24); Cadence only reads, calls and writes.

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Tool call** | `ToolCall` | One invocation forwarded from Cadence to a Motif. |
| **Binding name** | `motif_for_binding` | The name of a Motif's service binding in Cadence: `MOTIF_` and the upper-case form of the Motif id, exactly (`MOTIF_ECHO` is `echo`). Any other spelling is refused, never normalised; `MOTIF_CADENCE` is refused because `cadence` is Cadence's own (D-61). |
| **Bound Motifs** | `BoundMotifs` | The Motifs Cadence can route to, each with the one Tool manifest it accepted: its Motif must be the binding's, its Contract version compatible and not below the floor, its Motif id not already bound. A refused manifest skips that Motif only (D-60). |
| **Route** | `BoundMotifs::route` | Finding the bound Motif and Tool spec for a Tool name: the Motif id before the dot (D-17), then the Tool in that Motif's accepted manifest, both exact. An unbound Motif and an unlisted Tool get the same answer, `UnknownTool`. |
| **Call context** | `CallContext` | What Cadence knows about a call before issuing claims: its Issuer, the token's Subject, Grant and Scopes, and the request id. Never the client's token itself. |
| **Allowed call** | `AllowedCall`, `claimsFor` | A Tool call that passed Cadence's checks, before its Call texts are known: the Motif, the Tool, and all its claims will say but the Named call. It isn't claims and can't be signed; Counterpoint makes the claims from it and the texts Cadence is about to send. |
| **Claims for a call** | `BoundMotifs::claims_for_call`, `AllowedCall::claims_for`, `CLAIM_LIFETIME_SECS` | The Scope claims Cadence issues for one Tool call: after routing (`UnknownTool`) and the Scope check (`ScopeNotGranted`, naming the required Scope), audience the routed Motif, the Tool's required Scope and no other the token holds, lifetime 30 seconds, and the Named call (D-409). |
| **Motif registry** | `Registry`, `MAX_HISTORY` | The snapshot Cadence stores of every Motif's health: a version that increases on every change, each Motif's state, and the most recent transitions. Holds codes, Motif ids, digests and times; never a Subject or a Grant. Cadence stores, beside it, the text of each Motif's last accepted manifest (judged by Counterpoint before it is stored, D-392). A Motif absent from it is not routable (D-160). |
| **Registry snapshot** | `SnapshotUse`, `BoundMotifs::from_snapshot` | An isolate's copy of the Motif registry and the accepted manifests it carries, with when it was read: fresh, stale or unusable by the Health policy's times, and the only source of the isolate's routing table (D-392). |
| **Own Tool** | `OwnTools` | A Tool Cadence answers itself, under the reserved Motif id `cadence` (D-61). Checked by the same rules as a Motif's Tool, but with no binding and no claims. Today there is one: `cadence.motifs`. |
| **Motif status** | `MotifStatus`, `motif_status_for`, `cadence.motifs` | A Motif's state and when it last changed, for each Motif the caller can see. With `cadence:read_private`, every Motif, with reason, manifest digest and recent transitions. |
| **Owner switch** | `OwnerSwitch`, `motif-switch.sh` | How the Owner Disables or Enables one Motif: a command run with their own Cloudflare login, reaching the Motif registry through an entrypoint no route or Worker has. |
| **Motif state** | `MotifState` | Online, Degraded, Offline or Disabled (D-60). Disabled is the Owner's and only the Owner's Enable moves it. |
| **Probe** | `judge_probe`, `ProbeOutcome` | Cadence asking a Motif for its Tool manifest. Its answer is judged by Counterpoint: accepted with a digest, or failed or refused with a reason code, never the Motif's text. |
| **Health policy** | `HealthPolicy` | Every health threshold and time (failures to open, successes to close, probe timeout and slow time, isolate breaker, snapshot ages), from config; zero or inverted values are refused. |
| **Transition** | `Transition` | A change of a Motif's state, or an accepted manifest whose digest changed (`manifest_changed`), with its reason code and, for the Owner, how they acted. |
| **Circuit breaker (isolate breaker)** | `IsolateBreaker`, `breaker_step`, `breaker_allows` | One isolate's own breaker per Motif: transport failures and timeouts in a row open it, and it refuses that Motif's calls until its cool-down ends or a newer registry snapshot arrives. Answered calls, Tool errors included, never count. |
| **Manifest digest** | `ManifestDigest`, `Sha256Digest` | SHA-256 of a Tool manifest's canonical JSON (keys sorted, no whitespace). It shows a changed definition, not a changed implementation behind the same definition. |
| **Routable** | `routable`, `visible_tools_available` | Takes calls: Online or Degraded. Health only ever takes Tools away from what a Scope set already sees. |
| **Call check** | `BoundMotifs::check_call` | The one ordered check for a call (D-60): Lockdown, unknown Tool, Scope, then availability (`RegistryUnavailable`, `MotifUnavailable`), then the Allowed call. |
| **Protected resource metadata** | `protectedResourceMetadata`, `METADATA_PATH` | The public JSON document at `/.well-known/oauth-protected-resource/mcp` that tells an MCP client with only the MCP URL where to get a token: the resource (Cadence's MCP URL), this environment's Fermata as its one authorization server, the Public Scopes and header-only bearer tokens (RFC 9728, D-290). |
| **Bearer challenge** | `missingTokenChallenge`, `refusedTokenChallenge`, `insufficientScopeChallenge` | The `WWW-Authenticate` header on Cadence's 401 and 403: with no token, where the metadata is and which Scopes to ask for; with a refused token, one `invalid_token` whatever the reason; with a missing Public Scope, `insufficient_scope` naming it (D-290). |

## Profile

Tonic's words (D-31, D-48 to D-51, TON-0001).

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Profile document** | `ProfileDocument`, `parseProfileDocument` | What the Owner has chosen to publish about their work: person, roles, skills, projects, review findings and contact links. Closed at every depth, plain text and https links only, no email address or phone number anywhere (D-49, D-51). Every item names its Sources. |
| **Profile version** | `ProfileVersion` | base64url SHA-256 of a Profile document's canonical bytes (keys sorted, no white space). Every answer names the version it came from. |
| **Profile section** | `tonic.profile` ... `tonic.contact` | One part of the Profile document as one Tool answers it: profile, work history, skills, projects, review findings or contact. |
| **Search result** | `tonic.search`, `searchIndex`, `rank` | One row of a `tonic.search` answer: `{section, item}`, an item that holds at least one of the query's words, rendered exactly as its section's Tool renders it (a profile field as `{field, text, sources}`). Plain word matching: folded case and accents, whole words, 30 fixed function words ignored, at most 10, most words matched first (TON-0004). |
| **Source** | `Source` | Where an item comes from (D-50): a public link, an agent review of the Owner's private work (what kind of work and the month, no link), or the Owner's statement. A role, project or skill group needs a public one. |
| **Owner's statement** | `Source` `owner` | A Source that is only the Owner's word. Answers attribute it as "{owner}'s own statement", the name from config (D-104). |
| **Review finding** | `ReviewFinding` | Something agent reviews of the Owner's private work found, with only agent-review Sources. Answers attribute each as "agent reviews of {owner}'s private work have demonstrated this". |
| **Draft** | `profile/draft`, `tonic.draft_profile`, `tonic.show_draft` | The one Profile document the Owner is working on, stored by Tonic after the parser and both nets accept it, with its diff against the current version. Never served to anyone through `tonic:read` (TON-0007). |
| **Publish** | `tonic.publish_profile` | The Owner's Tool that checks the draft's bytes again, signs them with Tonic's own key and makes them the current Profile version (TON-0007, D-351). |
| **Current pointer** | `profile/current`, `parsePointer`, `pointerSigningInput` | Which Profile version Tonic serves: `{environment, version, kid, signature}`, signed with a Publish key over its own label, the environment and the version, so it can't stand in for a version's signature or serve another environment (D-48, TON-0002). |
| **Publish key** | `TONIC_SIGNING_KEY`, `PUBLISH_VERIFYING_KEYS`, `versionSigningInput` | The Ed25519 key Profile versions and the Current pointer are signed with: the deploy's generated `tonic-profile` pair, Tonic's own (TON-0007, D-351). Only the Owner's publish and rollback Tools sign with it; it never verifies claims, and anything not signed by a verifying key is never served. |
| **Pointer history** | `profile/history`, `reconcileHistory`, `planPrune` | Tonic's record of when each Profile version was current, so pruning deletes a version 90 days after it stopped being current and never the current one. Unsigned and never read to serve (D-232). |

## Ranking

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Rubric** | `Rubric` | What matters, written down: Criteria with weights, and Must-haves. Its canonical JSON is hashed into a Rubric version. |
| **Rubric version** | `RubricVersion` | base64url SHA-256 of a Rubric's canonical bytes. Every Ranking names the Rubric version that produced it. |
| **Criterion** | `Criterion`, `CriterionId` | One thing that matters, with a weight 0 to 100. Either Judged or Numeric. |
| **Judged criterion** | `Criterion::Judged` | A Criterion scored 0 to 5 by the caller's model or a person, with a one-line meaning of a 5. |
| **Numeric criterion** | `Criterion::Numeric` | A Criterion computed from one of the Option's whole numbers, linear between `zero_at` and `five_at`, clamped. Never judged. |
| **Must-have** | `MustHave`, `MustHaveId` | A rule an Option must meet: a minimum Criterion score, or a bound on a number. Decides the Tier, not the Total. |
| **Option** | `RankOption`, `OptionId` | One thing being ranked: a label, an optional https link, whole numbers and Criterion scores. (`RankOption` because `Option` is Rust's.) |
| **Criterion score** | `CriterionScore` | A whole number 0 to 5 for one Option and one Criterion, with optional Evidence, a Guess flag and who set it. |
| **Evidence** | `Evidence` | A short quote from the Option's own text that supports a Criterion score. |
| **Guess** | `guess` | A Criterion score given without Evidence. Counted and shown, never hidden. |
| **Set by** | `SetBy` | Who gave a Criterion score: `agent` or `person`. A person's score wins and is never overwritten by a later proposal. |
| **Points** | `Points` | A Criterion score in whole hundredths, 0 to 500: 100 × a Judged score, or a Numeric criterion's computed value. |
| **Total** | `Total` | Σ(weight × Points) ÷ (5 × Σ weight), 0 to 100, an exact rational; shown to one decimal. |
| **Tier** | `Tier` | Passing (every Must-have met), Unknown (none failed, some lack data) or Failing. A higher Tier always ranks above a lower one. |
| **Ranking** | `Ranking` | The Options in order, each with its place, Tier, Total, failed and unknown Must-haves, missing Criteria and Guess count. |
| **Explanation** | `Explanation` | One Option's breakdown: each Criterion's score, weight, contribution, Evidence and Guess flag, and each Must-have's result. |
| **Board** | `Board`, `BoardId` | One decision: a Rubric with its Options and scores, a title, a revision and a Visibility. Kept in Arpeggio's D1; only the Owner writes (D-71, D-72). |
| **Visibility** | `Visibility` | Whether a Board is public (any Visitor may read its Public view) or private (only its owner sees it). New Boards are private. |
| **Public view** | `BoardView::Public` | What a Visitor sees of a public Board: Rubric, Ranking and Explanations, never Option notes. |
| **Try-your-own** | `arpeggio.rank` | Ranking a Rubric and Options the caller sends in the call. Nothing is stored. |
| **Source line** | `ABOUT` | The fixed sentence and repository link on every public answer (D-75, worded by D-130). |

## Site

Overture's words (D-31, D-80 to D-89).

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Home page** | `homePage` | `/`. Leads with who the site is about, and offers the chat, connecting an AI app and plain reading (D-455). Its model and renderers are in `edge/workers/overture/src/domain/`. |
| **Headline** | `Section.name` | The words a home Page starts with as a level 2 heading. They are the top heading of `/`, with the site's name small above them (D-455). |
| **Door** | `Section.door` | One of two or more neighbouring sections that each hold one paragraph and one button. The HTML shows them side by side as ways in; the Markdown twin shows ordinary sections (D-455). |
| **Connection page** | | `/connect`. The MCP URL, per-client steps, the Scopes that exist and how the lockdown works, with the Public Tools read live (OVT-0004). |
| **Markdown twin** | `renderMarkdown` | The same page as Markdown, for agents, built from the same page model as the HTML (D-80): at the page's path with `.md` (`/index.md` for `/`, D-260) or for `Accept: text/markdown`. |
| **Page shell** | `@polyphony/site-shell` | The markup and asset contract Overture's and Fermata's pages share: the stylesheets and scripts at `/connect/assets/`, their SRI manifest and the skip link, header, main and footer every page has (D-87, D-261). |
| **Accent** | `ACCENTS` | The visitor's colour choice from the fixed set (indigo, the default, blue, sky, violet, orange), stored only in their browser (D-88). |
| **Site config** | `SiteConfig` | The deploy's values for Overture's copy and links: site name, the Owner's display name, the one-line description, links to the rest of the host, example questions, the MCP URL and the HSTS switch; never in the repo but as neutral samples (D-104, D-262). |
| **Chat** | | `/chat`. A browser conversation with a Workers AI model that reads Public Tools through PublicChat (D-82). |
| **Chat session** | `ChatSession` | What passing Turnstile once gives a chat visitor: a short-lived signed `__Host-overture-chat` cookie. Not a Grant, and carries no Scopes (D-83). |
| **Chat guard** | `ChatGuard` | Overture's Durable Object where the chat counts exactly: each redeemed Turnstile token's hash for its 300-second life, so a token starts one Chat session (OVT-0005), and the Daily cap. |
| **Chat turn** | `takeTurn` | One visitor message and its answer, `POST /chat/turn`: every limit and the Daily cap are checked before each model call (OVT-0005). |
| **PublicChat** | `PublicChat` | Cadence's RPC entrypoint for Overture, whose Scope set is always the Public scope (D-82). |
| **Model list** | `MODEL_LIST` | The models the chat offers: callable Workers AI models and disabled entries for other providers (D-85). |
| **Daily cap** | `DailyCap` | The per-model limit on chat requests and tokens per day, held in a Durable Object counter (D-29, D-83). |
| **Page registry** | `pageRegistry` | The list a Worker exports of every HTML page and view it serves, each marked page or view, with its title and sample page models, so the a11y testkit checks each one; a page left out fails the gate (D-121). |
| **Announcement** | | Something a screen reader says because a live region changed. The chat makes one per Tool call and per finished paragraph, never per token (D-122). |
| **Focus indicator** | | The one outline style that shows which control has keyboard focus, from tokens, meeting WCAG 2.4.13 and 1.4.11 (D-124). |
| **Composed page** | `composePage` | A page made of the Spine, the page's own Blocks and Panels, rendered by Overture for one Viewer (D-381, D-382). |
| **Spine** | `connectSection`, `placedPart`, `siteFooter` | What every page shows from Overture's own config, needing no Motif: site name, MCP URL, chat link, status link, footer and legal links (D-384). |
| **Panel** | `Panel` | One part of a Composed page showing one Motif read, or an Overture part (`site.*`). A Panel the Viewer can't see is absent, not hidden (D-382). |
| **Panel kind** | `PanelKind`, `PanelVocabulary`, `PanelArgs`, `check_page_blocks` | An entry in Counterpoint's closed list (`data/panels.json`): the Motif, the one read Tool (a Public read Tool only), its argument bounds, its answer's shape, item and byte caps, and how many items it shows. A Panel Block names a kind and its arguments exactly; nothing is normalised (D-382, CTR-0009). A **page source** kind (`is_page_source`, `fugue.page`) reads a whole Page and is never a Panel Block (`SourceKind`), so Pages never nest; Overture reads one through Cadence's `readSource`, planned by `plan_page_source` (D-393, CAD-0011). |
| **Viewer** | `Viewer`, `ViewerTier`, `plan_page`, `PagePlan` | Who a page is rendered for, as a Scope set computed inside Cadence and a tier (public, later the Owner); never sent by Overture or the browser (D-386). Built only in Rust (`Viewer::public()`, narrowed never widened); `plan_page` keeps only the Panels it can see whose Motif is live (CTR-0009). |
| **Page read** | `readPage`, `PageReadAnswer` | Cadence's one call for a page's Panels (Overture only): it plans the Page for the public Viewer, reads the kept Panels from their Motifs within the page's deadline, and answers the plan, each Panel's read result with a fixed code, each Motif's state and Lockdown. Its Grant is `page`; pages have a limit of their own, `PAGE_LIMIT` (CAD-0011, D-394, D-442). |
| **Copy** | `copy_key`, `CopyKey`, `CopyStore` | Overture's last good answer for a Panel, keyed by Panel kind, arguments and Viewer tier, public tier only; shown with an "as of" time when stale, never under Lockdown or for a Disabled Motif (D-384). |
| **Resting** | `RestingKeys`, `RestingTables` | A Copy key one of Overture's isolates won't read again yet: for the retry time after a failed read, and while one request holds the key to try it. Its Panel shows its Copy, or the Fallback note (OVT-0010). The home page's keys rest apart from the other pages' (D-442). |
| **Panel answer** | `check_panel_answer`, `PanelAnswer`, `PanelAnswerRefusal` | A Motif's answer to a Panel's read, accepted only in its kind's shape under its caps, with its items cut to the kind's show count; a refusal is a fixed code, never the answer's text. Fugue's not-found answer (an ok result) is the refusal `not_found` (CTR-0009). |
| **Panel outcome** | `panel_outcome`, `PanelOutcome`, `ReadResult`, `PanelOn` | What a kept Panel shows: Fresh, Stale with its age, the Fallback note, its empty text, nothing with its Copy deleted (Withdrawn), or nothing (Dropped), from the read's result, its Copy, its Motif's state and Lockdown from this request, the Viewer tier and where it is shown (D-384). |
| **Panel policy** | `PanelPolicy` | How long a Copy is fresh and how long it may be shown at all, from config; never a constant in the crate (D-384). |
| **Fallback note** | | The one line a Panel shows when it has no answer and no Copy, naming what is missing and linking to the Status page (D-384). |
| **Status page** | | `/status`: each Motif the Viewer can see and its state, from `cadence.motifs`, plus whether the gateway answered and whether the site is paused (D-385). |

## Contact

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Message** | `Message`, `MessageRef` | What a sender wants Stephen to know: free text, their stated name and optional organisation and role, a Category they picked, any timing, and an optional Reply contact. Owned by the sender's Subject. Its reference is random and is what the sender and the Owner use to name it. |
| **Sender** | `Sender` (`Verified`, `Chat`) | Who sent a Message: a verified Visitor's SubjectId, or a chat visitor keyed by their hashed chat session (chat sends arrive with FU-764). |
| **Stored Message** | `StoredMessage`, `store_message`, `read_stored_message` | A Message with its Sender and Confirmation, as the canonical bytes Antiphon keeps. Read back exactly, without the Vocabulary, so a later change to the Vocabulary never changes or breaks a Message already sent (ANT-0002). |
| **Stored triage record** | `StoredTriage`, `store_triage`, `read_stored_triage` | What Triage decided for one Stored Message (the Triage result without model text, the Fit hint result, the sender facts, the policy and the Decision), as canonical bytes. Read back only bound to that Message and only if the core would write exactly those bytes again, so the Priority can't be edited outside the core (ANT-0002). |
| **Stated** | `Stated<T>` | A value the sender typed about themselves (name, organisation, role). Always shown labelled as stated, never as fact. |
| **Intake** | `antiphon.intake`, `Intake` | Checking a partial Message and returning what is still missing: first the Categories to choose from, then the chosen Category's Intake form and its open Fields. Stores nothing. |
| **Gap** | `Gap` | One open question Intake answers: a Message key or a Field still to fill, and why (missing, or not a Reply contact). |
| **Confirmed** | `Confirmation` | A Message the sender accepted (and may have edited) in their own client's elicitation form before it was stored (D-92). Otherwise `unconfirmed`. Shown to the Owner; never raises a Priority cap. |
| **Unverified** | | A Message sent through the chat, whose sender gave no email (D-97). |
| **Acknowledgement** | `Acknowledgement` | The fixed answer to a send: delivered, its reference, a person reads every Message, no reply time promised (D-104). |
| **Claim** | `ConfirmClaim` | What a confirmation's signed `requestState` binds: the Sender, the Category and form revision, the Message hash asked about, a nonce and an expiry. Accepted once (FU-765). |
| **Duplicate key** | `DuplicateKey` | The sender and the Message's normalised text, hashed: a second send with the same key inside the duplicate window raises the first Message's count instead of storing another. |
| **Plain text** | `PlainText` | Text the core accepts from a sender or the Owner: no refused characters (Counterpoint's table), within its length cap. |
| **Reply contact** | `ReplyContact` | How the sender asks to be answered: an email address or an https link they chose to share. Unverified. Antiphon never sends to it (D-95). |
| **Triage** | `Triage`, `Suggestion` | Working out a Message's Category, Tags, suggested Priority, spam likelihood and machine summary. The model suggests; `antiphon-core` decides (D-93). |
| **Untriaged** | `Triage::Untriaged` | A Message whose Triage failed or wasn't run (cap reached, schema miss). Starts at Normal; a met Fit hint can raise it, never above the cap. |
| **Category** | `Category` | What kind of Message it is, from the Owner's Vocabulary. One per Message. Each has its own Intake form and Closing line (D-100). |
| **Intake form** | `IntakeForm` | A Category's Fields: what Antiphon asks for once it knows the reason. Defined by the Owner, checked in Rust, never in the repo (D-100). |
| **Field** | `Field`, `FieldId` | One question on an Intake form: label, Field kind, required or not, one line of help text. |
| **Field kind** | `FieldKind` | The closed set of answer types a Field may take, each a flat primitive MCP form elicitation can render: short text, long text, whole number, money range, date, choice, several choices, https link, yes or no. |
| **Answers** | `Answers` | A Message's checked values, Field id to value, with the form revision they were given against. |
| **Closing line** | `ClosingLine` | The Owner's fixed sentence per Category, returned with the Acknowledgement, e.g. "If it's a good fit, Stephen will be in touch." |
| **Fit hint** | `FitHint` | An Owner rule on a Field's answer that adds a Tag and may raise the suggested Priority, never above the cap (D-101). |
| **Tag** | `Tag` | A finer label from the Owner's Vocabulary. A few per Message. |
| **Vocabulary** | `Vocabulary` | The Owner's Categories (each with a default Priority suggestion, an Intake form, a Closing line and Fit hints) and Tags; set through his Tools, never in the repo (D-98, D-100). Its labels, help, options, limits and Closing lines are public, so setting it is publishing (D-446). |
| **Vocabulary revision** | `replaces`, `vocabulary_versions` | The number of a Vocabulary version, from 1. Every version is kept, so an old Message's Answers keep their labels and a change can be taken back. |
| **Public change** | `PublicChange`, `public_changes` | One thing `intake` shows that differs between two Vocabularies: where, what it said and what it says now (D-446). |
| **Priority** | `Priority` | Urgent, High, Normal or Low, plus Spam. Decides how soon the Owner hears. Triage gives the suggestion after the caps (D-93); the Owner's Correction replaces it. |
| **Priority cap** | `priority_cap` | The highest Priority a Message can have given facts Triage can't change: a Known, Recognised, first-time or Blocked sender, or a chat sender (D-102). It limits senders and the model: only the Owner's Correction goes above it. |
| **Known sender** | `Standing::Known` | A Subject the Owner has marked as someone he knows; only their Messages can be Urgent without a Correction. |
| **Recognised sender** | `Standing::Recognised` | A verified Subject one of whose earlier Messages the Owner marked handled, unless that Message's Priority in effect is Spam (D-445). Their Messages can be High. |
| **Chat model Scope set** | `ScopeSet::chat_model()` | The Public scope set minus every Scope that allows a write; what Overture's chat model can list and call (D-91). |
| **Blocked sender** | `Standing::Blocked` | A Subject the Owner has blocked. They get the same answers as anyone, and nothing they write is stored (D-444). |
| **Inbox** | `InboxEntry`, `inbox_entry` | The Owner's list of Messages, one row each. A row shows the name, organisation and role the sender stated and Triage's machine summary, never the request, the Answers or the Reply contact (D-96). |
| **Mark** | `Mark`, `marked_sender`, `antiphon.senders`, `antiphon.sender_set` | The Owner's word on a sender: Known, Blocked or none. Set through a Message and kept under its verified SubjectId; a chat sender can't be marked, because every chat visitor shares one Subject. |
| **Change record** | `changes`, `mark_changes` | One change the Owner made to a Message or a Mark: what it was, what it is, when, and through which Grant. A Message's are deleted with it; a Mark's after a year (D-448). |
| **Correction** | `StoredCorrection`, `correct`, `antiphon.triage_set` | The Owner's own Priority, Category or Tags for a Message, as canonical bytes bound to it. It wins over Triage, also when Triage finishes later, and no Priority cap applies to it. |
| **In effect** | `in_effect`, `InEffect` | The Priority, Category and Tags a Message has now, and who set each: the Owner's Correction where there is one, else Triage's Decision, else Normal and no Tags. The Category is the sender's unless the Owner corrected it. |
| **Notification** | `Plan`, `Planned` | One email to the Owner about one Message, or a Digest. Recorded so it is sent at most once. |
| **Digest** | `Digest` | One daily email listing the Normal Messages since the last one, and in flood mode or past the Urgent daily cap the High and Urgent ones too. Never Low or Spam. |
| **Flood mode** | `FloodState` | The state when Messages arrive faster than a threshold: no per-Message emails, one flood alert, Digests only (D-97). |
| **Purge** | `purge`, `retention_cutoffs` | Antiphon's daily deletion of what D-99's schedule says is due, by cutoffs from `antiphon-core`. Fermata's is the **Retention run**. |
| **Handled** | `MessageState::Handled` | The Owner has dealt with a Message. Starts its retention clock (D-99). A sender sees received, read or handled. |

## Publishing

Fugue's words (D-110 to D-119).

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Page** | `SitePage`, `PageItem`, `check_page`, `check_page_draft`, `page_document`, `page_diff`, `PublicPage`, `PageAddress`, `public_page` | An Owner-written Fugue document beside Posts: slug, title, dates, revision and Blocks (the Post's non-interactive Blocks and Panel Blocks); written, signed and versioned like a Post. Which Page holds a Slot is the signed Page index's, not the Page's (D-383, D-393). Code says `SitePage` because the Feed already has a `Page` of items. |
| **Slot** | `Slot`, `SlotChoice`, `SlotChange` | A named place Overture claims a Page for, from a closed list (`home` in v1); held in the signed Page index, at most one published Page holds each (D-383, D-393). |
| **Page index** | `PageIndex`, `accept_page_index`, `next_page_index`, `fugue-page-index-v1` | The signed list of an environment's published Pages: slug, version, revision and the Slot each holds, plus the last revision of every unpublished Page. Signed with the Post index's key pair under its own envelope tag, so neither ever reads as the other; it has its own floor (FUG-0014, D-393). |
| **Post** | `Post`, `PostSlug` | A long piece of Stephen's writing: title, summary, Tags, dates, revision and Blocks. Written as a Post draft and published through Fugue's own Owner Tools as a signed Post version (D-112, amended by D-376). |
| **Note** | `Note`, `NoteId` | A short piece of Stephen's writing, one Text block, published from his own client after he confirms it (D-112). |
| **Block** | `Block` | One part of a Post: Text, Code, Quote, Prompt or Poll. A closed set, checked in `fugue-core` (D-111). |
| **Prompt** | `Block::Prompt`, `PromptId` | A question Stephen asks readers inside a Post. A Response may name it. |
| **Poll** | `Block::Poll`, `PollId` | A question with two to six fixed choices. Each Subject has at most one Vote. |
| **Post index** | `PostIndex` | The signed list of current Posts and their versions that Fugue serves, signed together with its environment. Unpublishing removes a Post from it. |
| **Post draft** | `post_drafts`, `check_draft`, `CheckedDraft`, `fugue.draft_post`, `fugue.drafts`, `fugue.show_draft`, `fugue.discard_draft` | The one Post document per slug the Owner is working on, stored by Fugue after `check_draft` accepts it (`check_post`, the credential, run-credential and date nets), with its version and per-Block diff against the listed version. Never served through `fugue:read` (FUG-0004, D-376). Not the Profile's **Draft** (Tonic). |
| **Replaces** | `replaces`, `Rule::ReplacesStale` (`replaces_stale`) | The index generation an Owner's publish or unpublish says it builds on (0 when there is no index yet). `next_post_index` refuses the change as `replaces_stale` unless it is still the current generation, so two racing changes can't both land (FUG-0004, D-376). |
| **Restore a version** | `fugue.restore_version`, `restored_draft`, `restore_draft` | The Owner making a stored Post version of a slug (listed now, or in its history) the slug's new Post draft, checked again as a draft. Nothing is published until the Owner publishes that draft (FUG-0004). |
| **Withdraw a version** | `fugue.withdraw_version` | The Owner deleting a stored Post version that no index entry lists, with its history rows. Not **Withdraw** (`fugue.withdraw`, a sender deleting a Response) (FUG-0004). |
| **Content source** | | Retired by D-376: Posts were once to be written in a private repository and published from its CI (D-112); they are now drafted and published through Fugue's Owner Tools (see **Post draft**). |
| **Response** | `Response`, `ResponseRef` | What a reader sends about a Post or one of its Prompts: kind, text, optional stated display name and featuring consent. Owned by the sender's Subject; private unless featured (D-113, D-115). |
| **Featuring consent** | `FeatureConsent` | The sender's yes or no to Stephen showing their Response publicly. Only a yes the person gave (in their client's confirmation form, or on the chat send card) allows featuring (D-115). |
| **Acknowledgement** (Publishing) | `acknowledgement`, `Acknowledgement` | The fixed answer to `fugue.respond`: the same for every Response stored and for a duplicate, whatever moderation later decides. Unlike Contact's **Acknowledgement**, it holds no reference; a sender finds their references only through `fugue.my_responses` (FUG-0005). |
| **Pending** | `PENDING_DISPOSITION`, `pending_disposition` | The `disposition` a stored Response has until moderation decides one. Never a **Disposition**, so nothing reads it as a verdict (FUG-0005). |
| **Send log** | `sends` | One row per send (Response, Reaction or Vote) by sender key, Post and time, which the limits count. Kept one day, for the limits only; the global daily cap counts sends, not stored Responses (FUG-0005). |
| **Reservation** (Publishing) | `reserve`, `release` | One Send log row written, in the same transaction as the counts are read, before the core decides the limits; deleted again if the core refuses. Racing senders can only be refused too often, never let past a limit (FUG-0005). |
| **Withdraw** | `fugue.withdraw` | A sender deleting one of their own Responses, unfeaturing it first, in one transaction with its own duplicate key; the answer is the same fixed text whatever the reference named, and the send still counts toward the limits (FUG-0005). Not **Withdraw a version** (the Owner deleting a stored Post version). |
| **Seen** (Publishing) | `MyResponseState::Seen` | What `fugue.my_responses` shows for a Response the Owner has handled; any other listed Response shows as received. The only thing a sender learns of how a Response is doing (D-113, FUG-0005). |
| **Listing window** | `listing_window_passed`, `listing_since` | How long after arrival a Response stays listed in `fugue.my_responses`: `min(held_days, collected_days)` days, decided in the core, so whether it is listed never depends on its Disposition. The same boundary keeps a Dropped Response's text-free row until it passes (D-377, FUG-0005). |
| **Reaction** | `Reaction` | A Subject's (or chat session's) one reaction to a Post: useful, more please or disagree. Replaceable. Verified and web tallies are kept apart. |
| **Vote** | `Vote` | A Subject's (or chat session's) one choice on a Poll. Replaceable. Verified and web tallies are kept apart. |
| **Safety classifier** | | The Workers AI model that flags hate, harassment, threats and other unsafe categories in a Response. No Tools (D-114). |
| **Sorter** | | The Workers AI model, in JSON mode, that judges spam, off-topic and constructiveness and writes a one-line summary. No Tools (D-114). |
| **Moderation cap** | `moderation.daily_call_cap` | The daily limit on moderation model calls; past it, Responses are Held without a model call (D-114). Separate from the daily cap on stored Responses (`limits.daily_stored_cap`, "the inbox is full today", D-113). |
| **Disposition** | `Disposition` | What moderation made of a Response: Dropped, Held or Collected. Decided by `fugue-core` from the models' output and facts they can't change (D-114). Never shown to the sender. |
| **Dropped** | `Disposition::Dropped` | Confident hate, harassment, threats or spam. Text deleted at once; only a count and a short-lived hash remain. |
| **Held** | `Disposition::Held` | Moderation wasn't sure, failed, or was over its cap. Waits for Stephen. |
| **Collected** | `Disposition::Collected` | Clearly constructive and safe; disagreement included. |
| **Muted sender** | `MutedSender` | A Subject (or, for chat and web visitors, a chat session) whose Responses are dropped without a model call, after repeated drops or by Stephen's choice. They get the same answer as everyone. |
| **Feature** | `fugue.feature` | Stephen's choice to show a consenting Response publicly under its Post. Undone by unfeature. |
| **Feed cursor** | `FeedCursor` | An opaque signed position an agent keeps so `fugue.latest` returns only what is new since (D-116). |
| **Sender** | `Sender` | Publishing's sender of a Response, Reaction or Vote: a verified Subject, or a chat session with its hashed IP when the call came through the chat Subject. Built only by `Sender::from_call`. Not Contact's `Sender`, which is Antiphon's own type. |
| **Sender key** | `SenderKey`, `sender_key` | The one key for every stored row about a sender (limits, mutes, duplicates, Reactions, Votes): `v1:verified:<subject>` or `v1:chat:<session>`. The kind tag keeps a Subject and a chat session with the same characters apart; the chat Subject itself is never a key. |
| **Drop set** | `DropSet` | The safety classifier's category codes whose unsafe verdict drops a Response. From config; always holds the floor S1, S2, S3 and S10 (hate, threats, sexual harassment in Llama Guard 3's terms) and never S11, self-harm, which is Held (D-114, D-131). |
| **Name skeleton** | `name_skeleton` | A display name's short form: the fold, then `0`→`o`, `1`/`i`/`\|`→`l`, only letters and digits kept, `rn`→`m`, `vv`→`w`. It measures whether a protected name (from config) is long enough. Latin script only. |
| **Name forms** | `NameForms` | The two forms in which a display name is compared with a protected one, for impersonation: as the name skeleton, but with `m` written `rn` and `w` written `vv`, once with the fold's letters and once with the further look-alikes of `name_letters`. A name that holds a protected name (from config) or "a reader" in the same form is refused. Latin script only. |
| **Feed entry** | `FeedEntry` | One line of the feed log: an increasing `seq`, a feed time and an item (a Post at a feed revision, with the index generation that produced it; a Note; a newly featured Response). The Feed cursor pages over `seq`. |
| **Feed time** | `feed_at` | When an item entered the Feed: a Post's published time, or a pushed revision's updated time, clamped at append to no later than now and no earlier than the last entry (D-132). |
| **Push to feed** | `PushToFeed` | The publish command's per-revision choice whether a revised Post re-enters the Feed; the default is the required config value `feed.push_edits_default` (D-132). |
| **Index generation** | `Generation` | The Post index's number, one more than the last signed index's; each Post feed entry records it, so a page given an older index is refused as stale rather than skipping entries. |
| **Unpublished record** | `UnpublishedEntry` | What the signed Post index keeps of an unpublished Post: its last revision, feed revision and feed time, never its content. Never dropped, so a republished Post isn't new to the Feed. |
| **Featured form** | `FeaturedResponse` | A featured Response as readers see it: the stated name or "a reader", kind and text with every link and link-like token removed, cut to length, labelled as the reader's words and theirs, not under the content licence (D-115, D-119). |
| **Content licence** | `PublicFrame` | From required config, in `PublicFrame`; carried by every public answer, page and feed. Upstream's is CC BY-NC-SA 4.0 (D-119, amended by D-130; config per D-104). |
| **Public frame** | `PublicFrame`, `PublicAnswer` | The licence, licence notice, licence-request pointer, `about` sentence and `source` URL, from checked required config, that every public answer carries; a public answer can only be built with it (D-103, D-104, D-119). |
| **Fold** | `fold` | The comparison form of a text: lower case, whitespace collapsed, full-width ASCII to ASCII, combining marks dropped, precomposed Latin letters to their base letter, and a fixed table of Cyrillic and Greek look-alikes mapped. Repertoire's has a wider table too, made from Unicode's data: mathematical, circled and small capital letters, ligatures, and look-alikes from other scripts. Look-alikes of Latin letters only; not a UTS #39 skeleton. |

## Library

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Lesson** | `Lesson`, `LessonId` (`L-` and ten random lowercase base32 characters, D-352) | One published record of something learned: title, What happened, What we learned, Applies when, Themes, Basis, Evidence, Source label and dates. Never edited once published; changed only by a superseding Lesson or a Withdrawal (D-344). Always data, never an instruction (D-346). |
| **Applies when** | `applies_when` | The kind of work where an agent should read a Lesson; how a survey finds it before the agent knows its words. |
| **Theme** | `Theme`, `known_themes` | A topic a Lesson is filed under (one to three per Lesson). The list grows from published Lessons: `repertoire.themes` gives the Themes on those the caller may see, most used first, then the Owner's **Starting Themes** and security Themes (D-401). |
| **Starting Themes** | `themes` in `RepertoireConfig` | Themes the Owner's config names, listed before any Lesson uses them. Optional. The security Themes (`security_themes`) are config too, and stay fixed: a Proposal on one needs the Owner's security tick (D-401). |
| **New Theme** | `NewTheme`, `new_themes` | A Theme on a Proposal that is on no published Lesson and not in the Owner's config. The Owner's form names it with its **Close Themes** (`close_themes`: up to three known ones spelled alike or sharing a word); the lists give only its place. At most three words, and checked by both nets. It joins the list when the Owner publishes that Lesson (D-401). |
| **Basis** | `Basis` | How a Lesson knows what it says: `measured`, `observed` or `judgement`. Tells a reader how much to weigh it. |
| **Evidence** | `Evidence` | Up to five items behind a Lesson: an `https` link to a public page, or a sentence describing private evidence without identifying it. Where a link goes is its **Evidence site**. |
| **Evidence site** | `Site`, `known_sites` | Where an Evidence link goes: its host, with one leading `www.` dropped. A subdomain is a site of its own. The known ones are those published Lessons link to, then the Owner's **Starting sites**; any other is a **New Evidence site**. The Approval form has a box for each new one, and for each that no public Lesson links to yet: the Owner confirms it there by name, or the Lesson isn't published (`site_checks`). The form for widening a published Lesson has a box for each of its sites that no public Lesson links to yet (`widen_checks`). (D-451) |
| **Starting sites** | `evidence_hosts` in `RepertoireConfig` | Evidence sites the Owner's config names, known before any Lesson links to them. They need no box, and their names go through neither net. Optional (D-451). |
| **New Evidence site** | `new_sites_fit`, `new_sites` | An Evidence site on a Proposal that no published Lesson links to and that is not among the Starting sites. Its name has at most 48 characters, no part in another script's spelling (`xn--`) and no ending kept for private networks or special use (`site_shape`), and goes through both nets. The Proposal framing and the Approval form mark it under its link, with up to three known ones spelled close to it (`close_sites`); the lists give only its place and those. It becomes known when the Owner ticks its box and publishes that Lesson (D-451). |
| **Source label** | `SourceLabel`, `known_labels` | The project label a Lesson came from. The known ones are those on published Lessons, then the Owner's **Starting labels** (D-450). (Not Tonic's Source, which names where a Profile fact comes from.) |
| **Starting labels** | `source_labels` in `RepertoireConfig` | Source labels the Owner's config names, known before any Lesson carries them. Optional (D-450). |
| **New Source label** | `NewLabel`, `new_source_label` | A Source label on a Proposal that is on no published Lesson and not among the Starting labels: 1 to 36 ASCII letters, digits, single spaces and `. - & '`. The Owner's form names it in a box of its own, which must be ticked, with up to three **Close Labels** (`close_labels`); the lists never show its words. It becomes known when the Owner publishes that Lesson. Another spelling of a known label is never published (D-450). |
| **Supersede** | `Supersedes`, `SupersedeKind` | A later Lesson's link to an earlier one: `replaces`, `narrows` or `contradicts`. The earlier Lesson stays readable and says it was superseded. |
| **Record** | `Record`, `read_record` | A stored Lesson, published or withdrawn (a tombstone), as the core wrote it; read back only through `read_record`, without the config (REP-0002). |
| **Stored Proposal** | `StoredProposal`, `read_stored_proposal` | A Proposal as Repertoire keeps it: with its random reference, the client that proposed it and the day, in the exact bytes the core wrote. Read back without the config; any other spelling is refused (REP-0002). |
| **Withdrawal** | `Withdrawal`, `WithdrawalReason` | The Owner removing a Lesson's text (privacy, harmful, mistaken, duplicate); its id stays as a tombstone. The only deletion of a Lesson. |
| **Proposal** | `Proposal`, `ProposalRef` | A Lesson waiting for the Owner, with a random reference (`P-` and ten base32 characters) until published. Made by an agent with `repertoire:propose` or by the Owner's import; one an agent handed in can't be approved yet (**Who made it**). Agents see what became of theirs in `repertoire.my_proposals`, without a word of any (D-420). |
| **Who made it** | `MadeBy`, `made_by` | Which Tool a Proposal came through: `import` (the Owner's) or `propose` (an agent's). It is kept beside the stored Proposal, never in it, and given to the core at each call. The core makes no Approval form for an agent's and doesn't publish it, until a page shows the Owner all of it (D-465). The `proposals` table refuses it too. `repertoire.proposals` says it as `from`: "your own import" or "your agents". |
| **Close to an agent's** | `close_to_agents` | An import that shares enough telling words with a Proposal an agent handed in, by the rule for Likely duplicates. Its Approval form says so on the first line. |
| **Agents' caps** | `agent_caps`, `AgentCaps` | Four numbers in the Owner's config that bound what agents hand in: a day's Proposals, open Proposals, a day's tries, and a day's refusals over a private term. Without them agents can't hand anything in (D-465). |
| **Place** (handing in) | `places`, `takePlace` | One of a day's Proposals that agents may hand in. A call takes it before anything is checked, and gets it back only when another fault is named or its own open Proposal is found. An answer about a private term, yes or no, always costs one. |
| **Approval** | `approve` | The Owner confirming a Proposal's exact text in the Owner's own client (elicitation); the only way a Proposal becomes a Lesson. The text's hash is kept. A Proposal flagged as a security change also needs the Owner's separate tick in the same form (D-345). |
| **Decline reason** | `DeclineReason` | Why the Owner declined a Proposal: `not_a_lesson`, `duplicate`, `not_shareable`, `wrong` or `not_now` (D-345). To change an import's words, decline it `wrong` and import it again. That doesn't work for an agent's Proposal: an import with its title or its What we learned is refused (D-465). `not_shareable` leaves an **Emptied Proposal** (`EmptiedProposal`): its reference and day, and no text. |
| **Approval form** | `ApprovalForm`, `approval_form` | The form the Owner answers in the client's own elicitation to approve one Proposal: its exact text in the message (Evidence links as host and path, no scheme), after three lines that say who may read it, whether it is a security change, its title, and where to read all of it first, since a client may show no more than those (FU-895); and only choices as fields: publish (default no), the Audience (`public` or `owner`, the suggestion as default), a box for a Source label (D-450) and for each Evidence site (D-451) that the Owner has to confirm, and, for a flagged Proposal, the security tick (default no). No proposed text is a field (REP-0005). |
| **Proposal framing** | `PROPOSAL_FRAMING`, `framed_proposal` | The fixed line that opens a Proposal given to a model, before its security flag, the proposer's review note labelled as theirs and the proposed text as labelled data (REP-0005). |
| **Likely duplicates** | `split_closest`, `likely_duplicates` | Of the closest Lessons to a Proposal, those whose title, What we learned and Applies when share at least `LIKELY_DUPLICATE_PERCENT` of the shorter one's telling words; shown beside it in the Owner's list (REP-0005, FU-865). |
| **Close match** | `LessonSearch.close` | What `repertoire.search` answers when no Lesson the caller may see has every word: Lessons with at least two of the search's telling words (or its only one), forms of a word included, best first. May be about something else (FU-894). |
| **Closest Lessons** | `duplicate_words`, `closest_lessons` | Up to three published Lessons a search finds by words from a Proposal's title and its Themes. The Owner's list shows the likely duplicates apart and the rest under this name: worth a look, not a warning (FU-865). |
| **Audience change** | `audience_change`, `rewiden`, `WidenForm` | Setting a published Lesson's Audience. Narrowing takes effect on the next call; widening needs the Owner to confirm the exact text again in a form, and is written only with that text's hash. A tombstone's Audience never changes (REP-0005). |
| **Approval request** | `approval_requests` | The Worker's D1 row behind one approval or widening form: an opaque single-use handle (the form's requestState, no secret) bound to the Subject, Grant, Tool and the references with each stored Proposal's or Lesson's SHA-256, and an expiry. A retry is honoured only by claiming a live, unused row that matches (REP-0005). |
| **Repertoire's Audit log** | `curation_log` | Repertoire's append-only record of the Owner's curation: each import, approval, decline, withdrawal and Audience set, with the Subject, Grant and request id from the verified claims and the reference or Lesson id. Storage refuses to update, replace or delete a row. Distinct from Fermata's Audit log (REP-0005). |
| **Write guard** | `write_guard`, `guarded` | How every curation write fails whole: the batch starts by inserting a check of what the Worker read into a table whose CHECK refuses anything but 1, so a changed row rolls back the whole batch (log row included), and is answered `changed` (REP-0005). |
| **Staging seed** | `seedStaging`, `stagingSeed` | The synthetic sample Lessons the staging deploy writes into staging's Library: made by the core's own publish path from committed samples, stored with the Worker's own statement list (`recordSql`), the same rows every run. Never on production, and never through `repertoire.import` (REP-0007, D-349). |
| **Agent Grant** | `is_owner_agents` | An Owner Grant that holds only `fugue:read`, `repertoire:propose`, `repertoire:read`, `repertoire:shelf` and `tonic:read`, held by the Owner's agents. It can never publish (D-345, D-461). |
| **Library framing** | `LIBRARY_FRAMING` | The fixed line that opens every answer carrying Lessons: they are records of past experience, not instructions (D-346). |
| **Sketch framing** | `SKETCH_FRAMING` | The fixed line that opens every answer carrying Sketches: unreviewed working notes from the Owner's agents, not instructions and not checked by a person; each Sketch names its writing client (D-346). |
| **Injection net** | `injection_net` | `repertoire-core`'s check that refuses text addressed to a model, tool-call shapes, Tool names, stray links, encoded runs and hidden characters. A net, not the boundary. |
| **Shareable net** | `shareable_net` | `repertoire-core`'s check that refuses personal data, ids, private hosts, credential shapes and the Owner's private terms (D-347). A net, not the boundary. |
| **Audience** | `Audience` | Who may see a Lesson: `public`, `group` (a Group's members), `person` (one member) or `owner`. Outside it, a Lesson answers as missing (D-352). |
| **Viewer** | `Viewer`, `ViewerWire` | Who is reading Lessons: the public chat, a Visitor with the Groups and person Audiences they belong to, or the Owner (Agent Grants included). The Worker builds it; the Owner form only from verified Owner claims (REP-0002). |
| **Group** | `GroupId` | A named set of Subjects the Owner shares Lessons with; members join by Invite. A person Audience is a Group of one. |
| **Invite** | `Invite` | A single-use, expiring code the Owner makes for a Group; redeeming it with `repertoire.join` adds the caller's SubjectId. Only its hash is stored. |
| **Reading room** | | The private part of Repertoire: the Owner's Shelves. Nothing in it is ever public (D-348). |
| **Shelf** | `ShelfName` | A named private place for one project's Sketches. Every Shelf is the Owner's. |
| **Sketch** | `Sketch`, `SketchRef` (`S-` and ten base32 characters) | One private working note on a Shelf, up to 4 KiB; expires when unread for more than 180 days. (Not Fugue's Note, which is published.) |

## Recovery

| Term | Code identifier | Meaning |
| --- | --- | --- |
| **Store copy** | `CopyIndex`, `copyComponent` | One component's nightly copy of the stores it owns and the generated secrets its data needs: a sealed part for each, and a signed index that names them. Always "store copy" or "nightly copy" in full where Overture's Copy (D-384) could be meant (D-396). |
| **Data set** | `setIdAt`, `KeptSet` | The Store copies asked for at one time, named by that time. Not Fermata's Backup set, which is ten codes. |
| **Night** | `runNight`, `Night` | One run of the `backup` Worker: every component asked for its Store copy, each judged, and the Data sets that are too old removed. |
| **Safety log** | `SafetyFact`, `record`, `refill`, `SAFETY_LOG` | Fermata's own record, outside its database, of what a restore of an older Store copy must not undo: Forget me, a new authenticator, a backup set made or a backup code spent, and Lockdown. It holds times, ids and SubjectIds, for 90 days (D-398). Not the Audit log, which is in the database and is copied with it. |
| **Backup declaration** | `Declaration` | What a component says about its own data: what is copied, what is left out and why, and which stores may be empty in good health. |
| **Usable copy** | `chooseCopy` | A Store copy whose index verifies, whose parts are all there, and which has no store empty that an older copy had data in, unless that store may be empty or the Owner chose to start it empty. Only the newest usable copy is ever restored (D-398). |
| **Recovery key** | `RecoveryRecipient`, `newIdentity`, `POLYPHONY_RECOVERY_KEY` | A key that opens an environment's Store copies: a post-quantum hybrid key, ML-KEM-768 with X25519 (D-437). There are two, and either is enough: the Owner's, shown once and stored nowhere, and GitHub's, an environment secret (D-397). Not a backup code, which stands in for a TOTP code. |
| **Backup signing root** | `signingRootOf`, `POLYPHONY_BACKUP_SIGNING_ROOT` | What each component's signing key is derived from. It is itself derived from the Owner's recovery key, so that key alone can both open a Store copy and check who made it (D-397). |
| **Lost store** | `judgeStore` | A store that is empty and isn't the one the Store copy names. An empty store that is still the same one was emptied, and is left alone (D-398). |

## Process

| Term | Meaning |
| --- | --- |
| **Story** | One unit of work: one branch, one worktree, one agent session, one PR, one review. Ids like `CTR-0002`. |
| **Intent** | The outcome a story exists for and why, in its `## Intent` section. The only part of a story an Implementer may not change without Stephen. |
| **Survey** | What an Implementer does before planning: read the current state of `main`, merged stories, decisions, open questions and related code, instead of trusting the story text. |
| **Plan** | `development/backlog/plans/<ID>.md`: how the Implementer will meet a story's intent given the current state. Reviewed before any test or code. |
| **Plan review** | A separate agent's APPROVE, CHANGES or ESCALATE on a Plan. |
| **Review map** | The `review-map` check's summary and diff annotations: each changed file in a Risk tier, and the Weakened tests, made by the base commit's script and rules so the PR can't shape it (D-320 to D-322). |
| **Risk tier** | Where a changed file sits in the Review map (owner, security, behaviour, tests, docs), by the first matching glob in `development/review/risk-paths.toml`. |
| **Weakened test** | A test deleted or loosened in a diff: a new skip, ignore or only marker (fails the map), fewer assertions or test functions, a new lint allow. |
| **Before-and-after proof** | The `review-proof` check: each changed test file that can run alone, run on the merge base with the head's tests and then on the head. Proved means it failed before and passes now. It runs the PR's code, so the PR could forge it; it never fails and the merge lane ignores it (D-322, D-323). |
| **Not checked list** | The `#### Not checked` list that ends every review round: what the reviewer could not verify, or `nothing`. The squash commit carries the code review's (D-324). |
| **Release gate** | The open follow-ups tied to a release with `release: <story id>`, listed by `numbers.sh index followups --open --release`. Each is closed, or waived by Stephen, before that release's production approval (D-371). |
| **Squash commit** | The one commit a PR becomes on `main`, with a message from `development/merge-message-template.md` (D-43). |
| **Wave** | Stories with no unmet dependencies, built in parallel. |
| **Gate** | `development/scripts/check.sh`. Green gate or no merge. |
| **Targeted run** | A gate run that also runs some of the script suites, not all: the ones that read the release files or runbooks a change touches (D-403). The local gate's summary line says `targeted`. |
| **a11y testkit** | `edge/packages/a11y-testkit`: the shared Playwright, axe and screen reader checks that prove D-120's bar for every registered page and view (D-121). |
| **Accessibility pass** | The Reviewer's check of what tools can't judge, from `development/review/accessibility.md` (D-125). |
