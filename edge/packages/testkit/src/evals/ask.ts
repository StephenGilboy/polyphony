// One question to a model that helps an eval, answered in a closed JSON
// shape (OVT-0014). Such a model reads text that others wrote and may be
// steered by it, so whatever isn't exactly the shape is no answer. How a
// model is called, and the most tokens a call can use, are the caller's.
import type { TokenBudget } from "./budget.ts";
import { type Field, type Fields, readClosed } from "./cases.ts";

export interface AskedMessage {
  readonly role: "system" | "user";
  readonly content: string;
}

type Json = Readonly<Record<string, unknown>>;

/** The only answer that counts: how each field is read, and the same as JSON Schema for the model. */
export interface AnswerShape<T> {
  readonly fields: Fields<T>;
  readonly schema: Json;
}

export interface EvalModel {
  /** The most tokens one call can use, its answer included. */
  bound(messages: readonly AskedMessage[], schema: Json): number;
  call(messages: readonly AskedMessage[], schema: Json): Promise<{ readonly text: string; readonly tokens: number | null }>;
}

/** An answer, or why there is none: the budget is used up, the call failed, or it wasn't the shape. */
export type Asked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: "budget" | "failed" | "shape" };

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function ask<T>(model: EvalModel, budget: TokenBudget, messages: readonly AskedMessage[], { fields, schema }: AnswerShape<T>): Promise<Asked<T>> {
  const bound = model.bound(messages, schema);
  const spent = await budget.spend(bound, () => model.call(messages, schema), (a) => a.tokens).catch(() => null);
  if (spent === null) return { ok: false, why: "failed" };
  if (!spent.made) return { ok: false, why: "budget" };
  const value = readClosed(parsed(spent.value.text), fields);
  return value === null ? { ok: false, why: "shape" } : { ok: true, value };
}

/** A shape with one field, `name`. */
export function oneField<Name extends string, V>(name: Name, field: Field<V>, schema: Json): AnswerShape<Record<Name, V>> {
  return {
    fields: { [name]: field } as Fields<Record<Name, V>>,
    schema: { type: "object", properties: { [name]: schema }, required: [name], additionalProperties: false },
  };
}
