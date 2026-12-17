// `bootstrap.sh --onboard-production-mail` (CAD-0005 PR 2, FU-135): onboards
// production's host to Email Sending, so Fermata can send sign-in links from
// sign-in@<host>. It runs alone, with the Owner's token, through a one-off
// token (Email Sending Write on the account only, one day) deleted again in
// the same run; CI's tokens never get Email Sending permissions.
//
// The host is the zone's apex, which already carries the Owner's real mail
// (Email Routing's MX and SPF, and a DMARC policy). Onboarding adds records
// under cf-bounce.<host> only, and a DMARC record only where none exists. So,
// before any write, it reads the host's MX, SPF and DMARC from public DNS and
// refuses without a DMARC record (Cloudflare would add p=reject); after the
// write it reads them again and fails loudly if any changed. It never writes
// a DNS record itself.
import { publicRecords, senderProblem } from "../../deploy/lib/production-preflight.mjs";

export const PRODUCTION_EMAIL_TOKEN = "polyphony-bootstrap-email-production";
export const PRODUCTION_MAIL_HOST = "POLYPHONY_PRODUCTION_MAIL_HOST";
const DNS_NAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The one-off token: Email Sending Write on the account (the only scope Cloudflare offers it at, D-316), for a day. */
export function productionEmailTokenSpec() {
  return { permissions: [{ name: "Email Sending Write", scope: "account" }], expiresInDays: 1 };
}

/** The host's own mail records as public DNS answers them, sorted so two reads compare; throws when unreadable. */
export async function hostMailRecords(host, fetchImpl = globalThis.fetch) {
  const read = async (name, type, keep) => {
    const r = await publicRecords(name, type, fetchImpl);
    if (r.unreadable !== undefined) throw new Error(`production mail: ${name}'s ${type} records could not be read (${r.unreadable}); nothing was changed`);
    return r.values.filter(keep).sort();
  };
  return {
    mx: await read(host, "MX", () => true),
    spf: await read(host, "TXT", (v) => v.startsWith("v=spf1")),
    dmarc: await read(`_dmarc.${host}`, "TXT", (v) => v.startsWith("v=DMARC1")),
  };
}

/** What changed between two reads of the host's mail records, as sentences (empty when nothing did). Pure. */
export function mailRecordChanges(before, after) {
  const out = [];
  for (const kind of ["mx", "spf", "dmarc"]) {
    const was = JSON.stringify(before[kind]);
    const now = JSON.stringify(after[kind]);
    if (was !== now) out.push(`the host's ${kind.toUpperCase()} changed: was ${was}, now ${now}`);
  }
  return out;
}

/** Production's host: the config's (production's entry, else staging's), else the production environment's variable, else a refusal. */
export async function productionHost({ config, variableOf }) {
  const typed = [config?.variables?.production?.POLYPHONY_PRODUCTION_HOST, config?.variables?.staging?.POLYPHONY_PRODUCTION_HOST].find((v) => v !== undefined && v !== "");
  const host = typed ?? (await variableOf("production", "POLYPHONY_PRODUCTION_HOST"));
  if (host === undefined || host === "") throw new Error("production mail: POLYPHONY_PRODUCTION_HOST is not set (the bootstrap config's variables, or the repo's environments); run the full bootstrap first. Nothing was changed");
  if (typeof host !== "string" || !DNS_NAME.test(host)) throw new Error("production mail: POLYPHONY_PRODUCTION_HOST is not a lower-case DNS name (no scheme, port, path or trailing dot); nothing was changed");
  return host;
}

/**
 * Onboards the host to Email Sending, only if public DNS doesn't already show
 * it onboarded, and records the host as production's POLYPHONY_PRODUCTION_MAIL_HOST.
 * cf: the bootstrap's Cloudflare adapter (findToken, createToken, deleteToken,
 * withToken(value).sendingSubdomains / addSendingSubdomain); setVariable(env, name, value);
 * variableOf(env, name). Returns { changed }.
 */
export async function runProductionMail({ cf, host, setVariable, variableOf, log = console.log, fetchImpl = globalThis.fetch }) {
  const before = await hostMailRecords(host, fetchImpl);
  if (before.dmarc.length === 0) {
    throw new Error(`production mail: ${host} has no DMARC record; onboarding would add one with p=reject, which changes how the Owner's own mail is treated. Add the DMARC policy you want first, then run this again. Nothing was changed`);
  }
  let changed = 0;
  if ((await senderProblem(host, fetchImpl)) === null) {
    log(`production mail: ${host} is already onboarded for Email Sending (its cf-bounce records are in public DNS); kept`);
  } else {
    const spec = productionEmailTokenSpec();
    // A token left by a run that died before its delete: replaced, never reused.
    const left = await cf.findToken(PRODUCTION_EMAIL_TOKEN);
    if (left) await cf.deleteToken(left.id);
    const made = await cf.createToken({ name: PRODUCTION_EMAIL_TOKEN, permissions: spec.permissions, expiresInDays: spec.expiresInDays });
    let failure;
    try {
      const mail = cf.withToken(made.value);
      if (!(await mail.sendingSubdomains()).some((d) => d?.name === host)) {
        try {
          await mail.addSendingSubdomain(host);
        } catch (e) {
          throw new Error(`production mail: Cloudflare refused to onboard ${host} for Email Sending (${e.message}); nothing else was changed`);
        }
        changed++;
      }
    } catch (e) {
      failure = e;
      throw e;
    } finally {
      try {
        await cf.deleteToken(made.id);
      } catch (e) {
        // Never hide the failure that brought us here; the next run deletes a leftover token first.
        if (failure === undefined) throw e;
        log(`production mail: couldn't delete the one-off token ${PRODUCTION_EMAIL_TOKEN} (it expires within a day); the next run deletes it`);
      }
    }
    log(`production mail: ${host} is onboarded for Email Sending (${changed} change${changed === 1 ? "" : "s"}); the one-off token is deleted. Its cf-bounce records can take some minutes to appear; the production deploy's pre-flight waits for them`);
  }
  const after = await hostMailRecords(host, fetchImpl);
  const moved = mailRecordChanges(before, after);
  if (moved.length) throw new Error(`production mail: STOP, the host's own mail records changed during onboarding; check the Owner's mail now: ${moved.join("; ")}`);
  log(`production mail: ${host}'s own MX, SPF and DMARC are unchanged`);
  if ((await variableOf("production", PRODUCTION_MAIL_HOST)) !== host) {
    await setVariable("production", PRODUCTION_MAIL_HOST, host);
    changed++;
  }
  return { changed };
}
