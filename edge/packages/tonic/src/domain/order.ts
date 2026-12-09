// The newest-first order of roles (TON-0001), shared by tonic.work_history
// and tonic.search's ranking (TON-0004).
import type { Role } from "./profile.ts";

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Newest first: ongoing roles first, then by end, then by start, ties in document order. */
export function newestFirst(roles: readonly Role[]): Role[] {
  const ongoing = (r: Role): boolean => r.end === undefined;
  return roles
    .map((role, i) => ({ role, i }))
    .sort((a, b) => {
      if (ongoing(a.role) !== ongoing(b.role)) return ongoing(a.role) ? -1 : 1;
      const end = compare(b.role.end ?? "", a.role.end ?? "");
      if (end !== 0) return end;
      const start = compare(b.role.start, a.role.start);
      return start !== 0 ? start : a.i - b.i;
    })
    .map(({ role }) => role);
}
