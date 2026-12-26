import { itemRef } from "../research-package/repository";
import {
  targetURI,
  type ArtifactTarget,
  type ArtifactTargetKind,
} from "../research-package/target";
import type { McpGrant } from "./contract";
import { isMarkdownAttachment } from "../markdown/detect";
import { isSlidesAttachment } from "../slides/detect";
import { isWhiteboardAttachment } from "../whiteboard/detect";

/** Local settings only offer native output containers and supported imported attachments. */
export function mcpTargetForItem(
  item: Zotero.Item,
): ArtifactTarget | undefined {
  if (item.deleted || item.parentItem?.deleted) return;
  let kind: ArtifactTargetKind;
  if (item.isRegularItem()) {
    if (!["manuscript", "presentation"].includes(item.itemType)) return;
    kind = "container";
  } else {
    if (
      !item.isAttachment() ||
      item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE
    )
      return;
    if (isSlidesAttachment(item)) kind = "slides";
    else if (isWhiteboardAttachment(item)) kind = "canvas";
    else if (isMarkdownAttachment(item)) kind = "markdown";
    else return;
  }
  return { kind, ref: itemRef(item) };
}

export function grantCoversItem(
  grant: McpGrant,
  target: ArtifactTarget,
  item: Zotero.Item,
): boolean {
  const actual = mcpTargetForItem(item);
  if (!actual || targetURI(target) !== targetURI(actual)) return false;
  const parent = item.parentItem;
  const container = parent && mcpTargetForItem(parent);
  return grant.targets.some(
    (entry) =>
      targetURI(entry) === targetURI(target) ||
      (container?.kind === "container" &&
        targetURI(entry) === targetURI(container)),
  );
}
