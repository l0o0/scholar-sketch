import { config } from "../../../package.json";
import { ArtifactError } from "../research-package/schema";
import { isMarkdownAttachment } from "./detect";
import type { ReviewAuthor, ReviewMessage } from "./review-model";

export function isReviewAttachment(item: Zotero.Item): boolean {
  return (
    isMarkdownAttachment(item) &&
    item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE
  );
}

export function currentReviewAuthor(): ReviewAuthor {
  const user = Zotero.Users.getCurrentUserID();
  return user > 0
    ? `zotero:${user}`
    : `local:${Zotero.Users.getLocalUserKey()}`;
}

export function assertReviewAuthor(author: ReviewAuthor): void {
  if (author !== currentReviewAuthor())
    throw new ArtifactError(
      "READ_ONLY",
      "The Zotero account changed during review",
    );
}

// Zotero keeps the same local user key when a profile first signs in. Bind that
// alias once so another account can never take ownership of this profile's drafts.
export function localReviewOwner(): ReviewAuthor | undefined {
  const key = Zotero.Users.getLocalUserKey();
  const owner = Zotero.Prefs.get(
    `${config.prefsPrefix}.reviewLocalOwner.${key}`,
    true,
  );
  return typeof owner === "string" && /^zotero:[1-9]\d*$/.test(owner)
    ? (owner as ReviewAuthor)
    : undefined;
}

export function matchesReviewAuthor(
  stored: ReviewAuthor,
  current: ReviewAuthor,
): boolean {
  if (stored === current) return true;
  if (!stored.startsWith("local:") || !current.startsWith("zotero:"))
    return false;
  const key = Zotero.Users.getLocalUserKey();
  if (stored !== `local:${key}` || current !== currentReviewAuthor())
    return false;
  const pref = `${config.prefsPrefix}.reviewLocalOwner.${key}`;
  const owner = Zotero.Prefs.get(pref, true);
  if (typeof owner === "string") return owner === current;
  Zotero.Prefs.set(pref, current, true);
  return true;
}

export function ownsReviewMessage(
  message: ReviewMessage,
  author: ReviewAuthor,
): boolean {
  return (
    message.source.agent === "human" &&
    message.author !== undefined &&
    matchesReviewAuthor(message.author, author)
  );
}
