import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.ts";
import { PermissionsBitField } from "discord.js";
import { BOT_PERMISSION_FLAGS, inviteUrl, permissionBitfield } from "../src/discord/permissions.ts";

test("auto-reply is off unless the environment turns it on", () => {
  const config = loadConfig({
    DISCORD_BOT_TOKEN: "a-real-looking-token",
    MCP_TRANSPORT: "stdio",
  });
  assert.equal(config.autoReplyEnabled, false);
  assert.equal(config.backfillOnJoin, true);
  assert.equal(config.transport, "stdio");
  assert.equal(
    loadConfig({
      DISCORD_BOT_TOKEN: "a-real-looking-token",
      MCP_TRANSPORT: "stdio",
      AUTO_REPLY_ENABLED: "true",
    }).autoReplyEnabled,
    true,
  );
});

test("HTTP mode rejects missing, short, and placeholder bearer tokens", () => {
  const base = { DISCORD_BOT_TOKEN: "a-real-looking-token", MCP_TRANSPORT: "http" };
  assert.throws(() => loadConfig(base), /MCP_AUTH_TOKEN/);
  assert.throws(() => loadConfig({ ...base, MCP_AUTH_TOKEN: "too-short" }), /16 characters/);
  assert.throws(() => loadConfig({ ...base, MCP_AUTH_TOKEN: "replace-with-a-long-random-string" }), /placeholder/);
  assert.throws(() => loadConfig({ DISCORD_BOT_TOKEN: "replace-with-bot-token", MCP_TRANSPORT: "stdio" }), /placeholder/);
});

test("invite URL carries the minimum permission set", () => {
  const bits = permissionBitfield();
  const field = new PermissionsBitField(bits);
  for (const flag of BOT_PERMISSION_FLAGS) assert.equal(field.has(flag), true);
  const url = new URL(inviteUrl("1234567890"));
  assert.equal(url.searchParams.get("client_id"), "1234567890");
  assert.equal(url.searchParams.get("scope"), "bot");
  assert.equal(url.searchParams.get("permissions"), bits.toString());
});
