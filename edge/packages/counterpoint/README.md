# @polyphony/counterpoint

Counterpoint's rules for Workers (CTR-0003). Every decision is made by
Counterpoint's own Rust, compiled to WASM (`crates/counterpoint-wasm`);
Web Crypto signs and verifies (D-24, D-25). Wire types in `src/generated/`
come from the JSON Schemas: never edit them, run `pnpm run gen`.

- **`now`** is a parameter everywhere, in Unix seconds. Read it once per
  request and pass that value to every call for the request: a deployed
  Worker's clock moves only after I/O.
- **Scopes** go in only as the OAuth scope string; Scope sets come back
  from WASM.
- **Verifying keys:** `createVerifyingKeys(issuer, [{ kid, publicKey }])`
  once per isolate. Counterpoint refuses weak, mixed-order, non-canonical
  and duplicate keys before Web Crypto sees any.
- **Signing key** (Cadence only): a private Ed25519 JWK (`kty: "OKP"`,
  `crv: "Ed25519"`, `d`, `x`) and its key id, from a secret. Web Crypto
  can't import a raw Ed25519 private key. `importSigningKey` refuses a key
  whose kid the verifying set doesn't hold, whose `x` isn't that key, or
  whose probe signature doesn't verify under it.
- **`verifyClaims`** returns claims only when Web Crypto verified the
  signature with the key the kid names and every Counterpoint check after
  it passed. **`authorizeCall`** accepts only what `verifyClaims` returned.
- **Access policy** (CTR-0005): `publicScopes`, `chatModelScopes`,
  `grantableScopes`, `grantScopes`, `checkHeldScopes`, `isOwner`,
  `ownerAgentScopes`, `isOwnerAgents`, `canPublish`, `splitScopeRequest`, `normaliseEmail` and `subjectIdFromDigest`. A
  Subject is a SubjectId or `chat`; `owner` is the configured Owner's
  SubjectId, or `undefined` when none is configured (an empty or malformed
  value is refused, never read as "no Owner"). The Subject pepper stays in
  Web Crypto: hash the normalised email there and pass the 32-byte digest.
  Mail, store and derive from the normalised email only (D-197).
- **SubjectIds and lifetimes** (FER-0001, D-240, D-241): `importSubjectPepper`
  imports the pepper (its one spelling only) as a non-extractable HMAC key,
  and `deriveSubjectId` answers `{ normalised, subjectId }` (D-207's
  derivation, checked against its vectors). `parseOwnerSubject` and
  `subjectKind` read the configured Owner. `parseLifetimes` checks the four
  configured lifetimes; `signInLinkState`, `grantLifetime`,
  `grantExpiresAt`, `accessTokenLifetime` and `mayRefresh` are the rules.
- **One call** (CTR-0011, D-409): `checkCall`, `claimsForCall` and their
  chat siblings answer an `AllowedCall`, which can't be signed.
  `claimsFor(allowed, texts)` makes its claims from the texts about to be
  sent; send exactly those. A Motif hands `authorizeCall` everything it
  received.
- **Access's key list** (FER-0014): `isAccessKeyList(answer)` says whether an
  answer is a key list `verifyAccessAssertion` can use. Rust reads it.
- **Access's settings** (FER-0014): `readAccessFacts(team, aud)` reads the two
  values `verifyAccessAssertion` takes from a Worker's settings. It checks
  only how they are written and names what is wrong, never the value. It is
  the one rule here that isn't Rust's, because it decides nothing about
  access; it lives here so every Worker's domain code can import it.
- **Call contexts:** `claimsForCall` takes a token's context, whose
  `subject` is always a SubjectId (`chat` is refused). The public chat uses
  `chatClaimsForCall`, whose context has no subject and holds Public Scopes
  only. An open page's call uses `pageCheckCall`, whose context names one Scope
  of the Reach `Page` and nothing about who asks (D-463). It refuses the Scopes
  of the Owner's pages (D-429), which only the two doors below give.
  `pageScopes` lists both kinds. No token's or chat's context can hold one,
  and no Tool list shows their Tools. A
  Tool behind a missing non-Public Scope answers `UnknownTool` (D-196).
- **Owner page calls** (CAD-0014, D-429): a page of the Owner's names a call
  from a closed list, never a Tool or a Scope. `ownerPageCall(name)` says what
  the list has on it: its Tool, whether it writes (this, not `may_write`,
  decides for such a call), and the kind of Confirmation it opens or needs
  used. `BoundMotifs.ownerPageCheckCall` is `checkCall` for one, and refuses
  anyone but the configured Owner. `carryOutCheckCall` makes the call that
  carries out a Confirmation from Fermata's own answer to using it, with the
  arguments to send; `carryOutCall(kind)` says which call that is.
  `couldCall` says beforehand whether a call could be made, or the Motif's
  state. `confirmationWanted` reads what a Motif wants confirmed, and refuses
  what Fermata would. The shell is trusted to hand over Fermata's answers as
  they came. A Motif decides by the Scope and its own Owner check, never by
  the Grant's name.
