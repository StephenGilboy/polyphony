// Generated from crates/antiphon-core/schema/in_effect.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type TagId = string;

/**
 * The Priority, Category and Tags a Message has now.
 */
export interface InEffect {
  category: Effective2;
  priority: Effective;
  tags: Effective3;
}
/**
 * The Category: the Owner's, else the one the sender chose. Triage only
 * suggests one.
 */
export interface Effective2 {
  /**
   * Who set it.
   */
  by: "owner" | "triage" | "sender" | "default";
  /**
   * The value.
   */
  value: string;
}
/**
 * The Priority: the Owner's, else Triage's, else Normal.
 */
export interface Effective {
  /**
   * Who set it.
   */
  by: "owner" | "triage" | "sender" | "default";
  /**
   * The value.
   */
  value: "spam" | "low" | "normal" | "high" | "urgent";
}
/**
 * The Tags, sorted: the Owner's, else Triage's, else none.
 */
export interface Effective3 {
  /**
   * Who set it.
   */
  by: "owner" | "triage" | "sender" | "default";
  /**
   * The value.
   */
  value: TagId[];
}
