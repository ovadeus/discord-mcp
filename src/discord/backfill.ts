import type { AppContext } from "../context.js";
import { errorMessage, UserError } from "../errors.js";
import type { ChannelSummary, InboundMessage } from "../types.js";
import { persistInbound, persistThread } from "./persist.js";

const MESSAGE_CHANNEL_TYPES = new Set(["text", "announcement", "voice", "stage"]);
const THREAD_PARENT_TYPES = new Set(["text", "announcement", "forum", "media"]);

export interface BackfillResult {
  guildId: string;
  channels: number;
  messages: number;
  truncated: boolean;
  errors: string[];
}

const running = new Map<string, Promise<BackfillResult>>();

export function backfillGuild(
  app: AppContext,
  guildId: string,
  options?: { force?: boolean; channelId?: string },
): Promise<BackfillResult> {
  const key = `${guildId}:${options?.channelId ?? "*"}`;
  const existing = running.get(key);
  if (existing && !options?.force) return existing;
  const job = runBackfill(app, guildId, options).finally(() => {
    if (running.get(key) === job) running.delete(key);
  });
  running.set(key, job);
  return job;
}

export async function backfillAll(app: AppContext): Promise<void> {
  if (!app.discord.isReady()) return;
  const guilds = await app.discord.listGuilds();
  for (const guild of guilds) {
    try {
      await backfillGuild(app, guild.id);
    } catch (err) {
      app.log.error("guild backfill failed", { guildId: guild.id, error: errorMessage(err) });
    }
  }
}

async function runBackfill(
  app: AppContext,
  guildId: string,
  options?: { force?: boolean; channelId?: string },
): Promise<BackfillResult> {
  if (!app.discord.isReady()) throw new UserError("Discord gateway is not connected");
  const started = Date.now();
  await app.store.markGuildSync({ guildId, startedAt: started, finishedAt: null, messagesStored: 0, lastError: null });
  const result: BackfillResult = { guildId, channels: 0, messages: 0, truncated: false, errors: [] };
  try {
    const channels = await app.discord.listChannels(guildId);
    for (const channel of channels) await app.store.upsertChannel(channel);
    const selected = options?.channelId ? channels.filter((channel) => channel.id === options.channelId) : channels;
    if (options?.channelId && selected.length === 0) {
      throw new UserError(`Channel ${options.channelId} is not visible to the bot in ${guildId}`);
    }
    for (const channel of selected) {
      if (MESSAGE_CHANNEL_TYPES.has(channel.type)) {
        const fetched = await backfillChannel(app, channel, app.config.backfillMaxMessagesPerChannel, options?.force === true);
        result.channels += 1;
        result.messages += fetched.messages;
        result.truncated ||= fetched.truncated;
        if (fetched.error) result.errors.push(fetched.error);
      }
      if (THREAD_PARENT_TYPES.has(channel.type) && (!options?.channelId || options.channelId === channel.id)) {
        const threads = await backfillThreads(app, guildId, channel.id);
        result.messages += threads.messages;
        result.truncated ||= threads.truncated;
        result.errors.push(...threads.errors);
      }
      if (app.config.backfillDelayMs > 0) await sleep(app.config.backfillDelayMs);
    }
    await app.store.markGuildSync({
      guildId,
      startedAt: started,
      finishedAt: Date.now(),
      messagesStored: result.messages,
      lastError: result.errors[0] ?? null,
    });
    app.log.info("backfill finished", { guildId, messages: result.messages, errors: result.errors.length });
    return result;
  } catch (err) {
    const message = errorMessage(err);
    await app.store.markGuildSync({
      guildId,
      startedAt: started,
      finishedAt: Date.now(),
      messagesStored: result.messages,
      lastError: message,
    });
    throw err;
  }
}

async function backfillChannel(
  app: AppContext,
  channel: ChannelSummary,
  maxMessages: number,
  force: boolean,
): Promise<{ messages: number; truncated: boolean; error?: string }> {
  const previous = await app.store.getChannelSync(channel.id);
  if (previous?.backfilledAt && !force) {
    return { messages: previous.messageCount, truncated: previous.truncated };
  }
  if (maxMessages <= 0) {
    await app.store.markChannelSync({
      channelId: channel.id,
      guildId: channel.guildId,
      backfilledAt: Date.now(),
      messageCount: 0,
      truncated: false,
      lastError: null,
    });
    return { messages: 0, truncated: false };
  }
  try {
    const stored = await pullMessages(app, channel.id, maxMessages);
    await app.store.markChannelSync({
      channelId: channel.id,
      guildId: channel.guildId,
      backfilledAt: Date.now(),
      messageCount: stored.count,
      truncated: stored.truncated,
      lastError: null,
    });
    return { messages: stored.count, truncated: stored.truncated };
  } catch (err) {
    const message = `${channel.name}: ${errorMessage(err)}`;
    await app.store.markChannelSync({
      channelId: channel.id,
      guildId: channel.guildId,
      backfilledAt: null,
      messageCount: 0,
      truncated: false,
      lastError: message,
    });
    app.log.warn("channel backfill skipped", { channelId: channel.id, error: message });
    return { messages: 0, truncated: false, error: message };
  }
}

async function backfillThreads(
  app: AppContext,
  guildId: string,
  channelId: string,
): Promise<{ messages: number; truncated: boolean; errors: string[] }> {
  const errors: string[] = [];
  let messages = 0;
  let truncated = false;
  let threads;
  try {
    threads = await app.discord.listThreads(guildId, channelId);
  } catch (err) {
    return { messages: 0, truncated: false, errors: [`threads in ${channelId}: ${errorMessage(err)}`] };
  }
  const limited = threads.slice(0, app.config.backfillMaxThreadsPerChannel);
  if (threads.length > limited.length) truncated = true;
  for (const thread of limited) {
    await persistThread(app.store, thread);
    try {
      const stored = await pullMessages(app, thread.id, app.config.backfillMaxMessagesPerThread);
      messages += stored.count;
      truncated ||= stored.truncated;
    } catch (err) {
      errors.push(`${thread.name}: ${errorMessage(err)}`);
    }
  }
  return { messages, truncated, errors };
}

async function pullMessages(
  app: AppContext,
  channelId: string,
  maxMessages: number,
): Promise<{ count: number; truncated: boolean }> {
  let before: string | undefined;
  let count = 0;
  let reactionFetches = 0;
  while (count < maxMessages) {
    const limit = Math.min(100, maxMessages - count);
    const batch = await app.discord.fetchMessages(channelId, { limit, before });
    if (batch.length === 0) return { count, truncated: false };
    for (const message of batch) {
      await attachReactions(app, message, () => {
        reactionFetches += 1;
        return reactionFetches <= app.config.backfillMaxReactionFetchesPerChannel;
      });
      await persistInbound(app.store, message);
      count += 1;
    }
    const oldest = batch[batch.length - 1];
    if (!oldest || batch.length < limit) return { count, truncated: false };
    before = oldest.id;
  }
  return { count, truncated: true };
}

async function attachReactions(
  app: AppContext,
  message: InboundMessage,
  allow: () => boolean,
): Promise<void> {
  if ((message.reactions?.length ?? 0) > 0) return;
  if ((message.reactionCount ?? 0) <= 0) return;
  if (!allow()) return;
  message.reactions = await app.discord.fetchReactions(message.channelId, message.id);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
