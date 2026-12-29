// A test TokenAuthority (CAD-0002): synthetic bearer tokens, each carrying
// TESTKIT_MARKER, mapped to a synthetic Subject, Grant and Scope set.
// Importable only from test files and Cadence's dev entry: edge/.oxlintrc.json
// refuses the testkit in any src/, and assertNoTestMaterial() finds the
// marker in a production bundle (CAD-0002 security 7).
import { TESTKIT_MARKER, TEST_SUBJECT } from "./claims.ts";

/** The answer of Cadence's TokenAuthority interface (structurally a subset: the testkit never answers 503). */
export type Authenticated = { ok: true; subject: string; grant: string; scopes: string } | { ok: false; status: 401 };

export type TestGrant = { readonly subject?: string; readonly grant?: string; readonly scopes: string };

/** A bearer token for the test authority: the marker plus a name. */
export function testToken(name: string): string {
  return `${TESTKIT_MARKER}.${name}`;
}

/**
 * A TokenAuthority over `grants` (bearer token name -> Scopes): `Bearer
 * <testToken(name)>` gets that grant (Subject TEST_SUBJECT and Grant
 * `grant-<name>` unless given); anything else is 401. Every call is
 * recorded, and so is every reported use (`uses`, by Grant id) and every
 * Owner notice: how each was opened, and its end once it is told.
 */
export function testAuthority(grants: Readonly<Record<string, TestGrant>>) {
  const calls: { authorization: string | null }[] = [];
  const uses: string[] = [];
  const notices: { readonly id: string; readonly grant: string; readonly tool: string; readonly slug: string | null; end?: string }[] = [];
  return {
    calls,
    uses,
    notices,
    async openNotice(id: string, grant: string, tool: string, slug: string | null): Promise<boolean> {
      notices.push({ id, grant, tool, slug });
      return true;
    },
    async settleNotice(id: string, end: string): Promise<boolean> {
      const n = notices.find((o) => o.id === id);
      if (n !== undefined) n.end = end;
      return end === "nothing" || n !== undefined;
    },
    async recordUse(grant: string): Promise<void> {
      uses.push(grant);
    },
    async authenticate(request: Request): Promise<Authenticated> {
      calls.push({ authorization: request.headers.get("authorization") });
      const header = request.headers.get("authorization") ?? "";
      const m = /^Bearer (\S+)$/.exec(header);
      const prefix = `${TESTKIT_MARKER}.`;
      if (m === null || !m[1]?.startsWith(prefix)) return { ok: false, status: 401 };
      const name = m[1].slice(prefix.length);
      const g = Object.hasOwn(grants, name) ? grants[name] : undefined;
      if (g === undefined) return { ok: false, status: 401 };
      return { ok: true, subject: g.subject ?? TEST_SUBJECT, grant: g.grant ?? `grant-${name}`, scopes: g.scopes };
    },
  };
}
