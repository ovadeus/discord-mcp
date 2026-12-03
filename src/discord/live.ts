import {
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  type AnyThreadChannel,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type Message,
  type PartialGuildMember,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  type User,
} from "discord.js";
import { errorMessage, UserError } from "../errors.js";
import type { Logger } from "../logger.js";
import type { ChannelSummary, GuildSummary, InboundMessage, MemberSummary, ThreadSummary } from "../types.js";
import type { DiscordApi } from "./api.js";
import { emojiKey } from "./emoji.js";
import { inviteUrl } from "./permissions.js";

export interface ReactionEvent {
  messageId: string;
  guildId: string;
  channelId: string;
  parentChannelId: string | null;
  userId: string;
  emoji: string;
  createdAt: number;
  removed: boolean;
}

export interface LiveHandlers {
  onReady(bot: { id: string; username: string }): Promise<void> | void;
  onGuild(guild: GuildSummary): Promise<void> | void;
  onChannel(channel: ChannelSummary): Promise<void> | void;
  onThread(thread: ThreadSummary): Promise<void> | void;
  onMember(member: MemberSummary): Promise<void> | void;
  onMessage(message: InboundMessage): Promise<void> | void;
  onMessageEdit(message: InboundMessage): Promise<void> | void;
  onMessageDelete(input: { ids: string[]; guildId: string | null }): Promise<void> | void;
  onReaction(event: ReactionEvent): Promise<void> | void;
}

const noopHandlers: LiveHandlers = {
  onReady: () => undefined,
  onGuild: () => undefined,
  onChannel: () => undefined,
  onThread: () => undefined,
  onMember: () => undefined,
  onMessage: () => undefined,
  onMessageEdit: () => undefined,
  onMessageDelete: () => undefined,
  onReaction: () => undefined,
};

export class LiveDiscord implements DiscordApi {
  readonly mode = "live" as const;
  private readonly client: Client;
  private handlers: LiveHandlers = noopHandlers;
  private started = false;

