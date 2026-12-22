import { env } from "cloudflare:workers";
import { type BackupEntrypoint, type Candidate, type CopyIndex, type NextFile, decodePart, open, parseVerifiers, partPath, verifyIndex } from "@polyphony/backup";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { judgeTonight, words } from "../src/domain/night.ts";
import { createBackup } from "../src/index.ts";
import { type CopiesBucket, putFile } from "../src/shell/bucket.ts";
import { RETRY_AFTER_MS, runNight } from "../src/shell/night.ts";
import { COMPONENTS, DAY, bucket, clear, clock, files, now, older, ownerKey, read, tonicKv, world } from "./world.ts";

beforeEach(clear);
afterEach(() => vi.restoreAllMocks());

const setsOf = async (component: string) => [...new Set((await files()).filter((k) => k.includes(`/${component}/`)).map((k) => k.split("/")[1] ?? ""))];
async function indexOf(component: string): Promise<CopyIndex> {
  const [set = ""] = await setsOf(component);
  return verifyIndex(await read(`sets/${set}/${component}/index.json`), await parseVerifiers(world.BACKUP_VERIFYING_KEYS), { environment: "staging", component, set });
}

describe("Given the nightly run on staging, with the real data Workers", () => {
  it("when it ends, then each component's stores and keys are in the bucket, sealed and signed by its own Worker", async () => {
    await tonicKv.put("profile/draft", "a private draft");
    const night = await runNight(world, clock());
    expect(night).toEqual({ copied: 4, removed: 0, alerts: [] });
    const stores = Object.fromEntries(await Promise.all(COMPONENTS.map(async (c) => [c, (await indexOf(c)).parts.map((p) => `${p.store}:${p.resource}`)])));
    expect(stores).toEqual({
      fermata: ["d1:fermata-db", "clients:fermata-kv", "secrets:"],
      "motif-fugue": ["d1:fugue-db", "posts:fugue-posts", "secrets:"],
      "motif-repertoire": ["d1:repertoire-db"],
      "motif-tonic": ["profile:tonic-kv", "secrets:"],
    });
    expect((await indexOf("motif-tonic")).commit).toBe("c".repeat(40));
  });

  it("then the Owner's key opens a part, and nothing in the bucket shows a value, a stored key or a secret", async () => {
    await tonicKv.put("profile/draft", "a private draft");
    await runNight(world, clock());
    const [set = ""] = await setsOf("motif-tonic");
    const opened = decodePart(await open(await read(partPath(set, "motif-tonic", 0, "profile")), ownerKey), { store: "profile", kind: "kv" });
    expect(opened).toMatchObject({ entries: [{ key: "profile/draft", value: "a private draft" }] });
    for (const path of await files()) {
      const text = new TextDecoder().decode(await read(path));
      if (path.endsWith(".age")) expect(text).toMatch(/^age-encryption\.org\/v1\n/);
      for (const secret of ["private draft", "profile/draft", "made-up", "TONIC_SIGNING_KEY"]) expect(text).not.toContain(secret);
    }
  });
});

describe("Given one component can't be copied", () => {
  it("when a minute clears it, then the second try is a whole copy in its own set, and nobody is told", async () => {
    await tonicKv.put("surprise", "x");
    const c = clock(() => tonicKv.delete("surprise"));
    expect(await runNight(world, { ...c, now: () => now() + c.waits.length * 2 })).toMatchObject({ copied: 4, alerts: [] });
    expect(c.waits).toEqual([RETRY_AFTER_MS]);
  });

  it("when it fails twice, then the others are copied, its older copies stay and the Owner is told which and why", async () => {
    await tonicKv.put("surprise", "x");
    const tonicOld = await older("motif-tonic", 40 * DAY, { profile: 3 });
    const tonicNewer = await older("motif-tonic", 2 * DAY, { profile: 3 });
    const repertoireOld = await older("motif-repertoire", 41 * DAY, { d1: 0 });
    expect(await runNight(world, clock())).toEqual({ copied: 3, removed: 1, alerts: ["motif-tonic:profile-undeclared-key-of-an"] });
    expect(await setsOf("motif-tonic")).toEqual([tonicOld, tonicNewer]);
    expect(await setsOf("motif-repertoire")).not.toContain(repertoireOld);
  });

  it("when a Worker doesn't answer at all, then the Owner is told and the rest goes on", async () => {
    const down = { describe: () => Promise.reject(new Error("a secret in an error")), copy: () => Promise.reject(new Error("x")) } as unknown as BackupEntrypoint;
    expect(await runNight({ ...world, FERMATA: down }, clock())).toEqual({ copied: 3, removed: 0, alerts: ["fermata:copy-failed-unexpectedly"] });
  });
});