- **May write** (D-404): `may_write` in `BoundMotifs.route`'s answer says whether calling a Tool
  may change something: its `readOnlyHint`, then its `destructiveHint`, then
  its required Scope. Never an access rule.
- **Cadence's own Tools** (CAD-0008, D-61, D-433): `parseOwnTools`,
  `ownToolsVisible` and `checkOwnCall`, for the reserved Motif `cadence`.
  `checkOwnCall` refuses in `checkCall`'s order and answers `null` for any
  other Motif's Tool, which `checkCall` must then judge.
- **Motif health** (CTR-0007): `fold`, `judgeProbe`, `registryApply`,
  `breakerStep`, `breakerAllows`, `visibleToolsAvailable`, `motifStatusFor`,
  and `BoundMotifs.checkCall` / `chatCheckCall`, the one ordered call check
  (Lockdown, unknown Tool, Scope, then availability). Health values
  (`HealthPolicy`, `Registry`, `IsolateBreakers`, events) go in as the
  generated types and are judged in WASM; a snapshot that doesn't load
  counts as none, so the call is refused as `RegistryUnavailable`. Pass
  `snapshot` only with the time this isolate read it.
- **Motif views** (CTR-0008): `checkUiResource(resourceJson, manifestJson,
  requested)` checks what a Motif's `resources/read` returned for the View
  URI that was asked for (D-63: MIME type, no declared domains or
  permissions, the fixed CSP prologue, no script attributes, the pinned
  SHA-256) and gives the `UiResource` Cadence may pass on;
  `resolveView(manifests, scopes, uri)` gives the `ViewSpec` only if the
  Scopes see a Tool naming it, and `UnknownView` for every miss (D-62);
  `viewDigest(html)` is the SHA-256 a manifest pins. Visibility and Tool
  annotations change no access rule.
- **Release files** (KIT-0001, D-406): `checkRelease(bytes)` judges the
  `release.json` of a Motif from another repository and gives the checked
  `Release` with its fingerprint, or the first broken rule and its place. It
  takes the file's own bytes; a string is refused (`MalformedInput`). An
  accepted address is a prefix over https; where its name leads, and what a
  server makes of the rest of a path, is for whoever makes the call to check.
- **Panel rules** (CTR-0009): `checkPageBlocks(blocks)` checks a Page's
  Panel Blocks (`PageBlocks`) against Counterpoint's closed list of Panel
  kinds: every kind listed byte for byte, its arguments exactly within its
  bounds, at most 200 Blocks. A refusal is `InvalidPanelBlock` with the
  Block's position and a fixed reason, never the Page's text.
  `checkPageBlocksText(text)` does the same from the stored JSON text (a
  repeated key is refused, not collapsed by a parse). `planPage(tier,
  blocksText, live, registry)` plans a Page inside Cadence's page read: a
  Panel the Viewer can't see, whose Motif isn't live or in the registry, or
  that isn't listed is left out as if never written; the Viewer is named by
  its tier only (`public` in v1) and its Scopes are built in Rust. The plan
  is `not_found`, `spine_only` or a `page` of own Blocks (by ordinal) and
  kept Panels (numbered 1..n) with the read each needs. `copyKey(kind, args,
  tier)` is the Copy's key, from the kind, its arguments and the tier only;
  `null` for `site.*` kinds and every tier but `public`.
  `checkPanelAnswer(kind, result)` checks a Motif's Tool result against
  its kind's answer shape and caps: `{accepted: {value, items}}` with the
  items cut to the kind's show count, or `{refused: code}` (a fixed code,
  never the text; Fugue's not-found answer is `not_found`). A text over
  `MAX_PANEL_ANSWER_BYTES` is replaced before it is copied into WASM.
  `panelOutcome(input, policy)` gives a kept Panel's outcome (`fresh`,
  `stale` with its age, `note`, `empty`, `withdrawn` or `dropped`) from the
  read's result, its Copy's age, its Motif's state and Lockdown from this
  request, the tier and where it is shown, under the Panel policy.
- Errors are a union on `type`: Counterpoint's own, plus `MalformedInput`
  (input that can't reach Rust unchanged, such as a lone surrogate) and
  `Internal` (a WASM failure: the module is reset and the next call
  answers). Nothing here throws or logs.
- Key sets, parsed manifests, signers and `BoundMotifs` keep their state in
  private fields: it can't be read or replaced, an object made with
  `Object.create` from their prototype is refused (`MalformedInput`), and
  no raw WASM handle is reachable from anything returned.
- The raw bindings (`wasm/`, built by the gate's `edge-wasm` step) are not
  exported, and `edge-lint` refuses a relative import of them from any
  other package's `src/`. Test keys and a claims builder live in
  `@polyphony/testkit/claims`, for test files only; a Worker story runs
  `assertNoTestMaterial` on its production bundle.
