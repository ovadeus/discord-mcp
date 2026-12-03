import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TOOL_NAMES } from "../src/mcp/tool-names.ts";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const license = readFileSync(new URL("../LICENSE", import.meta.url), "utf8");

test("the README names every tool and the required setup", () => {
  for (const name of TOOL_NAMES) {
    assert.equal(readme.includes(name), true, name);
  }
  for (const phrase of [
    "DISCORD_BOT_TOKEN",
    "MCP_AUTH_TOKEN",
    "DATABASE_URL",
    "Message Content",
    "Server Members",
    "AUTO_REPLY_ENABLED",
    "direct messages",
  ]) {
    assert.equal(readme.toLowerCase().includes(phrase.toLowerCase()), true, phrase);
  }
  for (const name of ["DISCORD_BOT_TOKEN", "MCP_AUTH_TOKEN", "DATABASE_URL", "AUTO_REPLY_ENABLED"]) {
    assert.equal(example.includes(name), true, name);
  }
  assert.match(license, /MIT License/);
});
