// Fermata, the authorization server (FER-0001, FER-0004). It checks its
// configuration before answering anything (src/shell/startup.ts): a Fermata
// whose settings are missing or wrong answers every request 503. A
// configured Fermata serves the OAuth routes (src/shell/oauth/) with the
// email sign-in (FER-0003: the form behind Turnstile, the Sign-in mail and
// the link's consent screen), and exports the TokenAuthority entrypoint
// Cadence binds to.
import { fermataApp } from "./shell/oauth/app.ts";
import { emailSignIn } from "./shell/oauth/sign_in/email.ts";

export default fermataApp(emailSignIn());
export { TokenAuthority } from "./shell/oauth/authority.ts";
