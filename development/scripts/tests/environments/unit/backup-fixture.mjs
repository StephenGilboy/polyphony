// Well-formed backup facts (OPS-0005, D-397), made here so no file holds a key.
import { newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";

const OWNER_KEY = newIdentity();

export const COMMIT = "0123456789abcdef0123456789abcdef01234567";
export const RECIPIENTS = [recipientEntry("owner", OWNER_KEY), recipientEntry("github", newIdentity())];
export const VERIFYING_KEYS = { current: publicHalves("staging", signingRootOf("staging", OWNER_KEY)), accepted: [] };

/** What deployConfigFor needs to fill a data Worker's and the backup Worker's vars. */
export const BACKUP_FACTS = { commit: COMMIT, backupRecipients: JSON.stringify(RECIPIENTS), backupVerifyingKeys: JSON.stringify(VERIFYING_KEYS) };
/** The same, as the variables a deploy job holds. */
export const BACKUP_ENV = { GITHUB_SHA: COMMIT, POLYPHONY_BACKUP_RECIPIENTS: BACKUP_FACTS.backupRecipients, POLYPHONY_BACKUP_VERIFYING_KEYS: BACKUP_FACTS.backupVerifyingKeys };
