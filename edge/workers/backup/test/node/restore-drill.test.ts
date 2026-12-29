// The restore drill end to end (development/runbooks/restore-drill.md): a
// made-up site is published through its own Tools, copied by its own Workers,
// and put back into another one, which then serves the same pages. Then the
// Owner's side of it, in a terminal made for the test. Runs in Node: the
// drill starts workerd itself.
import { execFile, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type Part, decodePart, encodePart, indexPath, open, parseSigner, partPath, seal, setIdAt, sha256, signIndex, verifyIndex, parseVerifiers } from "@polyphony/backup";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error: a plain script, with no types.
import { askSite, copyChecks, fetchCopies, openCopies, restoreSite, signedByKeyProblem, stopwatch } from "../../../../../development/scripts/backup/drill/drill.mjs";
// @ts-expect-error: a plain script, with no types.
import { HOME_WORDS, LESSON_WORDS, madeUpCopies, rehearsalSettings } from "../../../../../development/scripts/backup/drill/rehearsal.mjs";
// @ts-expect-error: a plain script, with no types.
import { migrate, restoreStore } from "../../../../../development/scripts/backup/drill/restore.mjs";
// @ts-expect-error: a plain script, with no types.
import { buildWorkers, secretsFor, settingsFor, startSite } from "../../../../../development/scripts/backup/drill/site.mjs";
// @ts-expect-error: a plain script, with no types.
import { DECLARATIONS } from "../../../../../development/scripts/backup/lib/copies.mjs";
// @ts-expect-error: a plain script, with no types.
import { findLosses } from "../../../../../development/scripts/backup/lib/losses.mjs";
// @ts-expect-error: a plain script, with no types.
import { markers } from "../../../../../development/scripts/backup/lib/marker.mjs";
// @ts-expect-error: a plain script, with no types.
import { componentSigningJwk, newIdentity, publicHalves, recipientEntry } from "../../../../../development/scripts/backup/lib/recovery-keys.mjs";
// @ts-expect-error: a plain script, with no types.
import { cfApi } from "../../../../../development/scripts/deploy/lib/cf-api.mjs";
// @ts-expect-error: a plain script, with no types.
import { parsePepper, subjectIdOf } from "../../../../../development/scripts/deploy/lib/subject.mjs";
import { type Stores, cloudflareApi, shelf } from "./cloudflare-api.ts";

type Bucket = { list(): Promise<Map<string, number>>; get(key: string): Promise<Uint8Array | null> };
type Check = { name: string; ok: boolean; why?: string };
type Site = {
  url: string;
  get(path: string, init?: object): Promise<{ status: number; text: string }>;
  call(to: string, method: string, ...args: unknown[]): Promise<string>;
  store(component: string, declared: object): Promise<{ prepare(sql: string): { all(): Promise<{ results: unknown[] }> } }>;
  probe(): Promise<unknown>;
  stop(): Promise<void>;
};
type Restored = { site: Site; checks: Check[]; migrated: Record<string, string[]> };

const environment = "production";
const commit = "c".repeat(40);
const dir = mkdtempSync(join(tmpdir(), "restore-drill-"));
const bundles = join(dir, "bundles");
const settings = rehearsalSettings(environment);
const files = new Map<string, Uint8Array>();
let liveHome: string;

const bucketOf = (from: Map<string, Uint8Array>): Bucket => ({ list: async () => new Map([...from].map(([k, b]) => [k, b.length])), get: async (k) => from.get(k) ?? null });
const fetched = (from = files) => fetchCopies({ environment, bucket: bucketOf(from), vars: settings.vars });
const opened = async (from = files) => openCopies(await fetched(from), settings.recoveryKey);
const restore = async (name: string, from = files, over: object = {}): Promise<Restored> =>
  restoreSite({ environment, parts: await opened(from), ...settings, bundles, dir: join(dir, name), commit, liveHome, watch: stopwatch(), ...over });
