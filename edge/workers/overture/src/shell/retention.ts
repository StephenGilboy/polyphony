// Counterpoint's retention table (D-39, D-329), read here in the shell: the
// domain imports only its own modules and the contract packages, so the
// committed JSON comes in through this file and the page model carries it.
import table from "../../../../../crates/counterpoint/data/retention.json" with { type: "json" };
import type { RetentionRow } from "../domain/legal/facts.ts";

export const RETENTION: readonly RetentionRow[] = table as RetentionRow[];
