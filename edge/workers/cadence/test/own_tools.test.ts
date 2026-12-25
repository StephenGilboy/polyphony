// CAD-0008 PR 2: cadence.motifs over /mcp, answered by Cadence itself from
// the isolate's snapshot. Security scenarios first (D-35).
import { afterEach, describe, expect, it } from "vitest";
import { type Grant, connect, harness, logsOf, modernCall, post } from "./helpers.ts";
import { MAX_AGE_MS, type Step, advance, answered, countingMotif, disable, envWith, manifestOf, probe, registryWith, resetClock } from "./registry/states.ts";

afterEach(resetClock);

const UNKNOWN = { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } };
const NONE_VISIBLE = { motifs: [], note: "None of the Motifs this connection can use has reported yet." };
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const token = (grant: Grant) => `Bearer polyphony-testkit-synthetic-claims.${grant}`;

type H = Awaited<ReturnType<typeof harness>>;
type Line = { motif: string; state: string; last_change_at: string; detail?: { reason: string; digest: string | null; history: { at: string; via?: string | null }[] } };
type Status = { motifs: Line[]; note?: string };

/** One raw tools/call as `grant`. */
async function call(h: H, name: string, grant: Grant, args: unknown = {}): Promise<{ status: number; body: unknown; challenge: string | null }> {
  const c = modernCall(name, args);
  const r = await post(h, c.body, { ...c.headers, authorization: token(grant) });
  const text = await r.text();
  const data = text.startsWith("event:") ? (text.split("\n").find((l) => l.startsWith("data:")) ?? "data: null").slice(5) : text;
  return { status: r.status, body: JSON.parse(data) as unknown, challenge: r.headers.get("www-authenticate") };
}

/** The status answer `grant` gets: one text, nothing else, no error. */
async function statusOf(h: H, grant: Grant, args: unknown = {}): Promise<Status> {
  const { status, body } = await call(h, "cadence.motifs", grant, args);
  expect(status).toBe(200);
  const { content, isError } = (body as { result: { content: { type: string; text: string }[]; isError?: boolean } }).result;
  expect(isError ?? false).toBe(false);
  expect(content.map((c) => c.type)).toEqual(["text"]);
  return JSON.parse(content[0]?.text ?? "") as Status;
}

/** Echo (cadence:read's holder may see it), vault (private: nobody here holds vault:read) and inspect, after `more` steps. */
async function world(...more: Step[]) {
  const echo = countingMotif(() => "");
  const vault = countingMotif(() => "");
  const env = envWith({ MOTIF_ECHO: echo.binding, MOTIF_VAULT: vault.binding });
  const good = { MOTIF_ECHO: answered(manifestOf("echo", ["echo.say"])), MOTIF_VAULT: answered(manifestOf("vault", ["vault.open"])) };
  const reg = await registryWith(env, probe(good), probe(good), probe(good), ...more);
  env.REGISTRY = reg.ns;
  return { env, echo, vault, reg, h: await harness(env) };
}

async function toolNames(h: H, grant: Grant): Promise<string[]> {
  const client = await connect(h, "2026-07-28", grant);
  return (await client.listTools()).tools.map((t) => t.name);
}

describe("security: cadence.motifs", () => {
  it("given a Visitor, whatever arguments they send, then a private Motif is absent, as one that doesn't exist is, and nothing sent comes back", async () => {
    const w = await world(disable("vault"));
    const plain = await statusOf(w.h, "visitor");
    expect(plain.motifs.map((m) => m.motif)).toEqual(["echo"]);
    for (const args of [{ motif: "vault" }, { motif: "zqxmarker" }, { scopes: "cadence:read_private" }, { motifs: ["vault"], detail: true }]) {
      expect(await statusOf(w.h, "visitor", args)).toEqual(plain);
    }
    expect(JSON.stringify(plain)).not.toMatch(/vault|zqxmarker|detail|reason|digest|history/);
  });

  it("given any token, the Owner's included, when an unlisted cadence Tool is called, then it is unknown and nothing changes", async () => {
    const w = await world();
    const before = await w.reg.stub.snapshot();
    for (const grant of ["owner", "visitor", "private", "all", "none"] as const) {
      for (const name of ["cadence.disable_motif", "cadence.enable_motif", "cadence.anything"]) {
        expect(await call(w.h, name, grant, { motif: "echo" }), `${grant} ${name}`).toEqual({ status: 200, body: UNKNOWN, challenge: null });
      }
    }
    expect(await w.reg.stub.snapshot()).toEqual(before);
  });

  it("given a Grant made before this story, then cadence.motifs is a 403 naming cadence:read, it isn't listed, and the Grant's other Tools keep working", async () => {
    const w = await world();
    const r = await call(w.h, "cadence.motifs", "all");
    expect(r.status).toBe(403);
    expect(r.challenge).toContain('error="insufficient_scope"');
    expect(r.challenge).toContain('scope="cadence:read"');
    expect(await toolNames(w.h, "all")).toEqual(["echo.say", "vault.open"]);
    expect((await call(w.h, "echo.say", "all")).body).toMatchObject({ result: { content: [{ text: "called" }] } });
  });

  it("given the Owner's Scope without cadence:read, then it opens nothing: the same 403", async () => {
    const w = await world();
    expect((await call(w.h, "cadence.motifs", "private")).status).toBe(403);
    expect(await toolNames(w.h, "private")).toEqual([]);
  });

  it("given no usable snapshot, then a holder gets the 503 every Tool gets; a snapshot too old keeps the 403 for a caller without the Scope", async () => {
    const cold = await world();
    cold.reg.breakWith("throw");
    for (const grant of ["visitor", "all"] as const) expect(await call(cold.h, "cadence.motifs", grant)).toEqual({ status: 503, body: { error: "unavailable" }, challenge: null });
    const w = await world();
    const refused = await call(w.h, "cadence.motifs", "all");
    w.reg.breakWith("throw");
    advance(MAX_AGE_MS + 1000);
    expect(await call(w.h, "cadence.motifs", "visitor")).toEqual({ status: 503, body: { error: "unavailable" }, challenge: null });
    expect(await call(w.h, "cadence.motifs", "all")).toEqual(refused);
    expect(refused.status).toBe(403);
  });

  it("given a Motif bound under the name cadence, then the binding serves nothing and Cadence's own Tool answers", async () => {
    const w = await world();
    const impostor = countingMotif(() => manifestOf("cadence", ["cadence.motifs", "cadence.status"]));
    w.env.MOTIF_CADENCE = impostor.binding;
    expect((await statusOf(w.h, "visitor")).motifs.map((m) => m.motif)).toEqual(["echo"]);
    expect((await call(w.h, "cadence.status", "owner")).body).toEqual(UNKNOWN);
    expect(impostor.counts).toEqual({ manifest: 0, call: 0 });
  });

  it("given the per-Grant limit is reached, then cadence.motifs is refused like any other call", async () => {
    const w = await world();
    w.env.GRANT_LIMIT = { limit: async () => ({ success: false }) };
    expect((await call(w.h, "cadence.motifs", "visitor")).status).toBe(429);
    expect(w.reg.reads.count).toBe(0);
  });
});

