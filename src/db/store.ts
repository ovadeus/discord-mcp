import { AsyncLock } from "../lock.js";
import type {
  ActivityFilter,
  ActivityParts,
  AuditEntry,
  AutoReplyRule,
  ChannelSummary,
  ChannelSyncState,
  GuildSummary,
  Identity,
  MemberSummary,
  MessageQuery,
  NewAudit,
  StoredMessage,
  ThreadSummary,
} from "../types.js";
import type { SqlAdapter } from "./adapter.js";
import { bit, flag, jsonParse, jsonString, likePattern, num, str, type SqlValue } from "./rows.js";
import { POSTGRES_STATEMENTS, SCHEMA_VERSION, SQLITE_STATEMENTS } from "./schema.js";

const MESSAGE_COLUMNS = `m.id, m.guild_id, m.channel_id, m.parent_channel_id, m.author_id, m.content,
  m.created_at, m.edited_at, m.deleted_at, m.reply_to_id, m.is_thread_starter, m.author_bot, m.webhook_id,
  u.username AS author_username`;

export class SqlStore {
  private readonly lock = new AsyncLock();

  constructor(private readonly adapter: SqlAdapter) {}

  get dialect(): "sqlite" | "postgres" {
    return this.adapter.dialect;
  }

  migrate(): Promise<void> {
    return this.lock.run(async () => {
      const statements = this.adapter.dialect === "postgres" ? POSTGRES_STATEMENTS : SQLITE_STATEMENTS;
      for (const statement of statements) await this.adapter.exec(statement);
      const existing = await this.adapter.get("SELECT version FROM schema_migrations WHERE version = ?", [SCHEMA_VERSION]);
      if (!existing) {
        await this.adapter.run("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", [
          SCHEMA_VERSION,
          Date.now(),
        ]);
      }
    });
  }

  close(): Promise<void> {
    return this.lock.run(() => this.adapter.close());
  }

