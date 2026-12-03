import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AppContext } from "../context.js";
import { resolveDatabaseUrl } from "../db/open.js";
import { backfillGuild } from "../discord/backfill.js";
import { postMessage } from "../discord/pipeline.js";
import { normalizeEmoji } from "../discord/emoji.js";
import { BOT_PERMISSION_NAMES, inviteUrl } from "../discord/permissions.js";
import { UserError } from "../errors.js";
import { buildParticipationReport, reportToCsv, reportToJson, reportToMarkdown } from "../reports/export.js";
import { mergeActivity } from "../reports/merge.js";
import { validateRule } from "../rules/validate.js";
import { clampLimit, parseTime } from "../time.js";
import type { ActivityFilter, ActivityParts } from "../types.js";
import { VERSION } from "../version.js";

const INTENTS = [
  "Guilds (not privileged)",
  "Guild Messages (not privileged)",
  "Message Content (privileged — enable in the developer portal)",
  "Server Members (privileged — enable in the developer portal)",
  "Guild Message Reactions (not privileged)",
];

export async function listGuilds(app: AppContext, refresh = true) {
  if (refresh && app.discord.isReady()) {
    const live = await app.discord.listGuilds();
    for (const guild of live) await app.store.upsertGuild(guild);
  }
  return {
    discordConnected: app.discord.isReady(),
    mock: app.discord.mode === "mock",
    guilds: await app.store.listGuilds(),
  };
}

export async function listChannels(app: AppContext, guildId: string) {
  if (app.discord.isReady()) {
    const live = await app.discord.listChannels(guildId);
    for (const channel of live) await app.store.upsertChannel(channel);
  }
  return { guildId, channels: await app.store.listChannels(guildId) };
}

export async function listThreads(app: AppContext, guildId: string, channelId?: string) {
  if (app.discord.isReady()) {
    const live = await app.discord.listThreads(guildId, channelId);
    for (const thread of live) await app.store.upsertThread(thread);
  }
  return { guildId, channelId: channelId ?? null, threads: await app.store.listThreads(guildId, channelId) };
}

export async function listMembers(
  app: AppContext,
  guildId: string,
  limit: number | undefined,
  after?: string,
  query?: string,
) {
  const capped = clampLimit(limit, 100, 1000);
  if (app.discord.isReady()) {
    const members = await app.discord.listMembers(guildId, { limit: capped, after, query });
    for (const member of members) await app.store.upsertMember(member);
    return { guildId, source: app.discord.mode, members };
  }
  const members = await app.store.listMembers(guildId, capped);
  const filtered = query
    ? members.filter((member) => {
        const haystack = `${member.username} ${member.displayName ?? ""}`.toLowerCase();
        return haystack.includes(query.toLowerCase()) || member.userId === query;
      })
    : members;
  return { guildId, source: "database", members: filtered };
}

export async function recentMessages(
  app: AppContext,
  input: {
    guildId?: string;
    channelId?: string;
    authorId?: string;
    limit?: number;
    before?: string | number;
    after?: string | number;
    includeDeleted?: boolean;
  },
) {
  if (!input.guildId && !input.channelId) throw new UserError("Pass guildId, channelId, or both");
  const messages = await app.store.listMessages({
    guildId: input.guildId ?? null,
    channelId: input.channelId ?? null,
    authorId: input.authorId ?? null,
    includeDeleted: input.includeDeleted === true,
    before: parseTime(input.before),
    after: parseTime(input.after),
    limit: clampLimit(input.limit, 50, 200),
    order: "desc",
  });
  return {
    note: "A channel filter includes messages in threads under that channel. Times are unix milliseconds.",
    messages,
  };
}

export async function searchMessages(
  app: AppContext,
  input: { query: string; guildId?: string; channelId?: string; authorId?: string; limit?: number },
) {
  const text = input.query?.trim() ?? "";
  if (text.length < 2) throw new UserError("query must be at least 2 characters");
  if (text.length > 200) throw new UserError("query is limited to 200 characters");
  const messages = await app.store.searchMessages({
    text,
    guildId: input.guildId ?? null,
    channelId: input.channelId ?? null,
    authorId: input.authorId ?? null,
    includeDeleted: false,
    limit: clampLimit(input.limit, 25, 100),
    order: "desc",
  });
  return { query: text, messages };
}

