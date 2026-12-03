import type { AutoReplyRule, InboundMessage, NewAudit } from "../types.js";
import { decideDispatch, triggerMatches } from "./match.js";
import { renderTemplate, sanitizeOutgoing } from "./template.js";

export interface AutoReplyOutcome {
  ruleId: string;
  dispatch: "dry_run" | "suppressed" | "send" | "cooldown" | "capped" | "empty";
  content: string | null;
  sentMessageId: string | null;
  reason: string;
}

export interface AutoReplyDeps {
  botUserId: string;
  globalAutoReplyEnabled: boolean;
  now: number;
  maxRepliesPerMessage?: number;
  lastFiredAt(ruleId: string, channelId: string): Promise<number | null>;
  send(input: { channelId: string; content: string; replyToId: string }): Promise<{ id: string }>;
  resolveWebhook?(rule: AutoReplyRule, message: InboundMessage): Promise<string | null>;
  audit(entry: NewAudit): Promise<void>;
}

const FIRED_ACTIONS = new Set(["auto_reply", "auto_reply_dry_run", "auto_reply_suppressed"]);

export function actionForDispatch(dispatch: AutoReplyOutcome["dispatch"]): string | null {
  if (dispatch === "send") return "auto_reply";
  if (dispatch === "dry_run") return "auto_reply_dry_run";
  if (dispatch === "suppressed") return "auto_reply_suppressed";
  if (dispatch === "empty") return "auto_reply_empty";
  return null;
}

export async function runAutoReply(
  rules: AutoReplyRule[],
  message: InboundMessage,
  deps: AutoReplyDeps,
): Promise<AutoReplyOutcome[]> {
  const ordered = [...rules].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const outcomes: AutoReplyOutcome[] = [];
  const cap = deps.maxRepliesPerMessage ?? 3;
  let executed = 0;

  for (const rule of ordered) {
    if (!rule.enabled) continue;
    const trigger = triggerMatches(rule, message, deps.botUserId);
    if (!trigger.matched) continue;
    if (executed >= cap) {
      outcomes.push({
        ruleId: rule.id,
        dispatch: "capped",
        content: null,
        sentMessageId: null,
        reason: "reply cap",
      });
      continue;
    }

    const last = await deps.lastFiredAt(rule.id, message.channelId);
    if (last !== null && rule.cooldownSeconds > 0 && deps.now - last < rule.cooldownSeconds * 1000) {
      outcomes.push({
        ruleId: rule.id,
        dispatch: "cooldown",
        content: null,
        sentMessageId: null,
        reason: "cooldown",
      });
      continue;
    }

    const dispatch = decideDispatch({
      enabled: rule.enabled,
      dryRun: rule.dryRun,
      globalAutoReplyEnabled: deps.globalAutoReplyEnabled,
    });
    if (dispatch === "skip") continue;

    let content: string | null = null;
    let note = trigger.reason;
    if (rule.responseMode === "webhook" && dispatch !== "send") {
      const action = dispatch === "dry_run" ? "auto_reply_dry_run" : "auto_reply_suppressed";
      await deps.audit(
        auditEntry(rule, message, deps.now, action, true, true, null, null, null),
      );
      outcomes.push({
        ruleId: rule.id,
        dispatch: dispatch === "dry_run" ? "dry_run" : "suppressed",
        content: null,
        sentMessageId: null,
        reason: dispatch === "suppressed" ? "AUTO_REPLY_ENABLED is off" : "webhook not called",
      });
      executed += 1;
      continue;
    }
    if (rule.responseMode === "template") {
      const rendered = sanitizeOutgoing(renderTemplate(rule.responseTemplate ?? "", templateVars(message))).trim();
      content = rendered || null;
    } else {
      try {
        const resolved = deps.resolveWebhook ? await deps.resolveWebhook(rule, message) : null;
        content = resolved ? sanitizeOutgoing(resolved).trim() || null : null;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        await deps.audit(auditEntry(rule, message, deps.now, "auto_reply", false, false, null, null, error));
        outcomes.push({ ruleId: rule.id, dispatch: "empty", content: null, sentMessageId: null, reason: error });
        executed += 1;
        continue;
      }
    }

    if (!content) {
      await deps.audit(auditEntry(rule, message, deps.now, "auto_reply_empty", dispatch !== "send", false, null, null, "empty response"));
      outcomes.push({ ruleId: rule.id, dispatch: "empty", content: null, sentMessageId: null, reason: "empty response" });
      executed += 1;
      continue;
    }

    if (dispatch === "send") {
      try {
        const sent = await deps.send({ channelId: message.channelId, content, replyToId: message.id });
        await deps.audit(auditEntry(rule, message, deps.now, "auto_reply", false, true, content, sent.id, null));
        outcomes.push({ ruleId: rule.id, dispatch: "send", content, sentMessageId: sent.id, reason: note });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        await deps.audit(auditEntry(rule, message, deps.now, "auto_reply", false, false, content, null, error));
        outcomes.push({ ruleId: rule.id, dispatch: "send", content, sentMessageId: null, reason: error });
      }
      executed += 1;
      continue;
    }

    const action = dispatch === "dry_run" ? "auto_reply_dry_run" : "auto_reply_suppressed";
    await deps.audit(auditEntry(rule, message, deps.now, action, true, true, content, null, null));
    outcomes.push({
      ruleId: rule.id,
      dispatch: dispatch === "dry_run" ? "dry_run" : "suppressed",
      content,
      sentMessageId: null,
      reason: dispatch === "suppressed" ? "AUTO_REPLY_ENABLED is off" : note,
    });
    executed += 1;
  }

  return outcomes;
}

export function countsAsFire(action: string): boolean {
  return FIRED_ACTIONS.has(action) || action === "auto_reply_empty";
}

function templateVars(message: InboundMessage): Record<string, string> {
  return {
    author: message.authorUsername,
    author_name: message.authorUsername,
    author_id: message.authorId,
    content: message.content,
    channel_id: message.channelId,
    channel_name: message.channelName ?? "",
    guild_id: message.guildId,
    message_id: message.id,
  };
}

function auditEntry(
  rule: AutoReplyRule,
  message: InboundMessage,
  now: number,
  action: string,
  dryRun: boolean,
  success: boolean,
  content: string | null,
  sentMessageId: string | null,
  error: string | null,
): NewAudit {
  return {
    createdAt: now,
    guildId: message.guildId,
    channelId: message.channelId,
    messageId: message.id,
    sentMessageId,
    action,
    ruleId: rule.id,
    actor: "auto",
    dryRun,
    success,
    request: {
      trigger: rule.triggerType,
      responseMode: rule.responseMode,
      authorId: message.authorId,
    },
    result: content ? { content } : null,
    error,
  };
}