  upsertGuild(guild: GuildSummary): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO guilds (id, name, icon, owner_id, member_count, joined_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           icon = excluded.icon,
           owner_id = excluded.owner_id,
           member_count = excluded.member_count,
           joined_at = COALESCE(guilds.joined_at, excluded.joined_at),
           updated_at = excluded.updated_at`,
        [guild.id, guild.name, guild.icon, guild.ownerId, guild.memberCount, guild.joinedAt, Date.now()],
      ),
    );
  }

  upsertChannel(channel: ChannelSummary): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO channels (id, guild_id, name, type, parent_id, topic, position, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           guild_id = excluded.guild_id,
           name = excluded.name,
           type = excluded.type,
           parent_id = excluded.parent_id,
           topic = excluded.topic,
           position = excluded.position,
           updated_at = excluded.updated_at`,
        [
          channel.id,
          channel.guildId,
          channel.name,
          channel.type,
          channel.parentId,
          channel.topic,
          channel.position,
          Date.now(),
        ],
      ),
    );
  }

  upsertThread(thread: ThreadSummary): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO threads (id, guild_id, parent_id, name, owner_id, created_at, archived, message_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           owner_id = COALESCE(excluded.owner_id, threads.owner_id),
           archived = excluded.archived,
           message_count = COALESCE(excluded.message_count, threads.message_count),
           updated_at = excluded.updated_at`,
        [
          thread.id,
          thread.guildId,
          thread.parentId,
          thread.name,
          thread.ownerId,
          thread.createdAt,
          bit(thread.archived),
          thread.messageCount,
          Date.now(),
        ],
      ),
    );
  }

  upsertUser(user: { id: string; username: string; globalName?: string | null; bot: boolean }): Promise<void> {
    return this.lock.run(() => this.writeUser(user));
  }

  upsertMember(member: MemberSummary): Promise<void> {
    return this.lock.run(async () => {
      await this.writeUser({
        id: member.userId,
        username: member.username,
        globalName: member.displayName,
        bot: member.bot,
      });
      await this.adapter.run(
        `INSERT INTO members (guild_id, user_id, username, display_name, bot, joined_at, left_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET
           username = excluded.username,
           display_name = excluded.display_name,
           bot = excluded.bot,
           joined_at = COALESCE(members.joined_at, excluded.joined_at),
           left_at = excluded.left_at,
           updated_at = excluded.updated_at`,
        [
          member.guildId,
          member.userId,
          member.username,
          member.displayName,
          bit(member.bot),
          member.joinedAt,
          member.leftAt ?? null,
          Date.now(),
        ],
      );
    });
  }

  upsertMessage(message: StoredMessage): Promise<void> {
    return this.lock.run(() => this.writeMessage(message));
  }

  markMessagesDeleted(ids: string[], deletedAt: number): Promise<void> {
    return this.lock.run(async () => {
      for (const id of ids) {
        await this.adapter.run("UPDATE messages SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ?", [deletedAt, id]);
      }
    });
  }

  upsertReaction(reaction: {
    messageId: string;
    guildId: string;
    channelId: string;
    parentChannelId: string | null;
    userId: string;
    emoji: string;
    createdAt: number;
    removedAt: number | null;
  }): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO reactions (message_id, guild_id, channel_id, parent_channel_id, user_id, emoji, created_at, removed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(message_id, user_id, emoji) DO UPDATE SET
           removed_at = excluded.removed_at,
           created_at = CASE WHEN excluded.removed_at IS NULL THEN excluded.created_at ELSE reactions.created_at END`,
        [
          reaction.messageId,
          reaction.guildId,
          reaction.channelId,
          reaction.parentChannelId,
          reaction.userId,
          reaction.emoji,
          reaction.createdAt,
          reaction.removedAt,
        ],
      ),
    );
  }

  getMessage(id: string): Promise<StoredMessage | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get(
        `SELECT ${MESSAGE_COLUMNS} FROM messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.id = ?`,
        [id],
      );
      return row ? mapMessage(row) : null;
    });
  }

  listMessages(query: MessageQuery): Promise<StoredMessage[]> {
    return this.lock.run(async () => {
      const { where, params } = messageFilter(query);
      const direction = query.order === "asc" ? "ASC" : "DESC";
      const rows = await this.adapter.all(
        `SELECT ${MESSAGE_COLUMNS} FROM messages m LEFT JOIN users u ON u.id = m.author_id
         WHERE ${where} ORDER BY m.created_at ${direction} LIMIT ?`,
        [...params, query.limit],
      );
      return rows.map(mapMessage);
    });
  }

  searchMessages(query: MessageQuery & { text: string }): Promise<StoredMessage[]> {
    return this.lock.run(async () => {
      const { where, params } = messageFilter(query);
      const like = this.adapter.dialect === "postgres" ? "m.content ILIKE ? ESCAPE '!'" : "m.content LIKE ? ESCAPE '!'";
      const rows = await this.adapter.all(
        `SELECT ${MESSAGE_COLUMNS} FROM messages m LEFT JOIN users u ON u.id = m.author_id
         WHERE ${where} AND ${like} ORDER BY m.created_at DESC LIMIT ?`,
        [...params, likePattern(query.text), query.limit],
      );
      return rows.map(mapMessage);
    });
  }

  async activitySince(input: {
    guildId?: string | null;
    channelId?: string | null;
    since: number;
    limit: number;
  }): Promise<{
    counts: { messages: number; edits: number; deletes: number; reactions: number; threads: number };
    byChannel: Array<{ channelId: string; messages: number; edits: number; deletes: number }>;
    messages: StoredMessage[];
  }> {
    return this.lock.run(async () => {
      const plain = scopeFilter("", input.guildId, input.channelId);
      const aliased = scopeFilter("m", input.guildId, input.channelId);
      const clause = plain.where;
      const params = plain.params;
      const since = input.since;
      const messages = num(
        (await this.adapter.get(
          `SELECT COUNT(*) AS n FROM messages WHERE ${clause} AND deleted_at IS NULL AND created_at >= ?`,
          [...params, since],
        ))?.n,
      );
      const edits = num(
        (await this.adapter.get(
          `SELECT COUNT(*) AS n FROM messages WHERE ${clause} AND edited_at >= ? AND created_at < ?`,
          [...params, since, since],
        ))?.n,
      );
      const deletes = num(
        (await this.adapter.get(
          `SELECT COUNT(*) AS n FROM messages WHERE ${clause} AND deleted_at >= ?`,
          [...params, since],
        ))?.n,
      );
      const reactions = num(
        (await this.adapter.get(
          `SELECT COUNT(*) AS n FROM reactions WHERE ${clause} AND (created_at >= ? OR removed_at >= ?)`,
          [...params, since, since],
        ))?.n,
      );
      const threadWhere: string[] = ["1=1"];
      const threadParams: SqlValue[] = [];
      if (input.guildId) {
        threadWhere.push("guild_id = ?");
        threadParams.push(input.guildId);
      }
      if (input.channelId) {
        threadWhere.push("(parent_id = ? OR id = ?)");
        threadParams.push(input.channelId, input.channelId);
      }
      const threads = num(
        (await this.adapter.get(
          `SELECT COUNT(*) AS n FROM threads WHERE ${threadWhere.join(" AND ")} AND created_at >= ?`,
          [...threadParams, since],
        ))?.n,
      );
      const grouped = await this.adapter.all(
        `SELECT channel_id,
            SUM(CASE WHEN deleted_at IS NULL AND created_at >= ? THEN 1 ELSE 0 END) AS message_count,
            SUM(CASE WHEN edited_at >= ? AND created_at < ? THEN 1 ELSE 0 END) AS edits,
            SUM(CASE WHEN deleted_at >= ? THEN 1 ELSE 0 END) AS deletes
         FROM messages
         WHERE ${clause} AND (created_at >= ? OR edited_at >= ? OR deleted_at >= ?)
         GROUP BY channel_id
         ORDER BY message_count DESC`,
        [since, since, since, since, ...params, since, since, since],
      );
      const rows = await this.adapter.all(
        `SELECT ${MESSAGE_COLUMNS} FROM messages m LEFT JOIN users u ON u.id = m.author_id
         WHERE ${aliased.where}
           AND (m.created_at >= ? OR m.edited_at >= ? OR m.deleted_at >= ?)
         ORDER BY m.created_at DESC LIMIT ?`,
        [...aliased.params, since, since, since, input.limit],
      );
      return {
        counts: { messages, edits, deletes, reactions, threads },
        byChannel: grouped.map((row) => ({
          channelId: str(row.channel_id) ?? "",
          messages: num(row.message_count),
          edits: num(row.edits),
          deletes: num(row.deletes),
        })),
        messages: rows.map(mapMessage),
      };
    });
  }

  listGuilds(): Promise<GuildSummary[]> {
    return this.lock.run(async () => {
      const rows = await this.adapter.all("SELECT * FROM guilds ORDER BY name");
      return rows.map(mapGuild);
    });
  }

  getGuild(id: string): Promise<GuildSummary | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get("SELECT * FROM guilds WHERE id = ?", [id]);
      return row ? mapGuild(row) : null;
    });
  }

  listChannels(guildId: string): Promise<ChannelSummary[]> {
    return this.lock.run(async () => {
      const rows = await this.adapter.all("SELECT * FROM channels WHERE guild_id = ? ORDER BY position, name", [guildId]);
      return rows.map(mapChannel);
    });
  }

  getChannel(id: string): Promise<ChannelSummary | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get("SELECT * FROM channels WHERE id = ?", [id]);
      return row ? mapChannel(row) : null;
    });
  }

  listThreads(guildId: string, channelId?: string | null): Promise<ThreadSummary[]> {
    return this.lock.run(async () => {
      const rows = channelId
        ? await this.adapter.all(
            "SELECT * FROM threads WHERE guild_id = ? AND parent_id = ? ORDER BY created_at DESC",
            [guildId, channelId],
          )
        : await this.adapter.all("SELECT * FROM threads WHERE guild_id = ? ORDER BY created_at DESC", [guildId]);
      return rows.map(mapThread);
    });
  }

  getThread(id: string): Promise<ThreadSummary | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get("SELECT * FROM threads WHERE id = ?", [id]);
      return row ? mapThread(row) : null;
    });
  }

  listMembers(guildId: string, limit: number): Promise<MemberSummary[]> {
    return this.lock.run(async () => {
      const rows = await this.adapter.all(
        "SELECT * FROM members WHERE guild_id = ? ORDER BY username LIMIT ?",
        [guildId, limit],
      );
      return rows.map(mapMember);
    });
  }

  collectActivity(filter: ActivityFilter): Promise<ActivityParts> {
    return this.lock.run(async () => {
      const time = ["(? IS NULL OR created_at >= ?)", "(? IS NULL OR created_at < ?)"];
      const timeParams: SqlValue[] = [filter.from, filter.from, filter.to, filter.to];
      const channelParams: SqlValue[] = [filter.channelId, filter.channelId, filter.channelId];
      const messages = await this.adapter.all(
        `SELECT author_id AS user_id,
            COUNT(*) AS messages,
            SUM(CASE WHEN reply_to_id IS NOT NULL AND reply_to_id != '' THEN 1 ELSE 0 END) AS replies,
            COUNT(DISTINCT (created_at / 86400000)) AS active_days
         FROM messages
         WHERE deleted_at IS NULL AND guild_id = ?
           AND ${time[0]} AND ${time[1]}
           AND (? IS NULL OR channel_id = ? OR parent_channel_id = ?)
         GROUP BY author_id`,
        [filter.guildId, ...timeParams, ...channelParams],
      );
      const threads = await this.adapter.all(
        `SELECT owner_id AS user_id, COUNT(*) AS threads_started
         FROM threads
         WHERE guild_id = ? AND owner_id IS NOT NULL
           AND ${time[0]} AND ${time[1]}
           AND (? IS NULL OR parent_id = ? OR id = ?)
         GROUP BY owner_id`,
        [filter.guildId, ...timeParams, ...channelParams],
      );
      const given = await this.adapter.all(
        `SELECT user_id, COUNT(*) AS reactions_given
         FROM reactions
         WHERE guild_id = ? AND removed_at IS NULL
           AND ${time[0]} AND ${time[1]}
           AND (? IS NULL OR channel_id = ? OR parent_channel_id = ?)
         GROUP BY user_id`,
        [filter.guildId, ...timeParams, ...channelParams],
      );
      const received = await this.adapter.all(
        `SELECT m.author_id AS user_id, COUNT(*) AS reactions_received
         FROM reactions r
         JOIN messages m ON m.id = r.message_id
         WHERE r.guild_id = ? AND r.removed_at IS NULL AND m.deleted_at IS NULL
           AND (? IS NULL OR r.created_at >= ?)
           AND (? IS NULL OR r.created_at < ?)
           AND (? IS NULL OR r.channel_id = ? OR r.parent_channel_id = ?)
         GROUP BY m.author_id`,
        [filter.guildId, filter.from, filter.from, filter.to, filter.to, ...channelParams],
      );
      return {
        messages: messages.map((row) => ({
          userId: str(row.user_id) ?? "",
          messages: num(row.messages),
          replies: num(row.replies),
          activeDays: num(row.active_days),
        })),
        threads: threads.map((row) => ({
          userId: str(row.user_id) ?? "",
          threadsStarted: num(row.threads_started),
        })),
        reactionsGiven: given.map((row) => ({
          userId: str(row.user_id) ?? "",
          reactionsGiven: num(row.reactions_given),
        })),
        reactionsReceived: received.map((row) => ({
          userId: str(row.user_id) ?? "",
          reactionsReceived: num(row.reactions_received),
        })),
      };
    });
  }

  identitiesFor(guildId: string, userIds: string[]): Promise<Identity[]> {
    return this.lock.run(() => this.readIdentities(guildId, userIds));
  }

  listRules(guildId?: string | null): Promise<AutoReplyRule[]> {
    return this.lock.run(async () => {
      const rows = guildId
        ? await this.adapter.all("SELECT * FROM rules WHERE guild_id = ? ORDER BY created_at, id", [guildId])
        : await this.adapter.all("SELECT * FROM rules ORDER BY created_at, id");
      return rows.map(mapRule);
    });
  }

  getRule(id: string): Promise<AutoReplyRule | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get("SELECT * FROM rules WHERE id = ?", [id]);
      return row ? mapRule(row) : null;
    });
  }

  upsertRule(rule: AutoReplyRule): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO rules (
           id, guild_id, channel_id, name, enabled, dry_run, trigger_type, pattern, case_sensitive, whole_word,
           response_mode, response_template, webhook_url, cooldown_seconds, ignore_bots, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           channel_id = excluded.channel_id,
           name = excluded.name,
           enabled = excluded.enabled,
           dry_run = excluded.dry_run,
           trigger_type = excluded.trigger_type,
           pattern = excluded.pattern,
           case_sensitive = excluded.case_sensitive,
           whole_word = excluded.whole_word,
           response_mode = excluded.response_mode,
           response_template = excluded.response_template,
           webhook_url = excluded.webhook_url,
           cooldown_seconds = excluded.cooldown_seconds,
           ignore_bots = excluded.ignore_bots,
           updated_at = excluded.updated_at`,
        [
          rule.id,
          rule.guildId,
          rule.channelId,
          rule.name,
          bit(rule.enabled),
          bit(rule.dryRun),
          rule.triggerType,
          rule.pattern,
          bit(rule.caseSensitive),
          bit(rule.wholeWord),
          rule.responseMode,
          rule.responseTemplate,
          rule.webhookUrl,
          rule.cooldownSeconds,
          bit(rule.ignoreBots),
          rule.createdAt,
          rule.updatedAt,
        ],
      ),
    );
  }

  deleteRule(id: string): Promise<boolean> {
    return this.lock.run(async () => {
      const existing = await this.adapter.get("SELECT id FROM rules WHERE id = ?", [id]);
      if (!existing) return false;
      await this.adapter.run("DELETE FROM rules WHERE id = ?", [id]);
      return true;
    });
  }

  insertAudit(entry: NewAudit): Promise<number> {
    return this.lock.run(async () => {
      const row = await this.adapter.get(
        `INSERT INTO audit_log (
           created_at, guild_id, channel_id, message_id, sent_message_id, action, rule_id, actor,
           dry_run, success, request_json, result_json, error
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        [
          entry.createdAt ?? Date.now(),
          entry.guildId,
          entry.channelId,
          entry.messageId,
          entry.sentMessageId,
          entry.action,
          entry.ruleId,
          entry.actor,
          bit(entry.dryRun),
          bit(entry.success),
          jsonString(entry.request ?? null),
          jsonString(entry.result ?? null),
          entry.error ?? null,
        ],
      );
      return num(row?.id);
    });
  }

  listAudit(input: { guildId?: string | null; limit: number }): Promise<AuditEntry[]> {
    return this.lock.run(async () => {
      const rows = input.guildId
        ? await this.adapter.all("SELECT * FROM audit_log WHERE guild_id = ? ORDER BY id DESC LIMIT ?", [
            input.guildId,
            input.limit,
          ])
        : await this.adapter.all("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", [input.limit]);
      return rows.map(mapAudit);
    });
  }

  lastRuleFireAt(ruleId: string, channelId: string): Promise<number | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get(
        `SELECT MAX(created_at) AS created_at FROM audit_log
         WHERE rule_id = ? AND channel_id = ?
           AND action IN ('auto_reply', 'auto_reply_dry_run', 'auto_reply_suppressed', 'auto_reply_empty')`,
        [ruleId, channelId],
      );
      if (!row || row.created_at === null || row.created_at === undefined) return null;
      return num(row.created_at);
    });
  }

  getChannelSync(channelId: string): Promise<ChannelSyncState | null> {
    return this.lock.run(async () => {
      const row = await this.adapter.get("SELECT * FROM channel_sync WHERE channel_id = ?", [channelId]);
      return row ? mapChannelSync(row) : null;
    });
  }

  markChannelSync(state: ChannelSyncState): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO channel_sync (channel_id, guild_id, backfilled_at, message_count, truncated, last_error)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           backfilled_at = excluded.backfilled_at,
           message_count = excluded.message_count,
           truncated = excluded.truncated,
           last_error = excluded.last_error`,
        [state.channelId, state.guildId, state.backfilledAt, state.messageCount, bit(state.truncated), state.lastError],
      ),
    );
  }

  markGuildSync(input: {
    guildId: string;
    startedAt?: number | null;
    finishedAt?: number | null;
    messagesStored: number;
    lastError: string | null;
  }): Promise<void> {
    return this.lock.run(() =>
      this.adapter.run(
        `INSERT INTO guild_sync (guild_id, backfill_started_at, backfill_finished_at, messages_stored, last_error)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET
           backfill_started_at = COALESCE(excluded.backfill_started_at, guild_sync.backfill_started_at),
           backfill_finished_at = excluded.backfill_finished_at,
           messages_stored = excluded.messages_stored,
           last_error = excluded.last_error`,
        [input.guildId, input.startedAt ?? null, input.finishedAt ?? null, input.messagesStored, input.lastError],
      ),
    );
  }

  counts(): Promise<{ guilds: number; channels: number; messages: number; reactions: number; rules: number; audits: number }> {
    return this.lock.run(async () => {
      const row = await this.adapter.get(
        `SELECT
           (SELECT COUNT(*) FROM guilds) AS guilds,
           (SELECT COUNT(*) FROM channels) AS channels,
           (SELECT COUNT(*) FROM messages) AS messages,
           (SELECT COUNT(*) FROM reactions) AS reactions,
           (SELECT COUNT(*) FROM rules) AS rules,
           (SELECT COUNT(*) FROM audit_log) AS audits`,
      );
      return {
        guilds: num(row?.guilds),
        channels: num(row?.channels),
        messages: num(row?.messages),
        reactions: num(row?.reactions),
        rules: num(row?.rules),
        audits: num(row?.audits),
      };
    });
  }

  purgeGuild(guildId: string): Promise<{ messages: number }> {
    return this.lock.run(() =>
      this.adapter.transaction(async () => {
        const messages = num((await this.adapter.get("SELECT COUNT(*) AS n FROM messages WHERE guild_id = ?", [guildId]))?.n);
        await this.adapter.run("DELETE FROM reactions WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM messages WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM threads WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM channel_sync WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM channels WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM members WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM rules WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM audit_log WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM guild_sync WHERE guild_id = ?", [guildId]);
        await this.adapter.run("DELETE FROM guilds WHERE id = ?", [guildId]);
        return { messages };
      }),
    );
  }

  private async writeUser(user: { id: string; username: string; globalName?: string | null; bot: boolean }): Promise<void> {
    await this.adapter.run(
      `INSERT INTO users (id, username, global_name, bot, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         username = excluded.username,
         global_name = COALESCE(excluded.global_name, users.global_name),
         bot = excluded.bot,
         updated_at = excluded.updated_at`,
      [user.id, user.username, user.globalName ?? null, bit(user.bot), Date.now()],
    );
  }

  private async writeMessage(message: StoredMessage): Promise<void> {
    await this.adapter.run(
      `INSERT INTO messages (
         id, guild_id, channel_id, parent_channel_id, author_id, content, created_at, edited_at, deleted_at,
         reply_to_id, is_thread_starter, author_bot, webhook_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         content = excluded.content,
         edited_at = COALESCE(excluded.edited_at, messages.edited_at),
         deleted_at = COALESCE(messages.deleted_at, excluded.deleted_at),
         reply_to_id = COALESCE(excluded.reply_to_id, messages.reply_to_id),
         is_thread_starter = CASE WHEN excluded.is_thread_starter = 1 THEN 1 ELSE messages.is_thread_starter END,
         author_bot = excluded.author_bot,
         webhook_id = COALESCE(excluded.webhook_id, messages.webhook_id)`,
      [
        message.id,
        message.guildId,
        message.channelId,
        message.parentChannelId,
        message.authorId,
        message.content.slice(0, 8000),
        message.createdAt,
        message.editedAt,
        message.deletedAt,
        message.replyToId,
        bit(message.isThreadStarter),
        bit(message.authorBot),
        message.webhookId,
      ],
    );
  }

  private async readIdentities(guildId: string, userIds: string[]): Promise<Identity[]> {
    const members = await this.adapter.all("SELECT * FROM members WHERE guild_id = ?", [guildId]);
    const memberById = new Map(members.map((row) => [str(row.user_id) ?? "", row]));
    const ids = new Set<string>([...memberById.keys(), ...userIds].filter((id) => id.length > 0));
    const users = new Map<string, Record<string, unknown>>();
    const list = [...ids];
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const marks = chunk.map(() => "?").join(", ");
      const rows = await this.adapter.all(`SELECT * FROM users WHERE id IN (${marks})`, chunk);
      for (const row of rows) users.set(str(row.id) ?? "", row);
    }
    return [...ids].map((userId) => {
      const member = memberById.get(userId);
      const user = users.get(userId);
      return {
        userId,
        username: str(member?.username) ?? str(user?.username) ?? userId,
        displayName: str(member?.display_name) ?? str(user?.global_name),
        bot: flag(member?.bot) || flag(user?.bot),
      };
    });
  }
}

function scopeFilter(
  alias: string,
  guildId?: string | null,
  channelId?: string | null,
): { where: string; params: SqlValue[] } {
  const prefix = alias ? `${alias}.` : "";
  const where: string[] = ["1=1"];
  const params: SqlValue[] = [];
  if (guildId) {
    where.push(`${prefix}guild_id = ?`);
    params.push(guildId);
  }
  if (channelId) {
    where.push(`(${prefix}channel_id = ? OR ${prefix}parent_channel_id = ?)`);
    params.push(channelId, channelId);
  }
  return { where: where.join(" AND "), params };
}

function messageFilter(query: MessageQuery): { where: string; params: SqlValue[] } {
  const where: string[] = ["1=1"];
  const params: SqlValue[] = [];
  if (query.guildId) {
    where.push("m.guild_id = ?");
    params.push(query.guildId);
  }
  if (query.channelId) {
    where.push("(m.channel_id = ? OR m.parent_channel_id = ?)");
    params.push(query.channelId, query.channelId);
  }
  if (query.authorId) {
    where.push("m.author_id = ?");
    params.push(query.authorId);
  }
  if (!query.includeDeleted) where.push("m.deleted_at IS NULL");
  if (query.after !== undefined && query.after !== null) {
    where.push("m.created_at >= ?");
    params.push(query.after);
  }
  if (query.before !== undefined && query.before !== null) {
    where.push("m.created_at < ?");
    params.push(query.before);
  }
  return { where: where.join(" AND "), params };
}

function mapGuild(row: Record<string, unknown>): GuildSummary {
  return {
    id: str(row.id) ?? "",
    name: str(row.name) ?? "",
    icon: str(row.icon),
    ownerId: str(row.owner_id),
    memberCount: row.member_count === null || row.member_count === undefined ? null : num(row.member_count),
    joinedAt: row.joined_at === null || row.joined_at === undefined ? null : num(row.joined_at),
  };
}

function mapChannel(row: Record<string, unknown>): ChannelSummary {
  return {
    id: str(row.id) ?? "",
    guildId: str(row.guild_id) ?? "",
    name: str(row.name) ?? "",
    type: str(row.type) ?? "unknown",
    parentId: str(row.parent_id),
    topic: str(row.topic),
    position: row.position === null || row.position === undefined ? null : num(row.position),
  };
}

function mapThread(row: Record<string, unknown>): ThreadSummary {
  return {
    id: str(row.id) ?? "",
    guildId: str(row.guild_id) ?? "",
    parentId: str(row.parent_id) ?? "",
    name: str(row.name) ?? "",
    ownerId: str(row.owner_id),
    createdAt: row.created_at === null || row.created_at === undefined ? null : num(row.created_at),
    archived: flag(row.archived),
    messageCount: row.message_count === null || row.message_count === undefined ? null : num(row.message_count),
  };
}

function mapMember(row: Record<string, unknown>): MemberSummary {
  return {
    guildId: str(row.guild_id) ?? "",
    userId: str(row.user_id) ?? "",
    username: str(row.username) ?? "",
    displayName: str(row.display_name),
    bot: flag(row.bot),
    joinedAt: row.joined_at === null || row.joined_at === undefined ? null : num(row.joined_at),
    leftAt: row.left_at === null || row.left_at === undefined ? null : num(row.left_at),
  };
}

function mapMessage(row: Record<string, unknown>): StoredMessage {
  return {
    id: str(row.id) ?? "",
    guildId: str(row.guild_id) ?? "",
    channelId: str(row.channel_id) ?? "",
    parentChannelId: str(row.parent_channel_id),
    authorId: str(row.author_id) ?? "",
    authorUsername: str(row.author_username),
    authorBot: flag(row.author_bot),
    content: str(row.content) ?? "",
    createdAt: num(row.created_at),
    editedAt: row.edited_at === null || row.edited_at === undefined ? null : num(row.edited_at),
    deletedAt: row.deleted_at === null || row.deleted_at === undefined ? null : num(row.deleted_at),
    replyToId: str(row.reply_to_id),
    isThreadStarter: flag(row.is_thread_starter),
    webhookId: str(row.webhook_id),
  };
}

function mapRule(row: Record<string, unknown>): AutoReplyRule {
  const trigger = str(row.trigger_type);
  const mode = str(row.response_mode);
  return {
    id: str(row.id) ?? "",
    guildId: str(row.guild_id) ?? "",
    channelId: str(row.channel_id),
    name: str(row.name) ?? "",
    enabled: flag(row.enabled),
    dryRun: flag(row.dry_run),
    triggerType: trigger === "mention" || trigger === "regex" ? trigger : "keyword",
    pattern: str(row.pattern) ?? "",
    caseSensitive: flag(row.case_sensitive),
    wholeWord: flag(row.whole_word),
    responseMode: mode === "webhook" ? "webhook" : "template",
    responseTemplate: str(row.response_template),
    webhookUrl: str(row.webhook_url),
    cooldownSeconds: num(row.cooldown_seconds),
    ignoreBots: flag(row.ignore_bots),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

function mapAudit(row: Record<string, unknown>): AuditEntry {
  return {
    id: num(row.id),
    createdAt: num(row.created_at),
    guildId: str(row.guild_id),
    channelId: str(row.channel_id),
    messageId: str(row.message_id),
    sentMessageId: str(row.sent_message_id),
    action: str(row.action) ?? "",
    ruleId: str(row.rule_id),
    actor: str(row.actor) ?? "",
    dryRun: flag(row.dry_run),
    success: flag(row.success),
    request: jsonParse(row.request_json),
    result: jsonParse(row.result_json),
    error: str(row.error),
  };
}

function mapChannelSync(row: Record<string, unknown>): ChannelSyncState {
  return {
    channelId: str(row.channel_id) ?? "",
    guildId: str(row.guild_id) ?? "",
    backfilledAt: row.backfilled_at === null || row.backfilled_at === undefined ? null : num(row.backfilled_at),
    messageCount: num(row.message_count),
    truncated: flag(row.truncated),
    lastError: str(row.last_error),
  };
}

export type Store = SqlStore;
