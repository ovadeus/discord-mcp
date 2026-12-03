import type { AppContext } from "../context.js";
import { errorMessage, UserError } from "../errors.js";
import { runAutoReply } from "../rules/engine.js";
import { fetchWebhookResponse } from "../rules/webhook.js";
import type { InboundMessage } from "../types.js";
import { persistInbound } from "./persist.js";

export async function postMessage(
  app: AppContext,
  input: { channelId: string; content: string; replyToId?: string; allowEveryone?: boolean },
): Promise<InboundMessage> {
  if (!app.limiter.allow(input.channelId)) {
    throw new UserError("Sending too quickly in that channel. Wait a few seconds and try again.");
  }
  const sent = await app.discord.sendMessage(input);
  await persistInbound(app.store, sent);
  return sent;
}

export async function handleCreatedMessage(app: AppContext, message: InboundMessage): Promise<void> {
  await persistInbound(app.store, message);
  const bot = app.discord.botUser();
  if (!bot) return;
  try {
    const rules = await app.store.listRules(message.guildId);
    if (rules.length === 0) return;
    await runAutoReply(rules, message, {
      botUserId: bot.id,
      globalAutoReplyEnabled: app.config.autoReplyEnabled,
      now: Date.now(),
      lastFiredAt: (ruleId, channelId) => app.store.lastRuleFireAt(ruleId, channelId),
      send: async (input) => {
        const sent = await postMessage(app, { ...input, allowEveryone: false });
        return { id: sent.id };
      },
      resolveWebhook: async (rule, source) => {
        if (!rule.webhookUrl) return null;
        return fetchWebhookResponse({
          url: rule.webhookUrl,
          payload: {
            guildId: source.guildId,
            channelId: source.channelId,
            messageId: source.id,
            authorId: source.authorId,
            authorName: source.authorUsername,
            content: source.content,
            ruleId: rule.id,
          },
        });
      },
      audit: async (entry) => {
        await app.store.insertAudit(entry);
      },
    });
  } catch (err) {
    app.log.error("auto-reply failed", { messageId: message.id, error: errorMessage(err) });
  }
}
