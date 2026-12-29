// The page read's test world (CAD-0011): Tonic and Fugue as plain objects
// under their real ids and Tool names, each call recorded and answered as
// the test says, in a registry of the test's own; and a Page's Blocks.
import type { MotifState, PagePlan, ReadResult } from "@polyphony/counterpoint";
import { vi } from "vitest";
import { type PublicChatCore, createPublicChat } from "../src/shell/public_chat.ts";
import { type Step, answered, envWith, manifestOf, probe, registryWith } from "./registry/states.ts";

export const RID = "0b9f6c8e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
/** Text only a Motif or a Page holds: it must reach no log line. */
export const SECRET = "motif-only-text-10.0.0.7";
export const SLUG = "a-private-looking-slug";

export type PanelAnswered = { section: number; key: string; read: ReadResult; code: string; value?: Record<string, unknown> };
export type PageAnswer = { lockdown?: string; problem?: string; plan?: PagePlan; motifs?: Record<string, MotifState>; panels?: PanelAnswered[] };

export const ok = (value: unknown): string => JSON.stringify({ kind: "ok", content: [{ type: "text", text: JSON.stringify(value) }] });
export const err = (code: string, message = SECRET): string => JSON.stringify({ kind: "err", code, message });

const frame = { about: SECRET, licence: {}, source: "https://forge.example.org/x" };
export const GOOD: Readonly<Record<string, unknown>> = {
  "tonic.profile": { about: SECRET, as_of: "2026-12-01", profile: { name: SECRET }, source: "https://forge.example.org/x", version: 1 },
  "fugue.latest": { ...frame, body: { items: [{ slug: SLUG }] } },
  "fugue.read": { ...frame, body: { blocks: [], slug: SLUG, title: SECRET } },
};

export type Answer = (tool: string, argsJson: string) => Promise<string> | string;
export type Call = { signed: string; tool: string; args: string; rest: unknown[] };

/** A Motif as a plain object whose calls are recorded and answered by `s.answer`. */
export function motif() {
  const s: { answer: Answer; calls: Call[] } = { answer: (tool) => ok(GOOD[tool]), calls: [] };
  const binding = {
    async manifest(): Promise<string> {
      throw new Error("never asked on the request path");
    },
    async call(signed: string, tool: string, args: string, ...rest: unknown[]): Promise<string> {
      s.calls.push({ signed, tool, args, rest });
      return s.answer(tool, args);
    },
  };
  return { s, binding };
}

export const after = (ms: number, text: string): Promise<string> => new Promise((r) => setTimeout(() => r(text), ms));

/** Asks with timers that run by hand, once each of `motifs` is called: what counts is the time given, not how fast this machine is (FU-1055). */
export async function askByHand<T>(motifs: readonly { answer: Answer }[], ask: () => Promise<T>): Promise<{ got: T; tookMs: number }> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const reached = motifs.map((m) => {
      const { answer } = m;
      return new Promise<void>((r) => (m.answer = (...call) => (r(), answer(...call))));
    });
    const from = Date.now();
    const asked = ask().then((got) => ({ got, tookMs: Date.now() - from }));
    await Promise.all(reached);
    await vi.runAllTimersAsync();
    return await asked;
  } finally {
    vi.useRealTimers();
  }
}

export const MANIFESTS = {
  MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])),
  MOTIF_FUGUE: answered(manifestOf("fugue", ["fugue.latest", "fugue.read"])),
  MOTIF_TONIC: answered(manifestOf("tonic", ["tonic.profile"])),
};

/** The probe runs that take a new Motif to Online. */
export const ONLINE: readonly Step[] = [probe(MANIFESTS), probe(MANIFESTS), probe(MANIFESTS)];

/** Echo, Tonic and Fugue Online in one registry (or put through `steps`). */
export async function world(overrides: Record<string, unknown> = {}, ...steps: Step[]) {
  const [echo, tonic, fugue] = [motif(), motif(), motif()];
  echo.s.answer = () => JSON.stringify({ kind: "ok", content: [{ type: "text", text: "called" }] });
  const env = envWith({ MOTIF_ECHO: echo.binding, MOTIF_FUGUE: fugue.binding, MOTIF_TONIC: tonic.binding }, overrides);
  const reg = await registryWith(env, ...(steps.length > 0 ? steps : ONLINE));
  if (!Object.hasOwn(overrides, "REGISTRY")) env.REGISTRY = reg.ns;
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };
  const calls = () => echo.s.calls.length + tonic.s.calls.length + fugue.s.calls.length;
  return { env, reg, echo: echo.s, tonic: tonic.s, fugue: fugue.s, ctx, waits, calls };
}
export type World = Awaited<ReturnType<typeof world>>;

export const own = { type: "own" };
export const panel = (kind: string, args: unknown = {}) => ({ type: "panel", kind, args });
export const PROFILE = panel("tonic.profile");
export const LATEST = panel("fugue.latest");
export const post = (slug: string) => panel("fugue.read", { slug });
export const page = (...blocks: unknown[]): string => JSON.stringify({ place: "path", blocks });

/** One page read's answer as text. `freshKeys` are the Copy keys Overture says it holds fresh. */
export async function readText(w: Pick<World, "env" | "ctx">, blocks: string, deadlineMs: unknown = 1_000, freshKeys: unknown = [], core: PublicChatCore = createPublicChat()): Promise<string> {
  return new TextDecoder().decode(await core.readPage(w.env, w.ctx, blocks, deadlineMs as number, freshKeys as string[], RID));
}
export async function read(w: Pick<World, "env" | "ctx">, blocks: string, deadlineMs: unknown = 1_000, freshKeys?: unknown, core?: PublicChatCore): Promise<PageAnswer> {
  return JSON.parse(await readText(w, blocks, deadlineMs, freshKeys, core)) as PageAnswer;
}
/** Each Panel's read and code, in order. */
export const ends = (a: PageAnswer) => (a.panels ?? []).map((p) => `${p.read.type}:${p.code}`);
