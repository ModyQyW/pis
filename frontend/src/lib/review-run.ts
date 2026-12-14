import { api } from "./api";
import { t } from "./i18n";

/**
 * Turns on review mode, applies the review role when one is configured, and
 * sends the diff as the review prompt. A missing review role is not an error;
 * the session's current model still reviews.
 */
export async function startReview(
  sessionId: string,
  label: string,
  diff: string,
  truncated = false,
): Promise<void> {
  await api.prompt({ sessionId, message: "/pis-review on" });
  try {
    await api.applyRole(sessionId, "review");
  } catch {
    // A role is optional. Reviewing with the current model is still useful.
  }
  const note = truncated
    ? `\n\nThe diff was cut at the size limit. Say so in the summary and review the visible part.`
    : "";
  await api.prompt({
    sessionId,
    message: `${t("Review this change.")} ${label}.\n\n\`\`\`diff\n${diff}\n\`\`\`${note}`,
  });
}
