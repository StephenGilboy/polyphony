// Fermata's last step (OPS-0005, D-398): after its database was loaded from a
// copy and before its Worker is deployed, what the copy is too old to know is
// done again: people who used Forget me go, the Owner's authenticator and
// backup codes that were replaced or spent stop working, and Lockdown ends
// every Grant from before. The
// safety log, which Fermata keeps outside its database, says what happened
// since. If the log can't say it, the worst is taken as true.
//
// What to do is worked out from the copy and the log, never from the loaded
// database, and every statement can run twice: a run that stops anywhere here
// is finished by the next one. After that the marker reads `settled`, so
// nothing the Owner does once the Worker is back is ever undone. It also holds
// what the step found, so that a later run still tells the Owner.
import { createHash } from "node:crypto";
import { setTime } from "../../../../edge/packages/backup/src/index.ts";
import { SAFETY_LOG_DAYS, SAFETY_LOG_PREFIX, safetyKey } from "../../../../edge/workers/fermata/src/domain/safety_log/entry.ts";
import { base32Decode } from "../../deploy/lib/generated.mjs";

const COMPONENT = "fermata";
const DATABASE = "d1";
const SAFETY_LOG = "safety";
/** A copy may fall between an entry and the change it was written for, so entries from this long before it count too; and a copy is made within this long. */
const MARGIN_SECONDS = 10 * 60;
/** The bucket may delete an entry within a day of its last one. */
const KEPT_SECONDS = (SAFETY_LOG_DAYS - 1) * 86_400;

/** Statements sent in one request. */
const BATCH = 200;

const sha256Hex = (...parts) => parts.reduce((h, p) => h.update(p), createHash("sha256")).digest("hex");

/** The starting secret as Fermata names it in an enrolment (deployFingerprint in its shell/owner_grant/sealed.ts). */
export const startingSecretFingerprint = (secret) => sha256Hex("polyphony/owner-totp/deploy/v1\0", base32Decode(secret));

/** Whether a restore that loads these stores (by name) ends with the last step. */
export const hasLastStep = (component, stores) => component === COMPONENT && stores.includes(DATABASE);

/** The stores a restore opens from a copy: those it loads, and for the last step the safety log as it stood then, when the copy has it. */
export const alsoOpened = (d, stores, index) =>
  hasLastStep(d.component, stores.map((s) => s.store)) ? [...stores, ...d.stores.filter((s) => s.store === SAFETY_LOG && index.parts.some((p) => p.store === SAFETY_LOG))] : stores;

/** What a plan says of it, before anyone approves. */
export const LAST_STEP_PLAN = `${COMPONENT}: after that and before its Worker is deployed, what its safety log says happened since the copy is done again: whoever used Forget me is removed, and an authenticator or backup codes that were changed or used stop working. Lockdown is turned on, which ends every connection made before, and turned off again only if it was off both in the copy and in the log. If the log can't tell, the authenticator and every backup code stop working and Lockdown stays on`;

/** Why the log can't tell, by the name that the marker keeps. */
const GONE = {
  missing: "it isn't there",
  unreadable: "it has an entry that can't be read",
  newer: "it was made again after the copy",
  uncopied: "the copy doesn't hold it as it stood then",
  expired: "the copy is older than anything it keeps",
  shorter: "it lost entries that the copy has",
  replaced: "it was itself put back after the copy",
};

const ID = /^[0-9a-f]{32}$/;
const SHAPES = {
  forgotten: (f) => /^[A-Za-z0-9_-]{43}$/.test(f.subject),
  authenticator: (f) => ID.test(f.id) && /^[0-9a-f]{64}$/.test(f.replacesFp),
  "backup-set": (f) => ID.test(f.id),
  "backup-spent": (f) => ID.test(f.id),
  lockdown: (f) => f.state === "on" || f.state === "off",
};

/** An entry as Fermata wrote it, or null for anything else under its key. */
function parseEntry(key, text) {
  let f;
  try {
    f = JSON.parse(text);
  } catch {
    return null;
  }
  const sound = f?.v === 1 && Object.hasOwn(SHAPES, f.kind) && Number.isSafeInteger(f.at) && typeof f.id === "string" && SHAPES[f.kind](f) && safetyKey(f) === key;
  return sound ? f : null;
}

