// Generated from crates/fugue-core/schema/response.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * How a Response's sending was confirmed, as the shell knows it. Never read
 * from the Response's JSON.
 */
export type Confirmation = "person_confirmed" | "chat_send_card" | "unconfirmed";
/**
 * A stated display name: one line, at most `readers.display_name_max_chars`,
 * the same checks as [`ReaderText`], no link or link-like token, and not
 * resembling a protected name or "a reader". Its `Debug` hides it.
 */
export type DisplayName = string;
export type PromptId = string;

/**
 * A checked Response. Only [`check_response`] makes one. Its `Debug` shows
 * the kind and Post only.
 */
export interface Response {
  /**
   * Featuring consent.
   */
  consent:
    | {
        consent: "no";
      }
    | {
        confirmation: Confirmation;
        consent: "yes";
      };
  /**
   * The stated display name, if any.
   */
  display_name?: DisplayName | null;
  /**
   * Its kind.
   */
  kind: "thought" | "question" | "correction" | "experience";
  /**
   * The Post it is about.
   */
  post: string;
  /**
   * The Prompt it answers, if any.
   */
  prompt?: PromptId | null;
  /**
   * Its text.
   */
  text: string;
}
