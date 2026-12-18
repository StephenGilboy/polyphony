// Shared set-up for Overture's Workers-pool tests: a fresh env object per
// test (Overture keeps its parsed site config per env object), the Worker's
// fetch, and console captured so a test can read every line logged.
import { env as workerEnv } from "cloudflare:workers";
import { vi } from "vitest";
import worker from "../src/index.ts";

/** The Worker's env, with `over` applied (`undefined` removes a binding). */
export function envWith(over: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(workerEnv as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}

export async function get(path: string, init: RequestInit & { env?: Record<string, unknown>; base?: string } = {}): Promise<Response> {
  const { env, base, ...rest } = init;
  return worker.fetch(new Request(`${base ?? "https://crafted-host.example"}${path}`, rest), (env ?? envWith()) as never, { waitUntil: () => undefined });
}

/** Runs `f` with every console method captured; answers what was logged, one string per call (and the console.error ones again in `errors`). */
export async function captured<T>(f: () => Promise<T>): Promise<{ result: T; lines: string[]; errors: string[] }> {
  const lines: string[] = [];
  const errors: string[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      const line = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
      lines.push(line);
      if (m === "error") errors.push(line);
    }),
  );
  try {
    return { result: await f(), lines, errors };
  } finally {
    for (const s of spies) s.mockRestore();
  }
}

export const SECURITY_HEADERS = ["content-security-policy", "x-content-type-options", "referrer-policy", "permissions-policy", "cross-origin-opener-policy"];
