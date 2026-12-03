import { formatUtc } from "../time.js";
import type { ParticipationReport, RankedMember } from "../types.js";
import { SCORE_FORMULA, starText } from "./score.js";
import { rankMembers } from "./score.js";
import type { MemberActivity } from "../types.js";

export function buildParticipationReport(input: {
  guildId: string;
  guildName: string | null;
  channelId: string | null;
  channelName: string | null;
  from: number | null;
  to: number | null;
  generatedAt: number;
  includeBots: boolean;
  includeInactive: boolean;
  members: MemberActivity[];
}): ParticipationReport {
  const rankings = rankMembers(input.members);
  const totals = rankings.reduce(
    (sum, member) => {
      sum.messages += member.messages;
      sum.replies += member.replies;
      sum.threadsStarted += member.threadsStarted;
      sum.reactionsGiven += member.reactionsGiven;
      sum.reactionsReceived += member.reactionsReceived;
      return sum;
    },
    { messages: 0, replies: 0, threadsStarted: 0, reactionsGiven: 0, reactionsReceived: 0 },
  );
  return {
    guildId: input.guildId,
    guildName: input.guildName,
    channelId: input.channelId,
    channelName: input.channelName,
    from: input.from,
    to: input.to,
    generatedAt: input.generatedAt,
    includeBots: input.includeBots,
    includeInactive: input.includeInactive,
    memberCount: rankings.length,
    activeMemberCount: rankings.filter((member) => member.score > 0).length,
    totals,
    rankings,
    scoring: {
      formula: SCORE_FORMULA,
      starBands: "5 stars ≥80th percentile, 4 ≥60, 3 ≥40, 2 ≥20, 1 below 20, among members with a positive score. Score 0 is unrated.",
      activeDays: "UTC calendar days with at least one non-deleted message.",
      window: "Half-open interval [from, to). Omit either bound to leave that side open. Times are UTC.",
    },
  };
}

const CSV_COLUMNS = [
  "rank",
  "user_id",
  "username",
  "display_name",
  "stars",
  "score",
  "percentile",
  "messages",
  "replies",
  "threads_started",
  "reactions_given",
  "reactions_received",
  "active_days",
] as const;

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function memberCells(member: RankedMember): Array<string | number> {
  return [
    member.rank,
    member.userId,
    member.username,
    member.displayName ?? "",
    member.stars,
    member.score,
    member.percentile,
    member.messages,
    member.replies,
    member.threadsStarted,
    member.reactionsGiven,
    member.reactionsReceived,
    member.activeDays,
  ];
}

export function reportToCsv(report: ParticipationReport): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const member of report.rankings) {
    lines.push(memberCells(member).map(csvCell).join(","));
  }
  return `\uFEFF${lines.join("\n")}\n`;
}

function mdCell(value: string | number | null): string {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function reportToMarkdown(report: ParticipationReport): string {
  const guild = report.guildName ?? report.guildId;
  const channel = report.channelId ? (report.channelName ?? report.channelId) : "all channels";
  const lines = [
    `# Participation — ${guild}`,
    "",
    `- Channel: ${channel}`,
    `- Window: ${formatUtc(report.from)} → ${formatUtc(report.to)} (UTC, half-open)`,
    `- Generated: ${formatUtc(report.generatedAt)}`,
    `- Members in this report: ${report.memberCount} (${report.activeMemberCount} with a score above 0)`,
    `- Bots: ${report.includeBots ? "included" : "excluded"}`,
    `- Inactive members: ${report.includeInactive ? "included" : "hidden"}`,
    "",
    "## Totals",
    "",
    `- Messages: ${report.totals.messages}`,
    `- Replies: ${report.totals.replies}`,
    `- Threads started: ${report.totals.threadsStarted}`,
    `- Reactions given: ${report.totals.reactionsGiven}`,
    `- Reactions received: ${report.totals.reactionsReceived}`,
    "",
    "## Rankings",
    "",
    "| Rank | Member | Stars | Score | Messages | Replies | Threads | Reactions given | Reactions received | Active days |",
    "| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  if (report.rankings.length === 0) {
    lines.push("| | No activity in this window | | | | | | | | |");
  }
  for (const member of report.rankings) {
    const name = member.displayName && member.displayName !== member.username
      ? `${member.displayName} (${member.username})`
      : member.username;
    lines.push(
      `| ${member.rank} | ${mdCell(name)} | ${starText(member.stars)} | ${member.score} | ${member.messages} | ${member.replies} | ${member.threadsStarted} | ${member.reactionsGiven} | ${member.reactionsReceived} | ${member.activeDays} |`,
    );
  }
  lines.push(
    "",
    "## How the score works",
    "",
    `Score = ${SCORE_FORMULA}.`,
    "",
    "Replies are already included in the message count; the reply term is an extra bonus for responding to someone.",
    "Stars compare members who scored above zero: 5 at or above the 80th percentile, then 60, 40, and 20. A score of zero is unrated.",
    "With only two active people, one lands at the top of the scale and the other at the bottom. A larger class spreads the stars out.",
    "Active days are UTC dates, not the viewer's local calendar.",
    "This is activity the bot was able to record. It is not a grade, and it does not see messages in channels the bot cannot read.",
    "",
  );
  return lines.join("\n");
}

export function reportToJson(report: ParticipationReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
