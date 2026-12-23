// What Tonic copies (OPS-0005, D-396): its KV holds the only copy of the
// Profile (D-351).
import { BackupError, type Declaration } from "@polyphony/backup";
import { currentKey, parsePointer, versionKey } from "@polyphony/tonic";

export const backup: Declaration = {
  component: "motif-tonic",
  stores: [
    {
      store: "profile",
      kind: "kv",
      binding: "PROFILE",
      prefixes: ["profile/"],
      // KV lists lag behind writes, so the version the pointer names must be seen in the copy.
      pointers: [
        {
          key: currentKey(),
          targets: (text) => {
            const pointer = parsePointer(text);
            const key = pointer.ok ? versionKey(pointer.value.version) : null;
            if (key === null) throw new BackupError("the Profile pointer can't be read");
            return [key];
          },
        },
      ],
      leftOut: {},
    },
  ],
  secrets: ["TONIC_SIGNING_KEY"],
  secretsLeftOut: {
    BACKUP_SIGNING_KEY: "derived from the Owner's recovery key by the deploy (D-397)",
    CADENCE_VERIFYING_KEYS: "public, and made by the deploy",
    PUBLISH_VERIFYING_KEYS: "public, worked out from TONIC_SIGNING_KEY",
  },
};
