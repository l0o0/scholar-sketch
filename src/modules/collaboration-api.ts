import { getArtifactCapabilities } from "./artifacts/api";
import { positiveID, invalid } from "./artifacts/schema";
import {
  getAttachmentSyncStatus,
  requestAttachmentSync,
  SYNC_DELAY_SECONDS,
} from "./attachment-sync";
import { isManagedDocumentAttachment } from "./attachment-zip-compat";
import {
  REVIEW_SCHEMA_VERSION,
  MAX_REVIEW_JSON_BYTES,
  MAX_REVIEW_MESSAGE_LENGTH,
  MAX_REVIEW_QUOTE_LENGTH,
  MAX_REVIEW_THREADS,
} from "./markdown/review-model";

export function getCapabilities() {
  return {
    ...getArtifactCapabilities(),
    markdown: {
      review: {
        schemaVersion: REVIEW_SCHEMA_VERSION,
        anchors: ["text-range"],
        kinds: ["comment", "question"],
        limits: {
          threads: MAX_REVIEW_THREADS,
          messageLength: MAX_REVIEW_MESSAGE_LENGTH,
          quoteLength: MAX_REVIEW_QUOTE_LENGTH,
          jsonBytes: MAX_REVIEW_JSON_BYTES,
        },
      },
    },
    sync: { autoSyncDelaySeconds: SYNC_DELAY_SECONDS },
  };
}

export const syncApi = {
  async finishBatch(itemIDs: number[]) {
    if (!Array.isArray(itemIDs)) invalid("item IDs");
    const ids = [...new Set(itemIDs.map((id) => positiveID(id, "item ID")))];
    const items = await Promise.all(ids.map((id) => Zotero.Items.getAsync(id)));
    if (items.some((item) => !item || !isManagedDocumentAttachment(item)))
      invalid("managed attachment");
    const pending = items.find(
      (item) => getAttachmentSyncStatus(item) === "pending",
    );
    return { requested: requestAttachmentSync(pending) };
  },
};
