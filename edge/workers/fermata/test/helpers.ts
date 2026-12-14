// Shared set-up for Fermata's Workers-pool tests: a fresh env object per
// test (Fermata keeps its startup per env object), the Worker's fetch, and
// console captured so a test can scan every line Fermata logs.
import { createExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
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

export async function fetchWith(env: Record<string, unknown>, path = "/oauth/authorize", init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`https://polyphony.test${path}`, init), env, createExecutionContext());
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
