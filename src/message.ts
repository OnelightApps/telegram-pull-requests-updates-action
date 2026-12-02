import type {
  PullRequestEvent,
  PullRequestReviewCommentEvent,
  PullRequestReviewEvent,
} from "@octokit/webhooks-types";
import telegramifyMarkdown from "telegramify-markdown";
import { clip, clipPath, escapeMarkdown, formatLocation, singleComment } from "./review";
import type { ReviewComment } from "./review";

const MAX_TITLE_LENGTH = 256;
const MAX_EXCERPT_LENGTH = 440;
const MAX_EXCERPT_LINES = 5;
const MAX_INLINE_PREVIEWS = 5;
const MAX_INLINE_EXCERPT_LENGTH = 120;
const REVIEW_STATUSES: Record<string, string | undefined> = {
  approved: "✅ Approved",
  changes_requested: "⚠️ Changes Requested",
  commented: "💬 Review Comments",
  dismissed: "Review Dismissed",
};

type PullRequest = { number: number; title: string; html_url: string; draft?: boolean };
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

// GitHub's "#4 Title" style. Telegram can't nest code inside bold, so code spans sit between the bold parts.
function formatTitle(pr: PullRequest, richText: boolean): string {
  const number = link({ label: `#${pr.number}`, url: pr.html_url });
  const title = clip(pr.title, MAX_TITLE_LENGTH);
  if (!richText) return `${number} *${escapeMarkdown(title)}*`;
  return `${number} ` + title.split(/(`[^`]+`)/).filter(Boolean).map((part) =>
    /^`[^`]+`$/.test(part)
      ? "`" + part.slice(1, -1).replace(/([\\`])/g, "\\$1") + "`"
      : `*${escapeMarkdown(part)}*`
  ).join("");
}

function commentPreview(body: string, richText: boolean): string[] {
  return [excerpt(body, richText, MAX_INLINE_EXCERPT_LENGTH, 2)];
}

function person(label: string, value: string): string {
  return `*${escapeMarkdown(label)}:* ${value}`;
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
  return comments.slice(0, MAX_INLINE_PREVIEWS).map((comment) => {
    const summary = excerpt(comment.body, richText, MAX_INLINE_EXCERPT_LENGTH, 1);
    const file = clipPath(comment.path.split("/").slice(-2).join("/"), 80);
    return `• ${link({ label: file, url: comment.html_url })}${summary ? ` · ${summary}` : ""}`;
  });
}

function render(
  pr: PullRequest,
  status: string,
  richText: boolean,
  options: {
    people: string[];
    body?: string | null;
    location?: string;
    previews?: string[];
    context?: string;
    target?: Link;
  },
): string {
  const header = `${escapeMarkdown(status)}${pr.draft ? " · Draft" : ""}`;
  const lines = [header, formatTitle(pr, richText), ...options.people];
  const details = [
    options.location, excerpt(options.body, richText), ...(options.previews ?? []), options.context,
  ].filter(Boolean).join("\n");
  if (details) lines.push("", details);
  if (options.target) lines.push("", link(options.target));
  return lines.join("\n");
}

export function formatPullRequestMessage(
  payload: PullRequestEvent,
  richText = true,
  names: UserNames = {},
): string {
  const { action, pull_request: pr, sender } = payload;
  const actor = profile(sender, names);
  const people = [person("By", actor)];

  switch (action) {
    case "opened":
      return render(pr, "🚀 Opened", richText, { body: pr.body, people });
    case "ready_for_review":
      return render(pr, "👀 Ready for Review", richText, { people });
    case "closed":
      return pr.merged
        ? render(pr, "🔀 Merged", richText, { people: [person("Merged by", actor)] })
        : render(pr, "Closed Without Merge", richText, { people: [person("Closed by", actor)] });
    case "review_requested": {
      const reviewer = "requested_reviewer" in payload ? payload.requested_reviewer : undefined;
      const team = "requested_team" in payload ? payload.requested_team : undefined;
      const recipient = reviewer ? profile(reviewer, names) : escapeMarkdown(team?.name?.trim() || team?.slug || "");
      const requestPeople = [person("Requested by", actor)];
      if (recipient) requestPeople.push(person("Reviewer", recipient));
      return render(pr, "👀 Review Requested", richText, { people: requestPeople });
    }
    case "synchronize":
      return render(pr, "🔄 Updated", richText, {
        people,
        target: { label: "Diff", url: pr.diff_url },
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
  const target = { label: "Review", url: review.html_url };
  switch (action) {
    case "submitted": {
      const reviewer = review.user ?? sender;
      const author = reviewer.login === sender.login && !reviewer.name && sender.name ? sender : reviewer;
      const authorLink = profile(author, names);
      const single = comments && singleComment(review, comments);
      if (single) {
        return render(
          pr,
          single.in_reply_to_id ? "💬 Reply" : "💬 New Comment",
          richText,
          {
            people: [person("By", authorLink)],
            previews: commentPreview(single.body, richText),
            target: { label: "Comment", url: single.html_url },
          },
        );
      }

      const state = review.state.toLowerCase();
      const status = REVIEW_STATUSES[state] ?? "Review Submitted";
      let context: string | undefined;
      if (comments?.length) {
        const count = comments.length;
        context = `${count} inline ${count === 1 ? "comment" : "comments"}`;
      } else if (comments === null) {
        context = "Inline comments unavailable";
      }
      return render(pr, status, richText, {
        body: review.body,
        previews: comments ? inlinePreviews(comments, richText) : [],
        people: [person("Reviewer", authorLink)],
        context,
        target,
      });
    }
    case "dismissed":
      return render(pr, "Review Dismissed", richText, {
        people: [person("Dismissed by", profile(sender, names))],
        target,
      });
    case "edited": {
      const state = review.state.toLowerCase().replace(/_/g, " ");
      const label = state.charAt(0).toUpperCase() + state.slice(1);
      return render(pr, "✏️ Review Edited", richText, {
        body: review.body,
        people: [person("Edited by", profile(sender, names))],
        context: escapeMarkdown(label),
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
  const target = { label: "Comment", url: comment.html_url };
  const actor = profile(sender, names);

  switch (action) {
    case "created":
      return render(pr, comment.in_reply_to_id ? "💬 Reply" : "💬 New Comment", richText, {
        people: [person("By", actor)],
        previews: commentPreview(comment.body, richText),
        target,
      });
    case "edited":
      return render(pr, "✏️ Comment Edited", richText, {
        body: comment.body,
        location: formatLocation(comment),
        people: [person("Edited by", actor)],
        target,
      });
    case "deleted":
      return render(pr, "Comment Deleted", richText, { people: [person("Deleted by", actor)] });
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
}
