// Types for scripts/issues.mjs, so the testkit's tests typecheck against it.
export declare function main(
  env: Readonly<Record<string, string | undefined>>,
  fetch: (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<Response>,
  log: (line: string) => void,
): Promise<number>;
