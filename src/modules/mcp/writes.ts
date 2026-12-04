import { itemRef, type AssetWriteInput } from "../research-package/repository";
import {
  array,
  hashId,
  id,
  invalid,
  record,
  text,
} from "../research-package/schema";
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
  assertTarget: () => void,
  workspaceRoots: readonly string[] = [],
  workspaceAliases: Readonly<Record<string, string>> = {},
) {
  const source = parseCollabSource(input.source);
  return withWorkspaceAssets(
    input.assets,
    workspaceRoots,
    assertTarget,
    (files) =>
      writeWithAssets(name, item, target, input, assertTarget, source, files),
    workspaceAliases,
  );
}

async function writeWithAssets(
  name: McpToolName,
  item: Zotero.Item,
  target: McpTarget,
  input: Record<string, unknown>,
  assertTarget: () => void,
  source: ReturnType<typeof parseCollabSource>,
  files?: AssetWriteInput[],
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
