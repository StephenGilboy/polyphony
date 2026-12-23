/** Why a copy, a part or a declaration was refused. The message names stores, tables and rules only, never a stored value. */
export class BackupError extends Error {
  override readonly name: string = "BackupError";
}

/** A store holds more than a Worker can safely read at once. */
export class TooLarge extends BackupError {
  override readonly name = "TooLarge";
}