const failures = (checks: Check[]) => checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.why}`);

/** The night with one component's copy changed and signed anew, as only its own Worker or the holder of its key could. */
async function resigned(component: string, change: { parts?: (p: Part[]) => Part[]; index?: object; at?: number; root?: string }) {
  const night = new Map([...files].filter(([k]) => k.split("/")[2] !== component));
  const old = [...files.keys()].find((k) => k.endsWith(`/${component}/index.json`))?.split("/")[1] ?? "";
  const place = { environment, component, set: old } as const;
  const index = await verifyIndex(files.get(indexPath(old, component)) ?? new Uint8Array(), await parseVerifiers(settings.vars.POLYPHONY_BACKUP_VERIFYING_KEYS), place);
  const parts = await Promise.all(index.parts.map(async (p, i) => decodePart(await open(files.get(partPath(old, component, i, p.store)) ?? new Uint8Array(), settings.recoveryKey), p)));
  const set = change.at === undefined ? old : setIdAt(change.at);
  const listed = [];
  for (const [i, part] of (change.parts?.(parts) ?? parts).entries()) {
    const bytes = await seal(encodePart(part), JSON.parse(settings.vars.POLYPHONY_BACKUP_RECIPIENTS));
    night.set(partPath(set, component, i, part.store), bytes);
    const was = index.parts.find((p) => p.store === part.store);
    if (was === undefined) throw new Error("not a part of the copy");
    listed.push({ ...was, bytes: bytes.length, sha256: await sha256(bytes) });
  }
  const signer = await parseSigner(JSON.stringify(componentSigningJwk(environment, change.root ?? settings.root, component)));
  night.set(indexPath(set, component), await signIndex({ ...index, set, parts: listed, ...change.index }, signer));
  return night;
}
const withSecret = (name: string, value?: string) => (parts: Part[]) =>
  parts.map((p) => {
    if (p.kind !== "secrets") return p;
    const { [name]: _, ...rest } = p.values;
    return { ...p, values: value === undefined ? rest : { ...rest, [name]: value } };
  });
const brokenSql = (parts: Part[]) => parts.map((p) => (p.kind === "d1" ? { ...p, schema: p.schema.map((r, i) => (i === 0 ? { ...r, sql: "CREATE TABLE planted (kohlrabi kohlrabi" } : r)) } : p));

/** The workerd processes that `parent` started. */
const running = (parent: number) => spawnSync("ps", ["-A", "-o", "ppid=,comm="], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.trim().startsWith(`${parent} `) && l.includes("workerd")).length;

beforeAll(async () => {
  buildWorkers(bundles, environment);
  const made = await madeUpCopies({ environment, settings, bundles, dir: join(dir, "source"), commit, declarations: DECLARATIONS });
  liveHome = made.liveHome;
  for (const k of (await made.bucket.list()).keys()) files.set(k, await made.bucket.get(k));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("Given one night's copies of a site", () => {
  let site: Site, checks: Check[], migrated: Record<string, string[]>;
  beforeAll(async () => {
    ({ site, checks, migrated } = await restore("scratch"));
  });
  afterAll(async () => site.stop());

  it("when they are restored, then the scratch site answers a visitor as the site did", async () => {
    expect(failures(checks)).toEqual([]);
    expect(checks).toHaveLength(10);
    expect((await site.get("/")).text).toContain(HOME_WORDS);
    expect(await site.call("CHAT", "callTool", "repertoire.search", JSON.stringify({ words: "rehearse restore" }), crypto.randomUUID())).toContain(LESSON_WORDS);
    expect(migrated).toEqual({ fermata: [], "motif-fugue": [], "motif-repertoire": [] });
  });

  it("security: then it listens on this machine alone", async () => {
    const { port } = new URL(site.url);
    expect((await fetch(`http://127.0.0.1:${port}/privacy`)).status).toBe(200);
    const others = Object.values(networkInterfaces()).flatMap((i) => i ?? []).filter((a) => a.family === "IPv4" && !a.internal);
    // Every 127 address is this machine's on Linux, so one is there to try even with no network.
    for (const address of ["127.0.0.2", ...others.map((a) => a.address)]) await expect(fetch(`http://${address}:${port}/privacy`, { signal: AbortSignal.timeout(3000) }), address).rejects.toThrow();
  });

  it("security: then it answers to no other name, and its own calls need the key only it has", async () => {
    const { port } = new URL(site.url);
    const named = await promisify(execFile)("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--noproxy", "*", "-H", `Host: rebound.example:${port}`, `http://127.0.0.1:${port}/privacy`]);
    expect(named.stdout).toBe("404");
    const body = JSON.stringify({ to: "LOCKDOWN", method: "lockdownState", args: [] });
    for (const headers of [{}, { "x-drill-key": "guess" }]) expect((await fetch(`${site.url}/__drill`, { method: "POST", headers, body })).status).toBe(404);
  });

  it("security: then no session came back with it", async () => {
    const db = await site.store("fermata", { kind: "d1", binding: "DB" });
    expect((await db.prepare("SELECT * FROM grants_sessions").all()).results).toEqual([]);
    expect((await db.prepare("SELECT * FROM subjects").all()).results).toHaveLength(1);
  });

  it("when a Tool refuses, a request gets out or the home page is another, then that check fails", async () => {
    const refusing = { ...site, call: async (to: string, method: string, ...args: unknown[]) => (to === "CHAT" ? JSON.stringify({ content: [], isError: true }) : site.call(to, method, ...args)), reach: async () => "hello" };
    expect(failures(await askSite(refusing, { liveHome: "<p>Other words</p>" }))).toEqual([
      "a visitor can read the home page's text: the Tool refused",
      "a visitor can read the Profile: the Tool refused",
      "a visitor can read the Lessons' Themes: the Tool refused",
      "the home page's words are the live page's: they differ",
      "the site can send nothing out: a request left it",
    ]);
    expect(failures(await askSite(site, { liveHome: "" }))).toEqual(["the home page's words are the live page's: the live page couldn't be read"]);
  });
});

