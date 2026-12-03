import type { LogLevel } from "./logger.js";

export interface Config {
  discordBotToken: string | null;
  discordClientId: string | null;
  mcpAuthToken: string | null;
  databaseUrl: string;
  transport: "stdio" | "http";
  host: string;
  port: number;
  autoReplyEnabled: boolean;
  backfillOnJoin: boolean;
  backfillMaxMessagesPerChannel: number;
  backfillMaxMessagesPerThread: number;
  backfillMaxThreadsPerChannel: number;
  backfillMaxReactionFetchesPerChannel: number;
  backfillDelayMs: number;
  maxSendsPer10s: number;
  logLevel: LogLevel;
  mockDiscord: boolean;
  corsOrigin: string | null;
  exportDir: string | null;
}

const PLACEHOLDER_TOKENS = new Set([
  "replace-with-a-long-random-string",
  "replace-with-bot-token",
  "changeme",
  "password",
  "secret",
]);

function raw(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function flag(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = raw(env, name);
  if (value === undefined) return fallback;
  const normalized = value.toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  throw new Error(`${name} must be true or false (got ${value})`);
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const value = raw(env, name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
  return parsed;
}

function logLevel(value: string | undefined): LogLevel {
  if (value === undefined) return "info";
  if (value === "debug" || value === "info" || value === "warn" || value === "error") return value;
  throw new Error("LOG_LEVEL must be debug, info, warn, or error");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const transportRaw = (raw(env, "MCP_TRANSPORT") ?? "stdio").toLowerCase();
  if (transportRaw !== "stdio" && transportRaw !== "http") {
    throw new Error("MCP_TRANSPORT must be stdio or http");
  }
  const mockDiscord = flag(env, "MOCK_DISCORD", false);
  const discordBotToken = raw(env, "DISCORD_BOT_TOKEN") ?? null;
  if (!mockDiscord && !discordBotToken) {
    throw new Error("DISCORD_BOT_TOKEN is required (or set MOCK_DISCORD=1 to boot without Discord)");
  }
  if (discordBotToken && PLACEHOLDER_TOKENS.has(discordBotToken)) {
    throw new Error("DISCORD_BOT_TOKEN is still the example placeholder. Paste the token from the Discord developer portal.");
  }

  let mcpAuthToken = raw(env, "MCP_AUTH_TOKEN") ?? null;
  if (transportRaw === "http") {
    if (!mcpAuthToken) {
      throw new Error("MCP_AUTH_TOKEN is required when MCP_TRANSPORT=http");
    }
    if (mcpAuthToken.length < 16) {
      throw new Error("MCP_AUTH_TOKEN must be at least 16 characters");
    }
    if (PLACEHOLDER_TOKENS.has(mcpAuthToken)) {
      throw new Error("MCP_AUTH_TOKEN is still the example placeholder. Generate a long random string.");
    }
  } else {
    mcpAuthToken = mcpAuthToken;
  }

  return {
    discordBotToken,
    discordClientId: raw(env, "DISCORD_CLIENT_ID") ?? null,
    mcpAuthToken,
    databaseUrl: raw(env, "DATABASE_URL") ?? "file:./data/discord-mcp.db",
    transport: transportRaw,
    host: raw(env, "HOST") ?? "127.0.0.1",
    port: integer(env, "PORT", 8787, 1, 65535),
    autoReplyEnabled: flag(env, "AUTO_REPLY_ENABLED", false),
    backfillOnJoin: flag(env, "BACKFILL_ON_JOIN", true),
    backfillMaxMessagesPerChannel: integer(env, "BACKFILL_MAX_MESSAGES_PER_CHANNEL", 1000, 0, 100_000),
    backfillMaxMessagesPerThread: integer(env, "BACKFILL_MAX_MESSAGES_PER_THREAD", 200, 0, 20_000),
    backfillMaxThreadsPerChannel: integer(env, "BACKFILL_MAX_THREADS_PER_CHANNEL", 25, 0, 500),
    backfillMaxReactionFetchesPerChannel: integer(env, "BACKFILL_MAX_REACTION_FETCHES_PER_CHANNEL", 50, 0, 5_000),
    backfillDelayMs: integer(env, "BACKFILL_DELAY_MS", 350, 0, 60_000),
    maxSendsPer10s: integer(env, "MAX_SENDS_PER_10S", 5, 1, 50),
    logLevel: logLevel(raw(env, "LOG_LEVEL")),
    mockDiscord,
    corsOrigin: raw(env, "MCP_CORS_ORIGIN") ?? null,
    exportDir: raw(env, "EXPORT_DIR") ?? null,
  };
}
