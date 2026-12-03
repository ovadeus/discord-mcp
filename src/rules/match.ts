import type { AutoReplyRule, InboundMessage } from "../types.js";

export interface TriggerVerdict {
  matched: boolean;
  reason: string;
}

export type Dispatch = "skip" | "dry_run" | "suppressed" | "send";

export function decideDispatch(input: {
  enabled: boolean;
  dryRun: boolean;
  globalAutoReplyEnabled: boolean;
}): Dispatch {
  if (!input.enabled) return "skip";
  if (input.dryRun) return "dry_run";
  if (!input.globalAutoReplyEnabled) return "suppressed";
  return "send";
}

export function mentionsInContent(content: string): { users: string[]; roles: string[] } {
  const users = new Set<string>();
  const roles = new Set<string>();
  for (const match of content.matchAll(/<@!?(\d+)>/g)) {
    if (match[1]) users.add(match[1]);
  }
  for (const match of content.matchAll(/<@&(\d+)>/g)) {
    if (match[1]) roles.add(match[1]);
  }
  return { users: [...users], roles: [...roles] };
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isUnsafeRegex(pattern: string): boolean {
  if (pattern.length > 200) return true;
  if (/([+*]|\{\d*,?\d*\})\s*([+*]|\{\d*,?\d*\})/.test(pattern)) return true;
  if (/\([^)]*[+*{][^)]*\)\s*([+*{]|\{\d)/.test(pattern)) return true;
  return false;
}

function keywordMatches(rule: AutoReplyRule, content: string): boolean {
  const parts = rule.pattern
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return false;
  for (const part of parts) {
    if (rule.wholeWord) {
      const flags = rule.caseSensitive ? "u" : "iu";
      const expression = new RegExp(
        `(?:^|[^\\p{L}\\p{N}_])${escapeRegExp(part)}(?:$|[^\\p{L}\\p{N}_])`,
        flags,
      );
      if (expression.test(content)) return true;
      continue;
    }
    if (rule.caseSensitive) {
      if (content.includes(part)) return true;
    } else if (content.toLowerCase().includes(part.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function mentionMatches(rule: AutoReplyRule, message: InboundMessage, botUserId: string): boolean {
  const users = new Set(message.mentionUserIds);
  const roles = new Set(message.mentionRoleIds);
  const parsed = mentionsInContent(message.content);
  for (const id of parsed.users) users.add(id);
  for (const id of parsed.roles) roles.add(id);
  const raw = rule.pattern.trim();
  if (raw === "" || raw.toLowerCase() === "bot" || raw.toLowerCase() === "@bot") {
    return users.has(botUserId);
  }
  const ids = raw
    .split(/[\s,]+/)
    .map((part) => part.replace(/[<@!&>]/g, ""))
    .filter((part) => part.length > 0);
  return ids.some((id) => users.has(id) || roles.has(id));
}

export function channelInScope(rule: Pick<AutoReplyRule, "channelId">, message: Pick<InboundMessage, "channelId" | "parentChannelId">): boolean {
  if (!rule.channelId) return true;
  return rule.channelId === message.channelId || rule.channelId === message.parentChannelId;
}

export function triggerMatches(rule: AutoReplyRule, message: InboundMessage, botUserId: string): TriggerVerdict {
  if (rule.guildId !== message.guildId) return { matched: false, reason: "guild" };
  if (!channelInScope(rule, message)) return { matched: false, reason: "channel" };
  if (message.authorId === botUserId) return { matched: false, reason: "self" };
  if (rule.ignoreBots && (message.authorBot || message.webhookId)) return { matched: false, reason: "bot" };

  if (rule.triggerType === "keyword") {
    if (!keywordMatches(rule, message.content)) return { matched: false, reason: "keyword" };
    return { matched: true, reason: "keyword" };
  }
  if (rule.triggerType === "mention") {
    if (!mentionMatches(rule, message, botUserId)) return { matched: false, reason: "mention" };
    return { matched: true, reason: "mention" };
  }
  if (rule.triggerType === "regex") {
    if (isUnsafeRegex(rule.pattern)) return { matched: false, reason: "unsafe_regex" };
    try {
      const flags = rule.caseSensitive ? "u" : "iu";
      const expression = new RegExp(rule.pattern, flags);
      if (!expression.test(message.content.slice(0, 4000))) return { matched: false, reason: "regex" };
      return { matched: true, reason: "regex" };
    } catch {
      return { matched: false, reason: "invalid_regex" };
    }
  }
  return { matched: false, reason: "trigger" };
}