// What a deploy does about lost stores (OPS-0005 PR 6c), by its own code, up to the marker's removal. The rest of
// a deploy, and a stop at every change of it, is in development/scripts/tests/deploy/unit/load.test.mjs.
describe("Given an environment that lost its stores and its Workers, on real D1, KV and R2", () => {
  let site: Site;
  afterAll(async () => site?.stop());

  it("when the deploy loads them from the copies, after a run that stopped half-way, then the site answers a visitor as it did", async () => {
    const parts = (await opened()) as Record<string, Part[]>;
    const keysOf = (c: string) => Object.assign({}, ...(parts[c] ?? []).map((p) => (p.kind === "secrets" ? p.values : {}))) as Record<string, string>;
    const restored = Object.fromEntries(Object.keys(parts).map((c) => [c, keysOf(c)]));
    const secrets = secretsFor({ environment, vars: settings.vars, restored, ownerEmail: settings.ownerEmail, subjectPepper: settings.subjectPepper, signingRoot: settings.root });
    site = await startSite({ environment, bundles, dir: join(dir, "loaded"), vars: settings.vars, secrets, commit });

    const config = settingsFor({ environment, vars: settings.vars, commit });
    const made = Math.floor(Date.now() / 1000) + 60;
    const stores: Stores = { d1: {}, kv: {}, r2: { [`polyphony-backup-${environment}`]: { bucket: shelf(files), made: 0 } } };
    const configs: Record<string, object> = {};
    for (const d of DECLARATIONS) {
      const { d1_databases = [], kv_namespaces = [], r2_buckets = [] } = config[d.component];
      const id = (old: string) => `new-${old}`;
      for (const b of d1_databases) stores.d1[id(b.database_id)] = await site.store(d.component, { kind: "d1", binding: b.binding }) as never;
      for (const b of kv_namespaces) stores.kv[id(b.id)] = await site.store(d.component, { kind: "kv", binding: b.binding }) as never;
      for (const b of r2_buckets) stores.r2[b.bucket_name] = { bucket: await site.store(d.component, { kind: "r2", binding: b.binding }) as never, made };
      configs[d.component] = { d1_databases: d1_databases.map((b: { database_id: string }) => ({ ...b, database_id: id(b.database_id) })), kv_namespaces: kv_namespaces.map((b: { id: string }) => ({ ...b, id: id(b.id) })), r2_buckets };
    }
    const real = cloudflareApi(stores);
    let left = Infinity;
    const api = cfApi({
      token: "t",
      accountId: "a",
      fetchImpl: async (url: string, init: RequestInit) => {
        if (/D1|INSERT|CREATE/.test(String(init.body)) && (left -= 1) < 0) throw new Error("the run stopped here");
        return real(url, init);
      },
    });
    const run = async () => {
      const found = await findLosses({ environment, components: Object.keys(configs), configOf: (c: string) => configs[c], api, verifyingKeys: settings.vars.POLYPHONY_BACKUP_VERIFYING_KEYS, openers: { ids: [recipientEntry("owner", settings.recoveryKey).id], keys: [{ id: recipientEntry("owner", settings.recoveryKey).id, identity: settings.recoveryKey }] }, roster: Object.keys(configs), wait: async () => {} });
      expect(found.problems).toEqual([]);
      for (const r of found.restores) if (r.marker !== null) await markers(api).write(r.at, r.marker);
      for (const r of found.restores) await r.load?.();
      return found;
    };
    // Three markers and one database's rows in, and then nothing more.
    left = 4;
    await expect(run()).rejects.toThrow("the run stopped here");
    left = Infinity;
    const { restores } = await run();
    expect(Object.fromEntries(restores.map((r: { component: string; secrets: object }) => [r.component, r.secrets]))).toEqual(restored);
    for (const d of DECLARATIONS) for (const s of d.stores) if (s.kind === "d1") expect(await migrate(await site.store(d.component, s), d.component), d.component).toEqual([]);
    // Everything was lost at once, the safety log with it, so Fermata's last step takes the worst as true.
    const owner = subjectIdOf(parsePepper(settings.subjectPepper), settings.ownerEmail);
    const said = [];
    for (const r of restores) said.push(...((await r.finish?.({ owner, totpSecret: "A".repeat(32) })) ?? []));
    expect(said.join("\n")).toContain("fermata: its safety log can't tell what else changed since the copy: it was made again after the copy");
    const db = await site.store("fermata", { kind: "d1", binding: "DB" });
    expect((await db.prepare("SELECT owner_subject, sealed, confirmed_at = created_at AS confirmed FROM owner_totp_enrolments WHERE replaced_at IS NULL").all()).results).toEqual([{ owner_subject: owner, sealed: "A".repeat(48), confirmed: 1 }]);
    expect(await site.call("LOCKDOWN", "lockdownState")).toBe("on");
    // As lockdown.sh turns it off.
    await db.prepare("INSERT INTO lockdown_events (state, via) VALUES ('off', 'cli')").all();
    for (const r of restores) await markers(api).remove(r.at);
    // Nothing is lost any more, and no marker is left.
    expect((await findLosses({ environment, components: ["motif-fugue", "motif-repertoire", "motif-tonic"], prepared: ["motif-fugue", "motif-repertoire", "motif-tonic"], configOf: (c: string) => configs[c], api, verifyingKeys: "", openers: { ids: [] }, wait: async () => {} })).restores).toEqual([]);
    await site.probe();
    expect(failures(await askSite(site, { liveHome }))).toEqual([]);
    expect(await site.call("CHAT", "callTool", "repertoire.search", JSON.stringify({ words: "rehearse restore" }), crypto.randomUUID())).toContain(LESSON_WORDS);
  });
});

