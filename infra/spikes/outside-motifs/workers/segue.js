// A small stand-in for Segue (phase 0 of the outside-Motifs plan). It runs
// each Motif in a Dynamic Worker, and is the only thing that Motif can talk to:
//   Gate     every outside call, checked against the Motif's declared calls
//   Store    its own database slot and its own file prefix, nothing else
//   Registry one Durable Object per Motif: approved version, rules, pause, log
// Test kit only. Nothing here is Polyphony production code.
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import good from "../motifs/good.txt";
import goodV2 from "../motifs/good-v2.txt";
import bad from "../motifs/bad.txt";
import kitCode from "../motifs/kit.txt";
import kitWasm from "../motifs/kit.bin";
import { checkCall } from "./rules.js";
import { cleanAnswer } from "./links.js";
import { additiveOnly, isDataStatement } from "./sql.js";

const CODE = { good, "good-v2": goodV2, bad };
const SLOTS = { one: "DB_ONE", two: "DB_TWO", spare: "DB_SPARE" };
const PAUSED = "This Motif is paused.";

const registry = (env, motif) => env.REGISTRY.getByName(motif);
const slotDb = (env, slot) => {
  if (!Object.hasOwn(SLOTS, slot)) throw new Error("no such slot");
  return env[SLOTS[slot]];
};

export class Registry extends DurableObject {
  get() {
    return this.ctx.storage.kv.get("state") ?? null;
  }
  set(patch) {
    const next = { ...(this.get() ?? {}), ...patch };
    this.ctx.storage.kv.put("state", next);
    return next;
  }
  log(entry) {
    const log = this.ctx.storage.kv.get("log") ?? [];
    log.push({ at: Date.now(), ...entry });
    this.ctx.storage.kv.put("log", log.slice(-150));
  }
  takeLog() {
    const log = this.ctx.storage.kv.get("log") ?? [];
    this.ctx.storage.kv.put("log", []);
    return log;
  }
}

export class Gate extends WorkerEntrypoint {
  async fetch(request) {
    const { motif } = this.ctx.props;
    const reg = registry(this.env, motif);
    const state = await reg.get();
    const refuse = async (why) => {
      await reg.log({ kind: "refused", why });
      return Response.json({ refused: why }, { status: 403 });
    };
    if (!state || state.paused) return refuse("paused");
    const verdict = await checkCall(request, state.calls);
    if (!verdict.ok) return refuse(verdict.why);
    const headers = new Headers({ accept: "application/json" });
    if (verdict.body !== undefined) headers.set("content-type", "application/json");
    if (verdict.rule.secret) headers.set("authorization", `Bearer ${this.env[verdict.rule.secret]}`);
    // Built from the checked values only: the Motif's own headers, its cf
    // options and its redirect mode never leave the sandbox.
    const answer = await fetch(verdict.url, {
      method: verdict.rule.method, headers, body: verdict.body, redirect: "manual", cache: "no-store",
    });
    if (answer.status >= 300 && answer.status < 400) return refuse("redirect");
    await reg.log({ kind: "sent", rule: verdict.rule.id });
    return new Response(await answer.arrayBuffer(), {
      status: answer.status, headers: { "content-type": answer.headers.get("content-type") ?? "text/plain" },
    });
  }
}

const openSlot = async (self) => {
  const state = await registry(self.env, self.ctx.props.motif).get();
  if (!state || state.paused) throw new Error(PAUSED);
  return slotDb(self.env, state.slot);
};
const openFiles = async (self) => {
  const { motif } = self.ctx.props;
  const state = await registry(self.env, motif).get();
  if (!state || state.paused) throw new Error(PAUSED);
  return { files: self.env.FILES, prefix: `${motif}/` };
};
const checkKey = (key) => {
  if (typeof key !== "string" || !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(key)) throw new Error("bad file name");
  return key;
};
const prepare = (db, sql, params = []) => {
  if (!isDataStatement(sql)) throw new Error("statement refused");
  return db.prepare(sql).bind(...params);
};

export class Store extends WorkerEntrypoint {
  async query(sql, params) {
    const db = await openSlot(this);
    return (await prepare(db, sql, params).all()).results;
  }
  async batch(statements) {
    const db = await openSlot(this);
    const out = await db.batch(statements.map(([sql, params]) => prepare(db, sql, params)));
    return out.map((r) => r.results);
  }
  async filePut(key, text) {
    const { files, prefix } = await openFiles(this);
    await files.put(prefix + checkKey(key), String(text));
    return true;
  }
  async fileGet(key) {
    const { files, prefix } = await openFiles(this);
    const found = await files.get(prefix + checkKey(key));
    return found ? found.text() : null;
  }
  async fileList() {
    const { files, prefix } = await openFiles(this);
    const found = await files.list({ prefix, limit: 1000 });
    return found.objects.map((o) => o.key.slice(prefix.length));
  }
}

// A Motif built with a prototype of the real kit, Counterpoint's WASM included,
// to time a realistic first load.
const KIT_MAIN = `import { WorkerEntrypoint } from "cloudflare:workers";
import { App } from "./index.js";
export class Motif extends WorkerEntrypoint {
  call() { return { content: [{ type: "text", text: App.prototype.manifest.call({}).includes("sample.count") ? "manifest ok" : "wrong" }] }; }
}
export default {};`;
const modulesFor = (code) =>
  code === "kit"
    ? { "motif.js": KIT_MAIN, "index.js": kitCode, "d4b4371d2393b47d329eee6311d572c81cbbd00f-counterpoint_wasm_bg.wasm": { wasm: kitWasm } }
    : { "motif.js": CODE[code] };

