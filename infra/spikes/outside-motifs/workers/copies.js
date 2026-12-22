// The separate copy Worker: the only one that can write to the locked bucket.
// It encrypts to a public key, so it can't read its own copies back.
import { WorkerEntrypoint } from "cloudflare:workers";

const b64 = (buf) => { let s = ""; for (const x of new Uint8Array(buf)) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const slots = (env) => ({ one: env.DB_ONE, two: env.DB_TWO });

async function gather(env, slot, motif) {
  const db = slots(env)[slot];
  const { results: listed } = await db.prepare(
    "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND substr(name,1,4) <> '_cf_' AND substr(name,1,7) <> 'sqlite_' ORDER BY type DESC, name",
  ).all();
  const names = listed.filter((r) => /^create table/i.test(r.sql)).map((r) => r.name);
  // One batch is one transaction, so every table is read at the same moment.
  const read = await db.batch(names.map((n) => db.prepare(`SELECT * FROM "${n}"`)));
  const tables = {};
  names.forEach((n, i) => {
    const rows = read[i].results;
    const columns = rows.length ? Object.keys(rows[0]) : [];
    tables[n] = { columns, rows: rows.map((r) => columns.map((c) => r[c])) };
  });
  // Files after the database: a Motif writes a file before the row that names it.
  const files = {};
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: `${motif}/`, cursor });
    for (let i = 0; i < page.objects.length; i += 6) {
      await Promise.all(page.objects.slice(i, i + 6).map(async (o) => { files[o.key.slice(motif.length + 1)] = await (await env.FILES.get(o.key)).text(); }));
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { motif, takenAt: new Date().toISOString(), schema: listed.map((r) => r.sql), tables, files };
}

async function seal(env, value) {
  const enc = new TextEncoder();
  const plain = enc.encode(JSON.stringify(value));
  const to = await crypto.subtle.importKey("raw", unb64(env.COPY_PUBLIC_KEY), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const once = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: to }, once.privateKey, 256);
  const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("segue-spike-copy") },
    hkdf, { name: "AES-GCM", length: 256 }, false, ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = {
    epk: b64(await crypto.subtle.exportKey("raw", once.publicKey)), iv: b64(iv),
    data: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain)),
  };
  const sign = await crypto.subtle.importKey("pkcs8", unb64(env.COPY_SIGNING_KEY), "Ed25519", false, ["sign"]);
  const body = JSON.stringify(box);
  return { text: JSON.stringify({ body, sig: b64(await crypto.subtle.sign("Ed25519", sign, enc.encode(body))) }), bytes: plain.length };
}

const attempt = async (fn) => {
  try { return { outcome: "went through", value: (await fn()) ?? null }; }
  catch (e) { return { outcome: "refused", error: String(e) }; }
};

export default class Copies extends WorkerEntrypoint {
  fetch() { return new Response("not found", { status: 404 }); }

  async copy({ slot, motif, key }) {
    const t = Date.now();
    const sealed = await seal(this.env, await gather(this.env, slot, motif));
    const put = await this.env.COPIES_BUCKET.put(key, sealed.text, { onlyIf: { etagDoesNotMatch: "*" } });
    return { stored: put !== null, ms: Date.now() - t, bytes: sealed.bytes };
  }
  // The control for the consistency check: the same tables, a page at a time,
  // with a short wait between tables as a slow copy would have.
  async pagedRead({ slot, tables, pageSize }) {
    const db = slots(this.env)[slot];
    const counts = {};
    for (const t of tables) {
      await new Promise((r) => setTimeout(r, 200));
      let after = 0;
      counts[t] = 0;
      for (;;) {
        const { results } = await db.prepare(`SELECT id FROM "${t}" WHERE id > ? ORDER BY id LIMIT ?`).bind(after, pageSize).all();
        if (!results.length) break;
        counts[t] += results.length;
        after = results.at(-1).id;
      }
    }
    return counts;
  }
  async readCopy({ key }) {
    const found = await this.env.COPIES_BUCKET.get(key);
    return found ? found.text() : null;
  }
  // Even the Worker that writes the copies must fail to change one.
  async attackCopy({ key }) {
    const bucket = this.env.COPIES_BUCKET;
    const overwrite = await attempt(async () => { await bucket.put(key, "gone"); });
    const remove = await attempt(async () => { await bucket.delete(key); });
    const left = await bucket.get(key);
    return { overwrite, remove, intact: left !== null && (await left.text()) !== "gone" };
  }
}