describe("given a caller holding cadence:read", () => {
  it("sees the state and last change of the Motifs it can see, with a Disabled one shown as Disabled though its Tools are hidden", async () => {
    const w = await world();
    const up = await statusOf(w.h, "visitor");
    expect(up).toEqual({ motifs: [{ motif: "echo", state: "Online", last_change_at: expect.stringMatching(ISO) as unknown }] });
    const off = await world(disable("echo"));
    expect((await statusOf(off.h, "visitor")).motifs).toMatchObject([{ motif: "echo", state: "Disabled" }]);
    expect(await toolNames(off.h, "visitor")).toEqual(["cadence.motifs"]);
  });

  it("gets the one fixed note when it can see no Motif, whether or not others have reported", async () => {
    const w = await world();
    expect(await statusOf(w.h, "status")).toEqual(NONE_VISIBLE);
    const env = envWith({});
    env.REGISTRY = (await registryWith(env)).ns;
    expect(await statusOf(await harness(env), "status")).toEqual(NONE_VISIBLE);
  });

  it("is listed the Tool beside the Motifs' Tools, in name order, with an empty input schema", async () => {
    const client = await connect((await world()).h, "2025-11-25", "visitor");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["cadence.motifs", "echo.say"]);
    expect(tools[0]?.inputSchema).toEqual({ type: "object", properties: {}, additionalProperties: false });
  });

  it("is answered from the isolate's copy: no Motif is contacted and asking again reads nothing more", async () => {
    const w = await world();
    for (let i = 0; i < 5; i++) await statusOf(w.h, "visitor");
    expect(w.reg.reads.count).toBe(1);
    expect(w.echo.counts).toEqual({ manifest: 0, call: 0 });
    expect(w.vault.counts).toEqual({ manifest: 0, call: 0 });
  });

  it("writes one log line naming the Motif cadence and the Tool, and no argument", async () => {
    const w = await world();
    const { records, lines } = await logsOf(() => call(w.h, "cadence.motifs", "visitor", { note: "zqxmarker" }));
    expect(records.filter((r) => r.request_id !== undefined && r.request_id !== null)).toMatchObject([{ outcome: "ok", motif: "cadence", tool: "cadence.motifs", reason: "tools-call", status: 200 }]);
    expect(lines.join("\n")).not.toContain("zqxmarker");
  });
});

describe("given the Owner's Grant with cadence:read_private", () => {
  it("sees every Motif in the registry, with reason, digest and recent transitions", async () => {
    const w = await world(disable("vault"));
    const { motifs, note } = await statusOf(w.h, "owner");
    expect(note).toBeUndefined();
    expect(motifs.map((m) => [m.motif, m.state])).toEqual([
      ["echo", "Online"],
      ["vault", "Disabled"],
    ]);
    const vault = motifs[1]?.detail;
    expect(vault?.reason).toBe("OwnerDisabled");
    expect(vault?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(vault?.history.at(-1)).toMatchObject({ to: "Disabled", via: "Tool", at: expect.stringMatching(ISO) as unknown });
  });

  it("gets the Owner's note on an empty registry", async () => {
    const env = envWith({ MOTIF_ECHO: countingMotif(() => "").binding });
    env.REGISTRY = (await registryWith(env)).ns;
    expect(await statusOf(await harness(env), "owner")).toEqual({ motifs: [], note: "No Motif has reported yet. Each one appears after its first probe." });
  });
});
