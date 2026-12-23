// Generated from crates/antiphon-wasm/schema/public_changes.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What `public_changes` answers.
 */
export interface PublicChanges {
  /**
   * Every Category's form revision, to find an old Message's labels by.
   */
  forms: CategoryForm[];
  /**
   * Everything a visitor sees that changed, old and new (D-446).
   */
  published: PublicChange[];
}
/**
 * A Category's form revision: which Vocabulary holds the labels of an
 * Answer given on it.
 */
export interface CategoryForm {
  /**
   * The Category's id.
   */
  category: string;
  /**
   * Its form's revision.
   */
  revision: string;
}
/**
 * One thing `intake` shows that differs between two Vocabularies.
 */
export interface PublicChange {
  /**
   * What it says now, or null when it is gone.
   */
  new?: string | null;
  /**
   * What it said, or null when it is new.
   */
  old?: string | null;
  /**
   * Where it is, by id: `$.categories.<category>.label` or `.closing`,
   * `$.categories.<category>.form.<field>.label`, `.help`, `.answer` (the
   * kind of answer and its limits) or `.options.<option>`. The ids in it
   * are public too.
   */
  path: string;
}
