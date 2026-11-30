const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const {
  formatPullRequestMessage,
  formatPullRequestReviewMessage,
  formatPullRequestReviewCommentMessage,
} = require("../lib/message");
const sendMessage = require("../lib/send_message").default;

const url = "https://github.com/OnelightApps/beat-android/pull/752";
const title = "Make the HDR timeout test order independent";
const pull_request = {
  title,
  number: 752,
  body: "",
  draft: false,
  merged: false,
  html_url: url,
  diff_url: url + ".diff",
  requested_reviewers: [{ login: "someone-else" }],
};
const sender = { login: "alice" };
const pullRequestEvent = (action, updates) => ({
  action,
  sender,
  pull_request: { ...pull_request, ...updates },
});
const reviewEvent = (state, body = null, action = "submitted") => ({
  ...pullRequestEvent(action),
  review: { state, body, html_url: url + "#pullrequestreview-10" },
});
const comment = (id, overrides) => ({
  path: "Tests/HdrTest.kt",
  body: "Finding " + id,
  html_url: url + "#discussion_r" + id,
  ...overrides,
});

test("merged and unmerged closures have distinct compact outcomes", () => {
  assert.equal(formatPullRequestMessage(pullRequestEvent("closed", { merged: true })), [
    "*🔀 Merged* \\#752", title, `alice · [Open PR](${url})`,
  ].join("\n"));
  assert.equal(formatPullRequestMessage(pullRequestEvent("closed")), [
    "*Closed without merge* \\#752", title, `alice · [Open PR](${url})`,
  ].join("\n"));
});

test("approval identifies the reviewer and omits empty fields", () => {
  assert.equal(formatPullRequestReviewMessage(reviewEvent("APPROVED"), []), [
    "*✅ Approved by alice* \\#752", title, `[Open review](${url}#pullrequestreview-10)`,
  ].join("\n"));
});

test("approval uses the recorded review author", () => {
  const event = reviewEvent("approved");
  event.review.user = { login: "bob" };
  assert.match(formatPullRequestReviewMessage(event, []), /^\*✅ Approved by bob\*/);
});

test("a changes request shows context, two inline previews and a direct review link", () => {
  const body = "Please fix the dispatch order.\n\nAdd a regression test for the timing.";
  const comments = Array.from({ length: 26 }, (_, i) => comment(i + 1));
  assert.equal(formatPullRequestReviewMessage(reviewEvent("changes_requested", body), comments), [
    "*⚠️ Changes requested* \\#752", title,
    "Please fix the dispatch order\\.\nAdd a regression test for the timing\\.",
    `• [Tests/HdrTest\\.kt](${url}#discussion_r1) · Finding 1`,
    `• [Tests/HdrTest\\.kt](${url}#discussion_r2) · Finding 2`,
    `alice · 26 inline comments · [Open review](${url}#pullrequestreview-10)`,
  ].join("\n"));
});

test("a missing comment list keeps the review outcome and link", () => {
  const expected = [
    "*⚠️ Changes requested* \\#752", title, `alice · [Open review](${url}#pullrequestreview-10)`,
  ].join("\n");
  for (const comments of [undefined, null]) {
    assert.equal(formatPullRequestReviewMessage(reviewEvent("changes_requested"), comments), expected);
  }
});

test("a review request names the receiver from the event", () => {
  const event = pullRequestEvent("review_requested");
  const forUser = formatPullRequestMessage({ ...event, requested_reviewer: { login: "bob" } });
  const forTeam = formatPullRequestMessage({
    ...event,
    requested_reviewer: null,
    requested_team: { slug: "mobile-team" },
  });
  assert.equal(forUser, [
    "*👀 Review requested* \\#752", title, `alice → bob · [Open PR](${url})`,
  ].join("\n"));
  assert.equal(forTeam, [
    "*👀 Review requested* \\#752", title, `alice → mobile\\-team · [Open PR](${url})`,
  ].join("\n"));
});

test("a long PR description keeps one short prose excerpt and the PR link", () => {
  const body = [
    "<!--",
    "Template guidance",
    "-->",
    "## Summary",
    "```js",
    "const incidentalExample = 1;",
    "```",
    "A".repeat(550),
    "More implementation details.",
  ].join("\n");
  assert.equal(formatPullRequestMessage(pullRequestEvent("opened", { body })), [
    "*🚀 Opened* \\#752", title, "A".repeat(440) + "…", `alice · [Open PR](${url})`,
  ].join("\n"));
});