  constructor(
    private readonly token: string,
    private readonly log: Logger,
    private readonly clientIdHint: string | null,
  ) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
      ],
      partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.GuildMember, Partials.User],
    });
  }

  setHandlers(handlers: LiveHandlers): void {
    this.handlers = handlers;
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.bind();
    await this.client.login(this.token);
  }

  async stop(): Promise<void> {
    this.client.destroy();
  }

  isReady(): boolean {
    return this.client.isReady();
  }

  botUser(): { id: string; username: string } | null {
    const user = this.client.user;
    if (!user) return null;
    return { id: user.id, username: user.username };
  }

  clientId(): string | null {
    return this.client.user?.id ?? this.client.application?.id ?? this.clientIdHint;
  }

  invite(): string | null {
    const id = this.clientId();
    return id ? inviteUrl(id) : null;
  }

  async listGuilds(): Promise<GuildSummary[]> {
    this.requireReady();
    return [...this.client.guilds.cache.values()].map(mapGuild);
  }

  async listChannels(guildId: string): Promise<ChannelSummary[]> {
    const guild = await this.guild(guildId);
    const channels = await guild.channels.fetch();
    const result: ChannelSummary[] = [];
    for (const channel of channels.values()) {
      if (!channel || channel.isThread()) continue;
      result.push(mapChannel(channel));
    }
    return result;
  }

  async listThreads(guildId: string, channelId?: string): Promise<ThreadSummary[]> {
    const guild = await this.guild(guildId);
    const parents = channelId
      ? [await guild.channels.fetch(channelId)].filter((channel): channel is GuildBasedChannel => Boolean(channel))
      : [...guild.channels.cache.values()];
    const threads: ThreadSummary[] = [];
    const seen = new Set<string>();
    for (const parent of parents) {
      if (!parent || parent.isThread() || !("threads" in parent)) continue;
      const manager = parent.threads;
      const active = await manager.fetchActive();
      for (const thread of active.threads.values()) remember(threads, seen, mapThread(thread));
      try {
        const archived = await manager.fetchArchived({ type: "public", limit: 50 });
        for (const thread of archived.threads.values()) remember(threads, seen, mapThread(thread));
      } catch (err) {
        this.log.warn("archived threads unavailable", { channelId: parent.id, error: errorMessage(err) });
      }
    }
    return threads;
  }

  async listMembers(guildId: string, opts: { limit: number; after?: string; query?: string }): Promise<MemberSummary[]> {
    const guild = await this.guild(guildId);
    const limit = Math.min(Math.max(opts.limit, 1), 1000);
    const query = opts.query?.toLowerCase();
    let members: GuildMember[];
    if ((guild.memberCount ?? 0) <= 2000) {
      await guild.members.fetch();
      members = [...guild.members.cache.values()];
      if (query) {
        members = members.filter((member) => {
          const display = member.displayName?.toLowerCase() ?? "";
          return member.user.username.toLowerCase().includes(query) || display.includes(query) || member.id === opts.query;
        });
      }
      members.sort((a, b) => compareIds(a.id, b.id));
      if (opts.after) members = members.filter((member) => compareIds(member.id, opts.after!) > 0);
      members = members.slice(0, limit);
    } else {
      const page = await guild.members.list({ limit, after: opts.after, cache: false });
      members = [...page.values()];
      if (query) {
        members = members.filter((member) => member.user.username.toLowerCase().includes(query) || member.id === opts.query);
      }
    }
    return members.map(mapMember);
  }

  async fetchMessages(channelId: string, opts: { limit: number; before?: string }): Promise<InboundMessage[]> {
    const channel = await this.textChannel(channelId);
    this.assertReadable(channel);
    const fetched = await channel.messages.fetch({ limit: opts.limit, before: opts.before });
    return [...fetched.values()]
      .sort((a, b) => b.createdTimestamp - a.createdTimestamp)
      .map(mapInbound)
      .filter((message): message is InboundMessage => message !== null);
  }

  async fetchReactions(channelId: string, messageId: string): Promise<Array<{ emoji: string; userId: string }>> {
    const channel = await this.textChannel(channelId);
    const message = await channel.messages.fetch(messageId);
    const found: Array<{ emoji: string; userId: string }> = [];
    for (const reaction of message.reactions.cache.values()) {
      try {
        const users = await reaction.users.fetch({ limit: 25 });
        for (const user of users.values()) found.push({ emoji: emojiKey(reaction.emoji), userId: user.id });
      } catch (err) {
        this.log.warn("reaction users unavailable", { messageId, error: errorMessage(err) });
      }
    }
    return found;
  }

  async sendMessage(input: { channelId: string; content: string; replyToId?: string; allowEveryone?: boolean }): Promise<InboundMessage> {
    const channel = await this.textChannel(input.channelId);
    const sent = await channel.send({
      content: input.content,
      allowedMentions: input.allowEveryone ? { parse: ["users", "roles", "everyone"] } : { parse: ["users"] },
      reply: input.replyToId ? { messageReference: input.replyToId, failIfNotExists: false } : undefined,
    });
    const mapped = mapInbound(sent);
    if (!mapped) throw new UserError("Discord accepted the message, but it was not in a server channel");
    return mapped;
  }

  async addReaction(input: { channelId: string; messageId: string; emoji: string }): Promise<void> {
    const channel = await this.textChannel(input.channelId);
    const message = await channel.messages.fetch(input.messageId);
    await message.react(input.emoji);
  }

  private bind(): void {
    const client = this.client;
    client.once(Events.ClientReady, (ready) => {
      void this.safe(() => this.handlers.onReady({ id: ready.user.id, username: ready.user.username }));
      for (const guild of ready.guilds.cache.values()) {
        void this.safe(() => this.handlers.onGuild(mapGuild(guild)));
      }
    });
    client.on(Events.GuildCreate, (guild) => {
      void this.safe(() => this.handlers.onGuild(mapGuild(guild)));
    });
    client.on(Events.ChannelCreate, (channel) => {
      if (!channel.isDMBased() && !channel.isThread()) {
        void this.safe(() => this.handlers.onChannel(mapChannel(channel)));
      }
    });
    client.on(Events.ChannelUpdate, (_old, channel) => {
      if (!channel.isDMBased() && !channel.isThread()) {
        void this.safe(() => this.handlers.onChannel(mapChannel(channel)));
      }
    });
    client.on(Events.ThreadCreate, (thread) => {
      const mapped = mapThread(thread);
      if (mapped) void this.safe(() => this.handlers.onThread(mapped));
    });
    client.on(Events.ThreadUpdate, (_old, thread) => {
      const mapped = mapThread(thread);
      if (mapped) void this.safe(() => this.handlers.onThread(mapped));
    });
    client.on(Events.GuildMemberAdd, (member) => {
      void this.safe(() => this.handlers.onMember(mapMember(member)));
    });
    client.on(Events.GuildMemberUpdate, (_old, member) => {
      void this.safe(() => this.handlers.onMember(mapMember(member)));
    });
    client.on(Events.GuildMemberRemove, (member) => {
      void this.safe(() => this.handlers.onMember(mapMember(member, Date.now())));
    });
    client.on(Events.MessageCreate, (message) => {
      void this.consumeMessage(message, false);
    });
    client.on(Events.MessageUpdate, (_old, message) => {
      void this.consumeMessage(message, true);
    });
    client.on(Events.MessageDelete, (message) => {
      void this.safe(() => this.handlers.onMessageDelete({ ids: [message.id], guildId: message.guildId }));
    });
    client.on(Events.MessageBulkDelete, (messages, channel) => {
      const guildId = "guildId" in channel ? (channel.guildId ?? null) : null;
      void this.safe(() => this.handlers.onMessageDelete({ ids: [...messages.keys()], guildId }));
    });
    client.on(Events.MessageReactionAdd, (reaction, user) => {
      void this.consumeReaction(reaction, user, false);
    });
    client.on(Events.MessageReactionRemove, (reaction, user) => {
      void this.consumeReaction(reaction, user, true);
    });
    client.on(Events.Error, (err) => this.log.error("discord client error", { error: err.message }));
    client.on(Events.ShardError, (err) => this.log.error("discord shard error", { error: err.message }));
    client.on(Events.ShardDisconnect, (event) => {
      if (event.code === 4013 || event.code === 4014) {
        this.log.error(
          "Discord closed the gateway because a privileged intent is disabled. Enable Message Content and Server Members on the Bot page, then restart.",
          { code: event.code },
        );
      } else {
        this.log.warn("discord shard disconnected", { code: event.code });
      }
    });
  }

  private async consumeMessage(message: Message, edited: boolean): Promise<void> {
    try {
      const full = message.partial ? await message.fetch() : message;
      const mapped = mapInbound(full);
      if (!mapped) return;
      await (edited ? this.handlers.onMessageEdit(mapped) : this.handlers.onMessage(mapped));
    } catch (err) {
      this.log.warn(edited ? "message update failed" : "message create failed", { error: errorMessage(err) });
    }
  }

  private async consumeReaction(
    reaction: MessageReaction | PartialMessageReaction,
    user: User | PartialUser,
    removed: boolean,
  ): Promise<void> {
    try {
      const fullReaction = reaction.partial ? await reaction.fetch() : reaction;
      const fullUser = user.partial ? await user.fetch() : user;
      const message = fullReaction.message;
      if (!message.guildId) return;
      const parentChannelId = message.channel.isThread() ? message.channel.parentId : null;
      await this.handlers.onReaction({
        messageId: message.id,
        guildId: message.guildId,
        channelId: message.channelId,
        parentChannelId,
        userId: fullUser.id,
        emoji: emojiKey(fullReaction.emoji),
        createdAt: Date.now(),
        removed,
      });
    } catch (err) {
      this.log.warn("reaction event failed", { error: errorMessage(err) });
    }
  }

  private async safe(fn: () => Promise<void> | void): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.log.error("discord handler failed", { error: errorMessage(err) });
    }
  }

  private requireReady(): void {
    if (!this.client.isReady()) throw new UserError("Discord gateway is not connected yet");
  }

  private async guild(guildId: string): Promise<Guild> {
    this.requireReady();
    const guild = this.client.guilds.cache.get(guildId) ?? (await this.client.guilds.fetch(guildId).catch(() => null));
    if (!guild) throw new UserError(`The bot is not in server ${guildId}`);
    return guild;
  }

  private async textChannel(channelId: string) {
    this.requireReady();
    const channel = await this.client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || channel.isDMBased()) {
      throw new UserError("That channel is not a server text channel the bot can use. Direct messages are ignored.");
    }
    return channel;
  }

  private assertReadable(channel: { guild: Guild; permissionsFor(member: GuildMember): ReturnType<GuildBasedChannel["permissionsFor"]> }): void {
    const me = channel.guild.members.me;
    if (!me) return;
    const perms = channel.permissionsFor(me);
    if (!perms?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory])) {
      throw new UserError("The bot cannot read that channel. It needs View Channel and Read Message History.");
    }
  }
}

