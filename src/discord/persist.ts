import type { Store } from "../db/store.js";
import type { ChannelSummary, GuildSummary, InboundMessage, MemberSummary, StoredMessage, ThreadSummary } from "../types.js";

export function storedFromInbound(message: InboundMessage, deletedAt: number | null = null): StoredMessage {
  return {
    id: message.id,
    guildId: message.guildId,
    channelId: message.channelId,
    parentChannelId: message.parentChannelId,
    authorId: message.authorId,
    authorUsername: message.authorUsername,
    authorBot: message.authorBot,
    content: message.content,
    createdAt: message.createdAt,
    editedAt: message.editedAt ?? null,
    deletedAt,
    replyToId: message.replyToId,
    isThreadStarter: message.isThreadStarter,
    webhookId: message.webhookId,
  };
}

export async function persistInbound(store: Store, message: InboundMessage): Promise<void> {
  await store.upsertUser({
    id: message.authorId,
    username: message.authorUsername,
    bot: message.authorBot,
  });
  await store.upsertMessage(storedFromInbound(message));
  for (const reaction of message.reactions ?? []) {
    await store.upsertReaction({
      messageId: message.id,
      guildId: message.guildId,
      channelId: message.channelId,
      parentChannelId: message.parentChannelId,
      userId: reaction.userId,
      emoji: reaction.emoji,
      createdAt: message.createdAt,
      removedAt: null,
    });
  }
}

export async function persistGuild(store: Store, guild: GuildSummary): Promise<void> {
  await store.upsertGuild(guild);
}

export async function persistChannel(store: Store, channel: ChannelSummary): Promise<void> {
  await store.upsertChannel(channel);
}

export async function persistThread(store: Store, thread: ThreadSummary): Promise<void> {
  await store.upsertThread(thread);
}

export async function persistMember(store: Store, member: MemberSummary): Promise<void> {
  await store.upsertMember(member);
}
