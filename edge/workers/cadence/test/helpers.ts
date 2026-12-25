// Shared set-up for Cadence's Workers-pool tests (CAD-0002): a Cadence with
// the testkit's TokenAuthority and Access team, a fresh env object per test
// (Cadence keeps its per-isolate state per env object), and real MCP
// clients of both protocol eras talking to it in process.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type AccessTestKey, TEST_ACCESS_TEAM, accessAssertion, accessTestKey, serviceTokenClaims } from "@polyphony/testkit/access";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { type ProbeAnswer, boundProbeAnswer } from "@polyphony/counterpoint";
import { runInDurableObject } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { type CadenceOptions, createCadence } from "../src/shell/mcp.ts";
import { MotifRegistry } from "../src/shell/registry/durable_object.ts";

export const URL_MCP = "https://polyphony.test/mcp";

/** Grants the test authority knows, by bearer token name. */
export const GRANTS = {
  reader: { scopes: "echo:read" },
  none: { scopes: "" },
  other: { scopes: "tonic:read" },
  fugue: { scopes: "fugue:read fugue:respond" },
  repertoire: { scopes: "repertoire:read" },
  visitor: { scopes: "cadence:read echo:read" },
  status: { scopes: "cadence:read" },
  owner: { scopes: "cadence:read cadence:read_private echo:read" },
  private: { scopes: "cadence:read_private" },
  all: { scopes: "echo:read flaky:read hanging:read inspect:read throwing:read vault:read" },
} as const;

export type Grant = keyof typeof GRANTS;

let accessKey: AccessTestKey | undefined;

/** The testkit's Access team key, made once per test file. */
export async function teamKey(): Promise<AccessTestKey> {
  accessKey ??= await accessTestKey();
  return accessKey;
}

/** A valid Access assertion for the test application, now. */
export async function assertion(overrides: Record<string, unknown> = {}): Promise<string> {
  return accessAssertion(await teamKey(), serviceTokenClaims(Math.floor(Date.now() / 1000), overrides));
}

/** A Rate Limiting stand-in that always has room. */
export const ALLOW_ALL = Object.freeze({ limit: async (_options: { key: string }) => ({ success: true }) });

/** What Cadence reads of a registry object: its snapshot. */
export type SnapshotStub = { snapshot(): Promise<unknown> };
export type RegistryNamespace = { getByName(name: string): SnapshotStub };

const registries = workerEnv.REGISTRY as unknown as RegistryNamespace;

/** Each MOTIF_* binding's raw probe answer, as the probe run takes it (no timeout: no test Motif's manifest hangs). */
async function probeAnswers(env: Record<string, unknown>): Promise<Record<string, ProbeAnswer>> {
  const out: Record<string, ProbeAnswer> = {};
  for (const b of Object.keys(env).sort()) {
    const rpc = env[b] as { manifest?: unknown } | null | undefined;
    if (!b.startsWith("MOTIF_") || rpc === null || rpc === undefined || typeof rpc.manifest !== "function") continue;
    try {
      const text = await (rpc as { manifest(): Promise<unknown> }).manifest();
      out[b] = typeof text === "string" ? boundProbeAnswer({ Answered: { text, latency_ms: 1 } }) : "TransportFailed";
    } catch {
      out[b] = "TransportFailed";
    }
  }
  return out;
}

/**
 * A registry object of the test's own, filled by one probe run over `env`'s
 * Motifs the first time Cadence reads it (CAD-0007): each Motif's manifest is
 * fetched once and judged by the real MotifRegistry with `env` as its
 * bindings, so a test's MOTIF_* set is what the registry knows. Probe answers
 * go straight to recordProbeRun, so the seeding writes no transition lines
 * into a test's logs.
 */
export function seededRegistry(env: Record<string, unknown>, runs = 1): RegistryNamespace {
  let seeded: Promise<SnapshotStub> | undefined;
  const stub = () =>
    (seeded ??= (async () => {
      const s = registries.getByName(crypto.randomUUID());
      const answers = await probeAnswers(env);
      await runInDurableObject(s, (_instance: MotifRegistry, state) => {
        const r = new MotifRegistry(state, env);
        for (let i = 0; i < runs; i++) r.recordProbeRun(answers);
      });
      return s;
    })());
  return { getByName: () => ({ snapshot: async () => (await stub()).snapshot() }) };
}

