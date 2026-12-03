import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import type { AppContext } from "./context.js";
import { openStore } from "./db/open.js";
import { backfillAll, backfillGuild } from "./discord/backfill.js";
import type { LiveHandlers } from "./discord/live.js";
import { LiveDiscord } from "./discord/live.js";
import { MockDiscord } from "./discord/mock.js";
import { inviteUrl } from "./discord/permissions.js";
import { persistChannel, persistGuild, persistInbound, persistMember, persistThread } from "./discord/persist.js";
import { handleCreatedMessage } from "./discord/pipeline.js";
import { seedDemo } from "./discord/demo.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import { startHttpServer } from "./mcp/http.js";
import { SendLimiter } from "./mcp/rate-limit.js";
import { createMcpServer } from "./mcp/server.js";

export interface RunningApp extends AppContext {
  close(): Promise<void>;
}

export async function createApp(env: NodeJS.ProcessEnv = process.env): Promise<RunningApp> {
  const config = loadConfig(env);
  const log = createLogger(config.logLevel);
  if (config.mockDiscord) {
    log.warn("MOCK_DISCORD is on. No connection to Discord will be made. Do not use this for a real server.");
  }
  const store = await openStore(config.databaseUrl);
  const discord = config.mockDiscord
    ? new MockDiscord()
    : new LiveDiscord(config.discordBotToken ?? "", log, config.discordClientId);
  const app: AppContext = {
    config,
    log,
    store,
    discord,
    startedAt: Date.now(),
    limiter: new SendLimiter(config.maxSendsPer10s),
  };
  if (discord instanceof LiveDiscord) discord.setHandlers(liveHandlers(app));
  await discord.start();
  if (discord instanceof MockDiscord) await seedDemo(store, discord.snapshot());
  const clientId = discord.clientId();
  if (clientId) log.info("invite url", { url: inviteUrl(clientId) });
  return {
    ...app,
    async close() {
      await discord.stop();
      await store.close();
    },
  };
}

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const app = await createApp(env);
  if (app.config.transport === "http") {
    const server = await startHttpServer(app);
    app.log.info("http listening", { url: server.url });
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      app.log.info("shutting down");
      await server.close();
      await app.close();
      process.exit(0);
    };
    process.on("SIGINT", () => void shutdown());
    process.on("SIGTERM", () => void shutdown());
    return;
  }
  const mcp = createMcpServer(app);
  const transport = new StdioServerTransport();
  await mcp.connect(transport);
  app.log.info("stdio ready");
}

function liveHandlers(app: AppContext): LiveHandlers {
  return {
    onReady: () => {
      const bot = app.discord.botUser();
      app.log.info("discord ready", { userId: bot?.id, username: bot?.username });
      if (!app.config.backfillOnJoin) return;
      void backfillAll(app).catch((err) => app.log.error("backfill failed", { error: errorMessage(err) }));
    },
    onGuild: async (guild) => {
      await persistGuild(app.store, guild);
      if (!app.config.backfillOnJoin) return;
      void backfillGuild(app, guild.id).catch((err) =>
        app.log.warn("backfill failed", { guildId: guild.id, error: errorMessage(err) }),
      );
    },
    onChannel: (channel) => persistChannel(app.store, channel),
    onThread: (thread) => persistThread(app.store, thread),
    onMember: (member) => persistMember(app.store, member),
    onMessage: (message) => handleCreatedMessage(app, message),
    onMessageEdit: async (message) => {
      const existing = await app.store.getMessage(message.id);
      if (existing && message.content === "" && existing.content) message.content = existing.content;
      if (existing) message.createdAt = existing.createdAt;
      await persistInbound(app.store, message);
    },
    onMessageDelete: ({ ids }) => app.store.markMessagesDeleted(ids, Date.now()),
    onReaction: (event) =>
      app.store.upsertReaction({
        messageId: event.messageId,
        guildId: event.guildId,
        channelId: event.channelId,
        parentChannelId: event.parentChannelId,
        userId: event.userId,
        emoji: event.emoji,
        createdAt: event.createdAt,
        removedAt: event.removed ? event.createdAt : null,
      }),
  };
}
