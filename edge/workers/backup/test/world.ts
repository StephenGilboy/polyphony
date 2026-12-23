import { env } from "cloudflare:workers";
import { type CopyIndex, type Environment, indexPath, parseSigner, partPath, setIdAt, sha256, signIndex } from "@polyphony/backup";
import { type BackupEnv, type Clock, SOURCES } from "../src/shell/night.ts";

export const world = env as unknown as BackupEnv;
export const bucket = env["COPIES"] as unknown as BackupEnv["COPIES"] & { put(key: string, value: Uint8Array | string): Promise<unknown> };
export const tonicKv = env["TONIC_KV"] as { put(k: string, v: string): Promise<void>; delete(k: string): Promise<void> };
export const ownerKey = env["OWNER_KEY"] as string;
export const COMPONENTS = Object.keys(SOURCES) as (keyof typeof SOURCES)[];
export const DAY = 86_400;
export const now = () => Math.floor(Date.now() / 1000);

/** The real time, and a wait that runs `during` instead of passing. */
export function clock(during: () => Promise<void> = async () => {}): Clock & { waits: number[] } {
  const waits: number[] = [];
  return { now, waits, wait: async (ms) => { waits.push(ms); await during(); } };
}
export async function files(prefix = ""): Promise<string[]> {
  return (await bucket.list({ prefix })).objects.map((o) => o.key);
}
export async function clear(): Promise<void> {
  const all = await files();
  if (all.length > 0) await bucket.delete(all);
  for (const k of ["profile/draft", "surprise"]) await tonicKv.delete(k);
}
export const read = async (path: string) => new Uint8Array(await ((await bucket.get(path)) as { arrayBuffer(): Promise<ArrayBuffer> }).arrayBuffer());

/** An older copy, as `component` would have signed it, with these counts by store. */
export async function older(component: string, secondsAgo: number, counts: Readonly<Record<string, number>>, over: Partial<CopyIndex> = {}): Promise<string> {
  const at = now() - secondsAgo;
  const set = setIdAt(at);
  const parts = [];
  for (const [i, [store, count]] of Object.entries(counts).entries()) {
    const bytes = new TextEncoder().encode(`sealed ${store}`);
    await world.COPIES.put(partPath(set, component, i, store), bytes, { sha256: await crypto.subtle.digest("SHA-256", bytes), onlyIf: { etagDoesNotMatch: "*" } });
    parts.push({ store, kind: "kv" as const, resource: "r", count, bytes: bytes.length, sha256: await sha256(bytes) });
  }
  const index: CopyIndex = { v: 1, environment: "staging" as Environment, component, set, madeAt: at, commit: "old", sealedTo: ["owner-1"], startedEmpty: [], tooLarge: [], parts, ...over };
  const signer = await parseSigner(JSON.stringify((env["SIGNING_KEYS"] as Record<string, unknown>)[component]));
  await bucket.put(indexPath(set, component), await signIndex(index, signer));
  return set;
}
