// Fermata's configuration (FER-0001). Pure: reads the bindings into a typed
// config, or the list of settings that are wrong, by name only, never by
// value (D-104). Every rule is Counterpoint's: the Owner SubjectId is parsed
// as an OwnerSubject (chat, empty or malformed refused, never "no Owner"),
// the lifetimes are checked against D-240's bounds. The pepper's spelling
// and the Owner check need Web Crypto, so the shell does them
// (src/shell/startup.ts). Nothing has a default.
import { type Lifetimes, parseLifetimes, parseOwnerSubject } from "@polyphony/counterpoint";

/** The environments Fermata serves: exactly these. */
export type Served = "local" | "staging" | "production";

export type FermataConfig = {
  readonly environment: Served;
  /** The Subject pepper's text, imported by the shell; never logged. */
  readonly pepper: string;
  /** The Owner's email (a secret, D-06); never logged. */
  readonly ownerEmail: string;
  /** The Owner's SubjectId, as Counterpoint parsed it. */
  readonly ownerSubjectId: string;
  readonly lifetimes: Lifetimes;
};

export type ConfigRead = { readonly ok: true; readonly value: FermataConfig } | { readonly ok: false; readonly problems: readonly string[] };

function present(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/** Reads Fermata's bindings. A problem names the setting (and, for the lifetimes, Counterpoint's setting and reason), never its value. */
export function readConfig(env: Readonly<Record<string, unknown>>): ConfigRead {
  const problems: string[] = [];
  const environment = env["POLYPHONY_ENVIRONMENT"];
  const served = environment === "local" || environment === "staging" || environment === "production";
  if (!served) problems.push("POLYPHONY_ENVIRONMENT");

  const pepper = env["SUBJECT_PEPPER"];
  if (!present(pepper)) problems.push("SUBJECT_PEPPER");

  const ownerEmail = env["OWNER_EMAIL"];
  if (!present(ownerEmail)) problems.push("OWNER_EMAIL");

  const ownerRaw = env["OWNER_SUBJECT_ID"];
  const owner = typeof ownerRaw === "string" ? parseOwnerSubject(ownerRaw) : undefined;
  if (owner === undefined || !owner.ok) problems.push("OWNER_SUBJECT_ID");

  const lifetimesRaw = env["FERMATA_LIFETIMES"];
  const lifetimes = present(lifetimesRaw) ? parseLifetimes(lifetimesRaw) : undefined;
  if (lifetimes === undefined) problems.push("FERMATA_LIFETIMES");
  else if (!lifetimes.ok) {
    const e = lifetimes.error;
    problems.push(e.type === "InvalidLifetime" ? `FERMATA_LIFETIMES.${e.detail.setting}:${e.detail.reason}` : "FERMATA_LIFETIMES");
  }

  if (problems.length > 0 || !served || !present(pepper) || !present(ownerEmail) || owner === undefined || !owner.ok || lifetimes === undefined || !lifetimes.ok) {
    return { ok: false, problems };
  }
  return { ok: true, value: { environment, pepper, ownerEmail, ownerSubjectId: owner.value, lifetimes: lifetimes.value } };
}
