// Types for new-motif.mjs, for the TypeScript test that renders the template.
export function namesFor(id: string): Record<"__motif__" | "__Motif__" | "__MOTIF__" | "__motif-name__", string>;
export function render(id: string, target: string): string[];
