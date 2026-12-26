import {
  beginAgentEditCommit,
  captureAgentEditConflict,
  type AgentActivityTarget,
} from "../agent-edit-activity";
import {
  itemRef,
  requireEditable,
  type AssetWriteInput,
} from "../research-package/repository";
import {
  array,
  hashId,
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
import { parseSlideDeck, parseSlideFeedbackIds } from "../slides/schema";
import { slidesService } from "../slides/service";
import { targetURI, type ArtifactTarget } from "../research-package/target";
import type { McpGrant } from "./contract";
import type { McpToolName } from "./tools";
import { withWorkspaceAssets } from "./workspace-assets";

import { publishPreview, parseSlidePatch } from "./previews";

export async function writeResearchTool(
  name: McpToolName,
  item: Zotero.Item,
  target: ArtifactTarget,
  input: Record<string, unknown>,
  assertTarget: () => void,
  grant: McpGrant,
) {
  const source = parseCollabSource(input.source);
  if (name === "markdown_preview" || name === "slides_preview") {
    return publishPreview(name, item, input, source, assertTarget, grant.id);
  }
  requireEditable(item.libraryID);
  const creating = name === "slides_create" || name === "markdown_create";
  const expectedRevision = creating
    ? ""
    : hashId(input.expectedRevision, "expected revision");
  const session = {
    agent: source.agent,
    sessionId: source.sessionId,
    expectedRevision,
    notifyRevisionChange: name === "slides_update",
  };
  let finish: ReturnType<typeof beginAgentEditCommit> | undefined;
  let savedRevision: string | undefined;
  let changed: AgentActivityTarget | undefined;
  let createdID: number | undefined;
  const checkAccess = () => {
    assertTarget();
    requireEditable(item.libraryID);
  };
  const onConflict =
    name === "markdown_summary"
      ? undefined
      : captureAgentEditConflict(item.id, session, grant.id, checkAccess);
  const onValidated = (revision?: string) => {
    checkAccess();
    finish = beginAgentEditCommit(item.id, session, grant.id, revision);
  };
  try {
    const result = await withWorkspaceAssets(
      input.assets,
      grant.workspaceRoots ?? [],
      assertTarget,
      (files) =>
        writeWithAssets(
          name,
          item,
          target,
          input,
          assertTarget,
          source,
          files,
          onValidated,
          (anchor, created) => {
            changed = anchor;
            createdID = created;
          },
        ),
      grant.workspaceAliases ?? {},
    );
    savedRevision = result.revision;
    return result;
  } catch (error) {
    if (!finish) onConflict?.(error);
    throw error;
  } finally {
    finish?.(savedRevision, changed, createdID);
  }
}

async function writeWithAssets(
  name: McpToolName,
  item: Zotero.Item,
  target: ArtifactTarget,
  input: Record<string, unknown>,
  assertTarget: () => void,
  source: ReturnType<typeof parseCollabSource>,
  files: AssetWriteInput[] | undefined,
  onValidated: (revision?: string) => void,
  committed: (target?: AgentActivityTarget, createdItemID?: number) => void,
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
        { item, assertAtCommit: assertTarget, onValidated },
      );
      committed(undefined, document.id);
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
          deck: parseSlideDeck(input.deck, "allow-auto"),
          source,
          assets: files,
        },
        assertTarget,
        onValidated,
      );
      committed(undefined, result.itemID);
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
      const patch =
        input.patch === undefined ? undefined : parseSlidePatch(input.patch);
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
          ...(patch
            ? { patch }
            : { deck: parseSlideDeck(input.deck, "allow-auto") }),
        },
        assertTarget,
        onValidated,
      );
      committed(
        patch ? { slideId: patch.slideId, blockId: patch.blockId } : undefined,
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
        onValidated,
      );
      if (result.kind === "applied") {
        const { from, to } = result.contribution.anchor;
        committed({ from, to });
      }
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
