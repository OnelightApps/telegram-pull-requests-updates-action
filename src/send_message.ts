import axios from "axios";
import type { AxiosError } from "axios";
import { clip } from "./review";

const MAX_ATTEMPTS = 5;
// The calling job has 5 minutes; past this budget a send fails instead of being killed.
const MAX_TOTAL_WAIT_SECONDS = 120;
const MAX_ERROR_DESCRIPTION_LENGTH = 240;

/**
 * Seconds to wait before resending, or undefined when the error is final.
 * A 429 says how long to wait (one message a second per chat, 20 a minute per group);
 * a network error or 5xx is retried with a short backoff.
 */
export const retryDelay = (error: unknown, attempt: number): number | undefined => {
  if (attempt >= MAX_ATTEMPTS || !axios.isAxiosError(error)) return undefined;
  const status = error.response?.status;
  if (status === 429) {
    const after = Number(error.response?.data?.parameters?.retry_after);
    return (Number.isFinite(after) && after > 0 ? after : 5) + 1;
  }
  if (status === undefined || status >= 500) return 3 * attempt;
  return undefined;
};

export function isMarkdownParseError(error: unknown): boolean {
  if (!axios.isAxiosError(error) || error.response?.status !== 400) return false;
  const description = error.response.data?.description;
  return typeof description === "string" && /can't parse entities/i.test(description);
}

export function formatTelegramSendError(error: AxiosError<{ description?: unknown }>, botToken: string): string {
  const message = `Telegram send failed (${error.response?.status ?? "no response"})`;
  const description = error.response?.data?.description;
  if (typeof description !== "string") return message;

  // The response can contain input-derived text. Keep it bounded and redact the token before clipping.
  const redacted = botToken ? description.split(botToken).join("[redacted]") : description;
  const detail = clip(redacted.replace(/[\x00-\x1f\x7f-\x9f\s]+/g, " ").trim(), MAX_ERROR_DESCRIPTION_LENGTH);
  return detail ? `${message}: ${detail}` : message;
}

const sendMessage = async (
  chatId: string,
  topicId: string,
  message: string,
  uri: string,
) => {
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await axios.post<{ ok?: boolean }>(
        uri,
        {
          chat_id: chatId,
          ...(topicId ? { message_thread_id: topicId } : {}),
          text: message,
          parse_mode: "MarkdownV2",
          link_preview_options: { is_disabled: true },
        },
        // A stalled connection would otherwise hang until the job's timeout.
        { timeout: 15000 },
      );
      if (response.data?.ok !== true) throw new Error("Telegram did not confirm message delivery");
      return;
    } catch (error) {
      const wait = retryDelay(error, attempt);
      if (wait === undefined || waited + wait > MAX_TOTAL_WAIT_SECONDS) throw error;
      waited += wait;
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      console.log(`Telegram send failed (${status ?? "network"}), retrying in ${wait}s`);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    }
  }
};

export default sendMessage;
