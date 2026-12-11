// The parts of workerd's D1 binding Fermata's storage uses, declared here
// rather than pulling in @cloudflare/workers-types, and the answer every
// storage function gives. Storage reads and writes only the primary (no
// Sessions API), sends each write once, changes no connection setting, issues no DDL, and
// logs nothing: a failure is a code, never a value (D-245).
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

/** Why storage said no. storage_failed covers anything D1 refused, a trigger or CHECK included. */
/** already_recorded: storage refused a second end entry for a Grant (FER-0004's audit_log_one_end). */
export type StoreFailure = "storage_failed" | "invalid" | "subject_mismatch" | "not_granted" | "already_recorded";

export type Stored<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly code: StoreFailure } };

export function stored<T>(value: T): Stored<T> {
  return Object.freeze({ ok: true as const, value });
}

export function failed<T>(code: StoreFailure): Stored<T> {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code }) });
}

/** Runs f once; any throw is storage_failed, with nothing logged and nothing sent again. */
export async function once<T>(f: () => Promise<Stored<T>>): Promise<Stored<T>> {
  try {
    return await f();
  } catch {
    return failed("storage_failed");
  }
}

/** A time Fermata stores: whole seconds, not negative. */
export function isTime(t: number): boolean {
  return Number.isSafeInteger(t) && t >= 0;
}
