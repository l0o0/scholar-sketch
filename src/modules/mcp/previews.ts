import { previewStep } from "./status";
import {
  withdrawAgentEdit,
  withAgentPreviewRead,
  type AgentEditPreview,
} from "../agent-edit-activity";
import { requireEditable, serialized } from "../research-package/repository";
import {
  ArtifactError,
  hashId,
  id,
  invalid,
  positiveID,
  record,
  text,
  type ArtifactSource,
} from "../research-package/schema";
import { MAX_REPLACEMENT_LENGTH } from "../markdown/collab-model";
import { readCollabContent } from "../markdown/collab-storage";
import {
  MAX_REVIEW_QUOTE_LENGTH,
  reviewRevision,
} from "../markdown/review-model";
import {
  parseSlide,
  parseSlideBlock,
  patchSlideDeck,
  slideImagePaths,
  type SlidePatch,
} from "../slides/schema";
import { readSlidesSnapshot } from "../slides/service";

export function parseSlidePatch(value: unknown): SlidePatch {
  const p = record(value, ["slideId", "blockId", "value"], "slide patch");
  const slideId = id(p.slideId, "slide");
  return p.blockId === undefined
    ? { slideId, value: parseSlide(p.value, "allow-auto") }
    : {
        slideId,
        blockId: id(p.blockId, "block"),
        value: parseSlideBlock(p.value),
      };
}

function stale(revision: string) {
  return new ArtifactError(
    "WRITE_CONFLICT",
    "Read the current revision and confirm the preview target.",
    true,
    revision,
  );
}

export async function publishPreview(
  name: "markdown_preview" | "slides_preview",
  item: Zotero.Item,
  input: Record<string, unknown>,
  source: ArtifactSource,
  assertTarget: () => void,
  owner: string,
) {
  const expectedRevision = hashId(input.expectedRevision, "expected revision");
  const sequence = positiveID(input.sequence, "preview sequence");
  const meta = {
    ...previewStep(input),
    expectedRevision,
    sequence,
    sessionId: source.sessionId,
    agent: source.agent,
  };
  requireEditable(item.libraryID);
  if ((name === "slides_preview" ? input.patch : input.text) === null) {
    withdrawAgentEdit(item.id, meta, owner);
    return { revision: expectedRevision, sequence };
  }

  return withAgentPreviewRead(item.id, owner, async (publish) => {
    let preview: AgentEditPreview;
    if (name === "markdown_preview") {
      const { from, to } = input;
      const quote = text(input.quote, "quote", MAX_REVIEW_QUOTE_LENGTH, true);
      if (
        typeof from !== "number" ||
        typeof to !== "number" ||
        !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from < 0 ||
        to - from !== quote.length
      )
        invalid("Markdown preview range");
      const replacement = text(
        input.text,
        "preview text",
        MAX_REPLACEMENT_LENGTH,
        true,
      ).replace(/\r\n?/g, "\n");
      const doc = await readCollabContent(item);
      const revision = await reviewRevision(doc);
      if (
        revision !== expectedRevision ||
        to > doc.length ||
        doc.slice(from, to) !== quote
      )
        throw stale(revision);
      preview = {
        ...meta,
        kind: "markdown",
        from,
        to,
        quote,
        text: replacement,
      };
    } else {
      const patch = parseSlidePatch(input.patch);
      serialized(patch);
      const snapshot = await readSlidesSnapshot(item);
      if (snapshot.revision !== expectedRevision)
        throw stale(snapshot.revision);
      const deck = patchSlideDeck(snapshot.deck, patch);
      const existing = new Set(slideImagePaths(snapshot.deck));
      if (slideImagePaths(deck).some((asset) => !existing.has(asset)))
        invalid("unknown slide preview asset");
      preview = { ...meta, kind: "slides", patch };
    }
    assertTarget();
    requireEditable(item.libraryID);
    publish(preview);
    return { revision: expectedRevision, sequence };
  });
}
