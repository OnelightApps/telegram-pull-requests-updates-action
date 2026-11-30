const test = require("node:test");
const assert = require("node:assert");
const { singleComment, escapeMarkdown, clip } = require("../lib/review");
const { isMarkdownParseError, retryDelay } = require("../lib/send_message");

const comment = (n, extra = {}) => ({ body: `**Finding** ${n}.\nDetails`, path: "Sources/A.swift", html_url: `https://x/c${n}`, ...extra });

test("a thread reply is sent as the comment", () => {
  const reply = comment(1, { in_reply_to_id: 7 });
  assert.strictEqual(singleComment({ body: "", state: "commented" }, [reply]), reply);
  assert.strictEqual(singleComment({ body: null, state: "COMMENTED" }, [reply]), reply);
});

test("a review with text, a verdict or several comments stays a review", () => {
  assert.strictEqual(singleComment({ body: "Summary", state: "commented" }, [comment(1)]), undefined);
  assert.strictEqual(singleComment({ body: "", state: "approved" }, [comment(1)]), undefined);
  assert.strictEqual(singleComment({ body: "", state: "commented" }, [comment(1), comment(2)]), undefined);
  assert.strictEqual(singleComment({ body: "", state: "approved" }, []), undefined);
});

test("escaping and clipping keep MarkdownV2 valid", () => {
  assert.strictEqual(escapeMarkdown("a\\.b"), "a\\\\\\.b");
  assert.strictEqual(clip("ab😀c", 3), "ab😀…");
  assert.strictEqual(clip("ab😀", 2), "ab…");
});

const axiosError = (status, data) => ({ isAxiosError: true, response: status && { status, data } });

test("429 waits as Telegram asks, other client errors are final", () => {
  assert.strictEqual(retryDelay(axiosError(429, { parameters: { retry_after: 5 } }), 1), 6);
  assert.strictEqual(retryDelay(axiosError(429, { parameters: { retry_after: 500 } }), 1), 501);
  assert.strictEqual(retryDelay(axiosError(429, {}), 4), 6);
  assert.strictEqual(retryDelay(axiosError(429, {}), 5), undefined);
  assert.strictEqual(retryDelay(axiosError(400, {}), 1), undefined);
  assert.strictEqual(retryDelay(axiosError(502, {}), 2), 6);
  assert.strictEqual(retryDelay(axiosError(undefined), 1), 3);
  assert.strictEqual(retryDelay(new Error("x"), 1), undefined);
});

test("escaped fallback is for explicit Markdown parse errors", () => {
  assert.equal(isMarkdownParseError(axiosError(400, { description: "Bad Request: can't parse entities" })), true);
  assert.equal(isMarkdownParseError(axiosError(400, { description: "Bad Request: message thread not found" })), false);
  assert.equal(isMarkdownParseError(axiosError(403, { description: "can't parse entities" })), false);
});
