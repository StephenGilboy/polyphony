// FUG-0011: an Owner's POLYPHONY_FUGUE_CONFIG for tests only (shared by
// fugue-config.test.mjs and fills-every-worker.test.mjs). Never real numbers.
// Numbers for these tests only, each distinct so a member from the wrong place shows.
export const FUGUE_OWN = {
  notes: { note_max_chars: 281 },
  frame: {
    about: "Fugue answers with Robin Fixture's published Posts and Notes.",
    licence: { url: "https://licence.example.org/fixture-1.0", notice: "Free to read and share; other uses need permission." },
  },
  readers: { response_max_chars: 601, display_name_max_chars: 41, featured_max_chars: 121 },
  limits: { post_per_hour: 3, post_per_day: 7, total_per_hour: 5, total_per_day: 11, ip_per_hour: 13, ip_per_day: 17, tally_per_hour: 19, daily_stored_cap: 23 },
  moderation: { drop_set: ["S1", "S2", "S3", "S4", "S10"], spam_drop_at: 80, spam_collect_below: 30, on_topic_min: 60, constructive_min: 50, mute_after_drops: 3, daily_call_cap: 29, sorter_harassment_drops: true },
  flood: { flood_on: 31, flood_off: 20 },
  feed: { page_size: 4, cursor_lifetime_secs: 3601, cursor_future_skew_secs: 61, push_edits_default: false },
  retention: { held_days: 30, collected_days: 60, handled_days: 10, duplicate_key_hours: 24, drop_count_days: 7 },
  owner: { date_skew_secs: 301 },
};