const load = (env, ctx, motif, code) =>
  env.LOADER.get(`${motif}:${code}:${env.RUN_ID}`, () => ({
    compatibilityDate: "2026-12-01",
    mainModule: "motif.js",
    modules: modulesFor(code),
    env: { STORE: ctx.exports.Store({ props: { motif } }) },
    globalOutbound: ctx.exports.Gate({ props: { motif } }),
    limits: { cpuMs: 1000, subRequests: 100 },
  }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callMotif(env, ctx, { motif, tool, args }) {
  const reg = registry(env, motif);
  const state = await reg.get();
  if (!state) return { error: "not installed" };
  if (state.paused) return { error: PAUSED };
  const started = Date.now();
  let done = false;
  const work = load(env, ctx, motif, state.code).getEntrypoint("Motif").call(tool, args ?? {});
  const watch = (async () => {
    while (!done) {
      await sleep(250);
      if (!done && (await reg.get())?.paused) return { error: PAUSED, stopped: true };
    }
  })();
  const late = sleep(25_000).then(() => ({ error: "timed out" }));
  try {
    const raw = await Promise.race([work, watch, late]);
    const ms = Date.now() - started;
    return raw?.error ? { ...raw, ms } : { ...cleanAnswer(raw, state.links), ms };
  } catch (e) {
    return { error: String(e), ms: Date.now() - started };
  } finally {
    done = true;
  }
}

const readAll = async (db, table) => (await db.prepare(`SELECT * FROM "${table}" ORDER BY 1`).all()).results;

const admin = {
  install: (env, _ctx, { motif, state }) => registry(env, motif).set(state),
  log: (env, _ctx, { motif }) => registry(env, motif).takeLog(),
  // Table changes go through here, never through the Motif's own code.
  migrate: async (env, _ctx, { motif, statements }) => {
    const refused = statements.filter((s) => !additiveOnly(s));
    if (refused.length) return { refused };
    const { slot } = await registry(env, motif).get();
    const db = slotDb(env, slot);
    await db.batch(statements.map((s) => db.prepare(s)));
    return { ok: true };
  },
  wipe: async (env, _ctx, { slot }) => {
    const db = slotDb(env, slot);
    const { results } = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,4) <> '_cf_' AND substr(name,1,7) <> 'sqlite_'",
    ).all();
    for (const { name } of results) await db.prepare(`DROP TABLE "${name}"`).run();
    return { dropped: results.length };
  },
  wipeFiles: async (env, _ctx, { motif }) => {
    let n = 0;
    for (;;) {
      const page = await env.FILES.list({ prefix: `${motif}/`, limit: 500 });
      if (!page.objects.length) return { deleted: n };
      await env.FILES.delete(page.objects.map((o) => o.key));
      n += page.objects.length;
    }
  },
  dump: async (env, _ctx, { slot, tables }) => {
    const db = slotDb(env, slot);
    const out = {};
    for (const t of tables) out[t] = await readAll(db, t);
    return out;
  },
  restore: async (env, _ctx, { slot, motif, schema, tables, files }) => {
    const db = slotDb(env, slot);
    const held = await db.prepare(
      "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND substr(name,1,4) <> '_cf_' AND substr(name,1,7) <> 'sqlite_'",
    ).first("n");
    if (held !== 0) return { refused: "the target database is not empty" };
    await db.batch(schema.map((s) => db.prepare(s)));
    for (const [name, { columns, rows }] of Object.entries(tables)) {
      const cols = columns.map((c) => `"${c}"`).join(",");
      const picks = columns.map((_, i) => `json_extract(value,'$[${i}]')`).join(",");
      for (let i = 0; i < rows.length; i += 500) {
        await db.prepare(`INSERT INTO "${name}" (${cols}) SELECT ${picks} FROM json_each(?)`)
          .bind(JSON.stringify(rows.slice(i, i + 500))).run();
      }
    }
    const all = Object.entries(files);
    for (let i = 0; i < all.length; i += 6) {
      await Promise.all(all.slice(i, i + 6).map(([key, text]) => env.FILES.put(`${motif}/${checkKey(key)}`, text)));
    }
    return { ok: true };
  },
  // How much time the storage wrapper adds over a direct query.
  directQuery: async (env, _ctx, { slot, n }) => {
    const db = slotDb(env, slot);
    const t = Date.now();
    for (let i = 0; i < n; i++) await db.prepare("SELECT 1 AS x").all();
    return { ms: (Date.now() - t) / n };
  },
  copy: (env, _ctx, args) => env.COPIES.copy(args),
  pagedRead: (env, _ctx, args) => env.COPIES.pagedRead(args),
  readCopy: (env, _ctx, args) => env.COPIES.readCopy(args),
  attackCopy: (env, _ctx, args) => env.COPIES.attackCopy(args),
  // Segue itself must hold no way to reach the copies.
  ownBindings: (env) => Object.keys(env).sort(),
};

const sameKey = async (a, b) => {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
};

export default {
  async fetch(request, env, ctx) {
    if (!env.RUN_KEY || !(await sameKey(request.headers.get("x-run-key") ?? "", env.RUN_KEY))) {
      return new Response("not found", { status: 404 });
    }
    const name = new URL(request.url).pathname.slice(1);
    const args = await request.json();
    try {
      if (name === "call") return Response.json(await callMotif(env, ctx, args));
      if (!Object.hasOwn(admin, name)) return new Response("not found", { status: 404 });
      return Response.json((await admin[name](env, ctx, args)) ?? null);
    } catch (e) {
      return Response.json({ error: String(e) }, { status: 500 });
    }
  },
};
