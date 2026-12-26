// Shared set-up for a Motif's Workers-pool tests, as
// `@polyphony/motif/testing`. Claims are signed with the testkit's keys
// through @polyphony/counterpoint, as Cadence signs them. It lives under
// test/, so a bundle that holds it fails its own test.
import { type ReceivedCall, type Signer, createVerifyingKeys, importSigningKey, signClaims } from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, type TestCallTexts, type TestClaims, type TestKey, bytesOfHex, namedCall, testClaims } from "@polyphony/testkit/claims";
import { WorkerEntrypoint, exports } from "cloudflare:workers";

/** A Motif as Cadence sees it over a service binding; arguments typed loosely, as RPC lets any caller send them. */
export type MotifRpc = {
  manifest(): Promise<string>;
  call(signedClaims: unknown, tool: unknown, argsJson: unknown, metaJson?: unknown, requestState?: unknown, inputResponsesJson?: unknown): Promise<string>;
};

/** A real service binding to one of this Worker's own entrypoints (the pool's loopback `exports`). */
export function binding(entrypoint: string): MotifRpc {
  const e = (exports as Record<string, unknown>)[entrypoint];
  if (e === undefined) throw new Error(`no entrypoint ${entrypoint}`);
  return e as MotifRpc;
}

/**
 * Every name a service binding could reach on `entrypoint`: what its
 * prototypes hold, up to the platform's own. Names only, never values: a
 * getter answers over a binding too, and reading it here would run it.
 */
export function publicNames(entrypoint: abstract new (...args: never[]) => unknown): string[] {
  const names = new Set<string>();
  let p = entrypoint.prototype as object | null;
  while (p !== null && p !== WorkerEntrypoint.prototype) {
    for (const key of Reflect.ownKeys(p)) if (key !== "constructor") names.add(String(key));
    p = Object.getPrototypeOf(p) as object | null;
  }
  if (p === null) throw new Error("not a WorkerEntrypoint");
  return [...names].sort();
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Claims for `audience` (default the testkit's: echo, echo:read) issued now for 30 seconds. */
export function claimsNow(overrides: Partial<TestClaims> = {}): TestClaims {
  const now = nowSeconds();
  return testClaims({ issued_at: now, expires_at: now + 30, ...overrides });
}

async function signerFor(key: TestKey, kid: string): Promise<Signer> {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid, publicKey: bytesOfHex(key.publicKeyHex) }]);
  if (!keys.ok) throw new Error(`key set refused: ${keys.error.type}`);
  const signer = await importSigningKey(key.jwk, kid, keys.value);
  if (!signer.ok) throw new Error(`signing key refused: ${signer.error.type}`);
  return signer.value;
}

/**
 * Signs `claims` for `call` alone (D-409) with `key`, labelled with `kid`
 * (default the key's own). Every signature here is for a call, so a test that
 * expects a refusal must sign for the call it sends: else the Motif refuses it
 * as another call, and the test passes for the wrong reason.
 */
export async function sign(claims: TestClaims, call: ReceivedCall, key: TestKey = TEST_KEY, kid: string = key.kid): Promise<string> {
  const named = await namedCall(call.tool as string, call as unknown as TestCallTexts);
  const signed = await signClaims({ ...claims, call: named }, await signerFor(key, kid));
  if (!signed.ok) throw new Error(`signing refused: ${signed.error.type}`);
  return signed.value;
}

/** A call as `handleCall` takes it; a text left out is absent. */
export function received(tool: unknown, argsJson: unknown, metaJson?: unknown, requestState?: unknown, inputResponsesJson?: unknown): ReceivedCall {
  return { tool, argsJson, metaJson, requestState, inputResponsesJson };
}

/** Calls `tool` with `argsJson` alone through `motif`, with `claims` signed for exactly that call; the Tool result. */
export async function callAs(motif: { call(signed: string, tool: string, argsJson: string): Promise<string> }, claims: TestClaims, tool: string, argsJson: string): Promise<Result> {
  return result(await motif.call(await sign(claims, received(tool, argsJson)), tool, argsJson));
}

/** Each of a call's values, as text (CTR-0011). */
type FullCall = { readonly [K in keyof ReceivedCall]: string };

/** Sends `call` to `motif` with `signed`, as Cadence would; the Tool result. */
export async function send(motif: MotifRpc, signed: string, call: ReceivedCall): Promise<Result> {
  return result(await motif.call(signed, call.tool, call.argsJson, call.metaJson, call.requestState, call.inputResponsesJson));
}

/**
 * Claims signed for `call` alone (D-409), and that call with each value it
 * carries changed, dropped or moved into another's place, and with
 * `otherTool`: every one a call the claims are not for. Every Motif runs them
 * against one of its own Tools (`one-call.test.ts`).
 */
export async function oneCall(call: FullCall, otherTool: string, claims: TestClaims): Promise<{ signed: string; others: [string, ReceivedCall][] }> {
  const signed = await sign(claims, call);
  return {
    signed,
    others: [
      ["another Tool", { ...call, tool: otherTool }],
      ["other arguments", { ...call, argsJson: `${call.argsJson} ` }],
      // Refused before anything is parsed: not invalid_arguments.
      ["arguments that don't parse", { ...call, argsJson: "{" }],
      ["other capabilities", { ...call, metaJson: `${call.metaJson} ` }],
      ["no capabilities", { ...call, metaJson: null }],
      ["another requestState", { ...call, requestState: `${call.requestState}x` }],
      ["an empty requestState", { ...call, requestState: "" }],
      ["no requestState", { ...call, requestState: undefined }],
      ["other inputResponses", { ...call, inputResponsesJson: `${call.inputResponsesJson} ` }],
      ["no inputResponses", { ...call, inputResponsesJson: null }],
      ["two texts swapped", { ...call, metaJson: call.inputResponsesJson, inputResponsesJson: call.metaJson }],
    ],
  };
}

/** A Tool result from its JSON text. */
export type Result = { kind: "ok"; content: { type: string; text: string }[] } | { kind: "err"; code: string; message: string };

export function result(json: string): Result {
  return JSON.parse(json) as Result;
}

export const REFUSED: Result = { kind: "err", code: "internal", message: "refused" };

export function text(t: string): Result {
  return { kind: "ok", content: [{ type: "text", text: t }] };
}

/** A JWK Set of Ed25519 public keys, as a Motif's CADENCE_VERIFYING_KEYS holds it. */
export function keySet(...keys: { kid: string; x: string }[]): string {
  return JSON.stringify({ keys: keys.map((k) => ({ kty: "OKP", crv: "Ed25519", kid: k.kid, x: k.x })) });
}

/** Every line `console.log` got while `run` ran. */
export async function logsOf(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    await run();
  } finally {
    console.log = original;
  }
  return lines;
}
