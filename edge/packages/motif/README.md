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

Echo and the template are on it. Antiphon, Tonic, Repertoire and Fugue still have copies of their own, and move in KIT-0002's next PRs.

## What a call does

Cadence calls `call` over a service binding with the signed claims and the five values they cover (D-409): the Tool, its arguments, `_meta`, `requestState` and `inputResponses`. Reading the clock once, `handleCall` checks:

1. **Shape.** Three strings, arguments at most 64 KiB of UTF-8, else `invalid_arguments`. This needs no claims and reveals only the bound.
2. **Environment and configuration.** `POLYPHONY_ENVIRONMENT` is one the Motif lists, and the issuer and verifying keys load, else refused.
3. **Claims.** Counterpoint's `verifyClaims` for this Motif, else refused.
4. **Tool and Scope.** Counterpoint's `authorizeCall` against the Motif's manifest. A Tool it doesn't list is `not_found`, any other refusal is refused.
5. **Arguments**, with the Motif's `parseArgs`, else `invalid_arguments`. Then its `runTool`.

`parseArgs` and `runTool` are called in step 5 and nowhere else, and no step is exported on its own.

**One refusal.** A caller gets `not_found` only after valid claims. Every other refusal is the same `{"kind":"err","code":"internal","message":"refused"}`, so it never learns which check failed. The reason goes only to the log.

**One line.** Each call writes one JSON line through `@polyphony/logging`: the verified ids, `motif`, `tool` (only one the manifest lists), `outcome`, `reason`, `kid` and `duration_ms`. Never the claims, the arguments or a key. If any of the Motif's functions throws, the caller gets the refusal and the line holds only the error's class.

**The configuration is kept** for as long as the isolate lives, for each env object and definition. A lasting problem is kept too. One that may pass (an exception, or Counterpoint's `Internal`) refuses its call and is tried again on the next.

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
