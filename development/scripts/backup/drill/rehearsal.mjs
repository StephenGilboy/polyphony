// A made-up site, published through its own Tools and copied by its own
// Workers, for rehearsing a restore: throwaway keys, an invented Owner and
// nothing from any real environment.
import { createHash, createPrivateKey, randomBytes, sign as edSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setIdAt } from "../../../../edge/packages/backup/src/index.ts";
import { parsePepper, subjectIdOf } from "../../deploy/lib/subject.mjs";
import { newIdentity, publicHalves, recipientEntry, signingRootOf } from "../lib/recovery-keys.mjs";
import { migrate } from "./restore.mjs";
import { REPO, secretsFor, startSite } from "./site.mjs";
import { standIns } from "./stand-ins.mjs";

export const HOME_WORDS = "Counterpoint begins with one voice, rehearsed.";
export const LESSON_WORDS = "Rehearse the restore before you need it";
const OWNER_EMAIL = "robin@example.com";
const FORM_META = JSON.stringify({ "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {}, url: {} } } });

/** The public settings of the invented site, and what only its Owner would know. */
export function rehearsalSettings(environment) {
  const owner = newIdentity();
  const root = signingRootOf(environment, owner);
  const subjectPepper = randomBytes(32).toString("base64url");
  const vars = {
    ...standIns(),
    POLYPHONY_BACKUP_RECIPIENTS: JSON.stringify([recipientEntry("owner", owner), recipientEntry("github", newIdentity())]),
    POLYPHONY_BACKUP_VERIFYING_KEYS: JSON.stringify({ current: publicHalves(environment, root), accepted: [] }),
    POLYPHONY_CONTENT_LICENCE: "Fixture licence",
    POLYPHONY_LICENCE_HOLDER: "Robin Example",
    POLYPHONY_LICENCE_REQUEST_POINTER: "Fixture pointer",
    POLYPHONY_MCP_SERVER_NAME: "fixture-drill",
    POLYPHONY_OVERTURE_SITE: JSON.stringify({ description: "A fixture site.", examples: ["What does Robin Example build?"], jurisdiction: "Fixture County", contact: "https://forge.example.net/fixture", links: [{ label: "Forge", href: "https://forge.example.net/fixture" }], hsts: "on" }),
    POLYPHONY_OWNER_DISPLAY_NAME: "Robin Example",
    POLYPHONY_OWNER_SUBJECT_ID: subjectIdOf(parsePepper(subjectPepper), OWNER_EMAIL),
    POLYPHONY_PRODUCTION_HOST: "example.net",
    POLYPHONY_PRODUCTION_ZONE: "example.net",
    POLYPHONY_SITE_NAME: "Fixture Site",
    POLYPHONY_STAGING_HOST: "staging.example.net",
    POLYPHONY_STAGING_ZONE: "example.net",
    POLYPHONY_TONIC_FRAME: JSON.stringify({ owner: "Robin Example", about: "Tonic answers questions about the published work of Robin Example.", source: "https://forge.example.net/fixture/polyphony" }),
  };
  // The scratch site gets stand-ins for the private settings, so the made-up site must not run on the same ones.
  const sourceVars = { ...vars, LIBRARY_CONFIG: JSON.stringify({ themes: ["made-up"], security_themes: [], source_labels: ["Made up"], evidence_hosts: ["example.org"], private_terms: ["made-up-term"] }) };
  return { vars, sourceVars, recoveryKey: owner, ownerEmail: OWNER_EMAIL, root, subjectPepper };
}

/** Calls a Motif's Tool as the Owner, with claims signed as Cadence signs them (crates/counterpoint/src/signing.rs). */
function ownerCaller(site, { issuer, subject, key, kid }) {
  const b64 = (x) => Buffer.from(x).toString("base64url");
  return async (motif, audience, scopes, tool, args, extra = {}) => {
    const texts = [JSON.stringify(args), extra.meta ?? null, extra.requestState ?? null, extra.inputResponses ?? null];
    const hash = createHash("sha256").update("polyphony-call-texts-v1");
    for (const t of texts) {
      if (t === null) {
        hash.update(Buffer.of(0));
        continue;
      }
      const length = Buffer.alloc(8);
      length.writeBigUInt64BE(BigInt(Buffer.byteLength(t)));
      hash.update(Buffer.of(1)).update(length).update(t);
    }
    const now = Math.floor(Date.now() / 1000);
    // Keys in order: Counterpoint accepts its canonical JSON only.
    const claims = { audience, call: { sha256: hash.digest("hex"), tool }, expires_at: now + 30, grant: "rehearsal", issued_at: now, issuer, request: "rehearsal", scopes: scopes.toSorted(), subject };
    const input = `scope-claims-v1.${kid}.${b64(JSON.stringify(claims))}`;
    const answer = JSON.parse(await site.call(motif, "call", `${input}.${b64(edSign(null, Buffer.from(input), key))}`, tool, ...texts));
    if (answer.kind === "err") throw new Error(`the rehearsal's ${tool} was refused: ${answer.message}`);
    return answer;
  };
}

const bodyOf = (r) => JSON.parse(r.content.find((c) => c.text.trimStart().startsWith("{")).text);

/** Calls a Tool that asks the Owner first, and answers its question. */
async function confirmed(tool, name, args, inputResponses) {
  const asked = await tool(name, args, { meta: FORM_META });
  if (asked.kind !== "input_required") throw new Error(`the rehearsal's ${name} didn't ask first`);
  return tool(name, args, { meta: FORM_META, requestState: asked.request_state, inputResponses: JSON.stringify(inputResponses) });
}

async function publishAll(owner) {
  const profile = { ...JSON.parse(readFileSync(join(REPO, "edge/packages/tonic/test/fixtures/synthetic-profile.json"), "utf8")), synthetic: false };
  const tonic = (tool, args) => owner("TONIC", "tonic", ["tonic:write"], tool, args);
  const draft = bodyOf(await tonic("tonic.draft_profile", { document: profile }));
  await tonic("tonic.publish_profile", { version: draft.version, replaces: null });

  const fugue = (tool, args, extra) => owner("FUGUE", "fugue", ["fugue:read", "fugue:read_private", "fugue:write"], tool, args, extra);
  const page = { slug: "welcome", title: "Welcome", published: "2026-12-01T10:00:00Z", updated: "2026-12-01T10:00:00Z", revision: 1, blocks: [{ kind: "text", text: HOME_WORDS }] };
  const { version } = bodyOf(await fugue("fugue.draft_page", { page }));
  await confirmed(fugue, "fugue.publish_page", { slug: "welcome", version, replaces: 0, slot: "home" }, { confirm: { action: "accept", content: {} } });

  const repertoire = (tool, args, extra) => owner("REPERTOIRE", "repertoire", ["repertoire:curate"], tool, args, extra);
  const lesson = { title: LESSON_WORDS, what_happened: "A made-up team had copies nobody had opened.", what_we_learned: "Open one on a quiet day.", applies_when: "when copies are made every night", themes: ["made-up"], basis: "measured", evidence: [], source_label: "Made up", happened: "2026-12", supersedes: [], review_note: "Made up." };
  const references = bodyOf(await repertoire("repertoire.import", { proposals: [JSON.stringify(lesson)] })).imported.map((p) => p.reference);
  await confirmed(repertoire, "repertoire.approve", { references }, { approve: { action: "accept", content: { publish_1: true, audience_1: "public" } } });
}

/**
 * Builds the made-up site, publishes to it, and takes one night's sealed
 * copies of it. -> { bucket: { list, get }, liveHome }, the
 * home page as that site serves it.
 */
export async function madeUpCopies({ environment, settings, bundles, dir, commit, log, declarations }) {
  const { sourceVars: vars, root, subjectPepper, ownerEmail } = settings;
  const secrets = secretsFor({ environment, vars, ownerEmail, subjectPepper, signingRoot: root });
  const site = await startSite({ environment, bundles, dir, vars, secrets, commit, log });
  try {
    for (const d of declarations) for (const s of d.stores) if (s.kind === "d1") await migrate(await site.store(d.component, s), d.component);
    const subject = vars.POLYPHONY_OWNER_SUBJECT_ID;
    const db = await site.store("fermata", { kind: "d1", binding: "DB" });
    const now = Math.floor(Date.now() / 1000);
    await db.batch([
      db.prepare("INSERT INTO subjects VALUES (?, ?, ?)").bind(subject, ownerEmail, now),
      db.prepare("INSERT INTO audit_log (at, event, subject_id, grant_id) VALUES (?, 'granted', ?, 'grant-1')").bind(now, subject),
      // Never copied: a restore must not bring back a session.
      db.prepare("INSERT INTO grants_sessions VALUES (?, ?, ?, 0)").bind("b".repeat(64), subject, now),
    ]);
    const jwk = JSON.parse(secrets.cadence.CADENCE_SIGNING_KEY);
    const issuer = `https://${vars[`POLYPHONY_${environment.toUpperCase()}_HOST`]}/mcp`;
    await publishAll(ownerCaller(site, { issuer, subject, kid: jwk.kid, key: createPrivateKey({ key: jwk, format: "jwk" }) }));
    const files = new Map();
    for (const [i, { component }] of declarations.entries()) {
      const set = setIdAt(now - declarations.length + i);
      for (const f of await site.copy(component, set)) files.set(f.path, f.bytes);
    }
    await site.probe();
    const { text: liveHome } = await site.get("/");
    if (!liveHome.includes(HOME_WORDS)) throw new Error("the rehearsal's home page wasn't published");
    return { liveHome, bucket: { list: async () => new Map([...files].map(([k, b]) => [k, b.length])), get: async (k) => files.get(k) ?? null } };
  } finally {
    await site.stop();
  }
}
