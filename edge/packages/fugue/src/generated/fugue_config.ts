// Generated from crates/fugue-core/schema/fugue_config.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One of the safety classifier's category codes, S1 to S14 (Llama Guard 3).
 * A closed set: a successor model's new code is a schema miss.
 */
export type SafetyCode =
  "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "S8" | "S9" | "S10" | "S11" | "S12" | "S13" | "S14";
/**
 * The safety codes whose unsafe verdict drops a Response.
 */
export type DropSet = SafetyCode[];

/**
 * Checked config. Only [`check_config`] makes one.
 */
export interface FugueConfig {
  feed: FeedConfig;
  flood: FloodConfig;
  frame: PublicFrame;
  limits: LimitsConfig;
  moderation: ModerationConfig;
  notes: NotesConfig;
  owner: OwnerConfig;
  readers: ReadersConfig;
  retention: RetentionConfig;
}
/**
 * The Feed's page size, cursor lifetime and push-to-feed default.
 */
export interface FeedConfig {
  /**
   * How far in the future a cursor's issue time may be, in seconds.
   */
  cursor_future_skew_secs: number;
  /**
   * How long a Feed cursor is good for, in seconds.
   */
  cursor_lifetime_secs: number;
  /**
   * Entries per page.
   */
  page_size: number;
  /**
   * Whether a revised Post re-enters the Feed when the publish command
   * isn't told either way (D-132).
   */
  push_edits_default: boolean;
}
/**
 * Flood mode's thresholds.
 */
export interface FloodConfig {
  /**
   * The off threshold; at most `flood_on`.
   */
  flood_off: number;
  /**
   * The on threshold.
   */
  flood_on: number;
}
/**
 * The public frame.
 */
export interface PublicFrame {
  /**
   * The `about` sentence.
   */
  about: string;
  licence: Licence;
  /**
   * Where the code that serves this is.
   */
  source: string;
}
/**
 * The content licence.
 */
export interface Licence {
  /**
   * The licence's name.
   */
  name: string;
  /**
   * The notice a reader sees, for example what needs permission.
   */
  notice: string;
  /**
   * The licence-request pointer: how to ask for other terms, through
   * Antiphon; never an email address (D-103).
   */
  requests: string;
  /**
   * Where its text is.
   */
  url: string;
}
/**
 * Sender, IP, tally and global limits.
 */
export interface LimitsConfig {
  /**
   * Responses stored in a day across everyone; past it, "the inbox is
   * full today".
   */
  daily_stored_cap: number;
  /**
   * Responses one hashed IP may send in a day (chat senders).
   */
  ip_per_day: number;
  /**
   * Responses one hashed IP may send in an hour (chat senders).
   */
  ip_per_hour: number;
  /**
   * Responses one sender may send to one Post in a day.
   */
  post_per_day: number;
  /**
   * Responses one sender may send to one Post in an hour.
   */
  post_per_hour: number;
  /**
   * Reactions and Votes one sender, or one hashed IP, may set in an hour.
   */
  tally_per_hour: number;
  /**
   * Responses one sender may send in a day, to any Post.
   */
  total_per_day: number;
  /**
   * Responses one sender may send in an hour, to any Post.
   */
  total_per_hour: number;
}
/**
 * The Disposition rule's levels, the drop set and the caps.
 */
export interface ModerationConfig {
  /**
   * Collected needs constructive at or over this.
   */
  constructive_min: number;
  /**
   * Moderation model calls a day; at it, Responses are Held without one.
   */
  daily_call_cap: number;
  drop_set: DropSet;
  /**
   * More Dropped Responses than this in the drop-count window mutes the
   * sender.
   */
  mute_after_drops: number;
  /**
   * Collected needs on-topic at or over this.
   */
  on_topic_min: number;
  /**
   * Whether the sorter's harassment flag drops (true) or holds (false).
   */
  sorter_harassment_drops: boolean;
  /**
   * Collected needs spam under this; at most `spam_drop_at`.
   */
  spam_collect_below: number;
  /**
   * Spam at or over this drops a Response.
   */
  spam_drop_at: number;
}
/**
 * How Notes are checked.
 */
export interface NotesConfig {
  /**
   * The most characters a Note's text may have.
   */
  note_max_chars: number;
}
/**
 * Who the Owner is, and how far ahead a Post's dates may be (FUG-0004).
 */
export interface OwnerConfig {
  /**
   * How far past now a published or updated time may be, in seconds.
   */
  date_skew_secs: number;
  /**
   * The Owner's Subject: the only one the Owner's Tools answer, whatever
   * Scopes other claims carry.
   */
  subject: string;
}
/**
 * How readers' words are checked.
 */
export interface ReadersConfig {
  /**
   * The chat Subject: the one Subject Cadence's `PublicChat` acts as
   * (until Counterpoint reserves one, FU-084).
   */
  chat_subject: string;
  /**
   * The most characters a display name may have.
   */
  display_name_max_chars: number;
  /**
   * The most characters a featured Response's text shows.
   */
  featured_max_chars: number;
  /**
   * The names a display name may not equal, hold or resemble; at least one.
   */
  protected_names: string[];
  /**
   * The most characters a Response's text may have.
   */
  response_max_chars: number;
}
/**
 * How long each kind of reader data is kept.
 */
export interface RetentionConfig {
  /**
   * Days a Collected Response is kept from arrival.
   */
  collected_days: number;
  /**
   * Days a drop count is kept (the mute window).
   */
  drop_count_days: number;
  /**
   * Hours a duplicate key is kept.
   */
  duplicate_key_hours: number;
  /**
   * Days a handled Response is kept from when it was handled.
   */
  handled_days: number;
  /**
   * Days a Held Response is kept from arrival.
   */
  held_days: number;
}