describe("Given a store that keeps something else than it was given", () => {
  it("when a part is restored into it, then the comparison refuses it, naming only the store", async () => {
    const declared = { store: "profile", kind: "kv", binding: "PROFILE", prefixes: ["profile/"], leftOut: {} };
    const kept = new Map<string, string>();
    const kv = {
      put: async (k: string) => void kept.set(k, "other"),
      list: async () => ({ keys: [...kept.keys()].map((name) => ({ name })), list_complete: true }),
      get: async (k: string | string[]) => (Array.isArray(k) ? new Map(k.map((x) => [x, kept.get(x) ?? null])) : (kept.get(k) ?? null)),
    };
    const part = { v: 1, kind: "kv", store: "profile", entries: [{ key: "profile/a", value: "kohlrabi" }] };
    await expect(restoreStore(kv, declared, part, 0)).rejects.toThrow(/^the profile store isn't what its copy holds after the restore$/);
  });
});

describe("security: Given copies that aren't what they should be", () => {
  const now = Math.floor(Date.now() / 1000);
  const DAY = 86_400;

  it("when they are too old, dated ahead, sealed to others or left something out, then each is a failed check", async () => {
    expect(failures(copyChecks(await fetched(), settings.vars))).toEqual([]);
    const of = async (component: string, change: Parameters<typeof resigned>[1]) => failures(copyChecks(await fetched(await resigned(component, change)), settings.vars));
    expect(await of("motif-tonic", { at: now - 60 * DAY })).toEqual(["motif-tonic's copy is a recent one: it is 60 days old"]);
    expect(await of("motif-tonic", { at: now + DAY })).toEqual(["motif-tonic's copy is a recent one: it is dated in the future"]);
    const [owner] = JSON.parse(settings.vars.POLYPHONY_BACKUP_RECIPIENTS) as { id: string }[];
    expect(await of("motif-fugue", { index: { sealedTo: [owner?.id] } })).toEqual(["motif-fugue's copy is sealed to both recovery keys: it is sealed to others"]);
    const left = await resigned("fermata", { parts: (p) => p.filter((x) => x.store !== "clients"), index: { tooLarge: ["clients"] } });
    expect(failures(copyChecks(await fetched(left), settings.vars))).toEqual(["fermata's copy left nothing out: it left out clients as too large, so a restore starts that empty"]);
    await opened(left);
  });

  it("when one lacks a store or a secret and doesn't say so, then nothing is restored", async () => {
    for (const store of ["clients", "safety"]) await expect(opened(await resigned("fermata", { parts: (p) => p.filter((x) => x.store !== store) }))).rejects.toThrow(`the copy of fermata lacks ${store}`);
    for (const name of ["OWNER_TOTP_KEY", "OWNER_BACKUP_PEPPER", "SUBJECT_PEPPER"]) await expect(opened(await resigned("fermata", { parts: withSecret(name) }))).rejects.toThrow(`the copy of fermata lacks the secret ${name}`);
    await expect(opened(await resigned("motif-tonic", { parts: (p) => p.filter((x) => x.kind !== "secrets") }))).rejects.toThrow("the copy of motif-tonic lacks the secret TONIC_SIGNING_KEY");
  });

  it("when a sealed part was altered, then nothing is restored from it", async () => {
    const altered = new Map([...files].map(([k, b]) => [k, k.includes("/motif-fugue/0-") ? b.with(-1, (b.at(-1) ?? 0) ^ 1) : b]));
    await expect(fetched(altered)).rejects.toThrow("the d1 part of motif-fugue's copy is not what was signed");
  });

  it("when the recovery key is another one, then no part opens, and the copies aren't signed by it", async () => {
    const other = newIdentity();
    await expect(openCopies(await fetched(), other)).rejects.toThrow("the recovery key doesn't open this part");
    expect(signedByKeyProblem(environment, settings.recoveryKey, await fetched())).toBeNull();
    expect(signedByKeyProblem(environment, other, await fetched())).toMatch(/^the copy of fermata, .* isn't signed/);
  });

  it("when the Owner's address is another one, then it stops, without quoting either", async () => {
    await expect(restore("wrong-address", files, { ownerEmail: "someone@example.org" })).rejects.toThrow(/^that isn't the address [^@]*$/);
  });

  it("when a part can't be loaded, then its words aren't in the error, and the site is stopped", async () => {
    const before = running(process.pid);
    await expect(restore("broken", await resigned("motif-fugue", { parts: brokenSql }))).rejects.toThrow(/^the d1 part could not be loaded into its store$/);
    expect(running(process.pid)).toBe(before);
  });
});

describe("security: Given the Owner at a terminal", () => {
  const KEY_ASKED = "recovery key (nothing shows";
  const ADDRESS_ASKED = "The address you sign in";
  const LOOK = "Look around";
  type Step = { wait: string; send?: string; signal?: string };
  let runs = 0;

  /** Runs the drill on `from` in a terminal, then lets the shell that started it read what is left there. */
  async function atTerminal(steps: Step[], { from = files, home = liveHome, vars = settings.vars, crash = "@", script = "" }: { from?: Map<string, Uint8Array>; home?: string; vars?: object; crash?: string; script?: string } = {}) {
    const at = join(dir, `run-${++runs}`);
    const temporary = join(at, "tmp");
    mkdirSync(temporary, { recursive: true });
    writeFileSync(join(at, "night.json"), JSON.stringify({ vars, bundles, liveHome: home, files: [...from].map(([k, b]) => [k, Buffer.from(b).toString("base64")]) }));
    const shell = `"$0" ${script === "" ? '"$1" "$2" "$3"' : script}; code=$?; IFS= read -r -t 1 rest; echo "CODE=$code REST=[$rest]"`;
    const { stdout } = await promisify(execFile)(
      "python3",
      ["-I", join(import.meta.dirname, "pty.py"), JSON.stringify(steps), "bash", "-c", shell, process.execPath, join(import.meta.dirname, "drill-on-fixture.mjs"), at, crash],
      { env: { ...process.env, TMPDIR: temporary }, maxBuffer: 10_000_000 },
    );
    const { out } = JSON.parse(stdout) as { out: string };
    const group = Number(/STARTED (\d+)\./.exec(out)?.[1]);
    // workerd is in the drill's group. A process that was just killed may take a moment to go.
    if (script === "") await vi.waitFor(() => expect(() => process.kill(-group, 0), "what the drill started and left running").toThrow("ESRCH"), { timeout: 5000 });
    for (const secret of [settings.recoveryKey, settings.recoveryKey.slice(-20), settings.ownerEmail]) expect(out.toLowerCase()).not.toContain(secret.toLowerCase());
    expect(readdirSync(temporary), "what the drill left behind").toEqual([]);
    return { out, code: Number(/CODE=(\d+)/.exec(out)?.[1]), rest: /REST=\[(.*)\]/.exec(out)?.[1] };
  }
  const key = () => settings.recoveryKey as string;
  const through = (last: Step): Step[] => [{ wait: KEY_ASKED, send: `${key()}\r` }, { wait: ADDRESS_ASKED, send: `${settings.ownerEmail}\r` }, last];

  it.concurrent("when the key is pasted early, then wrong, then with an extra Enter, then it never shows, and the drill goes on", async () => {
    const { out, code, rest } = await atTerminal([
      { wait: "STARTED", send: `${key()}\r` },
      { wait: "check this machine", send: `${key()}\r` },
      { wait: KEY_ASKED, send: `${newIdentity()}\r${key()}\r` },
      { wait: KEY_ASKED, send: `\x1b[200~${key()}\x1b[201~\r\r` },
      { wait: ADDRESS_ASKED, send: "someone@example.org\r" },
      { wait: ADDRESS_ASKED, send: `${settings.ownerEmail.toUpperCase()}\r` },
      { wait: LOOK, send: "\r" },
    ]);
    expect(out).toContain("that isn't production's present recovery key. Try again");
    expect(out).toContain("IT WORKED: all 22 checks are ok");
    expect(out).toContain("Deleted: the scratch site and everything that was opened.");
    expect({ code, rest }).toEqual({ code: 0, rest: "" });
  });

  it.concurrent("when it is stopped at a question, with a paste still waiting, then nothing is left for the shell to read", async () => {
    // Ctrl-D ends the drill in its own time, and a second paste comes while it does.
    const late = (byte: string): Step[] => (byte === "\x04" ? [{ wait: "Deleted:", send: `${key()}\r` }] : []);
    for (const [byte, code] of [["\x04", 2], ["\x03", 130]] as const) expect(await atTerminal([{ wait: KEY_ASKED, send: `${byte}${key()}\r` }, ...late(byte)])).toMatchObject({ code, rest: "" });
  });

  it.concurrent("when no answer fits, then it gives up after five, and the next paste is still not the shell's", async () => {
    const wrong = Array.from({ length: 4 }, () => ({ wait: KEY_ASKED, send: "not a key\r" }));
    const { out, code, rest } = await atTerminal([...wrong, { wait: KEY_ASKED, send: `not a key\r${key()}\r` }]);
    expect(out).toContain("Stopped: no answer fitted in 5 tries");
    expect({ code, rest }).toEqual({ code: 2, rest: "" });
  });

  it.concurrent.each([
    ["Ctrl-D", { send: "\x04" }, 2],
    ["Ctrl-C", { send: "\x03" }, 130],
  ])("when %s is pressed at the last question, then the site and what was opened are gone", async (_, how, code) => {
    expect((await atTerminal(through({ wait: LOOK, ...how }))).code).toBe(code);
  });

  it.concurrent("when a check fails, then it says so and doesn't end well", async () => {
    const { out, code } = await atTerminal(through({ wait: LOOK, send: "\r" }), { home: "<p>Other words</p>" });
    expect(out).toContain("NOT GOOD: 1 of 22 checks failed");
    expect(code).toBe(1);
  });

  it.concurrent("when what was opened makes something fail, then no word of it is printed", async () => {
    const from = await resigned("motif-tonic", { parts: withSecret("TONIC_SIGNING_KEY", "kohlrabi, not a key") });
    const { out, code } = await atTerminal(through({ wait: LOOK, send: "\r" }), { from });
    expect(out).toContain("Stopped: something unexpected failed");
    expect(out).not.toContain("kohlrabi");
    expect(code).toBe(2);
  });

  it.concurrent.each([
    ["an error nobody catches", "throw", "Stopped: something unexpected failed"],
    ["a promise nobody catches", "reject", "Stopped: something unexpected failed"],
    ["kill -9", "kill", "Stopped: the drill was ended from outside"],
  ])("when %s ends it, at the key's question or after opening, then a paste still isn't the shell's, and nothing opened is left", async (_, how, words) => {
    const paste = { wait: "Stopped:", send: `${key()}\r` };
    for (const [at, steps] of [
      [KEY_ASKED, [paste]],
      [LOOK, [...through({ wait: LOOK, send: key() }), paste]],
    ] as const) {
      const { out, code, rest } = await atTerminal([...steps], { crash: `${how}@${at}` });
      expect(out).toContain(words);
      expect(out).toContain("Deleted: the scratch site and everything that was opened.");
      expect(out).not.toContain("kohlrabi");
      expect({ code, rest }).toEqual({ code: 2, rest: "" });
    }
  });

  it.concurrent.each(["", "--check", "--try-paste"])("when a package is missing and the key is pasted early (%s), then it says what to run, and the shell gets nothing", async (option) => {
    const lacking = `data:text/javascript,${encodeURIComponent('import { registerHooks } from "node:module"; if (process.send) console.log("LOADING"); registerHooks({ resolve(s, c, next) { if (s === "miniflare") throw new Error("Cannot find package miniflare"); return next(s, c); } });')}`;
    const real = join(import.meta.dirname, "../../../../../development/scripts/backup/restore-drill.mjs");
    const { out, code, rest } = await atTerminal(["LOADING", "Stopped:"].map((wait) => ({ wait, send: `${key()}\r` })), { script: `--import '${lacking}' '${real}' ${option}` });
    expect(out).toContain("Cannot find package miniflare");
    expect(out).toContain("check.sh --only fetch");
    expect({ code, rest }).toEqual({ code: 2, rest: "" });
  });

  it.concurrent("when a copy is signed with a key GitHub accepts but this recovery key doesn't give, then nothing is opened", async () => {
    const other = randomBytes(32).toString("base64url");
    const keys = JSON.parse(settings.vars.POLYPHONY_BACKUP_VERIFYING_KEYS);
    const vars = { ...settings.vars, POLYPHONY_BACKUP_VERIFYING_KEYS: JSON.stringify({ ...keys, accepted: publicHalves(environment, other) }) };
    const { out, code } = await atTerminal([{ wait: KEY_ASKED, send: `${key()}\r` }], { from: await resigned("motif-tonic", { root: other }), vars });
    expect(out).toContain("Stopped: the copy of motif-tonic isn't signed with a key that comes from this recovery key");
    expect(code).toBe(2);
  });

  it.concurrent("when the drill is told to end by a signal, then the site and what was opened are gone", async () => {
    // The signal goes to the process that keeps the terminal. When that one is killed, the drill notices and ends.
    const at = `${dir}/run-signal`;
    mkdirSync(join(at, "tmp"), { recursive: true });
    writeFileSync(join(at, "night.json"), JSON.stringify({ vars: settings.vars, bundles, liveHome, files: [...files].map(([k, b]) => [k, Buffer.from(b).toString("base64")]) }));
    for (const [name, steps] of [["SIGTERM", [{ wait: KEY_ASKED, signal: "SIGTERM" }]], ["SIGHUP", [{ wait: KEY_ASKED, signal: "SIGHUP" }]], ["SIGTERM", through({ wait: LOOK, signal: "SIGTERM" })], ["SIGKILL", through({ wait: LOOK, signal: "SIGKILL" })]] as const) {
      const { stdout } = await promisify(execFile)(
        "python3",
        ["-I", join(import.meta.dirname, "pty.py"), JSON.stringify(steps), process.execPath, join(import.meta.dirname, "drill-on-fixture.mjs"), at],
        { env: { ...process.env, TMPDIR: join(at, "tmp") }, maxBuffer: 10_000_000 },
      );
      expect((JSON.parse(stdout) as { code: number }).code, name).toBe(name === "SIGKILL" ? -9 : 130);
      await vi.waitFor(() => expect(readdirSync(join(at, "tmp"))).toEqual([]), { timeout: 5000 });
    }
  });
});
