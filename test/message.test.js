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
const boldTitle = `*Title: ${title}*`;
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
const sender = { id: 12, login: "alice", html_url: "https://github.com/alice" };
const aliceLink = `[alice](${sender.html_url})`;
const prNumber = `[\\#752](${url})`;
const reviewLink = `[Review](${url}#pullrequestreview-10)`;
const reviewer = { login: "bob", html_url: "https://github.example.test/bob" };
const bobLink = `[bob](${reviewer.html_url})`;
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
    `🔀 Merged · ${prNumber}`, boldTitle, `*Merged by:* ${aliceLink}`,
  ].join("\n"));
  assert.equal(formatPullRequestMessage(pullRequestEvent("closed")), [
    `Closed Without Merge · ${prNumber}`, boldTitle, `*Closed by:* ${aliceLink}`,
  ].join("\n"));
});

test("approval identifies the reviewer and omits empty fields", () => {
  assert.equal(formatPullRequestReviewMessage(reviewEvent("APPROVED"), []), [
    `✅ Approved · ${prNumber}`, boldTitle, `*Reviewer:* ${aliceLink}`, "", reviewLink,
  ].join("\n"));
});

test("approval uses the recorded review author", () => {
  const event = reviewEvent("approved");
  event.review.user = reviewer;
  assert.ok(formatPullRequestReviewMessage(event, []).endsWith(`*Reviewer:* ${bobLink}\n\n${reviewLink}`));
});

test("a changes request shows context, five inline previews and a direct review link", () => {
  const body = "Please fix the dispatch order.\n\nAdd a regression test for the timing.";
  const comments = Array.from({ length: 26 }, (_, i) => comment(i + 1));
  assert.equal(formatPullRequestReviewMessage(reviewEvent("changes_requested", body), comments), [
    `⚠️ Changes Requested · ${prNumber}`, boldTitle, `*Reviewer:* ${aliceLink}`, "",
    "Please fix the dispatch order\\.\nAdd a regression test for the timing\\.",
    `• [Tests/HdrTest\\.kt](${url}#discussion_r1) · Finding 1`,
    `• [Tests/HdrTest\\.kt](${url}#discussion_r2) · Finding 2`,
    `• [Tests/HdrTest\\.kt](${url}#discussion_r3) · Finding 3`,
    `• [Tests/HdrTest\\.kt](${url}#discussion_r4) · Finding 4`,
    `• [Tests/HdrTest\\.kt](${url}#discussion_r5) · Finding 5`,
    "26 inline comments",
    "", reviewLink,
  ].join("\n"));
});

test("a failed inline lookup shows a notice while an empty or skipped lookup keeps the review compact", () => {
  const event = reviewEvent("changes_requested");
  const header = [`⚠️ Changes Requested · ${prNumber}`, boldTitle, `*Reviewer:* ${aliceLink}`];
  assert.equal(formatPullRequestReviewMessage(event, null), [
    ...header, "", "Inline comments unavailable", "", reviewLink,
  ].join("\n"));
  for (const comments of [undefined, []]) {
    assert.equal(formatPullRequestReviewMessage(event, comments), [
      ...header, "", reviewLink,
    ].join("\n"));
  }
});

test("a code-only inline comment keeps its link and the end of a long path", () => {
  const item = comment(1, {
    body: "```swift\nlet value = 42\n```",
    path: `${"a".repeat(150)}/HDRExporter.swift`,
  });
  const message = formatPullRequestReviewMessage(reviewEvent("changes_requested"), [item, comment(2)]);
  assert.ok(message.includes(`• […${"a".repeat(61)}/HDRExporter\\.swift](${item.html_url})\n`));
  assert.ok(message.includes("2 inline comments"));
});

test("a review request puts the linked PR number beside the status and labels the title", () => {
  const event = pullRequestEvent("review_requested");
  const forUser = formatPullRequestMessage({ ...event, requested_reviewer: reviewer });
  const forTeam = formatPullRequestMessage({
    ...event,
    requested_reviewer: null,
    requested_team: { slug: "mobile-team" },
  });
  assert.equal(forUser, [
    `👀 Review Requested · ${prNumber}`, boldTitle, `*Requested by:* ${aliceLink}`, `*Reviewer:* ${bobLink}`,
  ].join("\n"));
  assert.equal(forTeam, [
    `👀 Review Requested · ${prNumber}`, boldTitle, `*Requested by:* ${aliceLink}`, "*Reviewer:* mobile\\-team",
  ].join("\n"));
  assert.equal(formatPullRequestMessage(event), [
    `👀 Review Requested · ${prNumber}`, boldTitle, `*Requested by:* ${aliceLink}`,
  ].join("\n"));
});

test("display names are clickable and the configured name takes priority by user ID", () => {
  const event = {
    ...pullRequestEvent("opened"),
    sender: { ...sender, name: "Alice [GitHub]" },
  };
  const fromWebhook = formatPullRequestMessage(event);
  assert.ok(fromWebhook.endsWith(`*By:* [Alice \\[GitHub\\]](${sender.html_url})`));
  const fromConfig = formatPullRequestMessage(event, true, { "12": "Alice Example" });
  assert.ok(fromConfig.endsWith(`*By:* [Alice Example](${sender.html_url})`));
  assert.equal(formatPullRequestMessage(event, true, { "12": false }), fromWebhook);
});

