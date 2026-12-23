// The copy outside Cloudflare (OPS-0005 PR 5, D-399).
import { setTime } from "@polyphony/backup";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackup } from "../src/index.ts";
import { HELD_BACK, runNight } from "../src/shell/night.ts";
import type { BackupEnv, Clock } from "../src/shell/night.ts";
import { type Backblaze, backblaze } from "./backblaze.ts";
import { BUDGET_SECONDS } from "../src/shell/outside.ts";
import { OUTSIDE_KEY } from "./outside-key.ts";
import { COMPONENTS, DAY, clear, clock, files, now, older, read, tonicKv, world } from "./world.ts";

let outside: Backblaze;
beforeEach(async () => {
  await clear();
  outside = backblaze();
});
afterEach(() => vi.restoreAllMocks());

async function night(env: BackupEnv = world, c: Clock = clock()) {
  const alerts: string[] = [];
  return { ...(await runNight(env, c, (a) => alerts.push(a))), alerts };
}
const text = (names: Iterable<string>) => [...names].toSorted();
const componentOf = (path: string) => path.split("/")[2] ?? "";

describe("Given a night whose copies are good", () => {
  it("when it ends, then the same sealed files are at Backblaze, byte for byte, each copy's index last", async () => {
    await tonicKv.put("profile/draft", "a private draft");
    expect(await night()).toEqual({ copied: 4, removed: 0, alerts: [] });
    expect(text(outside.files.keys())).toEqual(text(await files()));
    for (const [name, bytes] of outside.files) expect(bytes).toEqual(await read(name));
    const uploads = outside.calls.filter((c) => c.startsWith("upload ")).map((c) => c.slice("upload ".length));
    for (const c of COMPONENTS) expect(uploads.filter((u) => componentOf(u) === c).findIndex((u) => u.endsWith("/index.json"))).toBe(uploads.filter((u) => componentOf(u) === c).length - 1);
  });

  it("then a copy that can't be used isn't sent, so an emptied store never looks like the newest copy outside", async () => {
    await older("motif-tonic", 2 * DAY, { profile: 3 });
    expect((await night()).alerts).toEqual(["motif-tonic:profile-is-empty-but-had-data-in"]);
    expect(text(new Set([...outside.files.keys()].map(componentOf)))).toEqual(["fermata", "motif-fugue", "motif-repertoire"]);
  });
});

describe("Given Backblaze has a bad moment", () => {
  it.each([
    ["an upload is refused as busy", "upload", { status: 503, code: "service_unavailable" }],
    ["an upload's token has run out", "upload", { status: 401, code: "expired_auth_token" }],
    ["an upload gets no answer", "upload", "no answer"],
    ["signing in gets no answer", "authorize", "no answer"],
    ["no upload address comes", "url", { status: 500, code: "internal_error" }],
  ] as const)("when %s, then it is asked again and nobody is told", async (_, step, answer) => {
    outside.fail(step, answer, 1);
    const c = clock();
    expect(await night(world, c)).toMatchObject({ copied: 4, alerts: [] });
    expect(text(outside.files.keys())).toEqual(text(await files()));
    expect(c.waits).toHaveLength(1);
  });
});

describe("Given the copy outside fails", () => {
  it("when one component's file is refused every time, then the Owner is told which, its index never goes, and the others are sent", async () => {
    outside.fail("upload", { status: 503, code: "service_unavailable" }, Infinity, "/motif-fugue/1-");
    expect(await night()).toEqual({ copied: 4, removed: 0, alerts: ["motif-fugue:outside-store-did-not-answer"] });
    expect([...outside.files.keys()].filter((f) => f.endsWith("/index.json")).map(componentOf).toSorted()).toEqual(["fermata", "motif-repertoire", "motif-tonic"]);
  });

  it.each([
    ["the key was withdrawn", "authorize", { status: 401, code: "unauthorized" }, "all:outside-key-was-refused"],
    ["the account is over its limit", "upload", { status: 403, code: "cap_exceeded" }, "outside-store-is-over-its-limit"],
    ["the request is refused for another reason", "upload", { status: 400, code: "bad_request" }, "outside-store-refused-a-file"],
    ["the answer says 200 but isn't Backblaze's", "upload", "a stranger's 200", "outside-store-answered-wrongly"],
  ] as const)("when %s, then it isn't asked again, the copies in Cloudflare stand, and the Owner is told why", async (_, step, answer, why) => {
    outside.fail(step, answer);
    const c = clock();
    const done = await night(world, c);
    expect(done).toMatchObject({ copied: 4, removed: 0 });
    expect(done.alerts).toEqual(why.startsWith("all:") ? [why] : COMPONENTS.map((x) => `${x}:${why}`.slice(0, x.length + 1 + 32)));
    expect(c.waits).toEqual([]);
    expect(await files()).not.toEqual([]);
  });

  it("when every upload hangs, then Backblaze gets its few minutes and no more, so the night still ends and says so", async () => {
    outside.fail("upload", "no answer");
    let passed = 0;
    // Each try takes the two minutes it may: one for an address, one for the upload.
    const slow = { now: () => clock().now() + passed, wait: async () => void (passed += 120) };
    expect((await night(world, slow)).alerts).toEqual(["fermata:outside-store-did-not-answer", ...COMPONENTS.slice(1).map((c) => `${c}:outside-store-took-too-long`)]);
    expect(passed).toBeLessThanOrEqual(BUDGET_SECONDS + 120);
  });

  it("when the key is for two buckets, then nothing is sent to either", async () => {
    outside = backblaze(["bucket-1", "bucket-2"]);
    expect((await night()).alerts).toEqual(["all:outside-key-is-not-for-one"]);
    expect(outside.calls).toEqual(["authorize"]);
  });

  it("when the key isn't one, then the Owner is told, and Backblaze is never asked", async () => {
    for (const OUTSIDE of ["", "no colon in it"]) {
      expect((await night({ ...world, OUTSIDE_KEY: OUTSIDE })).alerts).toEqual(["all:outside-key-does-not-read"]);
      await clear();
    }
    expect(outside.calls).toEqual([]);
  });

  it("then no line logged holds the key, a token, an address or Backblaze's own words", async () => {
    const lines: string[] = [];
    for (const m of ["log", "error", "warn"] as const) vi.spyOn(console, m).mockImplementation((l) => void lines.push(String(l)));
    outside.fail("upload", { status: 400, code: "bad_request" });
    await createBackup(clock()).scheduled(null, world);
    expect(lines).toHaveLength(COMPONENTS.length + 1);
    for (const secret of [OUTSIDE_KEY, ...OUTSIDE_KEY.split(":"), btoa(OUTSIDE_KEY), "token", "backblaze", "never repeated"]) expect(lines.join("\n")).not.toContain(secret);
  });
});

