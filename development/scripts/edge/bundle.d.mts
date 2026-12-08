// Types for bundle.mjs, for the TypeScript tests that import it.
export function dryRunEnv(base?: Record<string, string | undefined>): Record<string, string | undefined>;
export function wranglerBin(edgeDir: string): string;
export function dryRunBundle(
  edgeDir: string,
  workerDir: string,
  outDir: string,
  env?: "staging" | "production",
): { meta: { inputs: Record<string, { imports?: { path: string; kind: string; original?: string; external?: boolean }[] }> }; text: string };