test("direct subscriptions for ready, sync, review edits and dismissals still render", () => {
  const ready = formatPullRequestMessage(pullRequestEvent("ready_for_review"));
  const sync = formatPullRequestMessage(pullRequestEvent("synchronize"));
  const edited = formatPullRequestReviewMessage(reviewEvent("approved", "Updated", "edited"));
  const dismissed = formatPullRequestReviewMessage(reviewEvent("dismissed", null, "dismissed"));
  assert.match(ready, /^\*👀 Ready for review\* \\#752/);
  assert.ok(sync.endsWith(`[View diff](${url}.diff)`));
  assert.match(edited, /^\*✏️ Review edited\* \\#752/);
  assert.ok(edited.includes("alice · Approved · [Open review]"));
  assert.match(dismissed, /^\*Review dismissed\* \\#752/);
  assert.ok(dismissed.endsWith(`[Open review](${url}#pullrequestreview-10)`));
});

test("single comments and thread replies link directly to the comment", () => {
  for (const [item, heading] of [
    [comment(1), "New comment"],
    [comment(2, { in_reply_to_id: 1 }), "Reply"],
  ]) {
    assert.equal(formatPullRequestReviewMessage(reviewEvent("commented"), [item]), [
      `*💬 ${heading}* \\#752`,
      title,
      "`Tests/HdrTest.kt`",
      item.body,
      `alice · [Open comment](${item.html_url})`,
    ].join("\n"));
  }
});

test("a short reply keeps the follow-up line that explains what changed", () => {
  const item = comment(2, { body: "Fixed.\nThe timeout now starts after dispatch.", in_reply_to_id: 1 });
  const message = formatPullRequestReviewMessage(reviewEvent("commented"), [item]);
  assert.ok(message.includes("Fixed\\.\nThe timeout now starts after dispatch\\."));
  assert.ok(message.endsWith(`[Open comment](${item.html_url})`));
});

test("standalone comment events keep their headings and valid destinations", () => {
  const item = comment(1);
  const created = formatPullRequestReviewCommentMessage({ ...pullRequestEvent("created"), comment: item });
  const edited = formatPullRequestReviewCommentMessage({ ...pullRequestEvent("edited"), comment: item });
  const deleted = formatPullRequestReviewCommentMessage({ ...pullRequestEvent("deleted"), comment: item });
  assert.match(created, /^\*💬 New comment\* \\#752/);
  assert.match(edited, /^\*✏️ Comment edited\* \\#752/);
  assert.ok(edited.endsWith(`[Open comment](${item.html_url})`));
  assert.equal(deleted, [
    "*Comment deleted* \\#752", title, `alice · [Open PR](${url})`,
  ].join("\n"));
});

test("escaped fallback keeps the primary link and safely formats special characters", () => {
  const event = pullRequestEvent("opened", {
    title: "Fix `A_B` [alpha]",
    body: "Use **fallback** if needed.",
    html_url: url + "#example(foo)",
  });
  assert.equal(formatPullRequestMessage(event, false), [
    "*🚀 Opened* \\#752",
    "Fix \\`A\\_B\\` \\[alpha\\]",
    "Use \\*\\*fallback\\*\\* if needed\\.",
    `alice · [Open PR](${url}#example(foo\\))`,
  ].join("\n"));
});

test("Telegram requests disable link previews and keep the forum topic", async (t) => {
  const post = t.mock.method(axios, "post", async () => ({ data: { ok: true } }));
  await sendMessage("-1001", "42", "test message", "https://example.test/sendMessage");
  assert.deepEqual(post.mock.calls[0].arguments[1], {
    chat_id: "-1001",
    message_thread_id: "42",
    text: "test message",
    parse_mode: "MarkdownV2",
    link_preview_options: { is_disabled: true },
  });
});

test("HTTP 200 without Telegram delivery confirmation is a failure", async (t) => {
  const post = t.mock.method(axios, "post", async () => ({ data: { ok: false, error_code: 400 } }));
  await assert.rejects(
    sendMessage("-1001", "42", "test message", "https://example.test/sendMessage"),
    /Telegram did not confirm message delivery/,
  );
  assert.equal(post.mock.callCount(), 1);
});

test("a retry_after outside the job budget does not retry early", async (t) => {
  t.mock.method(global, "setTimeout", (callback) => queueMicrotask(callback));
  const error = Object.assign(new Error("rate limited"), {
    isAxiosError: true,
    response: { status: 429, data: { parameters: { retry_after: 500 } } },
  });
  const post = t.mock.method(axios, "post", async () => { throw error; });
  await assert.rejects(sendMessage("-1001", "42", "test message", "https://example.test/sendMessage"), error);
  assert.equal(post.mock.callCount(), 1);
});
