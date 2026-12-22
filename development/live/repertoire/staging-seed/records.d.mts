// Types for records.mjs, for the Worker's tests.
import type { IndexRow, approval, indexRow, propose, publish } from "../../../../edge/packages/repertoire/src/api.ts";

export type Samples = {
  readonly today: string;
  readonly lessons: readonly {
    readonly random: string;
    readonly audience: string;
    readonly proposal: Readonly<Record<string, unknown>>;
    readonly supersedes?: readonly { readonly lesson: number; readonly kind: string }[];
  }[];
};
export type Binding = { propose: typeof propose; approval: typeof approval; publish: typeof publish; indexRow: typeof indexRow };
export type SeedRecord = { readonly id: string; readonly record: string; readonly indexed: IndexRow };
export function seedRecords(repertoire: Binding, config: string, samples: Samples): SeedRecord[];
