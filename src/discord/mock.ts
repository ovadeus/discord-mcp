import { UserError } from "../errors.js";
import type { InboundMessage } from "../types.js";
import type { DiscordApi } from "./api.js";
import { createDemo, type DemoData } from "./demo.js";
import { inviteUrl } from "./permissions.js";

export class MockDiscord implements DiscordApi {
  readonly mode = "mock" as const;
  private ready = false;
  private sequence = 0;
  private readonly data: DemoData;

  constructor(data: DemoData = createDemo()) {
    this.data = data;
  }

  snapshot(): DemoData {
    return this.data;
  }

  async start(): Promise<void> {
    this.ready = true;
  }

  async stop(): Promise<void> {
    this.ready = false;
  }

  isReady(): boolean {
    return this.ready;
  }

  botUser(): { id: string; username: string } | null {
    return { id: "bot-1", username: "classbot" };
  }

  clientId(): string | null {
    return "bot-1";
  }

  async listGuilds() {
    return this.data.guilds.map((guild) => ({ ...guild }));
  }

  async listChannels(guildId: string) {
    this.requireGuild(guildId);
    return this.data.channels.filter((channel) => channel.guildId === guildId).map((channel) => ({ ...channel }));
  }

  async listThreads(guildId: string, channelId?: string) {
    this.requireGuild(guildId);
    return this.data.threads
      .filter((thread) => thread.guildId === guildId && (!channelId || thread.parentId === channelId))
      .map((thread) => ({ ...thread }));
  }

  async listMembers(guildId: string, opts: { limit: number; after?: string; query?: string }) {
    this.requireGuild(guildId);
    const query = opts.query?.toLowerCase();
    let members = this.data.members.filter((member) => member.guildId === guildId);
    if (query) {
      members = members.filter(
        (member) =>
          member.username.toLowerCase().includes(query) ||
          (member.displayName ?? "").toLowerCase().includes(query) ||
          member.userId === opts.query,
      );
    }
    members.sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
    if (opts.after) members = members.filter((member) => member.userId > opts.after!);
    return members.slice(0, opts.limit).map((member) => ({ ...member }));
  }

  async fetchMessages(channelId: string, opts: { limit: number; before?: string }) {
    this.requireChannel(channelId);
    let messages = this.data.messages.filter((message) => message.channelId === channelId);
    messages.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
    if (opts.before) {
      const index = messages.findIndex((message) => message.id === opts.before);
      messages = index >= 0 ? messages.slice(index + 1) : [];
    }
    return messages.slice(0, opts.limit).map((message) => ({ ...message, reactions: message.reactions?.map((reaction) => ({ ...reaction })) }));
  }

  async fetchReactions(channelId: string, messageId: string) {
    const message = this.data.messages.find((item) => item.channelId === channelId && item.id === messageId);
    return (message?.reactions ?? []).map((reaction) => ({ ...reaction }));
  }

  async sendMessage(input: { channelId: string; content: string; replyToId?: string }): Promise<InboundMessage> {
    const channel = this.requireChannel(input.channelId);
    const message: InboundMessage = {
      id: `m-sent-${++this.sequence}`,
      guildId: channel.guildId,
      channelId: channel.id,
      parentChannelId: null,
      channelName: channel.name,
      authorId: "bot-1",
      authorUsername: "classbot",
      authorBot: true,
      webhookId: null,
      content: input.content,
      createdAt: Date.now(),
      replyToId: input.replyToId ?? null,
      mentionUserIds: [],
      mentionRoleIds: [],
      isThreadStarter: false,
    };
    const thread = this.data.threads.find((item) => item.id === channel.id);
    if (thread) message.parentChannelId = thread.parentId;
    this.data.messages.push(message);
    return { ...message };
  }

  async addReaction(input: { channelId: string; messageId: string; emoji: string }): Promise<void> {
    const message = this.data.messages.find((item) => item.channelId === input.channelId && item.id === input.messageId);
    if (!message) throw new UserError("Message not found in the mock server");
    message.reactions = message.reactions ?? [];
    if (!message.reactions.some((reaction) => reaction.userId === "bot-1" && reaction.emoji === input.emoji)) {
      message.reactions.push({ userId: "bot-1", emoji: input.emoji });
    }
  }

  private requireGuild(guildId: string) {
    const guild = this.data.guilds.find((item) => item.id === guildId);
    if (!guild) throw new UserError(`Unknown server ${guildId}`);
    return guild;
  }

  private requireChannel(channelId: string) {
    const channel = this.data.channels.find((item) => item.id === channelId);
    if (channel) return channel;
    const thread = this.data.threads.find((item) => item.id === channelId);
    if (!thread) throw new UserError(`Unknown channel ${channelId}`);
    return {
      id: thread.id,
      guildId: thread.guildId,
      name: thread.name,
      type: "public_thread",
      parentId: thread.parentId,
      topic: null,
      position: null,
    };
  }
}
