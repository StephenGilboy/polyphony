// The library's authorization server for this environment (FER-0004,
// D-255): its options from the domain, Fermata's exchange callback, and an
// onError that logs fixed fields only. Kept per env object, like startup.
import { OAuthAuthorizationServer } from "@cloudflare/workers-oauth-provider";
import { authorizationServerOptions } from "../../domain/oauth/index.ts";
import { type Fermata, startup } from "../startup.ts";
import { type BeforeRotation, callbackFor } from "./callback.ts";
import { type OAuthErrorReport, logOAuthError } from "./log.ts";

export type Env = Record<string, unknown>;
export type Server = OAuthAuthorizationServer<Env>;
export type OnError = (e: OAuthErrorReport) => void;

/**
 * A server for this Fermata whose library errors go to `onError` (logged, never changed). It refreshes only what
 * `beforeRotation` has recorded (FU-944): without one, nothing.
 */
export function buildServer(f: Fermata, onError: OnError = (e) => logOAuthError(f.log, e), beforeRotation: BeforeRotation = async () => false): Server | null {
  const options = authorizationServerOptions({ issuer: f.issuer, resource: f.resource, lifetimes: f.lifetimes, liveMotifs: f.liveMotifs });
  if (!options.ok) return null;
  // refreshTokenIdleTTL is left unset: a Grant's refresh token has no idle life, only the Grant's fixed one.
  const { refreshTokenIdleTTL: _none, ...set } = options.value;
  return new OAuthAuthorizationServer<Env>({
    ...set,
    resources: [...set.resources],
    tokenExchangeCallback: callbackFor(f, beforeRotation),
    onError: (e) => {
      onError(e);
    },
  });
}

const servers = new WeakMap<object, Promise<Server | null>>();

/** The server for this env object, or null when Fermata refused to start. */
export function serverFor(env: Env): Promise<Server | null> {
  let s = servers.get(env);
  if (s === undefined) {
    s = startup(env).then((st) => (st.ok ? buildServer(st.fermata) : null)).catch(() => null);
    servers.set(env, s);
  }
  return s;
}
