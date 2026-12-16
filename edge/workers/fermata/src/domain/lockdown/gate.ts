// Lockdown's gate (FER-0009 PR 4, D-360), the pure part: which routes ask
// Counterpoint before anything else runs, and how a refusal is answered.
// Only routes that issue are gated; seeing and revoking Grants, the
// Owner's step, backup sets and the metadata always answer (story line 6).
// A Sign-in link's purpose is known only after its row is read, so the link
// page asks for an OAuth Sign-in link itself.
import type { LockdownRequest } from "@polyphony/counterpoint";
import { type Shell, page } from "../pages/pages.ts";

/** How long a client should wait before trying again: a Lockdown lasts until the Owner clears it. */
export const LOCKDOWN_RETRY_AFTER_SECONDS = 300;

const GATED: Readonly<Record<string, LockdownRequest>> = Object.freeze({
  authorize: "Authorize",
  token: "Token",
  register: "Register",
  owner_grant: "OwnerHoldRelease",
});

/** The Lockdown request a route makes, or null for a route the gate lets through without a read. */
export function gatedRequest(route: string): LockdownRequest | null {
  return Object.hasOwn(GATED, route) ? (GATED[route] ?? null) : null;
}

/** An API route (a client's JSON) or a page a person sees. */
export function pausedAs(request: LockdownRequest): "json" | "page" {
  return request === "Token" || request === "Register" ? "json" : "page";
}

export const LOCKED_JSON = '{"error":"locked"}';

/** The page a person sees while Lockdown is on. */
export function renderPaused(shell: Shell): string {
  return page(
    shell,
    "Sign-ins are paused",
    `<p>New sign-ins and connections are paused for now. Try again later.</p>
<p>You can still see your connections and revoke them.</p>`,
    "Sign-ins are paused",
    "Nothing new is granted while sign-ins are paused.",
  );
}
