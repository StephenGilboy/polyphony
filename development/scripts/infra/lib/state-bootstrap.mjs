// The state bootstrap's steps (D-47, INFRA-0002), called by INFRA-0004's
// local bootstrap command: per root, the state bucket polyphony-tfstate-<root>,
// one read-write R2 token fenced to that bucket (for apply) and one read-only
// token (for drift), and a state passphrase. Every step is idempotent: what
// exists is kept, and a passphrase is never minted for a root whose state
// already exists. After minting, it proves the fence: each root's credentials
// must read their own bucket, the read-only one must be refused a write
// there, and both must be refused on every other root's bucket, or the
// bootstrap fails (so a client that reaches nothing can't pass).
//
// Secrets (token values, S3 secrets, passphrases) are returned to the caller
// in memory only; nothing here prints or writes one.
//
// Usage: node state-bootstrap.mjs --dry-run   (prints the steps; the real run
// is INFRA-0004's bootstrap command, which supplies the API and S3 clients)
import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export const ROOTS = ["staging", "production", "shared"];
export const PERMISSION = {
  readWrite: "Workers R2 Storage Bucket Item Write",
  readOnly: "Workers R2 Storage Bucket Item Read",
};

export const bucketName = (root) => {
  if (!ROOTS.includes(root)) throw new Error(`unknown root: ${root}`);
  return `polyphony-tfstate-${root}`;
};
export const stateKey = (root) => `${root}.tfstate`;
export const tokenName = (root, mode) => `${bucketName(root)}${mode === "readOnly" ? "-readonly" : ""}`;

/** The R2 resource key for one bucket (Cloudflare's R2 token docs). */
export const bucketResource = (accountId, bucket) => `com.cloudflare.edge.r2.bucket.${accountId}_default_${bucket}`;

/** A token policy naming exactly one bucket and one permission group. */
export function tokenPolicy({ accountId, root, mode, permissionGroups }) {
  const want = PERMISSION[mode];
  if (!want) throw new Error(`unknown mode: ${mode}`);
  const group = permissionGroups.find((g) => g.name === want);
  if (!group) throw new Error(`permission group not found: ${want}`);
  return [{ effect: "allow", resources: { [bucketResource(accountId, bucketName(root))]: "*" }, permission_groups: [{ id: group.id }] }];
}

/** S3 credentials from an R2 API token (Cloudflare's R2 token docs). */
export function s3Credentials({ id, value }) {
  return { accessKeyId: id, secretAccessKey: createHash("sha256").update(value).digest("hex") };
}

export const newPassphrase = () => randomBytes(32).toString("base64");

/** The steps, in order, for --dry-run and the log. No secret in them. */
export function plannedSteps(roots = ROOTS) {
  const steps = [];
  for (const r of roots) {
    steps.push(`ensure bucket ${bucketName(r)}`);
    steps.push(`ensure token ${tokenName(r, "readWrite")} (${PERMISSION.readWrite}, ${bucketName(r)} only)`);
    steps.push(`ensure token ${tokenName(r, "readOnly")} (${PERMISSION.readOnly}, ${bucketName(r)} only)`);
    steps.push(`ensure a state passphrase for ${r}`);
  }
  steps.push("verify each root's credentials read their own bucket, the read-only one can't write it, and both are refused on every other root's bucket");
  return steps;
}

/**
 * api: { getBucket(name), createBucket(name), findToken(name),
 *        createToken({name, policies}) -> {id, value}, permissionGroups() }
 * s3:  { canRead(credentials, bucket) -> bool,
 *        canWrite(credentials, bucket) -> bool (puts and removes a probe key),
 *        hasObject(credentials, bucket, key) -> bool }
 * known: { [root]: { readWrite?, readOnly?, passphrase? } } credentials and
 *        passphrases the caller already holds (tokens that exist can't be read back).
 * Returns { [root]: { readWrite, readOnly, passphrase, created: [..] } }.
 */
export async function bootstrap({ api, s3, accountId, known = {}, roots = ROOTS, log = () => {} }) {
  const groups = await api.permissionGroups();
  const out = {};
  for (const root of roots) {
    const bucket = bucketName(root);
    const created = [];
    if (!(await api.getBucket(bucket))) { await api.createBucket(bucket); created.push(`bucket ${bucket}`); }
    const creds = {};
    for (const mode of ["readWrite", "readOnly"]) {
      const name = tokenName(root, mode);
      const existing = await api.findToken(name);
      if (existing) {
        creds[mode] = known[root]?.[mode];
        if (!creds[mode]) throw new Error(`token ${name} exists but its credentials weren't given; pass them, or revoke the token and run again`);
      } else {
        const policies = tokenPolicy({ accountId, root, mode, permissionGroups: groups });
        const t = await api.createToken({ name, policies });
        creds[mode] = s3Credentials(t);
        created.push(`token ${name}`);
      }
    }
    let passphrase = known[root]?.passphrase;
    if (!passphrase) {
      if (await s3.hasObject(creds.readWrite, bucket, stateKey(root))) {
        throw new Error(`${stateKey(root)} already exists; pass ${root}'s passphrase (a new one would leave that state unreadable)`);
      }
      passphrase = newPassphrase();
      created.push(`passphrase for ${root}`);
    }
    out[root] = { ...creds, passphrase, created };
    log(`${root}: ${created.length ? `created ${created.join(", ")}` : "nothing to do"}`);
  }
  await verifyFencing({ s3, credentials: out, roots });
  log("verified: each root's credentials read their own bucket, the read-only one can't write it, and both are refused on every other root's bucket");
  return out;
}

/**
 * Fails if any root's credential can't read its own bucket, if its read-only
 * credential can write it, or if any credential can read another root's bucket.
 */
export async function verifyFencing({ s3, credentials, roots = ROOTS }) {
  const leaks = [];
  for (const root of roots) {
    const own = bucketName(root);
    if (await s3.canWrite(credentials[root].readOnly, own)) leaks.push(`${tokenName(root, "readOnly")} can write ${own}`);
    for (const mode of ["readWrite", "readOnly"]) {
      if (!(await s3.canRead(credentials[root][mode], own))) leaks.push(`${tokenName(root, mode)} can't read its own bucket ${own}`);
      for (const other of roots) {
        if (other === root) continue;
        if (await s3.canRead(credentials[root][mode], bucketName(other))) leaks.push(`${tokenName(root, mode)} can read ${bucketName(other)}`);
      }
    }
  }
  if (leaks.length) throw new Error(`state credentials are not fenced: ${leaks.join("; ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] !== "--dry-run") {
    console.error("usage: state-bootstrap.mjs --dry-run (the real run is INFRA-0004's bootstrap command)");
    process.exit(2);
  }
  for (const s of plannedSteps()) console.log(s);
}
