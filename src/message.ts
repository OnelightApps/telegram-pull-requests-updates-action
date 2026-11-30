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

type PullRequest = { number: number; title: string; html_url: string };
type GitHubUser = { id?: number; login: string; name?: string | null; html_url?: string };
export type UserNames = Record<string, unknown>;
type Link = { label: string; url: string };

function link({ label, url }: Link): string {
  // MarkdownV2 has different escaping rules inside a link destination.
  return `[${escapeMarkdown(label)}](${url.replace(/([\\)])/g, "\\$1")})`;
}

function profile(user: GitHubUser, names: UserNames): string {
  const mapped = user.id === undefined ? undefined : names[String(user.id)];
  const preferred = typeof mapped === "string" ? mapped.trim() : "";
  const label = clip((preferred || user.name?.trim() || user.login).replace(/\s+/g, " "), 100);
  return user.html_url ? link({ label, url: user.html_url }) : escapeMarkdown(label);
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
  richText: boolean,
  options: {
    by?: string;
    body?: string | null;
    location?: string;
    previews?: string[];
    context?: string[];
    target?: Link;
  } = {},
): string {
  const number = link({ label: `#${pr.number}`, url: pr.html_url });
  const byline = options.by ? ` ${options.by}` : "";
  const footer = [...(options.context ?? []), options.target && link(options.target)].filter(Boolean).join(" · ");
  return [
    `*${escapeMarkdown(status)}*${byline} ${number}`,
    formatTitle(pr.title, richText),
    options.location,
    excerpt(options.body, richText),
    ...(options.previews ?? []),
    footer,
  ].filter(Boolean).join("\n");
}

export function formatPullRequestMessage(
  payload: PullRequestEvent,
  richText = true,
  names: UserNames = {},
): string {
  const { action, pull_request: pr, sender } = payload;
  const actor = profile(sender, names);
  const context = [actor];

  switch (action) {
    case "opened":
      return render(pr, "🚀 Opened", richText, { body: pr.body, context });
    case "ready_for_review":
      return render(pr, "👀 Ready for review", richText, { context });
    case "closed":
      return render(pr, pr.merged ? "🔀 Merged" : "Closed without merge", richText, { context });
    case "review_requested": {
      const reviewer = "requested_reviewer" in payload ? payload.requested_reviewer : undefined;
      const team = "requested_team" in payload ? payload.requested_team : undefined;
      const recipient = reviewer ? profile(reviewer, names) : escapeMarkdown(team?.name?.trim() || team?.slug || "");
      return render(pr, "👀 Review requested", richText, {
        context: recipient ? [`${actor} → ${recipient}`] : context,
      });
    }
    case "synchronize":
      return render(pr, "🔄 Updated", richText, {
        context,
        target: { label: "View diff", url: pr.diff_url },
      });
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}

export function formatPullRequestReviewMessage(
  payload: PullRequestReviewEvent,
  comments: ReviewComment[] | undefined | null,
  richText = true,
  names: UserNames = {},
): string {
  const { action, pull_request: pr, sender, review } = payload;
  const target = { label: "Open review", url: review.html_url };
  switch (action) {
    case "submitted": {
      const reviewer = review.user ?? sender;
      const author = reviewer.login === sender.login && !reviewer.name && sender.name ? sender : reviewer;
      const authorLink = profile(author, names);
      const single = comments && singleComment(review, comments);
      if (single) {
        return render(
          pr,
          single.in_reply_to_id ? "💬 Reply" : "💬 New comment",
          richText,
          {
            body: single.body,
            location: formatLocation(single),
            context: [authorLink],
            target: { label: "Open comment", url: single.html_url },
          },
        );
      }

      const state = review.state.toLowerCase();
      const approved = state === "approved";
      const status = approved ? "✅ Approved by" : REVIEW_STATUSES[state] ?? "Review submitted";
      const context = approved ? [] : [authorLink];
      if (comments?.length) {
        const count = comments.length;
        context.push(`${count} inline ${count === 1 ? "comment" : "comments"}`);
      }
      return render(pr, status, richText, {
        by: approved ? authorLink : undefined,
        body: review.body,
        previews: comments ? inlinePreviews(comments, richText) : [],
        context,
        target,
      });
    }
    case "dismissed":
      return render(pr, "Review dismissed", richText, { context: [profile(sender, names)], target });
    case "edited": {
      const state = review.state.toLowerCase().replace(/_/g, " ");
      const label = state.charAt(0).toUpperCase() + state.slice(1);
      return render(pr, "✏️ Review edited", richText, {
        body: review.body,
        context: [profile(sender, names), escapeMarkdown(label)],
        target,
      });
    }
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}

export function formatPullRequestReviewCommentMessage(
  payload: PullRequestReviewCommentEvent,
  richText = true,
  names: UserNames = {},
): string {
  const { action, pull_request: pr, sender, comment } = payload;
  const target = { label: "Open comment", url: comment.html_url };
  const context = [profile(sender, names)];
  const options = { body: comment.body, location: formatLocation(comment), context, target };

  switch (action) {
    case "created":
      return render(pr, comment.in_reply_to_id ? "💬 Reply" : "💬 New comment", richText, options);
    case "edited":
      return render(pr, "✏️ Comment edited", richText, options);
    case "deleted":
      return render(pr, "Comment deleted", richText, { context });
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}
