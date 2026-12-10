// The capture store's configuration (INFRA-0007, D-280): one capture
// address on staging's own host. Staging sends from and receives on that
// host (both Email Routing and Email Sending use it), so the address's
// domain is also the sending domain mail must come from and the only host
// a kept link may point at. Pure: the shell hands in the Worker's vars.

export interface CaptureConfig {
  /** The capture address's local part, compared exactly (case and all). */
  readonly local: string;
  /** Staging's host, lower case: the capture domain, sending domain and link host. */
  readonly host: string;
}

export type ConfigResult = { readonly ok: true; readonly config: CaptureConfig } | { readonly ok: false; readonly reason: string };

const LOCAL_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Reads MAIL_CAPTURE_ADDRESS; a missing or malformed one is named, never echoed. */
export function captureConfig(vars: Readonly<Record<string, unknown>>): ConfigResult {
  const address = vars["MAIL_CAPTURE_ADDRESS"];
  if (typeof address !== "string" || address === "") return { ok: false, reason: "MAIL_CAPTURE_ADDRESS is not set" };
  const at = address.indexOf("@");
  if (at < 0 || at !== address.lastIndexOf("@")) return { ok: false, reason: "MAIL_CAPTURE_ADDRESS is not one address" };
  const local = address.slice(0, at);
  const host = address.slice(at + 1);
  if (!LOCAL_RE.test(local) || !HOST_RE.test(host)) return { ok: false, reason: "MAIL_CAPTURE_ADDRESS is not a plain lower-case address" };
  return { ok: true, config: { local, host } };
}