describe("Given a store that lost data since the last copy", () => {
  it("when it is empty tonight, then the Owner is told tonight and every night until it isn't", async () => {
    await older("motif-tonic", 2 * DAY, { profile: 3 });
    await older("motif-tonic", DAY, { profile: 0 });
    expect((await runNight(world, clock())).alerts).toEqual(["motif-tonic:profile-is-empty-but-had-data-in"]);
  });

  it("when it holds less than half, then the Owner is told; when only a little less, or it had few rows, then not", async () => {
    await tonicKv.put("profile/draft", "d");
    await older("motif-tonic", DAY, { profile: 12 });
    expect((await runNight(world, clock())).alerts).toEqual(["motif-tonic:profile-shrank-sharply"]);
    await clear();
    await tonicKv.put("profile/draft", "d");
    await older("motif-tonic", DAY, { profile: 9 });
    expect((await runNight(world, clock())).alerts).toEqual([]);
  });

  it("when client registrations come and go, or were too many to copy, then only the second is worth a word", () => {
    const fermata = { component: "fermata", stores: [{ store: "d1" }, { store: "clients", mayBeEmpty: true }] };
    const copy = (set: string, clients: number | null, tooLarge: string[] = []): Candidate => ({
      set,
      index: { v: 1, environment: "staging", component: "fermata", set, madeAt: 0, commit: "c", sealedTo: [], startedEmpty: [], tooLarge, parts: [["d1", 5] as const, ...(clients === null ? [] : [["clients", clients] as const])].map(([store, count]) => ({ store, count, kind: "kv", resource: "r", bytes: 1, sha256: "" })) },
    });
    const [last, tonight] = ["20261201T084100Z", "20261202T084100Z"];
    expect(judgeTonight(fermata, [copy(last, 50), copy(tonight, 0)], tonight)).toEqual({ usable: tonight, alerts: [] });
    expect(judgeTonight(fermata, [copy(last, 50), copy(tonight, null, ["clients"])], tonight)).toEqual({ usable: tonight, alerts: ["fermata:clients-left-out-as-too-large"] });
    expect(judgeTonight(fermata, [copy(last, 50)], tonight)).toEqual({ usable: last, alerts: ["fermata:tonights-copy-is-missing"] });
  });
});

