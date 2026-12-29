// CAD-0011 PR 1: Cadence's page read. Overture hands over a Page's Blocks
// and a deadline; Cadence plans the page for the public Viewer, reads the
// kept Panels under its own claims, and answers per Panel, so one Motif's
// failure costs its own Panel only.
import { chatModelScopes, copyKey, createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { createExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import panels from "../../../../crates/counterpoint/data/panels.json";
import { MOTIF_TIMEOUT_MS } from "../src/domain/limits.ts";
import { PublicChat } from "../src/index.ts";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { logsOf } from "./helpers.ts";
import { answered, disable, manifestOf, probe, resetClock } from "./registry/states.ts";
import { GOOD, LATEST, MANIFESTS, ONLINE, PROFILE, RID, SECRET, SLUG, after, askByHand, ends, err, ok, own, page, panel, post, read, world } from "./page_read_world.ts";

afterEach(resetClock);

const keyOf = (kind: string, args = {}) => {
  const k = copyKey(kind, args, "public");
  if (!k.ok) throw new Error("copyKey");
  return k.value;
};

async function claimsOf(signed: string, audience: string) {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
  if (!keys.ok) throw new Error("keys");
  const v = await verifyClaims(signed, keys.value, audience, Math.floor(Date.now() / 1000));
  if (!v.ok) throw new Error(v.error.type);
  return v.value.claims;
}

describe("given a Page with Panels of two Motifs", () => {
  it("when it is read, then the plan, each Panel's checked answer, Lockdown and each Motif's state come back", async () => {
    const w = await world();
    const a = await read(w, page(own, PROFILE, panel("site.chat"), LATEST, post(SLUG)));
    expect(a.lockdown).toBe("off");
    expect(a.problem).toBeUndefined();
    expect(a.plan?.type === "page" && a.plan.items.map((i) => (i.type === "own" ? "own" : i.kind))).toEqual(["own", "tonic.profile", "site.chat", "fugue.latest", "fugue.read"]);
    expect(a.motifs).toEqual({ tonic: "Online", fugue: "Online" });
    // A site.* Panel reads nothing, so it has no entry; sections are the plan's.
    expect(a.panels).toEqual([
      { section: 1, key: keyOf("tonic.profile"), read: { type: "answered", items: 1 }, code: "ok", value: GOOD["tonic.profile"] },
      { section: 3, key: keyOf("fugue.latest"), read: { type: "answered", items: 1 }, code: "ok", value: GOOD["fugue.latest"] },
      { section: 4, key: keyOf("fugue.read", { slug: SLUG }), read: { type: "answered", items: 1 }, code: "ok", value: GOOD["fugue.read"] },
    ]);
  });

  it("then each Motif gets claims for the chat Subject and the Grant page, holding only its own read Scopes", async () => {
    const w = await world();
    await read(w, page(PROFILE, post(SLUG)));
    expect(w.tonic.calls.map((c) => [c.tool, c.args])).toEqual([["tonic.profile", "{}"]]);
    expect(w.fugue.calls.map((c) => [c.tool, JSON.parse(c.args)])).toEqual([["fugue.read", { slug: SLUG }]]);
    expect(await claimsOf(w.tonic.calls[0]?.signed ?? "", "tonic")).toMatchObject({ subject: "chat", grant: "page", scopes: ["tonic:read"], request: RID, issuer: TEST_ISSUER });
    expect(await claimsOf(w.fugue.calls[0]?.signed ?? "", "fugue")).toMatchObject({ subject: "chat", grant: "page", scopes: ["fugue:read"] });
  });

  it("when one Motif is slow, then the other Panel is answered and the page is back by its deadline", async () => {
    const w = await world();
    w.fugue.answer = () => after(1_500, ok(GOOD["fugue.latest"]));
    const { got, tookMs } = await askByHand([w.fugue, w.tonic], () => read(w, page(LATEST, PROFILE), 200));
    expect(tookMs).toBeLessThanOrEqual(200);
    expect(ends(got)).toEqual(["failed:deadline", "answered:ok"]);
  });

  it("when several slow reads come before a fast one, then the fast one isn't held up", async () => {
    const w = await world();
    w.fugue.answer = () => after(1_500, ok(GOOD["fugue.read"]));
    const a = await read(w, page(post("a"), post("b"), post("c"), post("d"), post("e"), post("f"), post("g"), PROFILE), 200);
    expect(ends(a)).toEqual([...Array<string>(7).fill("failed:deadline"), "answered:ok"]);
  });

  it("when the deadline is longer than any Motif call may take, then Cadence's own ceiling holds", async () => {
    const w = await world();
    w.tonic.answer = () => after(1_500, ok(GOOD["tonic.profile"]));
    const { got, tookMs } = await askByHand([w.tonic], () => read(w, page(PROFILE), 60_000, [], createPublicChat({ motifTimeoutMs: 150 })));
    expect(tookMs).toBeLessThanOrEqual(150);
    expect(ends(got)).toEqual(["failed:deadline"]);
    expect(MOTIF_TIMEOUT_MS).toBe(10_000);
  });
});

describe("given a Motif that isn't taking calls", () => {
  it("when it is Disabled, then its Panel fails at once, uncontacted, and its state is in the answer", async () => {
    const w = await world({}, ...ONLINE, disable("fugue"));
    const a = await read(w, page(LATEST, PROFILE));
    expect(ends(a)).toEqual(["failed:motif_unavailable", "answered:ok"]);
    expect(a.motifs).toEqual({ fugue: "Disabled", tonic: "Online" });
    expect(w.fugue.calls).toEqual([]);
  });

  it("when it is Offline, then the same, saying Offline", async () => {
    const down = { ...MANIFESTS, MOTIF_FUGUE: "TransportFailed" as const };
    const w = await world({}, ...ONLINE, probe(down), probe(down), probe(down));
    const a = await read(w, page(LATEST));
    expect(ends(a)).toEqual(["failed:motif_unavailable"]);
    expect(a.motifs).toEqual({ fugue: "Offline" });
    expect(w.fugue.calls).toEqual([]);
  });
});

describe("given empty states", () => {
  it("when the registry holds no Motif, then the plan has the Page's own Blocks only and no Motif is contacted", async () => {
    const w = await world({}, () => {});
    expect(await read(w, page(own, PROFILE, LATEST))).toEqual({ lockdown: "off", plan: { type: "page", items: [{ type: "own", own: 0 }] }, motifs: {}, panels: [] });
    expect(await read(w, page(PROFILE))).toEqual({ lockdown: "off", plan: { type: "not_found" }, motifs: {}, panels: [] });
    expect(w.calls()).toBe(0);
  });

  it("when Fugue has published nothing, then its Panel is answered with 0 items", async () => {
    const w = await world();
    w.fugue.answer = () => ok({ about: "a", licence: {}, source: "https://x.example", body: { items: [] } });
    const a = await read(w, page(LATEST));
    expect(a.panels?.[0]?.read).toEqual({ type: "answered", items: 0 });
  });

  it("when a Page has no Motif Panel, then nothing is counted and no Motif is contacted", async () => {
    const keys: string[] = [];
    const w = await world({ PAGE_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success: true }) } });
    const a = await read(w, page(own, panel("site.chat")));
    expect(a.panels).toEqual([]);
    expect(keys).toEqual([]);
    expect(w.calls()).toBe(0);
  });
});

