// Fermata's startup check (FER-0001): once per isolate's env object, before
// anything is answered. Workers have no start hook, so it runs on the first
// request and is kept. Every decision is Counterpoint's: the config through
// the domain, the pepper through importSubjectPepper (one spelling, a
// non-extractable key), the Owner check through deriveSubjectId and isOwner
// (the configured Owner email must derive to the configured Owner SubjectId,
// D-206), and a Subject's kind through subjectKind. Any failure refuses to
// serve, naming settings only; there are no defaults.
import { type AccessFacts, type CounterpointError, type Lifetimes, type Result, type SubjectKind, deriveSubjectId, importSubjectPepper, isOwner, subjectKind } from "@polyphony/counterpoint";
import { type Served, readConfig } from "../domain/config.ts";
import { type FermataLog, fermataLog, fermataLogFor, logFermataSettings } from "./oauth/log.ts";

export type Subject = { readonly normalised: string; readonly subjectId: string; readonly kind: SubjectKind };

/** A Fermata whose configuration checked out. */
export type Fermata = {
  readonly environment: Served;
  readonly lifetimes: Lifetimes;
  /** The OAuth issuer and the one resource (Cadence's MCP URL), from the deploy (FER-0004). */
  readonly issuer: string;
  readonly resource: string;
  /** The configured Owner's SubjectId, for Counterpoint's Scope rules. */
  readonly ownerSubjectId: string;
  /** The Motifs live in this environment (D-379): only their Scopes are offered, granted and accepted. */
  readonly liveMotifs: readonly string[];
  /** Staging's Access team and application, or null where there is no Access in front (FER-0014). */
  readonly access: AccessFacts | null;
  /** Whether the Owner's own pages are open here (FER-0013). */
  readonly ownerPages: boolean;
  /** Fermata's logger, for this environment (OPS-0004). */
  readonly log: FermataLog;
  /** The Subject an email address derives to under this environment's pepper, and its kind. */
  subjectFor(address: string): Promise<Result<Subject>>;
};

export type Startup = { readonly ok: true; readonly fermata: Fermata } | { readonly ok: false; readonly settings: readonly string[] };

const started = new WeakMap<object, Promise<Startup>>();

function refused(env: Readonly<Record<string, unknown>>, settings: readonly string[]): Startup {
  // One fixed line: setting names only, never a value (security line 4).
  logFermataSettings(fermataLogFor(env), "startup_refused", settings);
  return Object.freeze({ ok: false, settings: Object.freeze([...settings]) });
}

async function start(env: Readonly<Record<string, unknown>>): Promise<Startup> {
  const read = readConfig(env);
  if (!read.ok) return refused(env, read.problems);
  const config = read.value;

  const key = await importSubjectPepper(config.pepper);
  if (!key.ok) return refused(env, ["SUBJECT_PEPPER"]);
  const pepper = key.value;

  const owner = await deriveSubjectId(config.ownerEmail, pepper);
  if (!owner.ok) return refused(env, ["OWNER_EMAIL"]);
  const same = isOwner(owner.value.subjectId, config.ownerSubjectId);
  if (!same.ok || !same.value) return refused(env, ["OWNER_SUBJECT_ID"]);

  const fermata: Fermata = Object.freeze({
    environment: config.environment,
    lifetimes: config.lifetimes,
    issuer: config.issuer,
    resource: config.resource,
    ownerSubjectId: config.ownerSubjectId,
    liveMotifs: config.liveMotifs,
    access: config.access,
    ownerPages: config.ownerPages,
    log: fermataLog(config.environment),
    async subjectFor(address: string): Promise<Result<Subject>> {
      const derived = await deriveSubjectId(address, pepper);
      if (!derived.ok) return derived;
      const kind = subjectKind(derived.value.subjectId, config.ownerSubjectId);
      if (!kind.ok) return kind;
      return Object.freeze({ ok: true as const, value: Object.freeze({ ...derived.value, kind: kind.value }) });
    },
  });
  return Object.freeze({ ok: true, fermata });
}

/** Fermata for this env object: started once, then kept, refused or not. */
export function startup(env: Readonly<Record<string, unknown>>): Promise<Startup> {
  let s = started.get(env);
  if (s === undefined) {
    s = start(env).catch((): Startup => refused(env, ["STARTUP"]));
    started.set(env, s);
  }
  return s;
}

export type { CounterpointError };