function mapGuild(guild: Guild): GuildSummary {
  return {
    id: guild.id,
    name: guild.name,
    icon: guild.icon,
    ownerId: guild.ownerId,
    memberCount: guild.memberCount,
    joinedAt: guild.joinedTimestamp,
  };
}

function mapChannel(channel: GuildBasedChannel): ChannelSummary {
  return {
    id: channel.id,
    guildId: channel.guildId,
    name: channel.name ?? channel.id,
    type: channelTypeName(channel.type),
    parentId: channel.parentId,
    topic: "topic" in channel && typeof channel.topic === "string" ? channel.topic : null,
    position: "position" in channel ? channel.position : null,
  };
}

function mapThread(thread: AnyThreadChannel): ThreadSummary | null {
  if (!thread.guildId || !thread.parentId) return null;
  return {
    id: thread.id,
    guildId: thread.guildId,
    parentId: thread.parentId,
    name: thread.name,
    ownerId: thread.ownerId,
    createdAt: thread.createdTimestamp,
    archived: Boolean(thread.archived),
    messageCount: thread.messageCount,
  };
}

function mapMember(member: GuildMember | PartialGuildMember, leftAt: number | null = null): MemberSummary {
  return {
    guildId: member.guild.id,
    userId: member.id,
    username: member.user?.username ?? member.id,
    displayName: member.displayName ?? member.user?.globalName ?? null,
    bot: member.user?.bot ?? false,
    joinedAt: member.joinedTimestamp,
    leftAt,
  };
}

