// ANT-0003 PR 2: the log line and redaction (D-99, FU-098's log half),
// through a real AntiphonMotif over local D1. Every console method is
// captured, so an error line is searched as well as an event line.
import { beforeEach, describe, expect, it } from "vitest";
import { REFUSED, callAs, received, send, sign } from "./helpers.ts";
import { DB, SAMPLE_VOCABULARY, antiphonClaims, motif, reset, written } from "./fixtures/world.ts";

beforeEach(() => reset());

// What a sender types that must never reach a log line or an error: a
// stated name, a reply contact, request text, an organisation and a Field
// answer, each a unique marker.
const NAME = "Zelda Quorvanth";
const REPLY = "zelda.quorvanth@example.org";
const REQUEST = "Wibblequark proposal for the spring";
const ORG = "Frobnitz Holdings";
const EVENT = "Plumbuskon";
const MARKERS = ["Quorvanth", "quorvanth", "Wibblequark", "Frobnitz", "Plumbuskon"];

const MESSAGE = { category: "speaking", name: NAME, reply_to: REPLY, request: REQUEST, organisation: ORG, event: EVENT };

const LINE_KEYS = ["request_id", "worker", "environment", "outcome", "subject", "grant_id", "motif", "tool", "reason", "kid", "duration_ms", "count", "error"];

/** Every line any console method got while `run` ran, and `run`'s answer. */
async function captured<T>(run: () => Promise<T>): Promise<{ value: T; lines: string[] }> {
  const lines: string[] = [];
  const methods = ["log", "error", "warn", "info", "debug"] as const;
  const originals = methods.map((m) => console[m]);
  for (const m of methods) console[m] = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  try {
    return { value: await run(), lines };
  } finally {
    methods.forEach((m, i) => (console[m] = originals[i] as (typeof console)[typeof m]));
  }
}

async function callWith(tool: string, args: unknown, claims: Parameters<typeof antiphonClaims>[0] = {}) {
  return captured(() => callAs(motif, antiphonClaims(claims), tool, typeof args === "string" ? args : JSON.stringify(args)));
}

function onlyLine(lines: string[]): Record<string, unknown> {
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0] as string) as Record<string, unknown>;
}

describe("the log line", () => {
  it("is one line of the template's fields plus count, the number of keys the caller sent, and never their values", async () => {
    const { lines } = await callWith("antiphon.intake", MESSAGE);
    const line = onlyLine(lines);
    expect(line).toMatchObject({ worker: "motif-antiphon", outcome: "ok", motif: "antiphon", tool: "antiphon.intake", reason: null, count: 6 });
    expect(Object.keys(line).every((k) => LINE_KEYS.includes(k))).toBe(true);
    expect(line).not.toHaveProperty("dropped");
  });

  it("counts the keys of a refused Message too, and gives the core's rule but never its sample", async () => {
    const { value, lines } = await callWith("antiphon.intake", { ...MESSAGE, format: "by carrier pigeon" });
    expect(value.kind === "err" && value.code).toBe("invalid_arguments");
    const line = onlyLine(lines);
    expect(line).toMatchObject({ outcome: "invalid_arguments", count: 7 });
    expect(String(line.reason)).toMatch(/^refused:[a-z_]+$/);
    expect(lines[0]).not.toContain("pigeon");
  });
});

describe("security: a call with the reserved chat Subject (drift 2, until FU-764)", () => {
  it("is refused by antiphon.send and antiphon.my_messages with the same fixed refusal, logged as refused_chat, with nothing stored", async () => {
    for (const [tool, args] of [["antiphon.send", MESSAGE], ["antiphon.my_messages", {}]] as const) {
      const { value, lines } = await callWith(tool, args, { subject: "chat" });
      expect(value).toEqual(REFUSED);
      expect(onlyLine(lines)).toMatchObject({ outcome: "refused_chat", subject: "chat", tool, reason: "chat" });
    }
    expect(await written()).toBe(0);
  });

  it("is still answered by antiphon.intake, which stores nothing", async () => {
    const { value, lines } = await callWith("antiphon.intake", { category: "speaking" }, { subject: "chat" });
    expect(value.kind).toBe("ok");
    expect(onlyLine(lines)).toMatchObject({ outcome: "ok", subject: "chat" });
    expect(await written()).toBe(0);
  });
});

describe("security: redaction (D-99, FU-098)", () => {
  it("never writes a stated name, reply contact or any typed text to a log line or an error, whatever the Tool or outcome", async () => {
    const all: string[] = [];
    const errors: string[] = [];
    const run = async (tool: string, args: unknown, claims: Parameters<typeof antiphonClaims>[0] = {}) => {
      const { value, lines } = await callWith(tool, args, claims);
      all.push(...lines);
      if (value.kind === "err") errors.push(value.message);
      return { value, lines };
    };
    const outcomes = new Set<unknown>();
    const note = async (p: Promise<{ lines: string[] }>) => {
      for (const l of (await p).lines) outcomes.add((JSON.parse(l) as { outcome: unknown }).outcome);
    };

    // ok, refused by the core, unknown key, nested value, not built, chat, no Scope, unknown Tool.
    await note(run("antiphon.intake", MESSAGE));
    await note(run("antiphon.intake", { ...MESSAGE, reply_to: `${NAME} <${REPLY}` }));
    await note(run("antiphon.intake", { ...MESSAGE, [`${NAME}`]: REQUEST }));
    await note(run("antiphon.intake", { ...MESSAGE, nested: { name: NAME } }));
    await note(run("antiphon.send", MESSAGE));
    await note(run("antiphon.send", MESSAGE, { subject: "chat" }));
    await note(run("antiphon.my_messages", { name: NAME }));
    await note(run("antiphon.send", MESSAGE, { scopes: ["antiphon:read"] }));
    // A typed name can't be a Tool name, so no claims name it: it is sent with claims for another Tool.
    const other = await sign(antiphonClaims(), received("antiphon.intake", "{}"));
    const unlisted = await captured(() => send(motif, other, received(`antiphon.${NAME}`, JSON.stringify(MESSAGE))));
    all.push(...unlisted.lines);
    await note(Promise.resolve(unlisted));
    // An internal error: a stored Vocabulary antiphon-core refuses, holding the markers.
    await DB.prepare("UPDATE vocabulary_versions SET body = ? WHERE revision = 1").bind(JSON.stringify({ categories: [{ id: REPLY, label: NAME, closing: REQUEST }] })).run();
    await note(run("antiphon.intake", MESSAGE));
    // No Vocabulary.
    await reset(null);
    await note(run("antiphon.intake", MESSAGE));

    expect([...outcomes].sort()).toEqual(["internal", "invalid_arguments", "not_found", "ok", "refused", "refused_chat", "unavailable"]);
    for (const text of [...all, ...errors]) {
      for (const m of MARKERS) expect(text).not.toContain(m);
    }
    expect(await written()).toBe(0);
  });

  it("keeps the sample Vocabulary's own text out of the log line", async () => {
    const { lines } = await callWith("antiphon.intake", { category: "speaking" });
    const vocabulary = JSON.parse(SAMPLE_VOCABULARY) as { categories: { label: string }[] };
    for (const c of vocabulary.categories) expect(lines[0]).not.toContain(c.label);
  });
});
