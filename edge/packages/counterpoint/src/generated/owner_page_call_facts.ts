// Generated from crates/counterpoint/schema/owner_page_call_facts.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a Confirmation can be for: a closed list. A story that needs another
 * kind adds it here, with its words, its counts and where it returns to.
 */
export type ConfirmationKind = "lessons_review";

/**
 * What the list says of one Owner page call.
 */
export interface OwnerPageCallFacts {
  /**
   * The call.
   */
  call:
    | "lessons_pile"
    | "lessons_open"
    | "lessons_choose"
    | "lessons_choices"
    | "lessons_fix"
    | "lessons_carry_out"
    | "lessons_result"
    | "lessons_continue";
  /**
   * The kind of Confirmation it needs used, if any.
   */
  carries_out?: ConfirmationKind | null;
  /**
   * The Motif it goes to.
   */
  motif: string;
  /**
   * The kind of Confirmation its answer opens, if any.
   */
  opens?: ConfirmationKind | null;
  /**
   * The Tool it calls.
   */
  tool: string;
  /**
   * Whether it may change something.
   */
  writes: boolean;
}