function mapInbound(message: Message): InboundMessage | null {
  if (!message.guildId || message.channel.isDMBased()) return null;
  const channel = message.channel;
  let reactionCount = 0;
  for (const reaction of message.reactions.cache.values()) reactionCount += reaction.count;
  return {
    id: message.id,
    guildId: message.guildId,
    channelId: message.channelId,
    parentChannelId: channel.isThread() ? channel.parentId : null,
    channelName: "name" in channel && typeof channel.name === "string" ? channel.name : null,
    authorId: message.author.id,
    authorUsername: message.author.username || message.author.id,
    authorBot: Boolean(message.author.bot),
    webhookId: message.webhookId,
    content: message.content ?? "",
    createdAt: message.createdTimestamp,
    editedAt: message.editedTimestamp,
    replyToId: message.reference?.messageId ?? null,
    mentionUserIds: [...message.mentions.users.keys()],
    mentionRoleIds: [...message.mentions.roles.keys()],
    isThreadStarter: channel.isThread() && message.id === channel.id,
    reactionCount,
  };
}

function channelTypeName(type: ChannelType): string {
  switch (type) {
    case ChannelType.GuildText:
      return "text";
    case ChannelType.GuildAnnouncement:
      return "announcement";
    case ChannelType.GuildForum:
      return "forum";
    case ChannelType.GuildMedia:
      return "media";
    case ChannelType.GuildVoice:
      return "voice";
    case ChannelType.GuildStageVoice:
      return "stage";
    case ChannelType.PublicThread:
      return "public_thread";
    case ChannelType.PrivateThread:
      return "private_thread";
    case ChannelType.AnnouncementThread:
      return "announcement_thread";
    default:
      return "unknown";
  }
}

function remember(threads: ThreadSummary[], seen: Set<string>, thread: ThreadSummary | null): void {
  if (!thread || seen.has(thread.id)) return;
  seen.add(thread.id);
  threads.push(thread);
}

function compareIds(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const left = BigInt(a);
    const right = BigInt(b);
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
