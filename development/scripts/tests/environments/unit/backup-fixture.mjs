// Well-formed backup facts (OPS-0005, D-397), made here so no file holds a key.
import { newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";

export const COMMIT = "0123456789abcdef0123456789abcdef01234567";

/** New keys each call: { recipients, verifyingKeys }. */
function newKeys() {
  const owner = newIdentity();
  return { recipients: [recipientEntry("owner", owner), recipientEntry("github", newIdentity())], verifyingKeys: { current: publicHalves("staging", signingRootOf("staging", owner)), accepted: [] } };
}
/** Keys as the variables a deploy job holds. */
const envOf = (keys) => ({ GITHUB_SHA: COMMIT, POLYPHONY_BACKUP_RECIPIENTS: JSON.stringify(keys.recipients), POLYPHONY_BACKUP_VERIFYING_KEYS: JSON.stringify(keys.verifyingKeys) });
/** Those variables with new keys. */
export const newBackupEnv = () => envOf(newKeys());

const KEYS = newKeys();
export const RECIPIENTS = KEYS.recipients;
export const VERIFYING_KEYS = KEYS.verifyingKeys;

/** What deployConfigFor needs to fill a data Worker's and the backup Worker's vars. */
export const BACKUP_FACTS = { commit: COMMIT, backupRecipients: JSON.stringify(RECIPIENTS), backupVerifyingKeys: JSON.stringify(VERIFYING_KEYS) };
/** The same, as the variables a deploy job holds. */
export const BACKUP_ENV = envOf(KEYS);