/**
 * What the log says of the time since the copy. `copied` is the log's own
 * part of the copy, undefined when it has none. -> { facts, lockdown, gone }:
 * the entries that got there since, and so can be about something the copy
 * lacks, the newest Lockdown state the log holds (undefined for none), and why the log can't be relied on (a name in GONE), or null.
 */
async function readLog({ api, bucket, copied, index, since, now }) {
  const madeAt = await api.r2MadeAt(bucket);
  if (madeAt === null) return { facts: [], lockdown: undefined, gone: "missing" };
  const there = await api.r2Objects(bucket, SAFETY_LOG_PREFIX);
  const facts = [];
  let gone = null;
  const decoder = new TextDecoder();
  for (const [key, o] of there) {
    // Fermata writes an entry when the change is made, or later (refill), never before.
    if (o.at !== undefined && o.at < since) continue;
    const bytes = await api.r2Get(bucket, key);
    const fact = bytes === null ? null : parseEntry(key, decoder.decode(bytes));
    if (fact === null) gone ??= "unreadable";
    else facts.push(fact);
  }
  if (madeAt > index.madeAt) gone ??= "newer";
  if (copied === undefined) gone ??= "uncopied";
  if (now - since > KEPT_SECONDS) gone ??= "expired";
  for (const e of copied?.entries ?? []) {
    const fact = parseEntry(e.key, e.value);
    if (fact !== null && now - fact.at > KEPT_SECONDS) continue;
    const found = there.get(e.key);
    if (found === undefined) gone ??= "shorter";
    else if (!(found.at <= index.madeAt + MARGIN_SECONDS)) gone ??= "replaced";
  }
  return { facts, lockdown: newestLockdown([...there.keys()]), gone };
}

/** The state in the newest of the log's Lockdown entries, whose keys say it: a new database counts its rows from one again, so the time goes first. */
function newestLockdown(keys) {
  const presses = keys.flatMap((k) => {
    const m = /^log\/lockdown\/(\d+)-(\d+)-(on|off)\.json$/.exec(k);
    return m === null ? [] : [{ at: Number(m[1]), id: Number(m[2]), state: m[3] }];
  });
  return presses.toSorted((a, b) => a.at - b.at || a.id - b.id).at(-1)?.state;
}

/** A table of the copy's database as objects, numbers as numbers. */
function rowsOf(part, table) {
  const t = part.tables.find((x) => x.name === table);
  return (t?.rows ?? []).map((r) => Object.fromEntries(t.columns.map((c, i) => [c, Array.isArray(r[i]) ? Number(r[i][1]) : r[i]])));
}

/** What the step has to do, from the copy's database and the log alone. */
function whatChanged(copy, { facts, lockdown, gone }, startingSecret) {
  const known = {
    authenticator: new Set(rowsOf(copy, "owner_totp_enrolments").filter((e) => e.confirmed_at !== null).map((e) => e.enrolment_id)),
    "backup-set": new Set(rowsOf(copy, "owner_backup_sets").map((s) => s.set_id)),
    "backup-spent": new Set(rowsOf(copy, "owner_backup_codes").map((c) => c.spent_by)),
  };
  const since = (kind) => facts.filter((f) => f.kind === kind && !known[kind].has(f.id));
  const inCopy = rowsOf(copy, "lockdown_events").toSorted((a, b) => a.id - b.id).at(-1)?.state;
  return {
    forgotten: facts.filter((f) => f.kind === "forgotten"),
    // One enrolled over an older starting secret counts for nothing: the present one outranks it (D-374 rule 4).
    authenticator: gone !== null || since("authenticator").some((f) => f.replacesFp === startingSecret),
    backupCodes: gone !== null || since("backup-set").length > 0 || since("backup-spent").length > 0,
    lockdownOff: gone === null && inCopy !== "on" && lockdown !== "on",
  };
}

const NEWEST = "coalesce((SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1), 'off')";
/** A Lockdown press as lockdown.sh makes it, unless that is its state already. */
const press = (state, owner) => [
  [`INSERT INTO audit_log (event, subject_id) SELECT 'lockdown_${state}', ? WHERE ${NEWEST} <> '${state}'`, [owner]],
  [`INSERT INTO lockdown_events (state, via) SELECT '${state}', 'cli' WHERE ${NEWEST} <> '${state}'`, []],
];

