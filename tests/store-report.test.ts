import assert from "node:assert/strict";
import test from "node:test";
import { openStore } from "../src/db/open.ts";
import type { Store } from "../src/db/store.ts";
import { buildParticipationReport } from "../src/reports/export.ts";
import { mergeActivity } from "../src/reports/merge.ts";
import type { StoredMessage } from "../src/types.ts";

const DAY = 86_400_000;
const BASE = Date.UTC(2026, 0, 1);

function stored(overrides: Partial<StoredMessage> & Pick<StoredMessage, "id" | "authorId" | "channelId" | "createdAt">): StoredMessage {
  return {
    guildId: "g1",
    parentChannelId: null,
    authorUsername: overrides.authorId,
    authorBot: false,
    content: overrides.id,
    editedAt: null,
    deletedAt: null,
    replyToId: null,
    isThreadStarter: false,
    webhookId: null,
    ...overrides,
  };
}

async function fixture(): Promise<Store> {
  const store = await openStore("file::memory:");
  await store.upsertGuild({ id: "g1", name: "Algorithms", icon: null, ownerId: "teacher", memberCount: 4, joinedAt: BASE });
  await store.upsertChannel({ id: "c1", guildId: "g1", name: "general", type: "text", parentId: null, topic: null, position: 0 });
  await store.upsertChannel({ id: "c2", guildId: "g1", name: "help", type: "text", parentId: null, topic: null, position: 1 });
  await store.upsertThread({
    id: "t1",
    guildId: "g1",
    parentId: "c1",
    name: "recurrence",
    ownerId: "ada",
    createdAt: BASE + DAY + 1_000,
    archived: false,
    messageCount: 1,
  });
  for (const member of [
    { userId: "ada", username: "ada", displayName: "Ada", bot: false },
    { userId: "grace", username: "grace", displayName: "Grace", bot: false },
    { userId: "alan", username: "alan", displayName: "Alan", bot: false },
    { userId: "bot", username: "classbot", displayName: "classbot", bot: true },
  ]) {
    await store.upsertMember({ guildId: "g1", joinedAt: BASE, ...member });
  }
  const rows = [
    stored({ id: "a1", authorId: "ada", channelId: "c1", createdAt: BASE + 1_000, content: "notes are posted" }),
    stored({ id: "a2", authorId: "ada", channelId: "c1", createdAt: BASE + 2_000, content: "see problem 3", replyToId: "g1" }),
    stored({ id: "gone", authorId: "ada", channelId: "c1", createdAt: BASE + 3_000, deletedAt: BASE + 4_000 }),
    stored({ id: "thread", authorId: "ada", channelId: "t1", parentChannelId: "c1", createdAt: BASE + DAY + 1_000, isThreadStarter: true }),
    stored({ id: "gmsg", authorId: "grace", channelId: "c1", createdAt: BASE + DAY + 2_000, content: "is problem 3 required?" }),
    stored({ id: "other", authorId: "ada", channelId: "c2", createdAt: BASE + 2 * DAY + 1_000 }),
    stored({ id: "boundary", authorId: "ada", channelId: "c1", createdAt: BASE + DAY }),
    stored({ id: "botmsg", authorId: "bot", channelId: "c1", createdAt: BASE + DAY, authorBot: true, content: "I am the bot" }),
  ];
  for (const row of rows) await store.upsertMessage(row);
  await store.upsertReaction({
    messageId: "a1",
    guildId: "g1",
    channelId: "c1",
    parentChannelId: null,
    userId: "grace",
    emoji: "👍",
    createdAt: BASE + DAY,
    removedAt: null,
  });
  await store.upsertReaction({
    messageId: "a1",
    guildId: "g1",
    channelId: "c1",
    parentChannelId: null,
    userId: "alan",
    emoji: "🔥",
    createdAt: BASE + DAY,
    removedAt: BASE + DAY + 10,
  });
  await store.upsertReaction({
    messageId: "gmsg",
    guildId: "g1",
    channelId: "c1",
    parentChannelId: null,
    userId: "ada",
    emoji: "✅",
    createdAt: BASE + DAY + 3_000,
    removedAt: null,
  });
  await store.upsertReaction({
    messageId: "other",
    guildId: "g1",
    channelId: "c2",
    parentChannelId: null,
    userId: "grace",
    emoji: "👀",
    createdAt: BASE + 2 * DAY,
    removedAt: null,
  });
  return store;
}

test("participation SQL honors deletes, threads, channel filters, bots, and the half-open window", async () => {
  const store = await fixture();
  try {
    const all = await store.collectActivity({ guildId: "g1", channelId: null, from: null, to: null });
    const ada = all.messages.find((row) => row.userId === "ada");
    const grace = all.messages.find((row) => row.userId === "grace");
    assert.equal(ada?.messages, 5);
    assert.equal(ada?.replies, 1);
    assert.equal(ada?.activeDays, 3);
    assert.equal(grace?.messages, 1);
    assert.equal(all.threads.find((row) => row.userId === "ada")?.threadsStarted, 1);
    assert.equal(all.reactionsGiven.find((row) => row.userId === "grace")?.reactionsGiven, 2);
    assert.equal(all.reactionsGiven.find((row) => row.userId === "ada")?.reactionsGiven, 1);
    assert.equal(all.reactionsReceived.find((row) => row.userId === "ada")?.reactionsReceived, 2);
    assert.equal(all.reactionsGiven.some((row) => row.userId === "alan"), false);

    const general = await store.collectActivity({ guildId: "g1", channelId: "c1", from: null, to: null });
    assert.equal(general.messages.find((row) => row.userId === "ada")?.messages, 4);
    assert.equal(general.reactionsGiven.find((row) => row.userId === "grace")?.reactionsGiven, 1);

    const firstDay = await store.collectActivity({ guildId: "g1", channelId: null, from: BASE, to: BASE + DAY });
    assert.equal(firstDay.messages.find((row) => row.userId === "ada")?.messages, 2);
    assert.equal(firstDay.threads.length, 0);

    const identities = await store.identitiesFor("g1", []);
    const ranked = buildParticipationReport({
      guildId: "g1",
      guildName: "Algorithms",
      channelId: "c1",
      channelName: "general",
      from: null,
      to: null,
      generatedAt: BASE,
      includeBots: false,
      includeInactive: false,
      members: mergeActivity(general, identities, { includeBots: false, includeInactive: false }),
    });
    assert.equal(ranked.rankings.some((member) => member.userId === "bot"), false);
    assert.equal(ranked.rankings.some((member) => member.userId === "alan"), false);
    assert.equal(ranked.rankings[0]?.userId, "ada");
    assert.ok((ranked.rankings[0]?.score ?? 0) > (ranked.rankings[1]?.score ?? 0));

    const found = await store.searchMessages({ text: "problem_3", guildId: "g1", limit: 10, order: "desc" });
    assert.equal(found.length, 0);
    const real = await store.searchMessages({ text: "problem 3", guildId: "g1", limit: 10, order: "desc" });
    assert.equal(real.length, 2);

    const activity = await store.activitySince({ guildId: "g1", since: BASE + DAY, limit: 20 });
    assert.equal(activity.counts.messages, 5);
    assert.equal(activity.counts.deletes, 0);
    assert.ok(activity.counts.reactions >= 2);
  } finally {
    await store.close();
  }
});
