// Alerting the Owner (FER-0007, D-34, D-331). The first hold in a window
// and the entry into the lockout are emailed at once; anything else in an
// open window becomes a line in its digest (PR 4b's cron sends it). It all
// runs in waitUntil, after the answer, so the Owner's page never waits on
// mail and never tells whether an alert went. A send that fails, or that
// can't be built, becomes a digest line instead: the Owner still hears of
// it. Only OWNER_EMAIL is ever a recipient; a failure logs its E_* code.
import { type AlertFacts, type AlertKind, browserFamily, countryOf, digestLine, ownerAlertMail } from "../../domain/owner_grant/alert.ts";
import { alertWindowStart } from "../../domain/owner_grant/code.ts";
import { type SignInMail, readMailConfig } from "../../domain/sign_in/mail.ts";
import { type FermataLog, logFermata, logFermataCode } from "../oauth/log.ts";
import type { WaitUntil } from "../oauth/sign_in/index.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, addOwnerAlertLine, openOwnerAlertWindow } from "../storage/index.ts";

type Mailer = { send(message: SignInMail): Promise<unknown> };

export interface OwnerAlert {
  readonly env: Readonly<Record<string, unknown>>;
  readonly f: Pick<Fermata, "environment" | "log">;
  readonly db: D1Database;
  readonly waitUntil: WaitUntil;
  readonly request: Request;
  readonly siteName: string;
  readonly kind: AlertKind;
  readonly now: number;
  readonly pending: { readonly clientName: string; readonly redirectHost: string; readonly scopes: string };
}

function mailerOf(env: Readonly<Record<string, unknown>>): Mailer | null {
  const b = env["SIGN_IN_MAIL"] as { send?: unknown } | undefined;
  return b !== undefined && b !== null && typeof b.send === "function" ? (b as Mailer) : null;
}

async function addLine(db: D1Database, log: FermataLog, facts: AlertFacts, since: number): Promise<void> {
  // A lone locked attempt (its window passed) opens a window that sends nothing at once.
  const opened = await openOwnerAlertWindow(db, facts.at, since);
  const added = opened.ok ? await addOwnerAlertLine(db, digestLine(facts), since) : opened;
  if (!added.ok || !added.value) logFermata(log, "owner_alert_failed");
  else logFermata(log, "owner_alert_digested");
}

/** Sends a message built for OWNER_EMAIL from the configured sender; false when it couldn't be built or sent. */
export async function mailOwner(env: Readonly<Record<string, unknown>>, f: Pick<Fermata, "environment" | "log">, build: (to: string, from: string) => SignInMail | null): Promise<boolean> {
  const mail = readMailConfig(env, f.environment);
  const mailer = mailerOf(env);
  const to = env["OWNER_EMAIL"];
  const message = mail.ok && typeof to === "string" ? build(to, mail.value.sender) : null;
  if (message === null || mailer === null) {
    logFermata(f.log, "owner_alert_refused");
    return false;
  }
  try {
    await mailer.send(message);
    logFermata(f.log, "owner_alert_sent");
    return true;
  } catch (e) {
    logFermataCode(f.log, "owner_alert_mail_failed", (e as { code?: unknown } | null)?.code);
    return false;
  }
}

const sendNow = (a: OwnerAlert, facts: AlertFacts): Promise<boolean> => mailOwner(a.env, a.f, (to, from) => ownerAlertMail({ to, from, siteName: a.siteName, facts }));

async function run(a: OwnerAlert): Promise<void> {
  const since = alertWindowStart(a.now);
  if (since === null) {
    logFermata(a.f.log, "owner_alert_failed");
    return;
  }
  const facts: AlertFacts = {
    kind: a.kind,
    at: a.now,
    client: a.pending.clientName,
    host: a.pending.redirectHost,
    scopes: a.pending.scopes,
    country: countryOf((a.request as { cf?: unknown }).cf),
    browser: browserFamily(a.request.headers.get("user-agent")),
  };
  if (a.kind === "locked") return addLine(a.db, a.f.log, facts, since);
  const opened = await openOwnerAlertWindow(a.db, a.now, since);
  if (!opened.ok) logFermata(a.f.log, "owner_alert_failed");
  // A hold inside an open window is only a digest line; the entry into the lockout always goes at once.
  if (a.kind === "held" && opened.ok && !opened.value) return addLine(a.db, a.f.log, facts, since);
  if (!(await sendNow(a, facts))) await addLine(a.db, a.f.log, facts, since);
}

/** Alerts the Owner after the answer: at once, or as a line in the open window's digest. */
export function alertOwner(a: OwnerAlert): void {
  a.waitUntil(run(a).catch(() => logFermata(a.f.log, "owner_alert_failed")));
}
