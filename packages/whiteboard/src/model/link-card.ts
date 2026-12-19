import { createBasicNode } from "./basic";
import type { CanvasNode } from "./academic";
import type { CanvasPoint } from "./core";

// Matches canvas-file.ts: imported JSON Canvas `link` nodes keep their URL in
// this Bamboo extension, and saving writes them back as `type: "link"`.
const BAMBOO = "bamboo";
const JSON_CANVAS = "jsonCanvas";
const MAX_URL_LENGTH = 2048;

export const LINK_CARD_SIZE = { width: 300, height: 96 } as const;

function webUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

/** The web address of a link card, or undefined for any other node. */
export function canvasNodeLinkUrl(node: CanvasNode): string | undefined {
  if (node.kind !== "text") return undefined;
  const bamboo = node.extensions?.[BAMBOO];
  if (!bamboo || typeof bamboo !== "object") return undefined;
  const marker = (bamboo as Record<string, unknown>)[JSON_CANVAS];
  if (!marker || typeof marker !== "object") return undefined;
  const { type, url } = marker as Record<string, unknown>;
  return type === "link" ? webUrl(url) : undefined;
}

/** A single pasted http(s) address, trimmed; anything else is undefined. */
export function pastedWebUrl(text: string): string | undefined {
  const value = text.trim();
  return /\s/.test(value) ? undefined : webUrl(value);
}

export function linkCardHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** A text card that saves as a JSON Canvas `link` node. */
export function createLinkCardNode(
  url: string,
  position: CanvasPoint,
  id: string,
): CanvasNode {
  const node = createBasicNode("text", position, id);
  return {
    ...node,
    width: LINK_CARD_SIZE.width,
    height: LINK_CARD_SIZE.height,
    data: { ...node.data, title: url },
    extensions: { [BAMBOO]: { [JSON_CANVAS]: { type: "link", url } } },
  };
}
