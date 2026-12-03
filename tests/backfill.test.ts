import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.ts";
import type { AppContext } from "../src/context.ts";
import { openStore } from "../src/db/open.ts";
import { backfillGuild } from "../src/discord/backfill.ts";
import { createDemo } from "../src/discord/demo.ts";
import { MockDiscord } from "../src/discord/mock.ts";
import { createLogger } from "../src/logger.ts";
import { SendLimiter } from "../src/mcp/rate-limit.ts";

test("backfill copies history the mock can see and does not duplicate it", async () => {
  const store = await openStore("file::memory:");
  const discord = new MockDiscord(createDemo());
  await discord.start();
  const config = loadConfig({
    MOCK_DISCORD: "1",
    MCP_TRANSPORT: "stdio",
    DATABASE_URL: "file::memory:",
    BACKFILL_DELAY_MS: "0",
    BACKFILL_ON_JOIN: "0",
    LOG_LEVEL: "error",
  });
  const app: AppContext = {
    config,
    log: createLogger("error"),
    store,
    discord,
    startedAt: Date.now(),
    limiter: new SendLimiter(5),
  };
  try {
    const first = await backfillGuild(app, "g-algo");
    assert.equal(first.errors.length, 0);
    assert.equal(first.messages, 5);
    assert.equal((await store.counts()).messages, 5);
    const second = await backfillGuild(app, "g-algo");
    assert.equal(second.messages, 5);
    assert.equal((await store.counts()).messages, 5);
    const parts = await store.collectActivity({ guildId: "g-algo", channelId: null, from: null, to: null });
    assert.equal(parts.reactionsGiven.find((row) => row.userId === "grace")?.reactionsGiven, 1);
  } finally {
    await discord.stop();
    await store.close();
  }
});
