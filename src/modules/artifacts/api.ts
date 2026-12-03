import { MAX_ARTIFACT_EXCERPT_CHARS } from "../../../packages/whiteboard/src/model/artifact";
import { MAX_ATTACHMENT_BYTES } from "../../../packages/whiteboard/src/model/file-attachment";
import {
  ARTIFACT_SCHEMA_VERSION,
  ASSET_TYPES,
  MAX_ASSETS,
  MAX_ASSET_BYTES,
  MAX_CHART_POINTS,
  MAX_FEEDBACK,
  MAX_JSON_BYTES,
  MAX_PACKAGE_BYTES,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_CHART_POINTS,
  MAX_REPORT_ROWS,
  MAX_REVISIONS,
  MAX_STORED_ASSET_BYTES,
} from "./schema";
import {
  ARTIFACT_RECOMMENDED_KEEP,
  artifactService,
  type AddRevisionOptions,
  type PreviewRevisionOptions,
} from "./service";
import type { ArtifactIdentifier } from "./schema";

export function getArtifactCapabilities() {
  return {
    canvas: {
      extract: ["block", "row", "point"],
      limits: {
        localAssetBytes: MAX_ATTACHMENT_BYTES,
        excerptChars: MAX_ARTIFACT_EXCERPT_CHARS,
      },
    },
    artifacts: {
      schemaVersion: ARTIFACT_SCHEMA_VERSION,
      liveEditPreview: true,
      formats: [
        {
          kind: "report",
          store: true,
          preview: true,
          interact: true,
          annotate: ["artifact", "block", "row", "region", "point"],
          components: ["markdown", "table", "image", "mermaid", "chart"],
          chartTypes: ["bar", "scatter"],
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
        chartPoints: MAX_CHART_POINTS,
        reportChartPoints: MAX_REPORT_CHART_POINTS,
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
  previewRevision: (ref: ArtifactIdentifier, options: PreviewRevisionOptions) =>
    artifactService.previewRevision(ref, options),
  addRevision: (ref: ArtifactIdentifier, options: AddRevisionOptions) =>
    artifactService.addRevision(ref, options),
  putAsset: artifactService.putAsset,
  getAsset: artifactService.getAsset,
  feedback: {
    list: artifactService.listSubmittedFeedback,
    reply: artifactService.reply,
  },
};
