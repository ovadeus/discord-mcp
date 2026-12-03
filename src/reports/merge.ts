import type { ActivityParts, Identity, MemberActivity } from "../types.js";

export function mergeActivity(
  parts: ActivityParts,
  identities: Identity[],
  options: { includeBots: boolean; includeInactive: boolean },
): MemberActivity[] {
  const byId = new Map(identities.map((identity) => [identity.userId, identity]));
  const rows = new Map<string, MemberActivity>();

  const ensure = (userId: string): MemberActivity | null => {
    const identity = byId.get(userId);
    const bot = identity?.bot ?? false;
    if (bot && !options.includeBots) return null;
    const existing = rows.get(userId);
    if (existing) return existing;
    const created: MemberActivity = {
      userId,
      username: identity?.username ?? userId,
      displayName: identity?.displayName ?? null,
      bot,
      messages: 0,
      replies: 0,
      threadsStarted: 0,
      reactionsGiven: 0,
      reactionsReceived: 0,
      activeDays: 0,
    };
    rows.set(userId, created);
    return created;
  };

  if (options.includeInactive) {
    for (const identity of identities) ensure(identity.userId);
  }
  for (const row of parts.messages) {
    const target = ensure(row.userId);
    if (!target) continue;
    target.messages = row.messages;
    target.replies = row.replies;
    target.activeDays = row.activeDays;
  }
  for (const row of parts.threads) {
    const target = ensure(row.userId);
    if (!target) continue;
    target.threadsStarted = row.threadsStarted;
  }
  for (const row of parts.reactionsGiven) {
    const target = ensure(row.userId);
    if (!target) continue;
    target.reactionsGiven = row.reactionsGiven;
  }
  for (const row of parts.reactionsReceived) {
    const target = ensure(row.userId);
    if (!target) continue;
    target.reactionsReceived = row.reactionsReceived;
  }

  const list = [...rows.values()];
  if (options.includeInactive) return list;
  return list.filter(
    (row) =>
      row.messages > 0 ||
      row.replies > 0 ||
      row.threadsStarted > 0 ||
      row.reactionsGiven > 0 ||
      row.reactionsReceived > 0,
  );
}
