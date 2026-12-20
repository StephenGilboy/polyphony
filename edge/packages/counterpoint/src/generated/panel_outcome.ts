// Generated from crates/counterpoint/schema/panel_outcome.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What a kept Panel shows.
 */
export type PanelOutcome =
  | {
      type: "fresh";
    }
  | {
      /**
       * How old the Copy is, in seconds.
       */
      age_seconds: number;
      type: "stale";
    }
  | {
      type: "note";
    }
  | {
      type: "empty";
    }
  | {
      type: "withdrawn";
    }
  | {
      type: "dropped";
    };