describe("Given an environment held back from Backblaze (FU-904)", () => {
  it("security: when production's night ends, then Backblaze was never asked for anything", async () => {
    expect(HELD_BACK).toEqual(["production"]);
    await night({ ...world, POLYPHONY_ENVIRONMENT: "production" });
    expect(outside.calls).toEqual([]);
  });

  it("then its copies are made, and old ones let go in Cloudflare, as before", async () => {
    const set = await older("motif-fugue", 40 * DAY, { d1: 0 });
    const alerts: string[] = [];
    expect(await runNight(world, clock(), (a) => alerts.push(a), ["staging"])).toEqual({ copied: 4, removed: 1 });
    expect([alerts, outside.calls, await files(`sets/${set}/`)]).toEqual([[], [], []]);
  });
});

describe("Given a set past its 30 days", () => {
  const old = () => older("motif-fugue", 40 * DAY, { d1: 0 });
  const there = async (set: string) => (await files(`sets/${set}/`)).length > 0;

  it("when the night's copies are at Backblaze, then the old set is hidden there, which lets it be deleted, and removed here", async () => {
    const set = await old();
    for (const f of await files()) outside.files.set(f, await read(f));
    const oldFiles = await files();
    expect(await night()).toMatchObject({ removed: 1, alerts: [] });
    expect(text(outside.hidden)).toEqual(text(oldFiles));
    expect(await there(set)).toBe(false);
  });

  it("when Backblaze never had it, or has hidden it already, then it is removed here all the same", async () => {
    const set = await old();
    const [first = ""] = await files();
    outside.files.set(first, new Uint8Array());
    outside.hidden.add(first);
    expect(await night()).toMatchObject({ removed: 1, alerts: [] });
    expect(await there(set)).toBe(false);
  });

  it("when its component's new copy didn't reach Backblaze, then the old one is kept in both places", async () => {
    const set = await old();
    const other = await older("motif-repertoire", 41 * DAY, { d1: 0 });
    for (const f of await files()) outside.files.set(f, await read(f));
    outside.fail("upload", { status: 503, code: "service_unavailable" }, Infinity, "/motif-fugue/");
    expect(await night()).toMatchObject({ removed: 1 });
    expect(await there(set)).toBe(true);
    expect([...outside.hidden].every((f) => f.startsWith(`sets/${other}/`))).toBe(true);
    expect(outside.hidden.size).toBeGreaterThan(0);
  });

  it("when it holds two components and only one's new copy reached Backblaze, then it is kept whole", async () => {
    const set = await old();
    expect(await older("motif-repertoire", now() - (setTime(set) ?? 0), { d1: 0 })).toBe(set);
    outside.fail("upload", { status: 503, code: "service_unavailable" }, Infinity, "/motif-fugue/");
    expect(await night()).toMatchObject({ removed: 0 });
    expect(new Set((await files(`sets/${set}/`)).map(componentOf))).toEqual(new Set(["motif-fugue", "motif-repertoire"]));
  });

  it("when Backblaze won't hide it, then it stays here too, so the next night tries again, and the Owner is told", async () => {
    const set = await old();
    for (const f of await files()) outside.files.set(f, await read(f));
    outside.fail("hide", { status: 503, code: "service_unavailable" });
    expect(await night()).toMatchObject({ removed: 0, alerts: ["all:outside-store-did-not-answer"] });
    expect(await there(set)).toBe(true);
  });
});
