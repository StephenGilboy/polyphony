// Generated from crates/fugue-wasm/schema/gate_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the gate answers: only whether to run the models.
 */
export interface GateAnswer {
  /**
   * Whether to call both models before `moderate`.
   */
  run_models: boolean;
}
