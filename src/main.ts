import * as core from "@actions/core";
import * as github from "@actions/github";
import sendMessage, { isMarkdownParseError } from "./send_message";
import type { PullRequestEvent, PullRequestReviewEvent, PullRequestReviewCommentEvent } from "@octokit/webhooks-types";
import axios from "axios";
import type { ReviewComment } from "./review";
import type { UserNames } from "./message";
import {
  formatPullRequestMessage,
  formatPullRequestReviewCommentMessage,
  formatPullRequestReviewMessage,
} from "./message";

async function run(): Promise<void> {
  try {
    const botToken = core.getInput("bot_token");
    const chatId = core.getInput("chat_id");
    const topicId = core.getInput("topic_id");

    if (!botToken || !chatId) {
      throw new Error("bot_token and chat_id are required");
    }

    const uri = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const token = core.getInput("github_token");
    const { eventName, payload } = github.context;

    // A review's event already covers the inline comments attached to it.
    // Only when that list can't be read does the comment go out on its own, as before.
    if (eventName == "pull_request_review_comment" && payload.action == "created") {
      const reviewId = (payload as PullRequestReviewCommentEvent).comment.pull_request_review_id;
      if (reviewId && Array.isArray(await reviewComments(token, reviewId, 1))) {
        console.log(`Comment is part of review ${reviewId}; its review message carries it.`);
        return;
      }
    }

    const comments =
      eventName == "pull_request_review" && payload.action == "submitted"
        ? await reviewComments(token, (payload as PullRequestReviewEvent).review.id)
        : undefined;
    const names = readUserNames(core.getInput("user-names"));
    const message = buildEventMessage(comments, names);

    try {
      await sendMessage(chatId, topicId, message, uri);
    } catch (error) {
      if (!isMarkdownParseError(error)) throw error;
      core.debug("Telegram rejected Markdown entities. Retrying with escaped text.");
      await sendMessage(chatId, topicId, buildEventMessage(comments, names, false), uri);
    }

    core.debug(`Message sent!`);
    core.setOutput("Finshed time", new Date().toTimeString());
  } catch (error) {
    // Axios errors include the request URL and body. Report the outcome without those fields.
    if (axios.isAxiosError(error)) {
      core.setFailed(`Telegram send failed (${error.response?.status ?? "no response"})`);
    } else {
      core.setFailed(error instanceof Error ? error.message : "PR notification failed");
    }
  }
}

// The review's inline comments; undefined when the token has no access (each comment then
// goes out on its own), null when reading failed otherwise (the comment runs may have skipped).
const reviewComments = async (
  token: string,
  reviewId: number,
  perPage = 100
): Promise<ReviewComment[] | undefined | null> => {
  if (!token) return undefined;
  const octokit = github.getOctokit(token);
  const params = {
    ...github.context.repo,
    pull_number: github.context.payload.pull_request!.number,
    review_id: reviewId,
    per_page: perPage,
  };
  for (let attempt = 1; ; attempt++) {
    try {
      return perPage < 100
        ? (await octokit.rest.pulls.listCommentsForReview(params)).data
        : await octokit.paginate(octokit.rest.pulls.listCommentsForReview, params);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 401 || status === 403 || status === 404) {
        core.warning(`No access to the comments of review ${reviewId}, each is sent on its own (HTTP ${status})`);
        return undefined;
      }
      if (attempt >= 3) {
        core.warning(`Could not read the comments of review ${reviewId} (${status ?? "no response"})`);
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
};

function readUserNames(input: string): UserNames {
  if (!input) return {};
  try {
    const names: unknown = JSON.parse(input);
    if (names && typeof names === "object" && !Array.isArray(names)) return names as UserNames;
  } catch {
    // An invalid mapping should still allow delivery with names from the event.
  }
  core.warning("Invalid user-names mapping. Using names from the GitHub event.");
  return {};
}

// Rebuilt on fallback, so keep it free of side effects.
const buildEventMessage = (
  comments: ReviewComment[] | undefined | null,
  names: UserNames,
  richText = true,
): string => {
  if (github.context.eventName == "pull_request") {
    const payload = github.context.payload as PullRequestEvent;
    return formatPullRequestMessage(payload, richText, names);
  } else if (github.context.eventName == "pull_request_review") {
    const payload = github.context.payload as PullRequestReviewEvent;
    return formatPullRequestReviewMessage(payload, comments, richText, names);
  } else if (github.context.eventName == "pull_request_review_comment") {
    const payload = github.context.payload as PullRequestReviewCommentEvent
    return formatPullRequestReviewCommentMessage(payload, richText, names);
  } else {
    throw new Error(
      "This action only works on pull_request & pull_request_review & pull_request_review_comment events"
    );
  }
};

run();
