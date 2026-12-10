// Overture, the public site (OVT-0001): the Home page and its Markdown twin
// at / and /index.md, and the page shell's assets at /connect/assets/.
// Every request reaches the Worker first (run_worker_first), so every
// response carries the one headers module's headers.
import { handle, type Env } from "./shell/handler.ts";

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env);
  },
};
