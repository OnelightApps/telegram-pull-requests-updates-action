// The inline comments of one review, so a review is one Telegram message instead of 1 + N.

export interface ReviewComment {
  body: string;
  path: string;
  html_url: string;
  in_reply_to_id?: number;
}

// Escape ordinary MarkdownV2 text. Code spans use their own escaping rules.
export const escapeMarkdown = (text: string): string => {
  return text.replace(/([\\_*\[\]()~`>#+\-=|{}.!])/g, "\\$1");
};

// Inside a code entity only ` and \ need escaping.
const escapeCode = (text: string): string => text.replace(/([\\`])/g, "\\$1");

// A reply in a thread, or "Add single comment", is a review with no text and one comment:
// send it as that comment, which is what the reader cares about.
export const singleComment = (
  review: { body: string | null; state: string },
  comments: ReviewComment[]
): ReviewComment | undefined =>
  comments.length === 1 && !(review.body ?? "").trim() && review.state.toLowerCase() === "commented"
    ? comments[0]
    : undefined;

// Cuts by code point, so an emoji is never split into a lone surrogate Telegram rejects.
export const clip = (text: string, length: number): string => {
  const chars = Array.from(text);
  return chars.length > length ? chars.slice(0, length).join("") + "…" : text;
};

export const clipPath = (path: string, length: number): string => {
  const chars = Array.from(path);
  return chars.length > length ? "…" + chars.slice(chars.length - length + 1).join("") : path;
};

export const formatLocation = (comment: ReviewComment): string => "`" + escapeCode(clipPath(comment.path, 120)) + "`";