/** The Owner's enrolment that no code fits: nothing opens its secret, so Fermata refuses instead of going back to the starting secret (D-374 rule 4). */
function closedEnrolment(set, owner, startingSecret) {
  const id = sha256Hex("polyphony/restore/closed-enrolment/v1\0", set).slice(0, 32);
  return [
    ["UPDATE owner_totp_enrolments SET replaced_at = max(confirmed_at, unixepoch()) WHERE confirmed_at IS NOT NULL AND replaced_at IS NULL AND enrolment_id <> ?", [id]],
    [
      "INSERT INTO owner_totp_enrolments (enrolment_id, owner_subject, session_ref, began_with, sealed, iv, replaces_fp, created_at) SELECT ?, ?, ?, 'totp', ?, ?, ?, unixepoch() WHERE NOT EXISTS (SELECT 1 FROM owner_totp_enrolments WHERE enrolment_id = ?)",
      [id, owner, "0".repeat(64), "A".repeat(48), "A".repeat(16), startingSecret, id],
    ],
    ["UPDATE owner_totp_enrolments SET confirmed_at = created_at WHERE enrolment_id = ?", [id]],
  ];
}

/** Someone who came back after their entry has a newer row, and stays. */
const forget = ({ subject, at }) => {
  const row = "subjects WHERE subject_id = ? AND created_at <= CAST(? AS INTEGER)";
  return [
    [`INSERT INTO audit_log (event, subject_id) SELECT 'forgotten', subject_id FROM ${row}`, [subject, String(at)]],
    [`DELETE FROM ${row}`, [subject, String(at)]],
  ];
};

const RESET = "Set up the authenticator again with the bootstrap's reset, make new backup codes";

/**
 * Does the step on the loaded database (`resource`), from the copy that
 * `index` signs and its opened `parts`; `bucket` is the safety log's, `owner`
 * the Owner's SubjectId and `totpSecret` the starting secret the Worker is
 * about to get. -> what it found, for the marker and for whatIsLeft, which
 * names nobody. Throws when the log can't be read just now: only a log that was
 * lost counts as one that can't tell.
 */
export async function lastStep({ api, resource, bucket, index, parts, owner, totpSecret, now }) {
  const since = setTime(index.set) - MARGIN_SECONDS;
  const log = await readLog({ api, bucket, copied: parts.get(SAFETY_LOG), index, since, now });
  const startingSecret = startingSecretFingerprint(totpSecret);
  const todo = whatChanged(parts.get(DATABASE), log, startingSecret);
  // Lockdown first: whatever stops this, no connection from before comes back.
  await api.d1Batch(resource, press("on", owner));
  const rest = [
    ...todo.forgotten.flatMap(forget),
    ...(todo.authenticator ? closedEnrolment(index.set, owner, startingSecret) : []),
    ...(todo.backupCodes ? [["UPDATE owner_backup_sets SET replaced_at = max(created_at, unixepoch()) WHERE replaced_at IS NULL", []]] : []),
  ];
  for (let i = 0; i < rest.length; i += BATCH) await api.d1Batch(resource, rest.slice(i, i + BATCH));
  if (todo.lockdownOff) await api.d1Batch(resource, press("off", owner));
  return { gone: log.gone, authenticator: todo.authenticator, backupCodes: todo.backupCodes, lockdownOff: todo.lockdownOff };
}

/** The lines that say what the step did and what is left for the Owner. `found` is lastStep's answer, or the marker's, which only picks among these words. */
export function whatIsLeft(found) {
  const gone = Object.hasOwn(GONE, found?.gone ?? "") ? GONE[found.gone] : null;
  const lines = [`whoever its safety log says used Forget me since the copy was removed again, and every connection made before that has ended${found?.lockdownOff === true ? "" : ". Lockdown was turned on, and stays on until the Owner turns it off"}`];
  if (gone !== null) lines.push(`its safety log can't tell what else changed since the copy: ${gone}. So the authenticator and every backup code stopped working, and someone who used Forget me since may be back. ${RESET}, and only then turn Lockdown off`);
  else if (found?.authenticator === true) lines.push(`the authenticator was changed since the copy, so the one in the copy doesn't work${found.backupCodes ? ", and neither does any backup code" : ""}. ${found.backupCodes ? RESET : "Set up the authenticator again with the bootstrap's reset"}`);
  else if (found?.backupCodes === true) lines.push("backup codes were made or used since the copy, so none of the copy's work. Make new ones");
  return lines.map((l, i) => `${COMPONENT}: ${l}${i > 0 ? ". See development/runbooks/restore.md" : ""}`);
}
