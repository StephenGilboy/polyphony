// Staging's Access in front of every route (B19; INFRA-0005, D-44, FU-381):
// each D-44 route path is refused by Access itself without credentials, with
// a made-up service-token pair and with a forged Cf-Access-Jwt-Assertion,
// and is not refused by Access with CI's pair. "Refused by Access" is a 401
// or 403 without a Worker's JSON reason, or a redirect to the Access team
// domain (staging reports strict service-token mode, it doesn't require it).
import { ROUTE_TABLE } from "../../../edge/packages/testkit/src/environments.ts";
import { MADE_UP, refusedBy } from "../lib/http.mjs";

/** Every path in D-44's route table, once. */
export function routePaths() {
  return [...new Set(Object.values(ROUTE_TABLE).flatMap((rows) => rows.map((r) => r.path)))];
}

// A JWT-shaped assertion nobody signed: {"alg":"ES256","typ":"JWT"}.{"aud":"x"}.
const FORGED_ASSERTION = "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJhdWQiOiJ4In0.forged";

function refusedEverywhere(how, options) {
  return async (ctx) => {
    const bad = [];
    for (const path of routePaths()) {
      const res = await ctx.http.request(ctx.url(path), options);
      if (refusedBy(res) !== "access") bad.push(`${path} answered ${res.status} ${how} (Access should refuse it)`);
    }
    return bad.length ? { ok: false, detail: bad.join("; ") } : { ok: true, detail: `${routePaths().length} route paths refused by Access ${how}` };
  };
}

export const scenarios = [
  {
    id: "access.refuses-without-credentials",
    title: "Given staging's route paths, when a request has no credentials, then Access refuses it before any Worker",
    boundary: "B19",
    environments: ["staging"],
    needs: [],
    run: refusedEverywhere("without credentials", {}),
  },
  {
    id: "access.refuses-made-up-pair",
    title: "Given staging's route paths, when a request carries a made-up service-token pair, then Access refuses it",
    boundary: "B19",
    environments: ["staging"],
    needs: [],
    run: refusedEverywhere("with a made-up pair", { withAccess: MADE_UP }),
  },
  {
    id: "access.refuses-forged-assertion",
    title: "Given staging's route paths, when a request forges Cf-Access-Jwt-Assertion without credentials, then Access still refuses it",
    boundary: "B19",
    environments: ["staging"],
    needs: [],
    run: refusedEverywhere("with a forged assertion", { headers: { "Cf-Access-Jwt-Assertion": FORGED_ASSERTION } }),
  },
  {
    id: "access.admits-ci-pair",
    title: "Given staging's route paths, when a request carries CI's service-token pair, then Access lets it through",
    boundary: "B19",
    environments: ["staging"],
    needs: ["access"],
    async run(ctx) {
      const bad = [];
      for (const path of routePaths()) {
        const res = await ctx.http.request(ctx.url(path), { withAccess: true });
        if (refusedBy(res) === "access") bad.push(`Access refused CI's pair on ${path} (${res.status})`);
      }
      return bad.length ? { ok: false, detail: bad.join("; ") } : { ok: true, detail: `${routePaths().length} route paths let through with CI's pair` };
    },
  },
];