describe("Given old sets", () => {
  it("then one past 30 days goes once every component in it has a newer usable copy, and not before the lock on its last file has ended", async () => {
    await tonicKv.put("profile/draft", "d");
    const gone = await older("motif-tonic", 31 * DAY, { profile: 1 });
    await older("fermata", 31 * DAY, { d1: 0 });
    const locked = await older("motif-tonic", 30 * DAY + 600, { profile: 1 });
    const kept = await older("motif-tonic", 29 * DAY, { profile: 1 });
    const unknown = await older("fermata", 50 * DAY, { d1: 0 });
    await bucket.put(`sets/${unknown}/retired/index.json`, "{}");
    // The first two share a set or are a second apart; either way both go.
    const night = await runNight(world, clock());
    expect(night.removed).toBeGreaterThan(0);
    const left = [...new Set((await files()).map((k) => k.split("/")[1]))];
    expect(left).not.toContain(gone);
    expect(left).toEqual(expect.arrayContaining([locked, kept, unknown]));
  });

  it("then an old copy stays while the only newer one is altered", async () => {
    await tonicKv.put("profile/draft", "d");
    const old = await older("motif-tonic", 31 * DAY, { profile: 1 });
    // Tonight's part is changed in the bucket after it is written.
    const spoiled = new Proxy(world.COPIES, {
      get: (t, k) => (k === "list" ? async (o: { prefix: string }) => { const p = await t.list(o); return { ...p, objects: p.objects.map((x) => (x.key.includes(old) ? x : { key: x.key, size: x.size + 1, checksums: x.checksums })) }; } : (t as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[k]?.bind(t)),
    });
    const night = await runNight({ ...world, COPIES: spoiled }, clock());
    expect(night.alerts).toContain("motif-tonic:profile-was-altered");
    expect(await setsOf("motif-tonic")).toContain(old);
  });
});

describe("Security: given a data Worker or the collector is taken over", () => {
  const answering = (component: string, ...answers: NextFile[]): BackupEntrypoint => ({ describe: async () => ({ component, stores: [] }), copy: async () => { const left = [...answers]; return async () => left.shift() ?? { done: true }; } });

  it("when a data Worker answers with a file for another component, another set or a made-up place, then nothing is written", async () => {
    for (const path of ["sets/20261222T000000Z/fermata/index.json", "sets/20261222T000000Z/motif-tonic/index.json", "before-restore/x", "sets/../motif-tonic/index.json"]) {
      const night = await runNight({ ...world, MOTIF_TONIC: answering("motif-tonic", { file: { path, bytes: new Uint8Array(1), nearLimit: false } }) }, clock());
      expect(night.alerts).toEqual(["motif-tonic:a-file-is-not-in-its-own-copys"]);
      expect(await files()).not.toContain(path);
      await clear();
    }
    expect((await runNight({ ...world, MOTIF_TONIC: answering("fermata") }, clock())).alerts).toEqual(["motif-tonic:another-component-answered"]);
  });

  it("when a file of a copy is there already, then it isn't written over", async () => {
    const [set, file] = ["20261222T000000Z", { path: "sets/20261222T000000Z/motif-tonic/0-profile.age", bytes: new Uint8Array([1]), nearLimit: false }];
    const bucket = env["COPIES"] as unknown as CopiesBucket;
    await putFile(bucket, set, "motif-tonic", file);
    await expect(putFile(bucket, set, "motif-tonic", { ...file, bytes: new Uint8Array([2]) })).rejects.toThrow(/there already/);
    expect(new Uint8Array((await (await bucket.get(file.path))?.arrayBuffer()) as ArrayBuffer)).toEqual(new Uint8Array([1]));
  });

  it("when a set dated next year is asked for, then every Worker refuses", async () => {
    const next = `${new Date().getUTCFullYear() + 1}0101T000000Z`;
    for (const c of [world.FERMATA, world.MOTIF_FUGUE, world.MOTIF_REPERTOIRE, world.MOTIF_TONIC]) {
      expect(await (await c.copy(next))()).toEqual({ failed: "the set isn't for now" });
    }
  });

  it("then the collector holds one bucket, the four Backup entrypoints and public halves, at every level, and no route", () => {
    const config = JSON.parse(env["WRANGLER_CONFIG"] as string) as Record<string, unknown> & { env: Record<string, Record<string, unknown>> };
    for (const [name, level] of Object.entries({ local: config, ...config.env })) {
      const { r2_buckets, services, vars } = level as unknown as { r2_buckets: unknown; services: { service: string; entrypoint: string }[]; vars: object };
      expect(r2_buckets).toEqual([{ binding: "COPIES", bucket_name: `polyphony-backup-${name}` }]);
      expect(services.map((s) => [s.service, s.entrypoint])).toEqual(COMPONENTS.map((c) => [`polyphony-${c}-${name}`, "Backup"]));
      expect(Object.keys(vars)).toEqual(name === "local" ? ["POLYPHONY_ENVIRONMENT"] : ["POLYPHONY_ENVIRONMENT", "BACKUP_VERIFYING_KEYS"]);
      for (const none of ["routes", "d1_databases", "kv_namespaces", "durable_objects", "queues"]) expect(level).not.toHaveProperty(none);
    }
  });
});

describe("Given what the run writes in the log", () => {
  it("then each alert is one error line of code words the logger accepts", async () => {
    await tonicKv.put("surprise", "a private value");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = vi.spyOn(console, "log").mockImplementation(() => {});
    await createBackup(clock()).scheduled(null, world);
    expect(errors.mock.calls.map(([l]) => JSON.parse(String(l)) as object)).toEqual([expect.objectContaining({ worker: "backup", environment: "staging", outcome: "copy_problem", reason: "motif-tonic:profile-undeclared-key-of-an" })]);
    expect(events.mock.calls.map(([l]) => JSON.parse(String(l)) as object)).toEqual([expect.objectContaining({ outcome: "night_done", count: 3 })]);
  });

  it("when the run itself breaks, then that is an error line too", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await createBackup(clock()).scheduled(null, { ...world, BACKUP_VERIFYING_KEYS: "not json, and secret" });
    expect(errors.mock.calls.map(([l]) => String(l)).join()).toMatch(/"outcome":"error"/);
    expect(errors.mock.calls.map(([l]) => String(l)).join()).not.toContain("secret");
  });

  it("then words keep to the logger's shape", () => {
    expect(words("d1: undeclared table old_notes")).toBe("d1-undeclared-table-old-notes");
    expect(words("the index's signature is wrong")).toBe("the-indexs-signature-is-wrong");
  });
});
