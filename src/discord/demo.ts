import type { Store } from "../db/store.js";
import type { ChannelSummary, GuildSummary, InboundMessage, MemberSummary, ThreadSummary } from "../types.js";
import { persistInbound } from "./persist.js";

export const DEMO_NOW = Date.UTC(2026, 10, 2, 15, 0, 0);
const DAY = 86_400_000;

export interface DemoData {
  now: number;
  guilds: GuildSummary[];
  channels: ChannelSummary[];
  threads: ThreadSummary[];
  members: MemberSummary[];
  messages: InboundMessage[];
}

export function createDemo(now = DEMO_NOW): DemoData {
  const guilds: GuildSummary[] = [
    { id: "g-algo", name: "Algorithms", icon: null, ownerId: "teacher", memberCount: 4, joinedAt: now - 30 * DAY },
    { id: "g-comp", name: "Compilers", icon: null, ownerId: "teacher", memberCount: 2, joinedAt: now - 10 * DAY },
  ];
  const channels: ChannelSummary[] = [
    { id: "c-general", guildId: "g-algo", name: "general", type: "text", parentId: null, topic: "Homework and questions", position: 0 },
    { id: "c-help", guildId: "g-algo", name: "help", type: "text", parentId: null, topic: "Office hours", position: 1 },
    { id: "c-comp", guildId: "g-comp", name: "general", type: "text", parentId: null, topic: null, position: 0 },
  ];
  const threads: ThreadSummary[] = [
    {
      id: "t-big-o",
      guildId: "g-algo",
      parentId: "c-general",
      name: "Big-O question",
      ownerId: "ada",
      createdAt: now - DAY,
      archived: false,
      messageCount: 1,
    },
  ];
  const members: MemberSummary[] = [
    { guildId: "g-algo", userId: "ada", username: "ada", displayName: "Ada Lovelace", bot: false, joinedAt: now - 20 * DAY },
    { guildId: "g-algo", userId: "grace", username: "grace", displayName: "Grace Hopper", bot: false, joinedAt: now - 18 * DAY },
    { guildId: "g-algo", userId: "alan", username: "alan", displayName: "Alan Turing", bot: false, joinedAt: now - 12 * DAY },
    { guildId: "g-algo", userId: "bot-1", username: "classbot", displayName: "classbot", bot: true, joinedAt: now - 30 * DAY },
    { guildId: "g-comp", userId: "grace", username: "grace", displayName: "Grace Hopper", bot: false, joinedAt: now - 9 * DAY },
    { guildId: "g-comp", userId: "bot-1", username: "classbot", displayName: "classbot", bot: true, joinedAt: now - 10 * DAY },
  ];
  const messages: InboundMessage[] = [
    msg({
      id: "m-ada-1",
      guildId: "g-algo",
      channelId: "c-general",
      authorId: "ada",
      authorUsername: "ada",
      content: "The big-O notes are posted",
      createdAt: now - 2 * DAY,
      reactions: [{ emoji: "👍", userId: "grace" }],
    }),
    msg({
      id: "m-grace-1",
      guildId: "g-algo",
      channelId: "c-general",
      authorId: "grace",
      authorUsername: "grace",
      content: "Is problem 3 required?",
      createdAt: now - DAY,
      reactions: [{ emoji: "✅", userId: "ada" }],
    }),
    msg({
      id: "m-ada-2",
      guildId: "g-algo",
      channelId: "c-general",
      authorId: "ada",
      authorUsername: "ada",
      content: "Yes, problem 3 is the hard one",
      createdAt: now - DAY + 60_000,
      replyToId: "m-grace-1",
    }),
    msg({
      id: "m-ada-thread",
      guildId: "g-algo",
      channelId: "t-big-o",
      parentChannelId: "c-general",
      authorId: "ada",
      authorUsername: "ada",
      content: "Start from the recurrence",
      createdAt: now - DAY + 120_000,
      isThreadStarter: true,
      channelName: "Big-O question",
    }),
    msg({
      id: "m-ada-help",
      guildId: "g-algo",
      channelId: "c-help",
      authorId: "ada",
      authorUsername: "ada",
      content: "Reminder: quiz Friday",
      createdAt: now - 3 * DAY,
    }),
    msg({
      id: "m-grace-comp",
      guildId: "g-comp",
      channelId: "c-comp",
      authorId: "grace",
      authorUsername: "grace",
      content: "Parser homework is up",
      createdAt: now - 2 * DAY,
    }),
  ];
  return { now, guilds, channels, threads, members, messages };
}

function msg(input: Partial<InboundMessage> & Pick<InboundMessage, "id" | "guildId" | "channelId" | "authorId" | "authorUsername" | "content" | "createdAt">): InboundMessage {
  return {
    parentChannelId: null,
    channelName: null,
    authorBot: false,
    webhookId: null,
    editedAt: null,
    replyToId: null,
    mentionUserIds: [],
    mentionRoleIds: [],
    isThreadStarter: false,
    ...input,
  };
}

export async function seedDemo(store: Store, data: DemoData): Promise<void> {
  for (const guild of data.guilds) await store.upsertGuild(guild);
  for (const channel of data.channels) await store.upsertChannel(channel);
  for (const thread of data.threads) await store.upsertThread(thread);
  for (const member of data.members) await store.upsertMember(member);
  for (const message of data.messages) await persistInbound(store, message);
}