export async function activitySince(
  app: AppContext,
  input: { since: string | number; guildId?: string; channelId?: string; limit?: number },
) {
  const since = parseTime(input.since);
  if (since === null) throw new UserError("since is required (ISO-8601 or unix time)");
  const activity = await app.store.activitySince({
    since,
    guildId: input.guildId ?? null,
    channelId: input.channelId ?? null,
    limit: clampLimit(input.limit, 50, 200),
  });
  return {
    since,
    until: Date.now(),
    note: "This is activity stored since the timestamp you passed. Bots do not have Discord's per-user unread cursors, so this is not the unread badge.",
    ...activity,
  };
}

export async function getThread(app: AppContext, guildId: string, threadId: string, limit?: number) {
  if (app.discord.isReady()) {
    const threads = await app.discord.listThreads(guildId);
    const found = threads.find((thread) => thread.id === threadId);
    if (found) await app.store.upsertThread(found);
  }
  const thread = await app.store.getThread(threadId);
  const messages = await app.store.listMessages({
    guildId,
    channelId: threadId,
    includeDeleted: false,
    limit: clampLimit(limit, 100, 200),
    order: "asc",
  });
  const onlyThread = messages.filter((message) => message.channelId === threadId);
  if (!thread && onlyThread.length === 0) throw new UserError(`Thread ${threadId} is not in the local history`);
  return { thread, messages: onlyThread };
}

