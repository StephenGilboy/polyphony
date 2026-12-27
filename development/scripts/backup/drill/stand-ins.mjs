// Made-up values for the settings no copy holds and nobody can read back:
// they live only in GitHub (restore.md). The scratch site needs each one to
// start, and none of them is what the live site uses.
export const PRIVATE_STAND_INS = Object.freeze({
  POLYPHONY_FERMATA_LIFETIMES: { sign_in_link: 900, access_token: 3600, grant_visitor: 2592000, grant_owner: 2592000 },
  POLYPHONY_FERMATA_SIGN_IN_LIMITS: { per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 60 } },
  POLYPHONY_FERMATA_OAUTH_LIMIT: { limit: 43, period: 60 },
  POLYPHONY_CADENCE_GRANT_LIMIT: { limit: 41, period: 60 },
  POLYPHONY_CADENCE_PAGE_LIMIT: { limit: 1000, period: 60 },
  POLYPHONY_CADENCE_HEALTH_POLICY: { open_after_failures: 3, close_after_successes: 1, probe_timeout_ms: 9000, slow_probe_ms: 8000, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 3600, snapshot_max_age_secs: 86400 },
  POLYPHONY_FUGUE_CONFIG: {
    notes: { note_max_chars: 280 },
    frame: { about: "Fugue answers with the published Posts.", licence: { url: "https://licence.example.net/drill-1.0", notice: "A scratch copy." } },
    readers: { response_max_chars: 600, display_name_max_chars: 40, featured_max_chars: 120 },
    limits: { post_per_hour: 3, post_per_day: 7, total_per_hour: 5, total_per_day: 11, ip_per_hour: 13, ip_per_day: 17, tally_per_hour: 19, daily_stored_cap: 23 },
    moderation: { drop_set: ["S1", "S2", "S3", "S4", "S10"], spam_drop_at: 80, spam_collect_below: 30, on_topic_min: 60, constructive_min: 50, mute_after_drops: 3, daily_call_cap: 29, sorter_harassment_drops: true },
    flood: { flood_on: 31, flood_off: 20 },
    feed: { page_size: 4, cursor_lifetime_secs: 3601, cursor_future_skew_secs: 61, push_edits_default: false },
    retention: { held_days: 30, collected_days: 60, handled_days: 10, duplicate_key_hours: 24, drop_count_days: 7 },
    owner: { date_skew_secs: 301 },
  },
  POLYPHONY_OVERTURE_CHAT: {
    session_seconds: 1800,
    limits: { message_chars: 2000, history_turns: 12, history_chars: 12000, tool_result_chars: 4000, tool_calls: 3, output_tokens: 1000 },
    caps: Object.fromEntries(["glm-flash", "qwen-27b", "nemotron-super", "deepseek-flash"].map((m) => [m, { requests: 1, tokens: 1000 }])),
    per_network: { limit: 23, period: 60 },
    per_session: { limit: 11, period: 60 },
  },
  LIBRARY_CONFIG: { themes: ["drill"], security_themes: [], source_labels: ["Drill"], evidence_hosts: ["drill.invalid"], private_terms: ["drill-stand-in-term"] },
  TURNSTILE_SITEKEY: "0x4DRILLSTANDIN0000000000",
  TURNSTILE_SECRET: "0x4DRILLSTANDIN00000000000000000000",
});

/** The public settings a drill reads from GitHub: variables, never secrets. */
export const PUBLIC_VARS = Object.freeze([
  "POLYPHONY_BACKUP_RECIPIENTS", "POLYPHONY_BACKUP_VERIFYING_KEYS", "POLYPHONY_CONTENT_LICENCE", "POLYPHONY_LICENCE_HOLDER", "POLYPHONY_LICENCE_REQUEST_POINTER",
  "POLYPHONY_MCP_SERVER_NAME", "POLYPHONY_OVERTURE_SITE", "POLYPHONY_OWNER_DISPLAY_NAME", "POLYPHONY_OWNER_SUBJECT_ID", "POLYPHONY_PRODUCTION_HOST", "POLYPHONY_PRODUCTION_ZONE",
  "POLYPHONY_SITE_NAME", "POLYPHONY_STAGING_HOST", "POLYPHONY_STAGING_ZONE", "POLYPHONY_TONIC_FRAME",
]);

export const standIns = () => Object.fromEntries(Object.entries(PRIVATE_STAND_INS).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
