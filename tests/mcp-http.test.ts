import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app.ts";
import { startHttpServer } from "../src/mcp/http.ts";
import { TOOL_NAMES } from "../src/mcp/tool-names.ts";

test("streamable HTTP lists tools and answers against the mock Discord client", { timeout: 30_000 }, async () => {
  const token = "test-token-value-1234";
  const app = await createApp({
    MOCK_DISCORD: "1",
    MCP_TRANSPORT: "http",
    MCP_AUTH_TOKEN: token,
    DATABASE_URL: "file::memory:",
    BACKFILL_ON_JOIN: "0",
    LOG_LEVEL: "error",
    HOST: "127.0.0.1",
  });
  const http = await startHttpServer(app, { host: "127.0.0.1", port: 0 });
  const client = new Client({ name: "discord-mcp-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(http.url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  try {
    const health = await fetch(`http://127.0.0.1:${http.port}/health`);
    assert.equal(health.status, 200);
    const healthz = await fetch(`http://127.0.0.1:${http.port}/healthz`);
    assert.equal(healthz.status, 200);
    assert.match(await healthz.text(), /"ok":true/);
    const denied = await fetch(http.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(denied.status, 401);

    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map((tool) => tool.name),
      [...TOOL_NAMES],
    );

    const guilds = await client.callTool({ name: "list_guilds", arguments: {} });
    assert.match(textOf(guilds), /Algorithms/);
    assert.match(textOf(guilds), /Compilers/);

    const report = await client.callTool({
      name: "participation_report",
      arguments: { guildId: "g-algo" },
    });
    assert.match(textOf(report), /Ada Lovelace/);
    assert.match(textOf(report), /Algorithms/);

    const blocked = await client.callTool({
      name: "upsert_auto_reply_rule",
      arguments: {
        guildId: "g-algo",
        name: "do not post",
        enabled: true,
        dryRun: false,
        triggerType: "keyword",
        pattern: "hello",
        responseMode: "template",
        responseTemplate: "hi",
      },
    });
    assert.equal(blocked.isError, true);
    assert.match(textOf(blocked), /confirmLive/);

    const status = await client.callTool({ name: "get_status", arguments: {} });
    assert.match(textOf(status), /"mock": true/);
    assert.match(textOf(status), /"globalEnabled": false/);
  } finally {
    await client.close().catch(() => undefined);
    await http.close();
    await app.close();
  }
});

function textOf(result: { content: unknown }): string {
  const content = result.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => (item && typeof item === "object" && "text" in item && typeof item.text === "string" ? item.text : ""))
    .join("\n");
}
