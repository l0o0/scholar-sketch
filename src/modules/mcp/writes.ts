import { artifactService } from "../artifacts/service";
import {
  beginArtifactSave,
  type ArtifactSaveActivity,
} from "../artifacts/edit-activity";
import {
  digestJSON,
  itemRef,
  itemForRef,
  requireEditable,
} from "../artifacts/repository";
import {
  ArtifactError,
  array,
  hashId,
  id,
  invalid,
  MAX_ASSETS,
  parseKind,
  record,
  text,
} from "../artifacts/schema";
import { createManuscriptAttachment } from "../markdown/create-manuscript";
import { reviewRevision } from "../markdown/review-model";
import { collabService } from "../markdown/collab-service";
import {
  MAX_CANDIDATES,
  MAX_REPLACEMENT_LENGTH,
  parseCollabSource,
  parseFeedbackIds,
} from "../markdown/collab-model";
import {
  parseSlide,
  parseSlideBlock,
  parseSlideDeck,
  parseSlideFeedbackIds,
  type SlidePatch,
} from "../slides/schema";
import { slidesService } from "../slides/service";
import { targetURI, type McpTarget } from "./contract";
import type { McpToolName } from "./tools";
import { withWorkspaceAssets } from "./workspace-assets";
import type { AssetWriteInput } from "../artifacts/repository";

function patch(value: unknown): SlidePatch {
  const p = record(value, ["slideId", "blockId", "value"], "slide patch");
  const slideId = id(p.slideId, "slide");
  return p.blockId === undefined
    ? { slideId, value: parseSlide(p.value) }
    : {
        slideId,
        blockId: id(p.blockId, "block"),
        value: parseSlideBlock(p.value),
      };
}
export async function writeResearchTool(
  name: McpToolName,
  item: Zotero.Item,
  target: McpTarget,
  input: Record<string, unknown>,
  consumer: string,
  assertTarget: () => void,
  workspaceRoots: readonly string[] = [],
  workspaceAliases: Readonly<Record<string, string>> = {},
) {
  const source = parseCollabSource(input.source);
  if (name === "artifact_preview") {
    if (
      typeof input.sequence !== "number" ||
      (input.text !== null && typeof input.text !== "string")
    )
      invalid("artifact preview");
    return artifactService.previewRevision(
      target.ref,
      {
        expectedRevision: hashId(input.expectedRevision, "expected revision"),
        source,
        sequence: input.sequence,
        text: input.text,
        blockId:
          input.blockId === undefined
            ? undefined
            : id(input.blockId, "block ID"),
      },
      assertTarget,
      consumer,
    );
  }
  const activity =
    name === "artifact_revise"
      ? beginArtifactSave(
          target.ref,
          hashId(input.expectedRevision, "expected revision"),
          source,
          consumer,
        )
      : undefined;
  try {
    if (activity) requireEditable(item.libraryID);
    return await withWorkspaceAssets(
      input.assets,
      workspaceRoots,
      name,
      assertTarget,
      (files) =>
        writeWithAssets(
          name,
          item,
          target,
          input,
          consumer,
          assertTarget,
          source,
          files,
          activity,
        ),
      workspaceAliases,
    );
  } finally {
    activity?.finish();
  }
}

