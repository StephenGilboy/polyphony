// Generated from crates/antiphon-core/schema/triage_suggestion.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type TagId = string;

/**
 * A checked Triage suggestion: everything in it is in the Vocabulary and
 * within limits. Obtained only from [`check_suggestion`].
 */
export interface TriageSuggestion {
  /**
   * The model's Category.
   */
  category: string;
  /**
   * The model's suggested Priority.
   */
  priority: "low" | "normal" | "high" | "urgent";
  /**
   * Whether the model thinks it is spam or abuse.
   */
  spam: boolean;
  /**
   * The model's one-line summary. Machine output from a stranger's text.
   */
  summary: string;
  /**
   * The model's Tags, sorted, each once.
   */
  tags: TagId[];
}
