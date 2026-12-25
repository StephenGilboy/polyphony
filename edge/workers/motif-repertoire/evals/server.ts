// The one server a reader talks to (REP-0006): MCP on the loopback address,
// at a random port and path, with the SDK Cadence uses. It lists the Tools at
// once and answers no tools/call until `open()`: a real reader first has to
// show that it holds nothing else (PR 3).
import { randomBytes } from "node:crypto";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import { SERVER_NAME } from "./names.ts";
import type { ToolSet } from "./tools.ts";

const HOST = "127.0.0.1";

export interface Served {
  readonly name: string;
  readonly args: unknown;
  readonly text: string;
}

export interface ReaderServer {
  readonly url: string;
  /** Every Tool call it answered, in order. */
  readonly served: readonly Served[];
  /** What went wrong in the harness itself, such as an answer over the size limit: the run can't be scored. */
  readonly faults: readonly string[];
  open(): void;
  close(): Promise<void>;
}

async function toRequest(req: IncomingMessage, url: string): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : []));
  const method = req.method ?? "GET";
  return new Request(url, { method, headers, ...(method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) }) });
}

export async function serve(tools: ToolSet): Promise<ReaderServer> {
  const served: Served[] = [];
  const faults: string[] = [];
  let opened = false;
  const refuse = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

  const handler = createMcpHandler(
    () => {
      const server = new Server({ name: SERVER_NAME, version: "1.0.0" }, { capabilities: { tools: {} } });
      server.setRequestHandler("tools/list", async () => ({ tools: tools.list.map((t) => ({ ...t })) }));
      server.setRequestHandler("tools/call", async ({ params }) => {
        if (!opened) return refuse("Not ready yet.");
        try {
          const a = await tools.call(params.name, params.arguments);
          served.push({ name: params.name, args: params.arguments, text: a.text });
          return { content: [{ type: "text" as const, text: a.text }], isError: a.isError };
        } catch (e) {
          faults.push(e instanceof Error ? e.message : "a Tool failed");
          return refuse("Unavailable.");
        }
      });
      return server;
    },
    { legacy: "stateless", onerror: () => undefined },
  );

  const path = `/${randomBytes(12).toString("hex")}`;
  let url = "";
  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.url !== path || req.headers.host !== new URL(url).host) return void res.writeHead(404).end();
    const r = await handler.fetch(await toRequest(req, url));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  }
  const http = createServer((req, res) => {
    answer(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => http.once("error", reject).listen(0, HOST, resolve));
  // From what it is bound to, not from what was asked for.
  const { address, port } = http.address() as AddressInfo;
  url = `http://${address}:${port}${path}`;
  return {
    url,
    served,
    faults,
    open: () => {
      opened = true;
    },
    close: () =>
      new Promise((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}