export async function sendMessage(app: AppContext, input: { channelId: string; content: string; allowEveryone?: boolean }) {
  const content = requireContent(input.content);
  try {
    const sent = await postMessage(app, { channelId: input.channelId, content, allowEveryone: input.allowEveryone === true });
    await app.store.insertAudit({
      guildId: sent.guildId,
      channelId: sent.channelId,
      messageId: null,
      sentMessageId: sent.id,
      action: "send",
      ruleId: null,
      actor: "mcp",
      dryRun: false,
      success: true,
      result: { id: sent.id },
    });
    return { id: sent.id, channelId: sent.channelId, guildId: sent.guildId };
  } catch (err) {
    await app.store.insertAudit({
      guildId: null,
      channelId: input.channelId,
      messageId: null,
      sentMessageId: null,
      action: "send",
      ruleId: null,
      actor: "mcp",
      dryRun: false,
      success: false,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function replyToMessage(
  app: AppContext,
  input: { messageId: string; content: string; channelId?: string; allowEveryone?: boolean },
) {
  const content = requireContent(input.content);
  const channelId = input.channelId ?? (await requireStoredChannel(app, input.messageId));
  try {
    const sent = await postMessage(app, {
      channelId,
      content,
      replyToId: input.messageId,
      allowEveryone: input.allowEveryone === true,
    });
    await app.store.insertAudit({
      guildId: sent.guildId,
      channelId: sent.channelId,
      messageId: input.messageId,
      sentMessageId: sent.id,
      action: "reply",
      ruleId: null,
      actor: "mcp",
      dryRun: false,
      success: true,
      result: { id: sent.id },
    });
    return { id: sent.id, channelId: sent.channelId, guildId: sent.guildId, replyToId: input.messageId };
  } catch (err) {
    await app.store.insertAudit({
      guildId: null,
      channelId,
      messageId: input.messageId,
      sentMessageId: null,
      action: "reply",
      ruleId: null,
      actor: "mcp",
      dryRun: false,
      success: false,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function addReaction(app: AppContext, input: { messageId: string; emoji: string; channelId?: string }) {
  const emoji = normalizeEmoji(input.emoji);
  const channelId = input.channelId ?? (await requireStoredChannel(app, input.messageId));
  const stored = await app.store.getMessage(input.messageId);
  try {
    await app.discord.addReaction({ channelId, messageId: input.messageId, emoji });
    await app.store.upsertReaction({
      messageId: input.messageId,
      guildId: stored?.guildId ?? "",
      channelId,
      parentChannelId: stored?.parentChannelId ?? null,
      userId: app.discord.botUser()?.id ?? "bot",
      emoji,
      createdAt: Date.now(),
      removedAt: null,
    });
    await app.store.insertAudit({
      guildId: stored?.guildId ?? null,
      channelId,
      messageId: input.messageId,
      sentMessageId: null,
      action: "react",
      ruleId: null,
      actor: "mcp",
      dryRun: false,
      success: true,
      result: { emoji },
    });
    return { messageId: input.messageId, channelId, emoji };
  } catch (err) {
    await app.store.insertAudit({
      guildId: stored?.guildId ?? null,
      channelId,
      messageId: input.messageId,
      sentMessageId: null,
      action: "react",
      ruleId: null,
      actor: "mcp",
      dryRun: false,
      success: false,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function listRules(app: AppContext, guildId?: string) {
  const rules = await app.store.listRules(guildId);
  return {
    autoReplyEnabled: app.config.autoReplyEnabled,
    note: "A rule posts only when it is enabled, dryRun is false, confirmLive was used to arm it, and AUTO_REPLY_ENABLED is true. Otherwise nothing is sent.",
    rules,
  };
}

export async function upsertRule(app: AppContext, input: Parameters<typeof validateRule>[0]) {
  const existing = input.id ? await app.store.getRule(input.id) : null;
  if (input.id && !existing) {
    // A caller-supplied id creates the rule. An unknown id is not an update.
  }
  const validated = validateRule(input, existing ?? undefined);
  const rule = { ...validated, id: validated.id || randomUUID() };
  await app.store.upsertRule(rule);
  return {
    rule,
    willPost: rule.enabled && !rule.dryRun && app.config.autoReplyEnabled,
    warning:
      rule.enabled && !rule.dryRun && !app.config.autoReplyEnabled
        ? "This rule is armed, but AUTO_REPLY_ENABLED is false, so the bot will record a suppression instead of posting."
        : null,
  };
}

export async function deleteRule(app: AppContext, id: string) {
  const deleted = await app.store.deleteRule(id);
  if (!deleted) throw new UserError(`No auto-reply rule with id ${id}`);
  return { deleted: id };
}

export async function auditLog(app: AppContext, guildId: string | undefined, limit: number | undefined) {
  return { entries: await app.store.listAudit({ guildId: guildId ?? null, limit: clampLimit(limit, 50, 200) }) };
}

export async function participationReport(
  app: AppContext,
  input: {
    guildId: string;
    channelId?: string;
    from?: string | number;
    to?: string | number;
    includeBots?: boolean;
    includeInactive?: boolean;
  },
) {
  const report = await assembleReport(app, input);
  const shown = report.rankings.slice(0, 500);
  let markdown = reportToMarkdown({ ...report, rankings: shown });
  if (report.rankings.length > shown.length) {
    markdown += `\nShowing 500 of ${report.rankings.length} members. Call export_participation_report for the full table.\n`;
  }
  return markdown;
}

export async function exportReport(
  app: AppContext,
  input: {
    guildId: string;
    channelId?: string;
    from?: string | number;
    to?: string | number;
    includeBots?: boolean;
    includeInactive?: boolean;
    format: "json" | "csv" | "markdown";
    saveAs?: string;
  },
) {
  const report = await assembleReport(app, input);
  const capped = report.rankings.length > 5000 ? { ...report, rankings: report.rankings.slice(0, 5000) } : report;
  const body =
    input.format === "csv" ? reportToCsv(capped) : input.format === "markdown" ? reportToMarkdown(capped) : reportToJson(capped);
  let savedTo: string | null = null;
  if (input.saveAs) {
    if (!/^[\w.-]{1,80}$/.test(input.saveAs)) throw new UserError("saveAs must be a file name, not a path");
    const directory = exportDirectory(app);
    mkdirSync(directory, { recursive: true });
    savedTo = path.join(directory, input.saveAs);
    writeFileSync(savedTo, body, "utf8");
  }
  return {
    format: input.format,
    savedTo,
    truncated: report.rankings.length > capped.rankings.length,
    body,
  };
}

export async function backfill(app: AppContext, guildId: string, channelId?: string, force?: boolean) {
  const result = await backfillGuild(app, guildId, { channelId, force: force === true });
  return result;
}

export function invite(app: AppContext) {
  const clientId = app.discord.clientId() ?? app.config.discordClientId;
  if (!clientId) {
    throw new UserError("Set DISCORD_CLIENT_ID, or wait until the gateway is connected, to build an invite URL.");
  }
  return {
    url: inviteUrl(clientId),
    clientId,
    permissions: BOT_PERMISSION_NAMES,
    intents: INTENTS,
    scope: ["bot"],
  };
}

export async function status(app: AppContext) {
  const counts = await app.store.counts();
  const rules = await app.store.listRules();
  const bot = app.discord.botUser();
  return {
    version: VERSION,
    transport: app.config.transport,
    mock: app.discord.mode === "mock",
    discord: { connected: app.discord.isReady(), botUserId: bot?.id ?? null, username: bot?.username ?? null },
    autoReply: {
      globalEnabled: app.config.autoReplyEnabled,
      rules: rules.length,
      armedRules: rules.filter((rule) => rule.enabled && !rule.dryRun).length,
    },
    database: { driver: app.store.dialect, ...counts },
    uptimeSeconds: Math.round((Date.now() - app.startedAt) / 1000),
  };
}

export async function purgeGuild(app: AppContext, guildId: string, confirm: boolean) {
  if (confirm !== true) {
    throw new UserError(
      "Refusing to delete stored history. Pass confirm true. This deletes local messages, reactions, and rules for that server. It does not remove the bot from Discord.",
    );
  }
  const result = await app.store.purgeGuild(guildId);
  await app.store.insertAudit({
    guildId,
    channelId: null,
    messageId: null,
    sentMessageId: null,
    action: "purge",
    ruleId: null,
    actor: "mcp",
    dryRun: false,
    success: true,
    result,
  });
  return { guildId, deletedMessages: result.messages };
}

async function assembleReport(
  app: AppContext,
  input: {
    guildId: string;
    channelId?: string;
    from?: string | number;
    to?: string | number;
    includeBots?: boolean;
    includeInactive?: boolean;
  },
) {
  const from = parseTime(input.from);
  const to = parseTime(input.to);
  if (from !== null && to !== null && from >= to) throw new UserError("from must be earlier than to");
  const filter: ActivityFilter = { guildId: input.guildId, channelId: input.channelId ?? null, from, to };
  const parts = await app.store.collectActivity(filter);
  const identities = await app.store.identitiesFor(input.guildId, activityIds(parts));
  const members = mergeActivity(parts, identities, {
    includeBots: input.includeBots === true,
    includeInactive: input.includeInactive === true,
  });
  const guild = await app.store.getGuild(input.guildId);
  const channel = input.channelId ? await app.store.getChannel(input.channelId) : null;
  return buildParticipationReport({
    guildId: input.guildId,
    guildName: guild?.name ?? null,
    channelId: input.channelId ?? null,
    channelName: channel?.name ?? null,
    from,
    to,
    generatedAt: Date.now(),
    includeBots: input.includeBots === true,
    includeInactive: input.includeInactive === true,
    members,
  });
}

function activityIds(parts: ActivityParts): string[] {
  const ids = new Set<string>();
  for (const row of parts.messages) ids.add(row.userId);
  for (const row of parts.threads) ids.add(row.userId);
  for (const row of parts.reactionsGiven) ids.add(row.userId);
  for (const row of parts.reactionsReceived) ids.add(row.userId);
  return [...ids];
}

function requireContent(content: string): string {
  const trimmed = content?.trim() ?? "";
  if (!trimmed) throw new UserError("content is empty");
  if (trimmed.length > 2000) throw new UserError("Discord messages are limited to 2000 characters");
  return trimmed;
}

async function requireStoredChannel(app: AppContext, messageId: string): Promise<string> {
  const message = await app.store.getMessage(messageId);
  if (!message) throw new UserError("channelId is required because that message is not in the local history");
  return message.channelId;
}

function exportDirectory(app: AppContext): string {
  if (app.config.exportDir) return path.resolve(app.config.exportDir);
  const target = resolveDatabaseUrl(app.config.databaseUrl);
  if (target.kind === "sqlite" && target.path !== ":memory:") {
    return path.join(path.dirname(path.resolve(target.path)), "exports");
  }
  return path.resolve("data/exports");
}
