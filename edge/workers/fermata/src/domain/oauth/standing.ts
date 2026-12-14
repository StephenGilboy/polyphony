// What a Grant's standing allows (FER-0009, D-360): Counterpoint decides
// from what storage read. Lockdown on, or rows that can't be read as
// Lockdown, answers `Locked` for every Grant, so Cadence refuses with 503
// before any Motif. Otherwise a Grant that ended, was never granted, or
// was granted at or before the latest Lockdown's start is `Refused`.
import { type LockdownRead, grantAlive, lockdownAllows } from "@polyphony/counterpoint";

export type Standing = { readonly ended: boolean; readonly grantedAt: number | null; readonly lockdown: LockdownRead };

export type StandingAnswer = "Live" | "Refused" | "Locked";

/** Whether a Grant with this standing works now, for a token check (`McpCall`) or a refresh (`Token`). */
export function grantStandingAnswer(s: Standing, request: "McpCall" | "Token"): StandingAnswer {
  const gate = lockdownAllows(s.lockdown, request);
  if (!gate.ok || gate.value === "Locked") return "Locked";
  if (s.ended || s.grantedAt === null) return "Refused";
  const alive = grantAlive(s.lockdown, s.grantedAt);
  return alive.ok && alive.value ? "Live" : "Refused";
}
