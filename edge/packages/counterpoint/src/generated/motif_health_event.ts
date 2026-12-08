// Generated from crates/counterpoint/schema/motif_health_event.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One thing that happened to a Motif, folded by [`crate::fold`]. An
 * isolate's call outcomes are not events: they go to its breaker, never to
 * the registry.
 */
export type HealthEvent =
  | {
      Probe: ProbeOutcome;
    }
  | {
      Owner: {
        /**
         * What the Owner did.
         */
        action: "Disable" | "Enable";
        /**
         * How.
         */
        via: "Tool" | "CommandLine";
      };
    };
/**
 * What a probe showed, judged by [`crate::judge_probe`].
 */
export type ProbeOutcome =
  | {
      Accepted: {
        /**
         * The manifest's digest.
         */
        digest: string;
        /**
         * How long the probe took, in milliseconds.
         */
        latency_ms: number;
      };
    }
  | {
      Refused: Reason;
    }
  | {
      Failed: Reason;
    };
/**
 * Why a Motif's health is what it is: a closed set of codes, never text from
 * a Motif.
 */
export type Reason =
  | "ProbeTimeout"
  | "ProbeTransport"
  | "ManifestMalformed"
  | "ManifestTooLarge"
  | "ManifestWrongMotif"
  | "ReservedMotif"
  | "IncompatibleContract"
  | "ProbeSlow"
  | "ProbeRecovered"
  | "OwnerDisabled"
  | "OwnerEnabled"
  | "FirstSeen";
