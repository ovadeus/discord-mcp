import type { MemberActivity, RankedMember } from "../types.js";

/**
 * Weights for the participation score.
 * A reply is already counted in `messages`; the reply weight is an extra bonus.
 * Active days are UTC calendar days on which the member sent at least one message.
 */
export const SCORE_WEIGHTS = {
  messages: 1,
  replies: 0.5,
  threadsStarted: 2,
  reactionsGiven: 0.3,
  reactionsReceived: 0.2,
  activeDays: 0.5,
} as const;

export const SCORE_FORMULA =
  "messages×1 + replies×0.5 + threadsStarted×2 + reactionsGiven×0.3 + reactionsReceived×0.2 + activeDays×0.5";

/**
 * Stars from the member's percentile among members with a positive score.
 * 5: ≥80, 4: ≥60, 3: ≥40, 2: ≥20, 1: below 20. Zero score is 0 stars.
 */
export function starsFromPercentile(percentile: number): 1 | 2 | 3 | 4 | 5 {
  if (percentile >= 80) return 5;
  if (percentile >= 60) return 4;
  if (percentile >= 40) return 3;
  if (percentile >= 20) return 2;
  return 1;
}

export function starText(stars: number): string {
  if (stars <= 0) return "—";
  const filled = Math.min(5, Math.max(0, stars));
  return `${"★".repeat(filled)}${"☆".repeat(5 - filled)}`;
}

function nonNeg(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value;
}

export function participationScore(activity: MemberActivity): number {
  const messages = nonNeg(activity.messages);
  const replies = Math.min(nonNeg(activity.replies), messages);
  const raw =
    messages * SCORE_WEIGHTS.messages +
    replies * SCORE_WEIGHTS.replies +
    nonNeg(activity.threadsStarted) * SCORE_WEIGHTS.threadsStarted +
    nonNeg(activity.reactionsGiven) * SCORE_WEIGHTS.reactionsGiven +
    nonNeg(activity.reactionsReceived) * SCORE_WEIGHTS.reactionsReceived +
    nonNeg(activity.activeDays) * SCORE_WEIGHTS.activeDays;
  return Math.round(raw * 100) / 100;
}

/**
 * Midpoint percentile on a 0–100 scale.
 * The lowest distinct score is 0 and the highest is 100.
 * Tied scores share the midpoint of their span. A single score is 100.
 */
export function percentileRank(score: number, scores: number[]): number {
  const n = scores.length;
  if (n === 0) return 0;
  if (n === 1) return 100;
  const below = scores.filter((item) => item < score).length;
  const equal = scores.filter((item) => item === score).length;
  const span = equal === 0 ? 0 : (equal - 1) / 2;
  return ((below + span) / (n - 1)) * 100;
}

export function rankMembers(members: MemberActivity[]): RankedMember[] {
  const scored = members.map((member) => ({ ...member, score: participationScore(member) }));
  scored.sort((a, b) => b.score - a.score || a.userId.localeCompare(b.userId));
  const activeScores = scored.filter((member) => member.score > 0).map((member) => member.score);
  let lastScore: number | null = null;
  let lastRank = 0;
  return scored.map((member, index) => {
    const rank = lastScore !== null && member.score === lastScore ? lastRank : index + 1;
    lastScore = member.score;
    lastRank = rank;
    const percentile = member.score <= 0 ? 0 : round2(percentileRank(member.score, activeScores));
    const stars = member.score <= 0 ? 0 : starsFromPercentile(percentile);
    return { ...member, rank, percentile, stars };
  });
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
