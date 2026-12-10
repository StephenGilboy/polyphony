// Fermata, the authorization server (FER-0001, FER-0004). It checks its
// configuration before answering anything (src/shell/startup.ts): a Fermata
// whose settings are missing or wrong answers every request 503. A
// configured Fermata serves the OAuth routes (src/shell/oauth/) with the
// production sign-in seam, which refuses every authorization until FER-0003
// replaces it, and exports the TokenAuthority entrypoint Cadence binds to.
import { fermataApp } from "./shell/oauth/app.ts";
import { signIn } from "./shell/oauth/sign_in/index.ts";

export default fermataApp(signIn);
export { TokenAuthority } from "./shell/oauth/authority.ts";
