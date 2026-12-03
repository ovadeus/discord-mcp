import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AppContext } from "../context.js";
import { errorMessage } from "../errors.js";
import { bearerToken, tokenEquals } from "./auth.js";
import { createMcpServer } from "./server.js";

export interface HttpServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export function startHttpServer(app: AppContext, override?: { host?: string; port?: number }): Promise<HttpServer> {
  const token = app.config.mcpAuthToken;
  if (!token) throw new Error("MCP_AUTH_TOKEN is required to serve HTTP");
  const host = override?.host ?? app.config.host;
  const port = override?.port ?? app.config.port;

  const server = createServer((req, res) => {
    void handle(app, token, req, res).catch((err) => {
      app.log.error("http handler failed", { error: errorMessage(err) });
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "internal error" }));
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const bound = typeof address === "object" && address ? address.port : port;
      resolve({
        url: `http://${host}:${bound}/mcp`,
        port: bound,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

async function handle(app: AppContext, token: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  applyCors(app, req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/healthz")) {
    const body = JSON.stringify({ ok: true, discord: app.discord.isReady() });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(body);
    return;
  }
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("discord-mcp is running.\nMCP endpoint: POST /mcp\nHealth: GET /healthz\n");
    return;
  }
  if (url.pathname !== "/mcp") {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
    return;
  }
  const presented = bearerToken(req.headers.authorization);
  if (!presented || !tokenEquals(presented, token)) {
    res.writeHead(401, { "content-type": "application/json", "www-authenticate": "Bearer" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  if (req.method !== "POST" && req.method !== "GET" && req.method !== "DELETE") {
    res.writeHead(405, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "method not allowed" }));
    return;
  }

  const parsedBody = req.method === "GET" ? undefined : await readJson(req);
  const mcp = createMcpServer(app);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close().catch(() => undefined);
    void mcp.close().catch(() => undefined);
  });
  await mcp.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
}

function applyCors(app: AppContext, req: IncomingMessage, res: ServerResponse): void {
  const origin = app.config.corsOrigin;
  if (!origin) return;
  const requestOrigin = req.headers.origin;
  if (origin !== "*" && requestOrigin !== origin) return;
  res.setHeader("access-control-allow-origin", origin === "*" ? "*" : origin);
  res.setHeader("access-control-allow-headers", "authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id");
  res.setHeader("access-control-allow-methods", "POST, GET, DELETE, OPTIONS");
  res.setHeader("vary", "Origin");
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) {
      throw new Error("request body is too large");
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return undefined;
  return JSON.parse(text) as unknown;
}
