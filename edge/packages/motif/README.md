# `@polyphony/motif`: how every Motif answers a call

One package holds the checks a call passes before a Motif's code runs (KIT-0002). A Motif says what it is, and the package does the rest:

```ts
// src/shell/motif.ts
export const definition: MotifDefinition<Args> = {
  motif: MOTIF,
  environments: ["local", "staging"], // at least one; there is no default
  manifest: echoManifest,
  parseArgs,
  runTool: (args) => ({ result: runTool(args) }),
};

// src/index.ts
export class EchoMotif extends motifWorker(definition) {}
```

Every Motif and the template are on it. A copy of these checks in a Motif's own source is refused by the gate: `development/scripts/edge/domain-imports.mjs` lets no file in `edge/workers/motif-*/src` name Counterpoint's `verifyClaims` or `authorizeCall`.

A Motif that needs more adds one of these. Antiphon uses `configure`, `admit` and `outcomes`; Tonic uses `argBytes`, `configure`, `fields` and `paths`; Repertoire uses `forms`, `configure` and `fields`; Fugue uses `argBytes`, `configure`, `admit` and `fields`.

| Part | What |
| --- | --- |
| `argBytes` | The largest arguments: `every` Tool's, and in `tools` those of a Tool that needs another bound. Left out, 64 KiB. |
| `forms` | Set by a Motif whose Tools ask forms (CTR-0010). `_meta`, `requestState` and `inputResponses` are then checked with the call's shape, 64 KiB each, and given to the Tool as `ctx.input`. Left out, they aren't checked and `ctx.input` holds nulls. |
| `configure(env, environment)` | Builds the Motif's own state, or names the problem and says whether it may pass (`mayPass`). It never sees a call. |
| `admit(tool, ctx)` | The Motif's own refusals, such as "not the Owner", each with its answer, outcome and reason. With `unnamed: true` its log line doesn't say who called. A yes may carry a `value` for the Tool, which gets it as `ctx.admitted`. |
| `outcomes`, `fields`, `paths` | Log outcomes of its own (one that isn't listed is logged as `invalid`); its own fields that every line has, with their first values; whether a reason may hold a path into signed configuration. |

A Tool gets `(args, ctx)` and may be async. `ctx` has the time, the environment, the caller's three ids, the state, `input`, `admitted` and `note(fields)`, which sets the Motif's own log fields: `profile_version` stands before the reason, `count` and `counts` last. `ctx.env` holds every binding and secret, so give each Tool only the part it needs. The Tool answers `{ result }`, and for the log a `reason`, `kid` or `outcome`. Or it answers `{ refused: reason }`, the fixed refusal. `later: { work, failed }` is work for after the answer; if it fails, one more line says so.

## What a call does

Cadence calls `call` over a service binding with the signed claims and the five values they cover (D-409): the Tool, its arguments, `_meta`, `requestState` and `inputResponses`. Reading the clock once, `handleCall` checks:

1. **Shape.** Three strings, arguments within the Tool's bound, and for a Motif with `forms` the three optional texts, else `invalid_arguments`. This needs no claims and reveals only the bounds.
2. **Environment and configuration.** `POLYPHONY_ENVIRONMENT` is one the Motif lists, and the issuer, the verifying keys and the Motif's own `configure` load, else refused.
3. **Claims.** Counterpoint's `verifyClaims` for this Motif, else refused.
4. **Tool and Scope.** Counterpoint's `authorizeCall` against the Motif's manifest. A Tool it doesn't list is `not_found`, any other refusal is refused.
5. **The Motif's own refusals**, with its `admit`.
6. **Arguments**, with the Motif's `parseArgs`, else `invalid_arguments`. Then its `runTool`.

`admit`, `parseArgs` and `runTool` are called in steps 5 and 6 and nowhere else, and no step is exported on its own.

**One refusal.** A caller gets `not_found` only after valid claims. Every other refusal but the Motif's own is the same `{"kind":"err","code":"internal","message":"refused"}`, so it never learns which check failed. The reason goes only to the log.

**One line.** Each call writes one JSON line through `@polyphony/logging`: the verified ids, `motif`, `tool` (only one the manifest lists), `outcome`, `reason`, `kid`, `duration_ms` and the Motif's own fields. Never the claims, the arguments, a form, its answers or a key. If any of the Motif's functions throws, the caller gets the refusal and the line holds only the error's class.

**The configuration is kept** for as long as the isolate lives, for each env object and definition. A lasting problem is kept too. One that may pass (an exception, Counterpoint's `Internal`, or one `configure` marks) refuses its call and is tried again on the next.

## What it can't do for you

- **Another public method answers with no checks.** Every method and getter of the exported class answers over the binding. One named `call` or `manifest` doesn't compile; any other name does. So each Motif's `test/class.test.ts` pins the names its class has. Add one there only when the platform calls it, such as `scheduled`.
- **The type of `environments` is only a type.** If it is missing at runtime, every call is refused.

## Entries

| Import | What | Who may use it |
| --- | --- | --- |
| `@polyphony/motif` | `motifWorker`, `handleCall`, `manifestJson` and the types | a Motif's shell |
| `@polyphony/motif/domain` | the fixed answers, bounds and configuration, all pure | a Motif's domain and shell |
| `@polyphony/motif/testing` | signing, bindings, `publicNames` | tests only; the lint refuses it in source |

`cloudflare-workers.d.ts` declares the part of `cloudflare:workers` a Motif uses. A Motif's `tsconfig.json` includes it.
