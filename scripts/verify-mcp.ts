import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../src/app.ts";
import { startHttpServer } from "../src/mcp/http.ts";
import { TOOL_NAMES } from "../src/mcp/tool-names.ts";

const token = "verify-token-value-1234";
const database = path.join(mkdtempSync(path.join(tmpdir(), "discord-mcp-")), "verify.db");
const app = await createApp({
  MOCK_DISCORD: "1",
  MCP_TRANSPORT: "http",
  MCP_AUTH_TOKEN: token,
  DATABASE_URL: `file:${database}`,
  BACKFILL_ON_JOIN: "0",
  LOG_LEVEL: "error",
  HOST: "127.0.0.1",
});
const http = await startHttpServer(app, { host: "127.0.0.1", port: 0 });
const client = new Client({ name: "discord-mcp-verify", version: "1.0.0" });
const transport = new StreamableHTTPClientTransport(new URL(http.url), {
  requestInit: { headers: { authorization: `Bearer ${token}` } },
});

try {
  const denied = await fetch(http.url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (denied.status !== 401) throw new Error(`expected 401 without a token, got ${denied.status}`);
  await client.connect(transport);
  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name);
  const missing = TOOL_NAMES.filter((name) => !names.includes(name));
  if (missing.length > 0) throw new Error(`missing tools: ${missing.join(", ")}`);
  const guilds = await client.callTool({ name: "list_guilds", arguments: {} });
  const report = await client.callTool({ name: "participation_report", arguments: { guildId: "g-algo" } });
  process.stdout.write(`endpoint: ${http.url}\n`);
  process.stdout.write(`tools: ${names.length}\n`);
  for (const name of names) process.stdout.write(`- ${name}\n`);
  process.stdout.write(`list_guilds: ${excerpt(guilds)}\n`);
  process.stdout.write(`participation_report: ${excerpt(report)}\n`);
} finally {
  await client.close().catch(() => undefined);
  await http.close();
  await app.close();
}

function excerpt(result: { content: unknown }): string {
  const content = result.content;
  if (!Array.isArray(content)) return "";
  const text = content
    .map((item) => (item && typeof item === "object" && "text" in item && typeof item.text === "string" ? item.text : ""))
    .join(" ");
  return text.replace(/\s+/g, " ").slice(0, 180);
}
