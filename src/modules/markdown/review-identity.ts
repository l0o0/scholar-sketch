import { ArtifactError } from "../artifacts/schema";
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

export function ownsReviewMessage(
  message: ReviewMessage,
  author: ReviewAuthor,
): boolean {
  return message.source.agent === "human" && message.author === author;
}
