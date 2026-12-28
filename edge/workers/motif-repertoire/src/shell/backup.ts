// What Repertoire copies (OPS-0005, D-396).
import type { Declaration } from "@polyphony/backup";

export const backup: Declaration = {
  component: "motif-repertoire",
  stores: [
    {
      store: "d1",
      kind: "d1",
      binding: "DB",
      tables: ["lessons", "links", "lesson_themes", "lesson_search", "lesson_search_public", "proposals", "curation_log"],
      leftOut: {
        approval_requests: "short-lived: an approval in progress",
        propose_days: "counts of one day: the next day starts at none",
        write_guard: "always empty: a constraint that stops a batch",
      },
    },
  ],
  secrets: [],
  secretsLeftOut: {
    BACKUP_SIGNING_KEY: "derived from the Owner's recovery key by the deploy (D-397)",
    CADENCE_VERIFYING_KEYS: "public, and made by the deploy",
    REPERTOIRE_CONFIG: "the deploy's own setting (D-347)",
  },
};
