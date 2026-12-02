import { MAX_ATTACHMENT_BYTES } from "../../../packages/whiteboard/src/model/file-attachment";
import {
  ARTIFACT_SCHEMA_VERSION,
  ASSET_TYPES,
  MAX_ASSETS,
  MAX_ASSET_BYTES,
  MAX_FEEDBACK,
  MAX_JSON_BYTES,
  MAX_PACKAGE_BYTES,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_ROWS,
  MAX_REVISIONS,
  MAX_STORED_ASSET_BYTES,
} from "./schema";
import { ARTIFACT_RECOMMENDED_KEEP, artifactService } from "./service";

export function getArtifactCapabilities() {
  return {
    canvas: { limits: { localAssetBytes: MAX_ATTACHMENT_BYTES } },
    artifacts: {
      schemaVersion: ARTIFACT_SCHEMA_VERSION,
      formats: [
        {
          kind: "report",
          store: true,
          preview: true,
          interact: true,
          annotate: ["artifact", "block", "row", "region"],
          components: ["markdown", "table", "image", "mermaid"],
        },
        {
          kind: "image",
          store: true,
          preview: true,
          interact: true,
          annotate: ["artifact", "region"],
        },
        {
          kind: "file",
          store: true,
          preview: "metadata",
          interact: false,
          annotate: ["artifact"],
        },
      ],
      assetTypes: Object.entries(ASSET_TYPES).map(
        ([mimeType, { preview }]) => ({
          mimeType,
          store: true,
          preview,
          interact: false,
          annotate: preview === "image" ? ["region"] : [],
        }),
      ),
      limits: {
        assetBytes: MAX_ASSET_BYTES,
        revisionAssetBytes: MAX_PACKAGE_BYTES,
        storedAssetBytes: MAX_STORED_ASSET_BYTES,
        jsonBytes: MAX_JSON_BYTES,
        assetCount: MAX_ASSETS,
        reportBlocks: MAX_REPORT_BLOCKS,
        reportRows: MAX_REPORT_ROWS,
        revisions: MAX_REVISIONS,
        recommendedRetainedRevisions: ARTIFACT_RECOMMENDED_KEEP,
        feedbackEntries: MAX_FEEDBACK,
      },
    },
  };
}

/** Public JSON-friendly API. Draft state and resolution stay in the researcher UI. */
export const artifactApi = {
  version: 1,
  create: artifactService.create,
  list: artifactService.list,
  get: artifactService.get,
  getRevision: artifactService.getRevision,
  listRevisions: artifactService.listRevisions,
  addRevision: artifactService.addRevision,
  putAsset: artifactService.putAsset,
  getAsset: artifactService.getAsset,
  feedback: {
    list: artifactService.listSubmittedFeedback,
    reply: artifactService.reply,
  },
};
