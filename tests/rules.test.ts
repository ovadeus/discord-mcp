import assert from "node:assert/strict";
import test from "node:test";
import { runAutoReply, type AutoReplyDeps } from "../src/rules/engine.ts";
import { decideDispatch, triggerMatches } from "../src/rules/match.ts";
import { validateRule } from "../src/rules/validate.ts";
import type { AutoReplyRule, InboundMessage, NewAudit } from "../src/types.ts";

function rule(overrides: Partial<AutoReplyRule> = {}): AutoReplyRule {
  return {
    id: "r1",
    guildId: "g",
    channelId: null,
    name: "homework",
    enabled: true,
    dryRun: true,
    triggerType: "keyword",
    pattern: "homework",
    caseSensitive: false,
    wholeWord: false,
    responseMode: "template",
    responseTemplate: "Hi {{author}}",
    webhookUrl: null,
    cooldownSeconds: 60,
    ignoreBots: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function message(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    id: "m1",
    guildId: "g",
    channelId: "c",
    parentChannelId: null,
    channelName: "general",
    authorId: "ada",
    authorUsername: "ada",
    authorBot: false,
    webhookId: null,
    content: "the homework is posted",
    createdAt: 1_000,
    replyToId: null,
    mentionUserIds: [],
    mentionRoleIds: [],
    isThreadStarter: false,
    ...overrides,
  };
}

function deps(overrides: Partial<AutoReplyDeps> = {}): AutoReplyDeps & { sent: string[]; audits: NewAudit[]; webhooks: number } {
  const sent: string[] = [];
  const audits: NewAudit[] = [];
  const counters = { webhooks: 0 };
  return {
    botUserId: "bot-1",
    globalAutoReplyEnabled: false,
    now: 10_000,
    lastFiredAt: async () => null,
    send: async (input) => {
      sent.push(input.content);
      return { id: "sent-1" };
    },
    resolveWebhook: async () => {
      counters.webhooks += 1;
      return "from the webhook";
    },
    audit: async (entry) => {
      audits.push(entry);
    },
    sent,
    audits,
    get webhooks() {
      return counters.webhooks;
    },
    ...overrides,
  };
}

test("keyword, mention, and regex triggers", () => {
  assert.equal(triggerMatches(rule(), message(), "bot-1").matched, true);
  assert.equal(triggerMatches(rule({ caseSensitive: true, pattern: "Homework" }), message(), "bot-1").matched, false);
  assert.equal(triggerMatches(rule({ pattern: "quiz|exam" }), message({ content: "the exam is open" }), "bot-1").matched, true);
  assert.equal(triggerMatches(rule({ pattern: "cat", wholeWord: true }), message({ content: "category theory" }), "bot-1").matched, false);
  assert.equal(triggerMatches(rule({ pattern: "cat", wholeWord: true }), message({ content: "the cat sat" }), "bot-1").matched, true);
  assert.equal(triggerMatches(rule({ pattern: "" }), message(), "bot-1").reason, "keyword");

  const mention = rule({ triggerType: "mention", pattern: "bot" });
  assert.equal(triggerMatches(mention, message({ content: "hello <@111>" }), "111").matched, true);
  assert.equal(triggerMatches(mention, message({ mentionUserIds: ["111"], content: "hello" }), "111").matched, true);
  assert.equal(triggerMatches(mention, message(), "111").matched, false);
  const role = rule({ triggerType: "mention", pattern: "999" });
  assert.equal(triggerMatches(role, message({ content: "hey <@&999>" }), "bot-1").matched, true);

  assert.equal(triggerMatches(rule({ triggerType: "regex", pattern: "h.mework" }), message(), "bot-1").matched, true);
  assert.equal(triggerMatches(rule({ triggerType: "regex", pattern: "(" }), message(), "bot-1").reason, "invalid_regex");
  assert.equal(triggerMatches(rule({ triggerType: "regex", pattern: "(a+)+" }), message({ content: "aaaa" }), "bot-1").reason, "unsafe_regex");
});

test("channel scope includes threads under the parent channel", () => {
  const scoped = rule({ channelId: "general" });
  assert.equal(triggerMatches(scoped, message({ channelId: "other" }), "bot-1").reason, "channel");
  assert.equal(triggerMatches(scoped, message({ channelId: "thread", parentChannelId: "general" }), "bot-1").matched, true);
  assert.equal(triggerMatches(rule(), message({ authorBot: true }), "bot-1").reason, "bot");
  assert.equal(triggerMatches(rule({ ignoreBots: false }), message({ authorId: "bot-1" }), "bot-1").reason, "self");
});

test("dispatch never sends unless the rule is live and the global switch is on", () => {
  assert.equal(decideDispatch({ enabled: false, dryRun: false, globalAutoReplyEnabled: true }), "skip");
  assert.equal(decideDispatch({ enabled: true, dryRun: true, globalAutoReplyEnabled: true }), "dry_run");
  assert.equal(decideDispatch({ enabled: true, dryRun: false, globalAutoReplyEnabled: false }), "suppressed");
  assert.equal(decideDispatch({ enabled: true, dryRun: false, globalAutoReplyEnabled: true }), "send");
});

test("dry-run does not post or call a webhook", async () => {
  const harness = deps();
  const outcomes = await runAutoReply([rule({ responseMode: "webhook", webhookUrl: "https://example.com/hook" })], message(), harness);
  assert.equal(outcomes[0]?.dispatch, "dry_run");
  assert.equal(harness.sent.length, 0);
  assert.equal(harness.webhooks, 0);
  assert.equal(harness.audits[0]?.action, "auto_reply_dry_run");
});

test("a live rule is suppressed when auto-reply is globally off", async () => {
  const harness = deps({ globalAutoReplyEnabled: false });
  const outcomes = await runAutoReply([rule({ dryRun: false })], message(), harness);
  assert.equal(outcomes[0]?.dispatch, "suppressed");
  assert.equal(harness.sent.length, 0);
  assert.equal(harness.audits[0]?.action, "auto_reply_suppressed");
});

test("a live rule posts a sanitized reply when auto-reply is globally on", async () => {
  const harness = deps({ globalAutoReplyEnabled: true });
  const outcomes = await runAutoReply(
    [rule({ dryRun: false, responseTemplate: "Hi {{author}} @everyone" })],
    message(),
    harness,
  );
  assert.equal(outcomes[0]?.dispatch, "send");
  assert.equal(outcomes[0]?.sentMessageId, "sent-1");
  assert.equal(harness.sent.length, 1);
  assert.equal(harness.sent[0]?.includes("@\u200beveryone"), true);
  assert.equal(harness.sent[0]?.includes("Hi ada"), true);
  assert.equal(harness.audits[0]?.action, "auto_reply");
  assert.equal(harness.audits[0]?.dryRun, false);
});

test("disabled rules, cooldowns, and the per-message cap do not post", async () => {
  const disabled = deps({ globalAutoReplyEnabled: true });
  assert.deepEqual(await runAutoReply([rule({ enabled: false, dryRun: false })], message(), disabled), []);
  assert.equal(disabled.sent.length, 0);

  const cooling = deps({
    globalAutoReplyEnabled: true,
    now: 10_000,
    lastFiredAt: async () => 9_000,
  });
  const cooled = await runAutoReply([rule({ dryRun: false })], message(), cooling);
  assert.equal(cooled[0]?.dispatch, "cooldown");
  assert.equal(cooling.sent.length, 0);
  assert.equal(cooling.audits.length, 0);

  const capped = deps({ globalAutoReplyEnabled: true });
  const rules = [1, 2, 3, 4].map((index) => rule({ id: `r${index}`, createdAt: index, dryRun: true }));
  const outcomes = await runAutoReply(rules, message(), capped);
  assert.equal(outcomes.filter((outcome) => outcome.dispatch === "dry_run").length, 3);
  assert.equal(outcomes.filter((outcome) => outcome.dispatch === "capped").length, 1);
});

test("arming a live rule requires an explicit confirmation", () => {
  assert.throws(
    () =>
      validateRule({
        guildId: "g",
        name: "live",
        enabled: true,
        dryRun: false,
        triggerType: "keyword",
        pattern: "hello",
        responseMode: "template",
        responseTemplate: "hi",
      }),
    /confirmLive/,
  );
  const armed = validateRule({
    guildId: "g",
    name: "live",
    enabled: true,
    dryRun: false,
    confirmLive: true,
    triggerType: "keyword",
    pattern: "hello",
    responseMode: "template",
    responseTemplate: "hi",
  });
  assert.equal(armed.enabled, true);
  assert.equal(armed.dryRun, false);
  const renamed = validateRule(
    {
      guildId: "g",
      name: "renamed",
      triggerType: "keyword",
      pattern: "hello",
      responseMode: "template",
    },
    { ...armed, id: "existing" },
  );
  assert.equal(renamed.name, "renamed");
  assert.equal(renamed.dryRun, false);
  assert.throws(() => validateRule({ ...armed, id: undefined, triggerType: "regex", pattern: "(a+)+", responseMode: "template", responseTemplate: "x", guildId: "g", name: "bad" }), /unsafe/);
});
