// Generated from crates/fugue-wasm/schema/accepted_response.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The key of a hashed IP's rows (`v1:ip:<hash>`), for chat senders' IP
 * limits. Its tag differs from both sender keys'.
 */
export type IpKey = string;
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
 * A Response the core accepted, with the keys its rows are stored under.
 */
export interface AcceptedResponse {
  /**
   * Its duplicate key.
   */
  duplicate_key: string;
  /**
   * The hashed IP's key, for a chat sender.
   */
  ip_key?: IpKey | null;
  response: Response;
  /**
   * The sender's key.
   */
  sender_key: string;
}
/**
 * The checked Response.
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