async function writeWithAssets(
  name: McpToolName,
  item: Zotero.Item,
  target: McpTarget,
  input: Record<string, unknown>,
  consumer: string,
  assertTarget: () => void,
  source: ReturnType<typeof parseCollabSource>,
  files?: AssetWriteInput[],
  activity?: ArtifactSaveActivity,
) {
  switch (name) {
    case "markdown_create": {
      if (item.itemType !== "manuscript") invalid("manuscript parent");
      const content = text(
        input.content,
        "manuscript content",
        5 * 1024 * 1024,
        true,
      );
      const document = await createManuscriptAttachment(
        { title: text(input.title, "title", 300), content, source },
        true,
        { item, assertAtCommit: assertTarget },
      );
      return {
        uri: targetURI({ kind: "markdown", ref: itemRef(document) }),
        revision: await reviewRevision(content),
      };
    }
    case "artifact_create": {
      if (item.itemType !== "report") invalid("report parent");
      const result = await artifactService.create(
        {
          parentItemID: item.id,
          title: text(input.title, "artifact title", 300),
          kind: parseKind(input.kind),
          content: input.content,
          source,
          assets: files,
          idempotencyKey: await digestJSON([
            consumer,
            text(input.idempotencyKey, "idempotency key", 200),
          ]),
        },
        assertTarget,
      );
      const published = await itemForRef(result.ref);
      if (!published || published.deleted || published.parentItemID !== item.id)
        throw new ArtifactError(
          "TARGET_UNAVAILABLE",
          "The output was moved from the authorized parent",
        );
      return {
        uri: targetURI({ kind: "artifact", ref: result.ref }),
        revision: result.currentRevision,
      };
    }
    case "slides_create": {
      if (item.itemType !== "presentation") invalid("presentation parent");
      const result = await slidesService.create(
        {
          parentItemID: item.id,
          deck: parseSlideDeck(input.deck),
          source,
          assets: files,
        },
        assertTarget,
      );
      return {
        uri: targetURI({ kind: "slides", ref: result.ref }),
        revision: result.revision,
      };
    }
  }
  const expectedRevision = hashId(input.expectedRevision, "expected revision");
  switch (name) {
    case "artifact_revise": {
      const retained =
        input.assetIds === undefined
          ? undefined
          : array(input.assetIds, "retained assets", MAX_ASSETS).map((v) =>
              id(v, "asset ID"),
            );
      if (retained?.length) {
        const old = await artifactService.getRevision(
          target.ref,
          expectedRevision,
        );
        if (retained.some((key) => !old.assets.some((a) => a.id === key)))
          invalid("published revision asset ID");
        assertTarget();
      }
      const result = await artifactService.addRevision(
        target.ref,
        {
          expectedRevision,
          content: input.content,
          assets: files,
          source,
          assetIds: retained,
        },
        assertTarget,
        activity,
      );
      return { uri: targetURI(target), revision: result.currentRevision };
    }
    case "slides_update": {
      if ((input.deck === undefined) === (input.patch === undefined))
        invalid("slide update");
      const result = await slidesService.update(
        target.ref,
        {
          expectedRevision,
          source,
          feedbackIds:
            input.feedbackIds === undefined
              ? undefined
              : parseSlideFeedbackIds(input.feedbackIds),
          assets: files,
          ...(input.deck === undefined
            ? { patch: patch(input.patch) }
            : { deck: parseSlideDeck(input.deck) }),
        },
        assertTarget,
      );
      return { uri: targetURI(target), revision: result.revision };
    }
    case "markdown_summary": {
      await collabService.postSummary(
        item.id,
        {
          expectedRevision,
          source,
          body: text(input.body, "summary", 16384),
        },
        assertTarget,
      );
      return { uri: targetURI(target), revision: expectedRevision };
    }
    case "markdown_edit": {
      const { from, to } = input;
      if (typeof from !== "number" || typeof to !== "number")
        invalid("Markdown range");
      const candidates = array(
        input.candidates,
        "candidates",
        MAX_CANDIDATES,
      ).map((value) => {
        const v = record(value, ["replacement", "reason"], "candidate");
        return {
          replacement: text(
            v.replacement,
            "replacement",
            MAX_REPLACEMENT_LENGTH,
            true,
          ),
          reason: text(v.reason, "reason", 16384, true),
        };
      });
      const result = await collabService.submitEdit(
        item.id,
        {
          expectedRevision,
          source,
          from,
          to,
          quote: text(input.quote, "quote", 16384, true),
          assets: files,
          candidates,
          feedbackIds:
            input.feedbackIds === undefined
              ? undefined
              : parseFeedbackIds(input.feedbackIds),
          summary:
            input.summary === undefined
              ? undefined
              : text(input.summary, "summary", 16384),
        },
        false,
        assertTarget,
      );
      return {
        kind: result.kind,
        revision: result.revision,
        id:
          result.kind === "applied"
            ? result.contribution.id
            : result.suggestion.id,
      };
    }
    default:
      invalid("research write");
  }
}