/** An env for one test: the Worker's env without the TEST_* bindings, plus Motifs under MOTIF_* names, and a registry seeded from them (seededRegistry) unless `overrides` names one. */
export function freshEnv(motifs: Record<string, string> = {}, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base = workerEnv as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) if (!k.startsWith("TEST_")) out[k] = v;
  for (const [name, test] of Object.entries(motifs)) out[name] = base[test];
  // The deployed levels hold the marker { limit: 1, period: 60 } until the deploy fills it, so the
  // pool's real GRANT_LIMIT would refuse every second call: tests get a limiter that always allows,
  // and grant_limit.test.ts passes its own (CAD-0004).
  out["GRANT_LIMIT"] = ALLOW_ALL;
  out["PAGE_LIMIT"] = ALLOW_ALL;
  const env = { ...out, ...overrides };
  if (!Object.hasOwn(overrides, "REGISTRY")) env["REGISTRY"] = seededRegistry(env);
  return env;
}

export type Harness = {
  readonly env: Record<string, unknown>;
  readonly authority: ReturnType<typeof testAuthority>;
  readonly certFetches: string[];
  /** Every promise Cadence handed to waitUntil (CAD-0004 PR 3: last-used), in order. */
  readonly waits: Promise<unknown>[];
  fetch(request: Request): Promise<Response>;
};

/** A Cadence over `env` with the test authority, a fake cert fetch for the testkit team, and any other options. */
export async function harness(env = freshEnv(), options: Partial<CadenceOptions> = {}): Promise<Harness> {
  const authority = testAuthority(GRANTS);
  const certFetches: string[] = [];
  const key = await teamKey();
  const cadence = createCadence({
    authority,
    fetchCerts: async (team) => {
      certFetches.push(team);
      if (team !== TEST_ACCESS_TEAM) throw new Error("unknown team");
      return key.jwksJson;
    },
    ...options,
  });
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };
  return { env, authority, certFetches, waits, fetch: (r) => cadence.fetch(r, env, ctx) };
}

/** The headers every test request carries unless told otherwise: the bearer token and, on staging, a good Access assertion. */
export async function baseHeaders(grant: Grant | null = "reader", withAccess = true): Promise<Record<string, string>> {
  const h: Record<string, string> = {};
  if (grant !== null) h.authorization = `Bearer ${testToken(grant)}`;
  if (withAccess && workerEnv.POLYPHONY_ENVIRONMENT === "staging") h["cf-access-jwt-assertion"] = await assertion();
  return h;
}

/** A raw JSON-RPC POST to /mcp. */
export async function post(h: Harness, body: unknown, headers: Record<string, string> = {}, url = URL_MCP): Promise<Response> {
  const req = new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(await baseHeaders()), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return h.fetch(req);
}

/** A 2026-07-28 tools/call request's body and headers. */
export function modernCall(name: string, args: unknown = {}, id = 1) {
  return {
    body: { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } },
    headers: { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name },
  };
}

/** A real MCP client of `era` connected to the harness, sending `headers` (and the base headers) on every request. */
export async function connect(h: Harness, era: "2026-07-28" | "2025-11-25", grant: Grant = "reader", extra: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: "cadence-test", version: "1.0.0" }, era === "2026-07-28" ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {});
  const fetchLike = async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const headers = new Headers(req.headers);
    for (const [k, v] of Object.entries({ ...(await baseHeaders(grant)), ...extra })) headers.set(k, v);
    return h.fetch(new Request(req, { headers }));
  };
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_MCP), { fetch: fetchLike }));
  return client;
}

/** Every line `console.log` or `console.error` got while `run` ran (the logger writes problems through console.error), parsed as JSON where it is JSON. */
export async function logsOf<T>(run: () => Promise<T>): Promise<{ result: T; lines: string[]; records: Record<string, unknown>[]; errors: string[] }> {
  const lines: string[] = [];
  /** The lines written through console.error (problems, which Workers Issues groups), also in `lines`. */
  const errors: string[] = [];
  const original = { log: console.log, error: console.error };
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    const line = args.map(String).join(" ");
    lines.push(line);
    errors.push(line);
  };
  let result: T;
  try {
    result = await run();
  } finally {
    console.log = original.log;
    console.error = original.error;
  }
  const records = lines.flatMap((l) => {
    try {
      return [JSON.parse(l) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
  return { result, lines, records, errors };
}
