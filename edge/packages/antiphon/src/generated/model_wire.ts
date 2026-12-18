// Generated from crates/antiphon-wasm/schema/model_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The model's answer: `{"output": text}`, `{"not_run": true}`, or
 * `{"too_large": true}` for an output over `limits().model_output`, which
 * the Worker doesn't copy in. Exactly one key.
 */
export interface ModelWire {
  /**
   * Triage wasn't run (cap reached, model error, refusal).
   */
  not_run?: boolean | null;
  /**
   * The model's output, as it gave it.
   */
  output?: string | null;
  /**
   * The output was over `limits().model_output` and wasn't copied in.
   */
  too_large?: boolean | null;
}
