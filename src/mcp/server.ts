import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorMessage } from "../errors.js";
import { VERSION } from "../version.js";
import {
  activitySince,
  addReaction,
  auditLog,
  backfill,
  deleteRule,
  exportReport,
  getThread,
  invite,
  listChannels,
  listGuilds,
  listMembers,
  listRules,
  listThreads,
  participationReport,
  purgeGuild,
  recentMessages,
  replyToMessage,
  searchMessages,
  sendMessage,
  status,
  upsertRule,
} from "./handlers.js";

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const value = await fn();
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    return { content: [{ type: "text", text }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: errorMessage(err) }] };
  }
}

const guildId = z.string().min(1).describe("Discord server id (guild id).");
const channelId = z.string().min(1).describe("Discord channel id. Thread ids are channel ids.");
const optionalChannel = z.string().min(1).optional().describe("Limit to this channel. Threads under it are included.");

export function createMcpServer(app: AppContext): McpServer {
  const server = new McpServer({ name: "discord-mcp", version: VERSION });

  server.registerTool(
    "list_guilds",
    {
      title: "List servers",
      description: "List Discord servers this bot has joined. The bot cannot see servers it was not invited to, and it cannot read direct messages.",
      inputSchema: {
        refresh: z.boolean().optional().describe("Refresh from Discord when the gateway is connected. Defaults to true."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ refresh }) => run(() => listGuilds(app, refresh !== false)),
  );

  server.registerTool(
    "list_channels",
    {
      title: "List channels",
      description: "List channels in a server the bot can see.",
      inputSchema: { guildId },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => run(() => listChannels(app, args.guildId)),
  );

  server.registerTool(
    "list_threads",
    {
      title: "List threads",
      description: "List threads the bot can see in a server, optionally within one parent channel. Includes archived public threads when Discord allows it.",
      inputSchema: { guildId, channelId: optionalChannel },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => run(() => listThreads(app, args.guildId, args.channelId)),
  );

  server.registerTool(
    "list_members",
    {
      title: "List members",
      description: "List members the bot can see. Requires the Server Members intent. Large servers return a page; pass after with the last user id to continue.",
      inputSchema: {
        guildId,
        limit: z.number().int().min(1).max(1000).optional().describe("Page size. Default 100."),
        after: z.string().optional().describe("Return members whose id sorts after this user id."),
        query: z.string().optional().describe("Case-insensitive filter on username or display name."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => run(() => listMembers(app, args.guildId, args.limit, args.after, args.query)),
  );

  server.registerTool(
    "get_recent_messages",
    {
      title: "Recent messages",
      description: "Read recent messages stored for a channel or a whole server. A channel id also includes threads under that channel. Deleted messages are omitted unless includeDeleted is true.",
      inputSchema: {
        guildId: guildId.optional(),
        channelId: channelId.optional(),
        authorId: z.string().optional().describe("Only messages from this user id."),
        limit: z.number().int().min(1).max(200).optional(),
        before: z.union([z.string(), z.number()]).optional().describe("Exclusive upper bound, ISO-8601 or unix time."),
        after: z.union([z.string(), z.number()]).optional().describe("Inclusive lower bound, ISO-8601 or unix time."),
        includeDeleted: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => recentMessages(app, args)),
  );

  server.registerTool(
    "search_messages",
    {
      title: "Search messages",
      description: "Substring search over message text stored locally. This does not search Discord's servers live, and it cannot see messages the bot was not allowed to read.",
      inputSchema: {
        query: z.string().min(2).max(200).describe("Text to find. % and _ are matched literally."),
        guildId: guildId.optional(),
        channelId: channelId.optional(),
        authorId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => searchMessages(app, args)),
  );

  server.registerTool(
    "get_activity_since",
    {
      title: "Activity since a time",
      description:
        "Messages, edits, deletes, reactions, and new threads stored since a timestamp. This is not Discord's unread badge: bots have no per-user read cursor. Pass the timestamp of the last check.",
      inputSchema: {
        since: z.union([z.string(), z.number()]).describe("ISO-8601 or unix time. Activity at or after this instant is included."),
        guildId: guildId.optional(),
        channelId: channelId.optional(),
        limit: z.number().int().min(1).max(200).optional().describe("How many matching messages to return. Counts are not limited by this."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => activitySince(app, args)),
  );

  server.registerTool(
    "get_thread",
    {
      title: "Get a thread",
      description: "Return a thread's metadata and its messages in chronological order.",
      inputSchema: {
        guildId,
        threadId: z.string().min(1).describe("Thread id."),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => run(() => getThread(app, args.guildId, args.threadId, args.limit)),
  );

  server.registerTool(
    "send_message",
    {
      title: "Send a message",
      description:
        "Post a message as the bot. This sends immediately and is written to the audit log. @everyone and @here do not ping unless allowEveryone is true. There is a short per-channel rate limit.",
      inputSchema: {
        channelId,
        content: z.string().min(1).max(2000),
        allowEveryone: z.boolean().optional().describe("Allow @everyone, @here, and role pings. Defaults to false."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => run(() => sendMessage(app, args)),
  );

  server.registerTool(
    "reply_to_message",
    {
      title: "Reply to a message",
      description: "Reply to a specific message as the bot. channelId can be omitted when that message is already in the local history. The reply is audited.",
      inputSchema: {
        messageId: z.string().min(1).describe("The message to reply to."),
        content: z.string().min(1).max(2000),
        channelId: channelId.optional(),
        allowEveryone: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => run(() => replyToMessage(app, args)),
  );

  server.registerTool(
    "add_reaction",
    {
      title: "Add a reaction",
      description: "Add an emoji reaction as the bot. Use a unicode emoji or a custom emoji in <:name:id> form. The reaction is audited.",
      inputSchema: {
        messageId: z.string().min(1),
        emoji: z.string().min(1).max(100),
        channelId: channelId.optional(),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => run(() => addReaction(app, args)),
  );

  server.registerTool(
    "list_auto_reply_rules",
    {
      title: "List auto-reply rules",
      description:
        "List per-server auto-reply rules. Rules are off by default. Nothing is posted unless a rule is enabled, dry-run is off, and the process was started with AUTO_REPLY_ENABLED=true.",
      inputSchema: { guildId: guildId.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => listRules(app, args.guildId)),
  );

  server.registerTool(
    "upsert_auto_reply_rule",
    {
      title: "Create or update an auto-reply rule",
      description:
        "Create or update one auto-reply rule. New rules are disabled and dry-run. Keyword patterns can use | for alternatives. Mention pattern 'bot' matches a mention of this bot. Template placeholders: {{author}}, {{content}}, {{channel_id}}, {{guild_id}}, {{message_id}}. Webhook mode POSTs the message as JSON and expects {\"content\":\"...\"} back; the URL must be https and public. To arm a live rule, set enabled true, dryRun false, and confirmLive true. Live rules still do not post until AUTO_REPLY_ENABLED=true.",
      inputSchema: {
        id: z.string().optional().describe("Existing rule id to update. Omit to create."),
        guildId,
        channelId: z.string().nullable().optional().describe("Limit to this channel or thread. Null means the whole server. A channel rule also matches its threads."),
        name: z.string().min(1).max(80),
        enabled: z.boolean().optional().describe("Defaults to false."),
        dryRun: z.boolean().optional().describe("Defaults to true. Dry-run writes the audit log and does not post."),
        confirmLive: z.boolean().optional().describe("Required the first time a rule is saved with enabled true and dryRun false."),
        triggerType: z.enum(["keyword", "mention", "regex"]),
        pattern: z.string().max(500).describe("Keyword text, mention target, or regex."),
        caseSensitive: z.boolean().optional(),
        wholeWord: z.boolean().optional().describe("Keyword only: match a whole word."),
        responseMode: z.enum(["template", "webhook"]),
        responseTemplate: z.string().max(2000).nullable().optional(),
        webhookUrl: z.string().max(2000).nullable().optional(),
        cooldownSeconds: z.number().int().min(0).max(86400).optional().describe("Per rule and channel. Default 60."),
        ignoreBots: z.boolean().optional().describe("Defaults to true."),
      },
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async (args) => run(() => upsertRule(app, args)),
  );

  server.registerTool(
    "delete_auto_reply_rule",
    {
      title: "Delete an auto-reply rule",
      description: "Delete one auto-reply rule. This does not delete messages already sent.",
      inputSchema: { id: z.string().min(1) },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => run(() => deleteRule(app, args.id)),
  );

  server.registerTool(
    "get_audit_log",
    {
      title: "Audit log",
      description: "Recent actions the bot took or would have taken: manual sends, replies, reactions, auto-replies, dry-runs, and suppressions.",
      inputSchema: {
        guildId: guildId.optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => auditLog(app, args.guildId, args.limit)),
  );

  server.registerTool(
    "participation_report",
    {
      title: "Participation report",
      description:
        "Rank members by messages, replies, threads started, reactions given and received, and active UTC days. Stars are percentiles among people with a score above zero. The window is half-open [from, to). Returns a markdown summary. Use export_participation_report for JSON or CSV.",
      inputSchema: {
        guildId,
        channelId: optionalChannel,
        from: z.union([z.string(), z.number()]).optional().describe("Inclusive start, ISO-8601 or unix time."),
        to: z.union([z.string(), z.number()]).optional().describe("Exclusive end, ISO-8601 or unix time."),
        includeBots: z.boolean().optional().describe("Defaults to false."),
        includeInactive: z.boolean().optional().describe("Include members with no activity. Defaults to false."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => participationReport(app, args)),
  );

  server.registerTool(
    "export_participation_report",
    {
      title: "Export participation report",
      description: "Export a participation report as JSON, CSV, or markdown. Pass saveAs with a file name to also write it under the data exports directory.",
      inputSchema: {
        guildId,
        channelId: optionalChannel,
        from: z.union([z.string(), z.number()]).optional(),
        to: z.union([z.string(), z.number()]).optional(),
        includeBots: z.boolean().optional(),
        includeInactive: z.boolean().optional(),
        format: z.enum(["json", "csv", "markdown"]),
        saveAs: z.string().optional().describe("File name only, such as algorithms.csv. No directories."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => run(() => exportReport(app, args)),
  );

  server.registerTool(
    "backfill_history",
    {
      title: "Backfill history",
      description:
        "Download history the bot is allowed to read into the local database. History already stored is skipped unless force is true. Caps apply (see BACKFILL_MAX_MESSAGES_PER_CHANNEL). Old messages do not trigger auto-replies.",
      inputSchema: {
        guildId,
        channelId: channelId.optional(),
        force: z.boolean().optional().describe("Fetch again even if this channel was already backfilled."),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => run(() => backfill(app, args.guildId, args.channelId, args.force)),
  );

  server.registerTool(
    "get_invite_url",
    {
      title: "Invite URL",
      description: "Build a Discord invite URL for this bot with the minimum permission set. Open it once per server you want the bot to join.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => run(async () => invite(app)),
  );

  server.registerTool(
    "get_status",
    {
      title: "Connector status",
      description: "Gateway connection, database counts, and whether auto-reply is globally enabled. Does not include message content.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => run(() => status(app)),
  );

  server.registerTool(
    "purge_guild_data",
    {
      title: "Purge stored server data",
      description:
        "Delete locally stored messages, reactions, members, rules, and audit rows for one server. Requires confirm true. This does not kick the bot from Discord and does not delete messages already posted.",
      inputSchema: {
        guildId,
        confirm: z.boolean().describe("Must be true to delete the stored history."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => run(() => purgeGuild(app, args.guildId, args.confirm)),
  );

  return server;
}
