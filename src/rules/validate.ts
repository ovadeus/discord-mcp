import { UserError } from "../errors.js";
import type { AutoReplyRule, ResponseMode, RuleInput, TriggerType } from "../types.js";
import { isUnsafeRegex } from "./match.js";
import { validateWebhookUrl } from "./webhook.js";

const TRIGGERS = new Set<TriggerType>(["keyword", "mention", "regex"]);
const MODES = new Set<ResponseMode>(["template", "webhook"]);

export function validateRule(input: RuleInput, existing?: AutoReplyRule, now = Date.now()): AutoReplyRule {
  if (!input.guildId?.trim()) throw new UserError("guildId is required");
  if (!input.name?.trim()) throw new UserError("name is required");
  if (!TRIGGERS.has(input.triggerType)) throw new UserError("triggerType must be keyword, mention, or regex");
  if (!MODES.has(input.responseMode)) throw new UserError("responseMode must be template or webhook");

  const pattern = input.pattern ?? "";
  if (input.triggerType === "keyword" && pattern.trim() === "") {
    throw new UserError("keyword rules need a pattern (use | between alternatives)");
  }
  if (input.triggerType === "regex") {
    if (pattern.length > 200) throw new UserError("regex patterns are limited to 200 characters");
    if (isUnsafeRegex(pattern)) throw new UserError("regex pattern was rejected as unsafe");
    try {
      new RegExp(pattern, "u");
    } catch {
      throw new UserError("regex pattern does not compile");
    }
  }
  if (pattern.length > 500) throw new UserError("pattern is limited to 500 characters");

  const enabled = input.enabled ?? existing?.enabled ?? false;
  const dryRun = input.dryRun ?? existing?.dryRun ?? true;
  const wasLive = existing?.enabled === true && existing.dryRun === false;
  const willBeLive = enabled && !dryRun;
  if (willBeLive && !wasLive && input.confirmLive !== true) {
    throw new UserError(
      "Refusing to arm a live auto-reply. Set confirmLive true only when this rule should be allowed to post, and also set AUTO_REPLY_ENABLED=true on the server. Until then, leave dryRun true.",
    );
  }

  const responseTemplate = input.responseTemplate === undefined ? (existing?.responseTemplate ?? null) : input.responseTemplate;
  const webhookUrl = input.webhookUrl === undefined ? (existing?.webhookUrl ?? null) : input.webhookUrl;
  if (input.responseMode === "template" && !(responseTemplate && responseTemplate.trim())) {
    throw new UserError("template rules need responseTemplate");
  }
  if (input.responseMode === "webhook") {
    if (!webhookUrl) throw new UserError("webhook rules need webhookUrl");
    const problem = validateWebhookUrl(webhookUrl);
    if (problem) throw new UserError(problem);
  }

  const cooldownSeconds = input.cooldownSeconds ?? existing?.cooldownSeconds ?? 60;
  if (!Number.isInteger(cooldownSeconds) || cooldownSeconds < 0 || cooldownSeconds > 86_400) {
    throw new UserError("cooldownSeconds must be an integer from 0 to 86400");
  }

  const createdAt = existing?.createdAt ?? now;
  return {
    id: existing?.id ?? input.id ?? "",
    guildId: existing?.guildId ?? input.guildId,
    channelId: input.channelId === undefined ? (existing?.channelId ?? null) : input.channelId || null,
    name: input.name.trim(),
    enabled,
    dryRun,
    triggerType: input.triggerType,
    pattern,
    caseSensitive: input.caseSensitive ?? existing?.caseSensitive ?? false,
    wholeWord: input.wholeWord ?? existing?.wholeWord ?? false,
    responseMode: input.responseMode,
    responseTemplate: responseTemplate?.trim() ? responseTemplate : null,
    webhookUrl: webhookUrl?.trim() ? webhookUrl.trim() : null,
    cooldownSeconds,
    ignoreBots: input.ignoreBots ?? existing?.ignoreBots ?? true,
    createdAt,
    updatedAt: now,
  };
}
