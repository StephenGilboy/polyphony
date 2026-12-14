// Generated from crates/counterpoint/schema/lockdown_state.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Lockdown as read from the rows. JSON: `{"kind": "Never"}`,
 * `{"kind": "Off", "since": .., "mark": ..}`, `{"kind": "On", ..}` or
 * `{"kind": "Unknown"}`.
 */
export type LockdownState =
  | {
      kind: "Never";
    }
  | {
      kind: "Off";
      /**
       * The latest Lockdown's mark.
       */
      mark: number;
      /**
       * When the latest Lockdown began.
       */
      since: number;
    }
  | {
      kind: "On";
      /**
       * This Lockdown's mark.
       */
      mark: number;
      /**
       * When this Lockdown began.
       */
      since: number;
    }
  | {
      kind: "Unknown";
    };
