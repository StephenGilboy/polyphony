// Types for jsonc.mjs, for the TypeScript tests that import it (CAD-0002).
export function readJsonc(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; line: number; error: string };
