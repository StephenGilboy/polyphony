// The Owner page calls' test world (CAD-0014): Fermata and Repertoire as
// stand-ins that record what they are asked, in a registry of the test's own,
// and a clock that moves only by what a stand-in says it took. The registry,
// Counterpoint, the claims and the limiter's rule are the real code. Every
// value is synthetic.
import { createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { env as workerEnv } from "cloudflare:workers";
import { vi } from "vitest";
import { type OwnerPageCallsOptions, createOwnerPageCalls } from "../src/shell/owner_page_calls.ts";
import { RID, SECRET, motif, ok } from "./page_read_world.ts";
import { type Step, answered, envWith, manifestOf, probe, registryWith, tool } from "./registry/states.ts";

export const OWNER = (workerEnv as unknown as { CADENCE_OWNER_SUBJECT_ID: string }).CADENCE_OWNER_SUBJECT_ID;
export const COOKIE = `__Host-fermata-owner=${"s3cret-cookie_".repeat(3)}A`;
export const LIST = [
  ["lessons_pile", "repertoire.review_pile", false],
  ["lessons_open", "repertoire.review_open", false],
  ["lessons_choose", "repertoire.review_choose", true],
  ["lessons_choices", "repertoire.review_choices", false],
  ["lessons_result", "repertoire.review_result", false],
  ["lessons_continue", "repertoire.review_continue", true],
] as const;

/** Repertoire with the review Tools. Two hints say the opposite of the closed list. */
export const REVIEW = {
  ...(JSON.parse(manifestOf("repertoire", [])) as object),
  tools: [
    tool("repertoire.read", "repertoire:read"),
    ...LIST.map(([, name]) => ({
      ...tool(name, "repertoire:review"),
      ...(name === "repertoire.review_choose" ? { annotations: { readOnlyHint: true } } : {}),
      ...(name === "repertoire.review_pile" ? { annotations: { destructiveHint: true } } : {}),
    })),
    tool("repertoire.review_fix", "repertoire:review"),
    tool("repertoire.review_carry_out", "repertoire:confirmed"),
  ],
};
export const online = (manifest: unknown): Step[] => [1, 2, 3].map(() => probe({ MOTIF_REPERTOIRE: answered(JSON.stringify(manifest)) }));
export const ON = online(REVIEW);
export const DOWN = probe({ MOTIF_REPERTOIRE: "TransportFailed" });

export const session = (subjectId: string = OWNER) => ({ ok: true, subjectId, scopes: "repertoire:read", endsAt: Math.floor(Date.now() / 1000) + 600 });

/** The kind of Confirmation, a reference, and the digest of the list it stands for. */
export const KIND = "lessons_review";
export const REFERENCE = `s3cret-reference_${"r".repeat(26)}`;
export const DIGEST = "5ec7e7".padEnd(64, "a");
export const COUNTS = { publish: 3, for_everyone: 1, turn_down: 2 };
/** What Repertoire answers when it fixed the list, and when it couldn't. */
export const fixed = (counts: unknown = COUNTS, digest: unknown = DIGEST) => ({ fixed: { digest, counts } });
export const NOT_FIXED = { not_fixed: { why: "changed", lessons: [SECRET] } };

/** What Fermata's stand-in answers, by method. */
type Fermata = { answer: () => unknown; opens: () => unknown; uses: () => unknown; lockdown: () => unknown };

export async function world(overrides: Record<string, unknown> = {}, ...steps: Step[]) {
  const { s: repertoire, binding } = motif();
  repertoire.answer = (name) => ok(name === "repertoire.review_fix" ? fixed() : { said: SECRET });
  const [asked, opened, used]: [unknown[][], unknown[][], unknown[][]] = [[], [], []];
  /** Everything asked of Fermata, in order. */
  const order: string[] = [];
  const fermata: Fermata = {
    answer: () => session(),
    opens: () => ({ ok: true, reference: REFERENCE }),
    uses: () => ({ ok: true, kind: KIND, digest: DIGEST }),
    lockdown: () => "off",
  };
  const pages = {
    session: async (...a: unknown[]) => (order.push("session"), asked.push(a), fermata.answer()),
    openConfirmation: async (...a: unknown[]) => (order.push("open"), opened.push(a), fermata.opens()),
    useConfirmation: async (...a: unknown[]) => (order.push("use"), used.push(a), fermata.uses()),
  };
  const FERMATA = { lockdownState: async () => (order.push("lockdown"), fermata.lockdown()) };
  const counted: string[] = [];
  const GRANT_LIMIT = { limit: async ({ key }: { key: string }) => (counted.push(key), { success: true }) };
  const env = envWith({ MOTIF_REPERTOIRE: binding }, { MOTIF_FUGUE: undefined, FERMATA_OWNER_PAGES: pages, FERMATA, GRANT_LIMIT, ...overrides });
  const reg = await registryWith(env, ...(steps.length > 0 ? steps : ON));
  if (!Object.hasOwn(overrides, "REGISTRY")) env["REGISTRY"] = reg.ns;
  const waits: Promise<unknown>[] = [];
  return { env, reg, repertoire, fermata, asked, opened, used, order, counted, waits, ctx: { waitUntil: (p: Promise<unknown>) => void waits.push(p) } };
}
export type World = Awaited<ReturnType<typeof world>>;

export type Ask = { cookie?: unknown; name?: unknown; args?: unknown; kind?: unknown; reference?: unknown; deadlineMs?: unknown } & OwnerPageCallsOptions;
type Said = { answer: string; content?: { text: string }[]; reference?: string; counts?: unknown };
/** What `ask` says for a field, an undefined included; `usual` when it doesn't have it. */
const given = (ask: Ask, field: keyof Ask, usual: unknown): unknown => (Object.hasOwn(ask, field) ? ask[field] : usual);
const coreOf = ({ ceilingMs, minCarryOutMs }: Ask) => createOwnerPageCalls({ ...(ceilingMs === undefined ? {} : { ceilingMs }), ...(minCarryOutMs === undefined ? {} : { minCarryOutMs }) });

async function through(door: "call" | "confirm", usualName: string, w: Pick<World, "env" | "ctx">, ask: Ask): Promise<string> {
  const request = { name: given(ask, "name", usualName), argsJson: given(ask, "args", "{}"), deadlineMs: given(ask, "deadlineMs", 5_000), requestId: RID };
  return new TextDecoder().decode(await coreOf(ask)[door](w.env, w.ctx, given(ask, "cookie", COOKIE), request));
}
export const callText = (w: Pick<World, "env" | "ctx">, ask: Ask = {}) => through("call", "lessons_pile", w, ask);
export const confirmText = (w: Pick<World, "env" | "ctx">, ask: Ask = {}) => through("confirm", "lessons_fix", w, ask);
export async function finishText(w: Pick<World, "env" | "ctx">, ask: Ask = {}): Promise<string> {
  const request = { kind: given(ask, "kind", KIND), reference: given(ask, "reference", REFERENCE), deadlineMs: given(ask, "deadlineMs", 5_000), requestId: RID };
  return new TextDecoder().decode(await coreOf(ask).finish(w.env, w.ctx, given(ask, "cookie", COOKIE), request));
}
export const call = async (...a: Parameters<typeof callText>) => JSON.parse(await callText(...a)) as Said;
export const confirm = async (...a: Parameters<typeof confirmText>) => JSON.parse(await confirmText(...a)) as Said;
export const finish = async (...a: Parameters<typeof finishText>) => JSON.parse(await finishText(...a)) as Said;

export const mine = (records: Record<string, unknown>[]) => records.filter((r) => String(r.reason).startsWith("owner-page"));

/** The claims of the call Repertoire got, verified as a Motif does. */
export async function claimsOf(w: World, i = 0) {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
  if (!keys.ok) throw new Error("keys");
  const v = await verifyClaims(w.repertoire.calls[i]?.signed ?? "", keys.value, "repertoire", Math.floor(Date.now() / 1000));
  if (!v.ok) throw new Error(`claims refused: ${v.error.type}`);
  return v.value.claims;
}

/**
 * Asks on a clock that stands still, from `at` if it is given, and answers how
 * much of it the ask took. Only a stand-in moves it, with `takes`, so a busy
 * machine changes nothing here.
 */
export async function onStillClock<T>(ask: () => Promise<T>, at = Date.now()): Promise<{ got: T; tookMs: number }> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: at });
  try {
    const got = await ask();
    return { got, tookMs: Date.now() - at };
  } finally {
    vi.useRealTimers();
  }
}

/** A stand-in's answer that comes after `ms` of the still clock. Whoever stops waiting before that goes on at that moment. */
export async function takes<T>(ms: number, value: T): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms);
  return value;
}
/** No answer at all, while `ms` go by. */
export const silentFor = async (ms: number): Promise<never> => (await vi.advanceTimersByTimeAsync(ms), new Promise<never>(() => undefined));
