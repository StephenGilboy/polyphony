// Generated from crates/counterpoint/schema/motif_health_probe_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A probe's raw answer, as the shell saw it.
 */
export type ProbeAnswer =
  | {
      Answered: {
        /**
         * How long the probe took, in milliseconds.
         */
        latency_ms: number;
        /**
         * The answer's body, unread.
         */
        text: string;
      };
    }
  | "TimedOut"
  | "TransportFailed";
