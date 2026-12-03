import assert from "node:assert/strict";
import test from "node:test";
import { fetchWebhookResponse, isPrivateOrLocalAddress, parseWebhookBody, validateWebhookUrl } from "../src/rules/webhook.ts";

test("webhook URLs must be public https endpoints", () => {
  assert.equal(validateWebhookUrl("http://example.com/hook"), "Webhook URL must use https");
  assert.equal(validateWebhookUrl("https://user:pass@example.com/hook"), "Webhook URL must not include credentials");
  assert.equal(validateWebhookUrl("https://127.0.0.1/hook"), "Webhook host is not allowed");
  assert.equal(validateWebhookUrl("https://localhost/hook"), "Webhook host is not allowed");
  assert.equal(validateWebhookUrl("https://example.com/hook"), null);
  assert.equal(isPrivateOrLocalAddress("10.1.2.3"), true);
  assert.equal(isPrivateOrLocalAddress("192.168.1.9"), true);
  assert.equal(isPrivateOrLocalAddress("172.16.0.1"), true);
  assert.equal(isPrivateOrLocalAddress("8.8.8.8"), false);
  assert.equal(isPrivateOrLocalAddress("::ffff:127.0.0.1"), true);
});

test("webhook responses accept a JSON content field or plain text", () => {
  assert.equal(parseWebhookBody('{"content":" hello "}', "application/json"), "hello");
  assert.equal(parseWebhookBody('{"response":"ok"}', "application/json"), "ok");
  assert.equal(parseWebhookBody("  plain  ", "text/plain"), "plain");
  assert.equal(parseWebhookBody("{}", "application/json"), null);
});

test("a webhook is not called when DNS resolves to a private address", async () => {
  let called = false;
  await assert.rejects(
    () =>
      fetchWebhookResponse({
        url: "https://hooks.example.com/reply",
        payload: { content: "hi" },
        lookup: async () => ["10.0.0.8"],
        fetchFn: async () => {
          called = true;
          return new Response("no");
        },
      }),
    /blocked address/,
  );
  assert.equal(called, false);
});

test("a public webhook result is the reply text", async () => {
  const text = await fetchWebhookResponse({
    url: "https://hooks.example.com/reply",
    payload: { content: "hi" },
    lookup: async () => ["8.8.8.8"],
    fetchFn: async () => new Response(JSON.stringify({ content: "Sure, problem 3 is required." }), { headers: { "content-type": "application/json" } }),
  });
  assert.equal(text, "Sure, problem 3 is required.");
});