test("a review request preserves the person's or team's display name", () => {
  const event = pullRequestEvent("review_requested");
  const person = formatPullRequestMessage({
    ...event,
    requested_reviewer: { ...reviewer, name: "Bob Example" },
  });
  const team = formatPullRequestMessage({
    ...event,
    requested_team: { slug: "mobile-team", name: "Mobile Team" },
  });
  assert.ok(person.endsWith(`*Requested by:* ${aliceLink}\n*Reviewer:* [Bob Example](${reviewer.html_url})`));
  assert.ok(team.endsWith(`*Requested by:* ${aliceLink}\n*Reviewer:* Mobile Team`));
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
    `🚀 Opened · ${prNumber}`, boldTitle, `*By:* ${aliceLink}`, "", "A".repeat(440) + "…",
  ].join("\n"));
});

test("direct subscriptions for ready, sync, review edits and dismissals still render", () => {
  const ready = formatPullRequestMessage(pullRequestEvent("ready_for_review"));
  const sync = formatPullRequestMessage(pullRequestEvent("synchronize"));
  const edited = formatPullRequestReviewMessage(reviewEvent("approved", "Updated", "edited"));
  const dismissed = formatPullRequestReviewMessage(reviewEvent("dismissed", null, "dismissed"));
  assert.equal(ready, [
    `👀 Ready for Review · ${prNumber}`, boldTitle, `*By:* ${aliceLink}`,
  ].join("\n"));
  assert.equal(sync, [
    `🔄 Updated · ${prNumber}`, boldTitle, `*By:* ${aliceLink}`, "", `[Diff](${url}.diff)`,
  ].join("\n"));
  assert.ok(edited.startsWith(`✏️ Review Edited · ${prNumber}\n${boldTitle}\n`));
  assert.ok(edited.endsWith(`*Edited by:* ${aliceLink}\n\nUpdated\nApproved\n\n${reviewLink}`));
  assert.equal(dismissed, [
    `Review Dismissed · ${prNumber}`, boldTitle, `*Dismissed by:* ${aliceLink}`, "", reviewLink,
  ].join("\n"));
});

test("new comments and replies show a short excerpt from either webhook", () => {
  for (const [item, heading] of [
    [comment(1), "New Comment"],
    [comment(2, { in_reply_to_id: 1 }), "Reply"],
  ]) {
    const expected = [
      `💬 ${heading} · ${prNumber}`,
      boldTitle,
      `*By:* ${aliceLink}`,
      "",
      item.body,
      "",
      `[Comment](${item.html_url})`,
    ].join("\n");
    assert.equal(formatPullRequestReviewMessage(reviewEvent("commented"), [item]), expected);
    assert.equal(formatPullRequestReviewCommentMessage({ ...pullRequestEvent("created"), comment: item }), expected);
  }
});

test("a reply on a draft keeps two excerpt lines and the direct comment link", () => {
  const item = comment(2, { body: "Fixed.\nThe timeout now starts after dispatch.\nThird line.", in_reply_to_id: 1 });
  const event = { ...reviewEvent("commented"), pull_request: { ...pull_request, draft: true } };
  assert.equal(formatPullRequestReviewMessage(event, [item]), [
    `💬 Reply · ${prNumber} · Draft`, boldTitle, `*By:* ${aliceLink}`, "",
    "Fixed\\.", "The timeout now starts after dispatch\\.", "", `[Comment](${item.html_url})`,
  ].join("\n"));
});

test("comment edits keep the location, body, and direct link while deletions keep the PR link", () => {
  const item = comment(1);
  const edited = formatPullRequestReviewCommentMessage({ ...pullRequestEvent("edited"), comment: item });
  const deleted = formatPullRequestReviewCommentMessage({ ...pullRequestEvent("deleted"), comment: item });
  assert.equal(edited, [
    `✏️ Comment Edited · ${prNumber}`, boldTitle, `*Edited by:* ${aliceLink}`, "",
    "`Tests/HdrTest.kt`", item.body, "", `[Comment](${item.html_url})`,
  ].join("\n"));
  assert.equal(deleted, [
    `Comment Deleted · ${prNumber}`, boldTitle, `*Deleted by:* ${aliceLink}`,
  ].join("\n"));
});

test("a comment on a draft keeps the same layout with the Draft marker in the header", () => {
  const item = comment(1);
  const event = { ...pullRequestEvent("created", { draft: true }), comment: item };
  assert.equal(formatPullRequestReviewCommentMessage(event), [
    `💬 New Comment · ${prNumber} · Draft`, boldTitle, `*By:* ${aliceLink}`, "",
    item.body, "", `[Comment](${item.html_url})`,
  ].join("\n"));
});

test("escaped fallback keeps the primary link and safely formats special characters", () => {
  const event = pullRequestEvent("opened", {
    title: "Fix `A_B` [alpha]",
    body: "Use **fallback** if needed.",
    html_url: url + "#example(foo)",
  });
  assert.equal(formatPullRequestMessage(event, false), [
    `🚀 Opened · [\\#752](${url}#example(foo\\))`,
    "*Title: Fix \\`A\\_B\\` \\[alpha\\]*",
    `*By:* ${aliceLink}`,
    "",
    "Use \\*\\*fallback\\*\\* if needed\\.",
  ].join("\n"));
  assert.ok(formatPullRequestMessage(event).includes("\n*Title: Fix *`A_B`* \\[alpha\\]*\n"));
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

test("Telegram requests without a topic omit the thread ID", async (t) => {
  const post = t.mock.method(axios, "post", async () => ({ data: { ok: true } }));
  await sendMessage("-1001", "", "test message", "https://example.test/sendMessage");
  assert.equal(Object.hasOwn(post.mock.calls[0].arguments[1], "message_thread_id"), false);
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
