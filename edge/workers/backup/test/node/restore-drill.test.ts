// The restore drill end to end (development/runbooks/restore-drill.md): a
// made-up site is published through its own Tools, copied by its own Workers,
// and put back into another one, which then serves the same pages. Runs in
// Node: the drill starts workerd itself.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain script, with no types.
import { fetchCopies, restoreSite, stopwatch } from "../../../../../development/scripts/backup/drill/drill.mjs";
// @ts-expect-error: a plain script, with no types.
import { HOME_WORDS, LESSON_WORDS, madeUpCopies, rehearsalSettings } from "../../../../../development/scripts/backup/drill/rehearsal.mjs";
// @ts-expect-error: a plain script, with no types.
import { buildWorkers } from "../../../../../development/scripts/backup/drill/site.mjs";
// @ts-expect-error: a plain script, with no types.
import { DECLARATIONS } from "../../../../../development/scripts/backup/lib/copies.mjs";
// @ts-expect-error: a plain script, with no types.
import { newIdentity } from "../../../../../development/scripts/backup/lib/recovery-keys.mjs";

type Bucket = { list(): Promise<Map<string, number>>; get(key: string): Promise<Uint8Array | null> };
type Check = { name: string; ok: boolean; why?: string };
type Site = {
  url: string;
  get(path: string, init?: object): Promise<{ status: number; text: string }>;
  call(to: string, method: string, ...args: unknown[]): Promise<string>;
  store(component: string, declared: object): Promise<{ prepare(sql: string): { all(): Promise<{ results: unknown[] }> } }>;
  refused(): number;
  stop(): Promise<void>;
};

const environment = "production";
const commit = "c".repeat(40);
const dir = mkdtempSync(join(tmpdir(), "restore-drill-"));
const bundles = join(dir, "bundles");
const settings = rehearsalSettings(environment);
let bucket: Bucket;
let liveHome: string;

const fetched = (from: Bucket = bucket) => fetchCopies({ environment, bucket: from, vars: settings.vars });
const restore = async (name: string, over: object = {}): Promise<{ site: Site; checks: Check[]; migrated: Record<string, string[]> }> =>
  restoreSite({ environment, copies: await fetched(), ...settings, bundles, dir: join(dir, name), commit, liveHome, watch: stopwatch(), ...over });

beforeAll(async () => {
  buildWorkers(bundles, environment);
  ({ bucket, liveHome } = await madeUpCopies({ environment, settings, bundles, dir: join(dir, "source"), commit, declarations: DECLARATIONS }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("Given one night's copies of a site", () => {
  let site: Site, checks: Check[], migrated: Record<string, string[]>;
  beforeAll(async () => {
    ({ site, checks, migrated } = await restore("scratch"));
  });
  afterAll(async () => site.stop());

  it("when they are restored, then the scratch site answers a visitor as the site did", async () => {
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks).toHaveLength(9);
    expect((await site.get("/")).text).toContain(HOME_WORDS);
    expect(await site.call("CHAT", "callTool", "repertoire.search", JSON.stringify({ words: "rehearse restore" }), crypto.randomUUID())).toContain(LESSON_WORDS);
    expect(migrated).toEqual({ fermata: [], "motif-fugue": [], "motif-repertoire": [] });
  });

  it("security: then it listens on this machine alone, and its own calls need the key only it has", async () => {
    expect(new URL(site.url).hostname).toBe("127.0.0.1");
    const body = JSON.stringify({ to: "LOCKDOWN", method: "lockdownState", args: [] });
    for (const headers of [{}, { "x-drill-key": "guess" }]) expect((await fetch(`${site.url}/__drill`, { method: "POST", headers, body })).status).toBe(404);
  });

  it("security: then no session came back with it", async () => {
    const db = await site.store("fermata", { kind: "d1", binding: "DB" });
    expect((await db.prepare("SELECT * FROM grants_sessions").all()).results).toEqual([]);
    expect((await db.prepare("SELECT * FROM subjects").all()).results).toHaveLength(1);
  });
});

describe("security: Given something that isn't right", () => {
  it("when a sealed part was altered, then nothing is restored from it", async () => {
    const altered: Bucket = {
      list: () => bucket.list(),
      get: async (key) => {
        const bytes = await bucket.get(key);
        return bytes !== null && key.includes("/motif-fugue/0-") ? bytes.with(-1, (bytes.at(-1) ?? 0) ^ 1) : bytes;
      },
    };
    await expect(fetched(altered)).rejects.toThrow("the d1 part of motif-fugue's copy is not what was signed");
  });

  it("when the recovery key is another one, then no part opens", async () => {
    await expect(restore("wrong-key", { recoveryKey: newIdentity() })).rejects.toThrow("the recovery key doesn't open this part");
  });

  it("when the Owner's address is another one, then it stops, without quoting either", async () => {
    await expect(restore("wrong-address", { ownerEmail: "someone@example.org" })).rejects.toThrow(/^the Owner's address doesn't fit the restored Fermata: [^@]*$/);
  });
});
