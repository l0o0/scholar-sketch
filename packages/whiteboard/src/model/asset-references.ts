import {
  parseHtmlImage,
  serializeImageReference,
  type MarkdownImageReference,
} from "../../../../src/modules/markdown/images/html";
import {
  parseWikiImage,
  normalizeAssetReference,
} from "../../../../src/modules/markdown/images/reference";
import { parser } from "@lezer/markdown";
import type { CanvasDocument } from "./document";
import { isWhiteboardAssetPath } from "./file-attachment";

interface MarkdownAssetRange {
  path: string;
  from: number;
  to: number;
  wiki?: MarkdownImageReference;
}

function markdownTargets(
  markdown: string,
  includeLinks: boolean,
): MarkdownAssetRange[] {
  const ranges: MarkdownAssetRange[] = [];
  const definitions = new Map<string, MarkdownAssetRange>();
  const referencedImages = new Set<string>();
  const label = (from: number, to: number) =>
    markdown.slice(from, to).trim().replace(/\s+/g, " ").toUpperCase();
  parser.parse(markdown).iterate({
    enter({ node }) {
      const { from, to } = node;
      if (node.name === "Image") {
        if (markdown.startsWith("![[", from)) {
          const wiki = parseWikiImage(markdown, from);
          if (wiki && wiki.to === to)
            ranges.push({ path: wiki.source, from, to, wiki });
          else {
            const target = markdown.slice(from + 3, to - 2).split("|", 1)[0];
            if (target.startsWith("data:image/"))
              ranges.push({
                path: target,
                from: from + 3,
                to: from + 3 + target.length,
              });
          }
          return false;
        }
        if (!includeLinks && !node.getChild("URL")) {
          const marks = node.getChildren("LinkMark"),
            ref = node.getChild("LinkLabel");
          if (marks.length >= 2)
            referencedImages.add(
              ref && ref.to - ref.from > 2
                ? label(ref.from + 1, ref.to - 1)
                : label(marks[0].to, marks[1].from),
            );
        }
      }
      if (node.name === "HTMLTag" || node.name === "HTMLBlock") {
        let after = from;
        for (const match of markdown
          .slice(from, to)
          .matchAll(/<!--[^]*?(?:-->|$)|<img\b/gi)) {
          if (match[0].startsWith("<!--") || from + match.index < after)
            continue;
          let start = 0,
            end = 0;
          const image = parseHtmlImage(markdown, from + match.index, (a, b) => {
            start = a;
            end = b;
          });
          if (image && image.to <= to) {
            ranges.push({ path: image.source, from: start, to: end });
            after = image.to;
          }
        }
        return false;
      }
      if (node.name !== "URL") return;
      const parent = node.parent;
      if (
        !parent ||
        (parent.name !== "Image" &&
          parent.name !== "LinkReference" &&
          !(includeLinks && parent.name === "Link"))
      )
        return;
      const bracket = markdown[from] === "<" && markdown[to - 1] === ">";
      const start = from + Number(bracket),
        end = to - Number(bracket);
      const target = { path: markdown.slice(start, end), from: start, to: end };
      if (!includeLinks && parent.name === "LinkReference") {
        const def = parent.getChild("LinkLabel");
        if (def) {
          const key = label(def.from + 1, def.to - 1);
          if (!definitions.has(key)) definitions.set(key, target);
        }
      } else ranges.push(target);
    },
  });
  for (const key of referencedImages) {
    const ref = definitions.get(key);
    if (ref) ranges.push(ref);
  }
  return ranges.sort((a, b) => a.from - b.from);
}

export function canvasMarkdownImages(markdown: string) {
  return markdownTargets(markdown, false);
}

/** References in ordinary prose and code examples never become package dependencies. */
export function canvasMarkdownAssets(markdown: string): MarkdownAssetRange[] {
  if (!markdown.includes("f-")) return [];
  return markdownTargets(markdown, true).flatMap((ref) => {
    const path = normalizeAssetReference(ref.path);
    return isWhiteboardAssetPath(path) ? [{ ...ref, path }] : [];
  });
}

export function replaceCanvasMarkdownAsset(
  markdown: string,
  ref: MarkdownAssetRange,
  url: string,
) {
  const replacement = ref.wiki
    ? serializeImageReference({ ...ref.wiki, source: url }, ref.wiki.width)
    : url;
  return markdown.slice(0, ref.from) + replacement + markdown.slice(ref.to);
}

export function canvasAssetReferences(document: CanvasDocument): string[] {
  const paths = new Set<string>();
  // Unknown cards and standard JSON Canvas file nodes retain their original payload in extensions.
  // Their managed resources must survive package export, copy, and explicit card deletion, too.
  const extensions: unknown[] = [document.extensions];
  for (const connection of document.connections)
    extensions.push(connection.extensions);
  for (const node of document.nodes) {
    extensions.push(node.extensions);
    if (node.kind === "pdf" || node.kind === "attachment") {
      if (node.kind === "pdf" && isWhiteboardAssetPath(node.data.asset))
        paths.add(node.data.asset);
      for (const path of [node.data.fileAsset, node.data.thumbnailAsset]) {
        if (isWhiteboardAssetPath(path)) paths.add(path);
      }
    } else if (node.kind === "note") {
      for (const attachment of node.attachments ?? []) {
        if (isWhiteboardAssetPath(attachment.fileAsset))
          paths.add(attachment.fileAsset);
      }
      for (const { path } of canvasMarkdownAssets(node.content))
        paths.add(path);
    }
  }
  while (extensions.length) {
    const value = extensions.pop();
    if (typeof value === "string") {
      if (isWhiteboardAssetPath(value)) paths.add(value);
      else for (const { path } of canvasMarkdownAssets(value)) paths.add(path);
    } else if (value && typeof value === "object") {
      for (const child of Object.values(value)) extensions.push(child);
    }
  }
  return [...paths];
}
