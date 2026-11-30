import type {
  PullRequestEvent,
  PullRequestReviewCommentEvent,
  PullRequestReviewEvent,
} from "@octokit/webhooks-types";
import telegramifyMarkdown from "telegramify-markdown";
import { clip, escapeMarkdown, formatLocation, singleComment } from "./review";
import type { ReviewComment } from "./review";

const MAX_TITLE_LENGTH = 256;
const MAX_EXCERPT_LENGTH = 440;
const MAX_EXCERPT_LINES = 5;
const MAX_INLINE_PREVIEWS = 2;
const MAX_INLINE_EXCERPT_LENGTH = 120;
const REVIEW_STATUSES: Record<string, string | undefined> = {
  changes_requested: "⚠️ Changes requested",
  commented: "💬 Review comments",
  dismissed: "Review dismissed",
};

type PullRequest = { number: number; title: string };
type Link = { label: string; url: string };

function link({ label, url }: Link): string {
  // MarkdownV2 has different escaping rules inside a link destination.
  return `[${escapeMarkdown(label)}](${url.replace(/([\\)])/g, "\\$1")})`;
}

function formatTitle(text: string, richText: boolean): string {
  const title = clip(text, MAX_TITLE_LENGTH);
  if (!richText) return escapeMarkdown(title);
  return title.split(/(`[^`]+`)/).map((part) =>
    /^`[^`]+`$/.test(part)
      ? "`" + part.slice(1, -1).replace(/([\\`])/g, "\\$1") + "`"
      : escapeMarkdown(part)
  ).join("");
}

function excerpt(
  text: string | null | undefined,
  richText: boolean,
  length = MAX_EXCERPT_LENGTH,
  lineCount = MAX_EXCERPT_LINES,
): string {
  const prose = (text ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const lines: string[] = [];
  let fence = "";
  for (const rawLine of prose.split(/\r?\n/)) {
    const line = rawLine.trim();
    const marker = line.match(/^(`{3,}|~{3,})/)?.[0];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length && marker === line) {
        fence = "";
      }
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (!line || /^#{1,6}(\s|$)/.test(line) || /^[-*_]{3,}$/.test(line)) continue;
    lines.push(line);
    if (lines.length >= lineCount) break;
  }
  if (lines.length === 0) return "";
  const preview = clip(lines.join("\n"), length);
  return richText ? telegramifyMarkdown(preview, "escape").trim() : escapeMarkdown(preview);
}

function inlinePreviews(comments: ReviewComment[], richText: boolean): string[] {
  const previews: string[] = [];
  for (const comment of comments) {
    const summary = excerpt(comment.body, richText, MAX_INLINE_EXCERPT_LENGTH, 1);
    if (!summary) continue;
    const file = clip(comment.path.split("/").slice(-2).join("/"), 80);
    previews.push(`• ${link({ label: file, url: comment.html_url })} · ${summary}`);
    if (previews.length >= MAX_INLINE_PREVIEWS) break;
  }
  return previews;
}

function render(
  pr: PullRequest,
  status: string,
  target: Link,
  richText: boolean,
  options: { body?: string | null; location?: string; previews?: string[]; context?: string[] } = {},
): string {
  const footer = [...(options.context ?? []).map(escapeMarkdown), link(target)].join(" · ");
  return [
    `*${escapeMarkdown(status)}* \\#${pr.number}`,
    formatTitle(pr.title, richText),
    options.location,
    excerpt(options.body, richText),
    ...(options.previews ?? []),
    footer,
  ].filter(Boolean).join("\n");
}

export function formatPullRequestMessage(payload: PullRequestEvent, richText = true): string {
  const { action, pull_request: pr, sender } = payload;
  const target = { label: "Open PR", url: pr.html_url };
  const context = [sender.login];

  switch (action) {
    case "opened":
      return render(pr, "🚀 Opened", target, richText, { body: pr.body, context });
    case "ready_for_review":
      return render(pr, "👀 Ready for review", target, richText, { context });
    case "closed":
      return render(pr, pr.merged ? "🔀 Merged" : "Closed without merge", target, richText, { context });
    case "review_requested": {
      const reviewer = "requested_reviewer" in payload ? payload.requested_reviewer?.login : undefined;
      const team = "requested_team" in payload ? payload.requested_team?.slug : undefined;
      const recipient = reviewer ?? team;
      return render(pr, "👀 Review requested", target, richText, {
        context: recipient ? [`${sender.login} → ${recipient}`] : context,
      });
    }
    case "synchronize":
      return render(pr, "🔄 Updated", { label: "View diff", url: pr.diff_url }, richText, { context });
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}

export function formatPullRequestReviewMessage(
  payload: PullRequestReviewEvent,
  comments: ReviewComment[] | undefined | null,
  richText = true,
): string {
  const { action, pull_request: pr, sender, review } = payload;
  const target = { label: "Open review", url: review.html_url };
  switch (action) {
    case "submitted": {
      const author = review.user?.login ?? sender.login;
      const single = comments && singleComment(review, comments);
      if (single) {
        return render(
          pr,
          single.in_reply_to_id ? "💬 Reply" : "💬 New comment",
          { label: "Open comment", url: single.html_url },
          richText,
          { body: single.body, location: formatLocation(single), context: [author] },
        );
      }

      const state = review.state.toLowerCase();
      const approved = state === "approved";
      const status = approved ? `✅ Approved by ${author}` : REVIEW_STATUSES[state] ?? "Review submitted";
      const context = approved ? [] : [author];
      if (comments?.length) {
        const count = comments.length;
        context.push(`${count} inline ${count === 1 ? "comment" : "comments"}`);
      }
      return render(pr, status, target, richText, {
        body: review.body,
        previews: comments ? inlinePreviews(comments, richText) : [],
        context,
      });
    }
    case "dismissed":
      return render(pr, "Review dismissed", target, richText, { context: [sender.login] });
    case "edited": {
      const state = review.state.toLowerCase().replace(/_/g, " ");
      const label = state.charAt(0).toUpperCase() + state.slice(1);
      return render(pr, "✏️ Review edited", target, richText, {
        body: review.body,
        context: [sender.login, label],
      });
    }
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}

export function formatPullRequestReviewCommentMessage(
  payload: PullRequestReviewCommentEvent,
  richText = true,
): string {
  const { action, pull_request: pr, sender, comment } = payload;
  const target = { label: "Open comment", url: comment.html_url };
  const context = [sender.login];
  const options = { body: comment.body, location: formatLocation(comment), context };

  switch (action) {
    case "created":
      return render(pr, comment.in_reply_to_id ? "💬 Reply" : "💬 New comment", target, richText, options);
    case "edited":
      return render(pr, "✏️ Comment edited", target, richText, options);
    case "deleted":
      return render(pr, "Comment deleted", { label: "Open PR", url: pr.html_url }, richText, { context });
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}
