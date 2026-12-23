// Shared set-up for Fermata's Workers-pool tests: a fresh env object per
// test (Fermata keeps its startup per env object), the Worker's fetch, and
// console captured so a test can scan every line Fermata logs.
import { createExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { type AccessTestKey, accessAssertion, importAccessTestKey, serviceTokenClaims } from "@polyphony/testkit/access";
import { vi } from "vitest";
import worker from "../src/index.ts";

/** The Worker's env, with `over` applied (`undefined` removes a binding). */
export function envWith(over: Record<string, unknown> = {}): Record<string, unknown> {
  // The OAuth network limit (FU-727) lets every test request through unless a test sets OAUTH_NETWORK_LIMIT itself:
  // the deployed level's marker (one request a minute) would refuse the second request of any test.
  const out: Record<string, unknown> = { ...(workerEnv as Record<string, unknown>), OAUTH_NETWORK_LIMIT: { limit: async () => ({ success: true }) } };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}

let runKey: Promise<AccessTestKey> | undefined;

/** The run's Access team key (vitest.config.ts), which staging's stand-in certs match. */
export function accessRunKey(): Promise<AccessTestKey> {
  runKey ??= importAccessTestKey(String((workerEnv as Record<string, unknown>)["TEST_ACCESS_KEY"]));
  return runKey;
}

/** `request` as it arrives in this project: through Access on staging, so with a valid assertion unless it carries its own; as it is elsewhere. */
export async function arriving(request: Request): Promise<Request> {
  if ((workerEnv as Record<string, unknown>)["TEST_ACCESS_KEY"] === undefined || request.headers.has("cf-access-jwt-assertion")) return request;
  // On the request itself, not a copy: a test may have replaced one of its body readers (FU-944).
  request.headers.set("cf-access-jwt-assertion", await accessAssertion(await accessRunKey(), serviceTokenClaims(Math.floor(Date.now() / 1000))));
  return request;
}

export async function fetchWith(env: Record<string, unknown>, path = "/oauth/authorize", init?: RequestInit): Promise<Response> {
  return worker.fetch(await arriving(new Request(`https://polyphony.test${path}`, init)), env, createExecutionContext());
}

/** Runs `f` with every console method captured; answers what was logged, one string per call. */
export async function captured<T>(f: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    }),
  );
  try {
    return { result: await f(), lines };
  } finally {
    for (const s of spies) s.mockRestore();
  }
}
