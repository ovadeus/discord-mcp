import assert from "node:assert/strict";
import test from "node:test";
import { participationScore, percentileRank, rankMembers, starsFromPercentile } from "../src/reports/score.ts";
import type { MemberActivity } from "../src/types.ts";

function activity(userId: string, overrides: Partial<MemberActivity> = {}): MemberActivity {
  return {
    userId,
    username: userId,
    displayName: null,
    bot: false,
    messages: 0,
    replies: 0,
    threadsStarted: 0,
    reactionsGiven: 0,
    reactionsReceived: 0,
    activeDays: 0,
    ...overrides,
  };
}

test("score adds a reply bonus on top of the message and clamps bad counts", () => {
  assert.equal(
    participationScore(
      activity("ada", {
        messages: 10,
        replies: 4,
        threadsStarted: 1,
        reactionsGiven: 2,
        reactionsReceived: 5,
        activeDays: 3,
      }),
    ),
    17.1,
  );
  assert.equal(participationScore(activity("ada", { messages: 4, replies: 12 })), 6);
  assert.equal(participationScore(activity("ada", { messages: -5, replies: -1, activeDays: Number.NaN })), 0);
});

test("star bands follow the percentile cutoffs", () => {
  assert.equal(starsFromPercentile(100), 5);
  assert.equal(starsFromPercentile(80), 5);
  assert.equal(starsFromPercentile(79.99), 4);
  assert.equal(starsFromPercentile(60), 4);
  assert.equal(starsFromPercentile(59.99), 3);
  assert.equal(starsFromPercentile(40), 3);
  assert.equal(starsFromPercentile(39.99), 2);
  assert.equal(starsFromPercentile(20), 2);
  assert.equal(starsFromPercentile(19.99), 1);
  assert.equal(starsFromPercentile(0), 1);
});

test("percentile is 0 at the bottom, 100 at the top, and the midpoint for ties", () => {
  assert.equal(percentileRank(5, [1, 2, 3, 4, 5]), 100);
  assert.equal(percentileRank(1, [1, 2, 3, 4, 5]), 0);
  assert.equal(percentileRank(3, [1, 2, 3, 4, 5]), 50);
  assert.equal(percentileRank(10, [10, 10, 5]), 75);
  assert.equal(percentileRank(5, [10, 10, 5]), 0);
  assert.equal(percentileRank(4, [4]), 100);
  assert.equal(percentileRank(1, []), 0);
});

test("rankings assign stars only among people with a positive score", () => {
  assert.deepEqual(rankMembers([]), []);

  const only = rankMembers([activity("ada", { messages: 3 })]);
  assert.equal(only[0]?.stars, 5);
  assert.equal(only[0]?.percentile, 100);
  assert.equal(only[0]?.rank, 1);

  const lurker = rankMembers([activity("ada", { messages: 3 }), activity("alan")]);
  assert.equal(lurker[0]?.userId, "ada");
  assert.equal(lurker[0]?.stars, 5);
  assert.equal(lurker[1]?.stars, 0);
  assert.equal(lurker[1]?.rank, 2);

  const spread = rankMembers([1, 2, 3, 4, 5].map((messages) => activity(`u${messages}`, { messages })));
  assert.deepEqual(
    spread.map((member) => [member.userId, member.rank, member.stars]),
    [
      ["u5", 1, 5],
      ["u4", 2, 4],
      ["u3", 3, 3],
      ["u2", 4, 2],
      ["u1", 5, 1],
    ],
  );

  const tied = rankMembers([
    activity("a", { messages: 10 }),
    activity("b", { messages: 10 }),
    activity("c", { messages: 5 }),
  ]);
  assert.equal(tied[0]?.rank, 1);
  assert.equal(tied[1]?.rank, 1);
  assert.equal(tied[0]?.stars, 4);
  assert.equal(tied[1]?.stars, 4);
  assert.equal(tied[2]?.rank, 3);
  assert.equal(tied[2]?.stars, 1);

  const equal = rankMembers([activity("a", { messages: 2 }), activity("b", { messages: 2 })]);
  assert.equal(equal[0]?.percentile, 50);
  assert.equal(equal[0]?.stars, 3);
  assert.equal(equal[1]?.stars, 3);

  const quiet = rankMembers([activity("a"), activity("b")]);
  assert.equal(quiet[0]?.stars, 0);
  assert.equal(quiet[1]?.stars, 0);
  assert.equal(quiet[0]?.rank, 1);
});
