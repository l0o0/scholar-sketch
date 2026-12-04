import {
  isArtifactAttachment,
  isSupportedArtifactAttachment,
  itemRef,
} from "../artifacts/repository";
import {
  invalid,
  parseRef,
  record,
  type ArtifactRef,
} from "../artifacts/schema";
import { isMarkdownAttachment } from "../markdown/detect";
import { isSlidesAttachment } from "../slides/detect";
import { isWhiteboardAttachment } from "../whiteboard/detect";

export const MCP_MAX_REQUEST_BYTES = 24 * 1024 * 1024;
export const MCP_HTTP_VERSION = "2026-07-28";

export type McpScope = "read" | "review" | "write";
export type McpTargetKind =
  "markdown" | "slides" | "artifact" | "canvas" | "container";

export interface McpTarget {
  kind: McpTargetKind;
  ref: ArtifactRef;
}
export interface McpGrant {
  id: string;
  name: string;
  scopes: McpScope[];
  targets: McpTarget[];
  workspaceRoots?: string[];
  workspaceAliases?: Record<string, string>;
  httpActivated?: boolean;
}

export function parseMcpTarget(value: unknown): McpTarget {
  const { kind, ref } = record(value, ["kind", "ref"], "research target");
  if (
    kind !== "markdown" &&
    kind !== "slides" &&
    kind !== "artifact" &&
    kind !== "canvas" &&
    kind !== "container"
  )
    invalid("research target kind");
  return { kind, ref: parseRef(ref) };
}

export function targetURI({ kind, ref: { library, key } }: McpTarget): string {
  const owner = library.type === "user" ? "user" : `group-${library.groupID}`;
  return `scholar-sketch://${kind}/${owner}/${key}`;
}

export function targetFromURI(uri: unknown): McpTarget {
  if (typeof uri !== "string") invalid("research resource URI");
  const match =
    /^scholar-sketch:\/\/(markdown|slides|artifact|canvas|container)\/(user|group-([1-9][0-9]{0,14}))\/([A-Z0-9]{8})$/.exec(
      uri,
    );
  if (!match) invalid("research resource URI");
  return parseMcpTarget({
    kind: match[1],
    ref: {
      library: match[3]
        ? { type: "group", groupID: Number(match[3]) }
        : { type: "user" },
      key: match[4],
    },
  });
}

/** Classify Zotero metadata synchronously for commit guards and receipt cleanup. */
export function mcpTargetForItem(item: Zotero.Item): McpTarget | undefined {
  if (item.deleted || item.parentItem?.deleted) return;
  let kind: McpTargetKind;
  if (item.isRegularItem()) {
    kind = "container";
  } else {
    if (
      !item.isAttachment() ||
      item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE
    )
      return;
    if (isArtifactAttachment(item)) kind = "artifact";
    else if (isSlidesAttachment(item)) kind = "slides";
    else if (isWhiteboardAttachment(item)) kind = "canvas";
    else if (isMarkdownAttachment(item)) kind = "markdown";
    else return;
  }
  return { kind, ref: itemRef(item) };
}

/** A legacy package can share the artifact MIME type with an image or file. */
export async function availableMcpTargetForItem(item: Zotero.Item) {
  const target = mcpTargetForItem(item);
  if (
    target?.kind === "artifact" &&
    !(await isSupportedArtifactAttachment(item))
  )
    return;
  return target;
}

export function grantCoversItem(
  grant: McpGrant,
  target: McpTarget,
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
