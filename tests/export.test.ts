import assert from "node:assert/strict";
import test from "node:test";
import { buildParticipationReport, reportToCsv, reportToMarkdown } from "../src/reports/export.ts";
import type { MemberActivity } from "../src/types.ts";

const members: MemberActivity[] = [
  {
    userId: "ada",
    username: "ada",
    displayName: "Ada, \"notes\"",
    bot: false,
    messages: 4,
    replies: 1,
    threadsStarted: 1,
    reactionsGiven: 1,
    reactionsReceived: 1,
    activeDays: 2,
  },
  {
    userId: "grace",
    username: "=grace",
    displayName: null,
    bot: false,
    messages: 1,
    replies: 0,
    threadsStarted: 0,
    reactionsGiven: 1,
    reactionsReceived: 1,
    activeDays: 1,
  },
];

test("csv escapes quotes and neutralizes spreadsheet formulas", () => {
  const report = buildParticipationReport({
    guildId: "g",
    guildName: "Algorithms",
    channelId: null,
    channelName: null,
    from: Date.UTC(2026, 0, 1),
    to: Date.UTC(2026, 1, 1),
    generatedAt: Date.UTC(2026, 1, 2),
    includeBots: false,
    includeInactive: false,
    members,
  });
  const csv = reportToCsv(report);
  assert.equal(csv.startsWith("\uFEFF"), true);
  assert.match(csv, /rank,user_id,username/);
  assert.match(csv, /"Ada, ""notes"""/);
  assert.match(csv, /'=grace/);
  const markdown = reportToMarkdown(report);
  assert.match(markdown, /# Participation — Algorithms/);
  assert.match(markdown, /Ada, "notes"/);
  assert.match(markdown, /★★★★★|★★★★☆|★★★☆☆|★★☆☆☆|★☆☆☆☆/);
  assert.match(markdown, /Messages: 5/);
});
