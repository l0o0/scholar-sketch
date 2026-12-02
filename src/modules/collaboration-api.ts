import { MCP_MAX_REQUEST_BYTES } from "./mcp/contract";
import { SLIDES_LIMITS } from "./slides/schema";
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

import {
  MAX_CANDIDATES,
  MAX_REPLACEMENT_LENGTH,
  MAX_COLLAB_RECORDS,
} from "./markdown/collab-model";
export function getCapabilities() {
  return {
    ...getArtifactCapabilities(),
    mcp: {
      transport: "stdio",
      protocolVersions: ["2026-07-28", "2025-11-25"],
      scopes: ["read", "review", "write"],
      feedbackReceipts: "per-consumer",
      reviewNotifications: true,
      limits: {
        requestBytes: MCP_MAX_REQUEST_BYTES,
        subscriptionsPerClient: 8,
        resourcesPerSubscription: 32,
      },
    },
    slides: {
      version: 1,
      schemaVersion: 1,
      store: true,
      preview: true,
      interact: true,
      annotate: ["slide", "block"],
      blocks: ["heading", "text", "image"],
      export: ["pdf", "slides.json"],
      limits: SLIDES_LIMITS,
    },
    markdown: {
      collaboration: {
        modes: ["human", "auto"],
        rangeOffsets: "utf16-lf",
        limits: {
          candidates: MAX_CANDIDATES,
          replacementLength: MAX_REPLACEMENT_LENGTH,
          records: MAX_COLLAB_RECORDS,
        },
      },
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
