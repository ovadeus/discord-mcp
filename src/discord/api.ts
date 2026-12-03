import type { ChannelSummary, GuildSummary, InboundMessage, MemberSummary, ThreadSummary } from "../types.js";

export interface DiscordApi {
  readonly mode: "live" | "mock";
  start(): Promise<void>;
  stop(): Promise<void>;
  isReady(): boolean;
  botUser(): { id: string; username: string } | null;
  listGuilds(): Promise<GuildSummary[]>;
  listChannels(guildId: string): Promise<ChannelSummary[]>;
  listThreads(guildId: string, channelId?: string): Promise<ThreadSummary[]>;
  listMembers(guildId: string, opts: { limit: number; after?: string; query?: string }): Promise<MemberSummary[]>;
  fetchMessages(channelId: string, opts: { limit: number; before?: string }): Promise<InboundMessage[]>;
  fetchReactions(channelId: string, messageId: string): Promise<Array<{ emoji: string; userId: string }>>;
  sendMessage(input: {
    channelId: string;
    content: string;
    replyToId?: string;
    allowEveryone?: boolean;
  }): Promise<InboundMessage>;
  addReaction(input: { channelId: string; messageId: string; emoji: string }): Promise<void>;
  clientId(): string | null;
}
