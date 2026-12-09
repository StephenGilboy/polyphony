// Fermata's synthetic test configuration (FER-0001): per environment, a
// pepper, an Owner email and the Owner SubjectId it derives to, all taken
// from D-207's vectors (crates/subject-id/vectors/subject-id.json), and
// made-up lifetimes. Each environment has its own pepper (D-46). Nothing
// here is committed in wrangler.jsonc, and none of it is anyone's.
import vectors from "../../../../../crates/subject-id/vectors/subject-id.json";

export type Env = "local" | "staging" | "production";

type Accepted = { name: string; pepper: string; email: string; normalised: string; subject_id: string };

function vector(prefix: string): Accepted {
  const v = (vectors.accepted as Accepted[]).find((a) => a.name.startsWith(prefix));
  if (v === undefined) throw new Error(`no vector named ${prefix}`);
  return v;
}

const BY_ENV: Record<Env, Accepted> = {
  staging: vector("already normalised"),
  production: vector("the same address under another pepper"),
  local: vector("an all-zero pepper"),
};

/** Made-up lifetimes, inside D-240's bounds. */
export const LIFETIMES = { sign_in_link: 420, access_token: 1800, grant_visitor: 864_000, grant_owner: 432_000 } as const;

export function identityOf(env: Env): { pepper: string; ownerEmail: string; ownerSubjectId: string } {
  const v = BY_ENV[env];
  return { pepper: v.pepper, ownerEmail: v.email, ownerSubjectId: v.subject_id };
}

/** The bindings a configured Fermata gets in `env`. */
export function fermataBindings(env: Env): Record<string, string> {
  const id = identityOf(env);
  return {
    SUBJECT_PEPPER: id.pepper,
    OWNER_EMAIL: id.ownerEmail,
    OWNER_SUBJECT_ID: id.ownerSubjectId,
    FERMATA_LIFETIMES: JSON.stringify(LIFETIMES),
  };
}
