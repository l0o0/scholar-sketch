import { getNoteTitle, getNoteType, type CanvasNode } from "../model/academic";
import {
  IconAnnotations,
  IconArrow,
  IconEllipse,
  IconFile,
  IconFrame,
  IconItem,
  IconLine,
  IconRect,
  IconText,
  NoteTypeIcon,
} from "../whiteboard/icons";

export function nodeSummary(node: CanvasNode): {
  title: string;
  summary: string;
} {
  switch (node.kind) {
    case "literature":
      return {
        title: node.snapshot.title,
        summary: [
          node.snapshot.creators,
          node.snapshot.year,
          node.snapshot.publicationTitle,
          node.snapshot.tags?.join(", "),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "quote":
      return {
        title: node.snapshot.citation || node.snapshot.attachmentTitle || "",
        summary: [node.snapshot.text, node.snapshot.comment]
          .filter(Boolean)
          .join(" · "),
      };
    case "note": {
      const lines = node.content.trim().split(/\r?\n/);
      const title = getNoteTitle(node) || node.sourceSnapshot?.title;
      return {
        title: title || lines[0]?.replace(/^#{1,6}\s+/, "") || "",
        summary: title ? node.content : lines.slice(1).join(" "),
      };
    }
    case "frame":
      return { title: node.title, summary: "" };
    default:
      return {
        title: node.data.title,
        summary:
          node.kind === "item" ||
          node.kind === "pdf" ||
          node.kind === "attachment"
            ? [node.data.subtitle, node.data.preview]
                .filter(Boolean)
                .join(" · ")
            : "",
      };
  }
}

export function NodeKindIcon({ node }: { node: CanvasNode }) {
  switch (node.kind) {
    case "literature":
    case "item":
      return <IconItem />;
    case "quote":
      return <IconAnnotations />;
    case "note":
      return <NoteTypeIcon type={getNoteType(node)} />;
    case "frame":
      return <IconFrame />;
    case "pdf":
    case "attachment":
      return <IconFile />;
    case "text":
      return <IconText />;
    case "rect":
      return <IconRect />;
    case "ellipse":
      return <IconEllipse />;
    case "line":
      return <IconLine />;
    case "arrow":
      return <IconArrow />;
  }
}