describe("the shipped Panel kinds", () => {
  it("each need a Scope the page read's claims can hold", () => {
    const scopes = chatModelScopes();
    if (!scopes.ok) throw new Error("scopes");
    const needed = (panels as { kinds: { scope?: string }[] }).kinds.flatMap((k) => (k.scope === undefined ? [] : [k.scope]));
    expect(needed.length).toBeGreaterThan(0);
    for (const s of needed) expect(scopes.value).toContain(s);
  });
});

describe("the page read's log lines", () => {
  it("are one for the page and one per read, marked as page, sharing the request id, with no Page or Motif text", async () => {
    const w = await world();
    w.tonic.answer = () => err("internal");
    const { result, records, lines } = await logsOf(() => read(w, page(PROFILE, post(SLUG), panel("fugue.nope"))));
    const mine = records.filter((r) => String(r.reason).startsWith("page"));
    expect(mine.every((r) => r.request_id === RID)).toBe(true);
    expect(mine.map((r) => [r.outcome, r.motif ?? null, r.tool ?? null, r.reason])).toEqual([
      ["tool_error", "tonic", "tonic.profile", "page:read:motif_error"],
      ["ok", "fugue", "fugue.read", "page:read"],
      ["ok", null, null, "page:page-read"],
    ]);
    const all = lines.join("\n");
    for (const text of [SECRET, SLUG, "fugue.nope", result.panels?.[0]?.key ?? "no key"]) expect(all).not.toContain(text);
  });
});

describe("PublicChat's entrypoint", () => {
  it("reads a page over its own env and context", async () => {
    const w = await world();
    const entry = new PublicChat(createExecutionContext(), w.env as never);
    expect(ends(JSON.parse(new TextDecoder().decode(await entry.readPage(page(PROFILE), 1_000, [], RID))))).toEqual(["answered:ok"]);
  });
});

describe("given a Motif whose manifest moved on", () => {
  it("when it no longer offers the read Tool, then the Panel is refused, uncontacted", async () => {
    const w = await world({}, probe({ ...MANIFESTS, MOTIF_FUGUE: answered(manifestOf("fugue", ["fugue.read"])) }));
    expect(ends(await read(w, page(LATEST)))).toEqual(["refused:not_offered"]);
    expect(w.fugue.calls).toEqual([]);
  });
});
