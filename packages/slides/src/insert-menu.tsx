import type { SlidesMessages } from "./locale";
import {
  IconArrow,
  IconEllipse,
  IconImage,
  IconItem,
  IconLine,
  IconQuote,
  IconRect,
  IconStrokePreview,
  IconText,
} from "../../whiteboard/src/chrome";
import type { Slide, SlideOverlay } from "../../../src/modules/slides/schema";
import type { SlidesOperations } from "./protocol";
import { slidesWebMessages } from "./locale";
import { MenuItem, SlideMenu } from "./menu";
import { SlideIcon } from "./slide-icons";
import { sid } from "./editor-state";
import {
  SLIDE_TEMPLATES,
  slideTemplateNames,
  type SlideTemplate,
} from "./slide-templates";

export type ContentTool = "heading" | "text" | "math" | "table" | "image";
export type CanvasTool = SlideOverlay["type"] | "double-arrow" | "excerpt-card";
type ItemType = CanvasTool | Slide["blocks"][number]["type"];
export const elementNames: Record<ItemType, keyof SlidesMessages> = {
  rect: "rectangle",
  ellipse: "ellipse",
  line: "line",
  arrow: "arrow",
  "double-arrow": "doubleArrow",
  text: "plainText",
  image: "image",
  "citation-card": "citation",
  "excerpt-card": "pdfExcerpt",
  heading: "heading",
};
const canvasTools = [
  ["text", <IconText />],
  ["rect", <IconRect />],
  ["ellipse", <IconEllipse />],
  ["line", <IconLine />],
  ["arrow", <IconArrow />],
  ["double-arrow", <IconStrokePreview start end />],
  ["image", <IconImage />],
  ["citation-card", <IconItem />],
  ["excerpt-card", <IconQuote />],
] as const;

export function InsertMenu({
  locale,
  content,
  canvas,
  addSlide,
  addTemplate,
}: {
  locale: string;
  content(tool: ContentTool): void;
  canvas(tool: CanvasTool): void;
  addSlide(): void;
  addTemplate?(template: SlideTemplate): void;
}) {
  const msg = slidesWebMessages(locale);
  const pageLabel = msg.pageContent;
  const canvasLabel = msg.freeElements;
  return (
    <SlideMenu
      className="ss-insert-menu"
      icon={<SlideIcon name="plus" />}
      label={msg.insert}
    >
      <div
        role="group"
        aria-label={pageLabel}
        className="ss-insert-group zmd-board-menu-section"
      >
        <span
          className="ss-insert-group-title zmd-board-menu-section-label"
          aria-hidden="true"
        >
          {pageLabel}
        </span>
        {(
          [
            ["heading", msg.heading, <SlideIcon name="heading" />],
            ["text", msg.bodyText, <IconText />],
            ["math", msg.equation, <SlideIcon name="math" />],
            ["table", msg.table, <SlideIcon name="table" />],
            ["image", msg.image, <IconImage />],
          ] as const
        ).map(([kind, label, icon]) => (
          <MenuItem key={kind} icon={icon} onClick={() => content(kind)}>
            {label}
          </MenuItem>
        ))}
        <hr />
        <MenuItem icon={<SlideIcon name="addPage" />} onClick={addSlide}>
          {msg.addSlide}
        </MenuItem>
      </div>
      {addTemplate && (
        <div
          role="group"
          aria-label={msg.addSlideFromTemplate}
          className="ss-insert-group zmd-board-menu-section"
        >
          <span
            className="ss-insert-group-title zmd-board-menu-section-label"
            aria-hidden="true"
          >
            {msg.addSlideFromTemplate}
          </span>
          {SLIDE_TEMPLATES.map((template) => (
            <MenuItem
              key={template}
              icon={<SlideIcon name="addPage" />}
              onClick={() => addTemplate(template)}
            >
              {msg[slideTemplateNames[template]]}
            </MenuItem>
          ))}
        </div>
      )}
      <div
        role="group"
        aria-label={canvasLabel}
        className="ss-insert-group zmd-board-menu-section"
      >
        <span
          className="ss-insert-group-title zmd-board-menu-section-label"
          aria-hidden="true"
        >
          {canvasLabel}
        </span>
        {canvasTools.map(([type, icon]) => (
          <MenuItem key={type} icon={icon} onClick={() => canvas(type)}>
            {type === "text"
              ? msg.textBox
              : type === "image"
                ? msg.freeImage
                : msg[elementNames[type]]}
          </MenuItem>
        ))}
      </div>
    </SlideMenu>
  );
}

export async function createCanvasElement(
  tool: CanvasTool,
  count: number,
  text: string,
  pickImage: () => Promise<SlidesOperations["insertImage"]["output"]>,
  pickCitation: (
    kind: "citation-card" | "excerpt-card",
  ) => Promise<SlidesOperations["pickCitation"]["output"]>,
): Promise<SlideOverlay | null> {
  const id = sid();
  const at = { x: 174 + (count % 8) * 18, y: 132 + (count % 8) * 18 };
  if (tool === "image") {
    const image = await pickImage();
    return (
      image && {
        id,
        type: tool,
        ...at,
        width: 400,
        height: 256,
        asset: image.asset,
      }
    );
  }
  if (tool === "citation-card" || tool === "excerpt-card") {
    const citation = await pickCitation(tool);
    return (
      citation && { id, type: "citation-card", ...at, width: 420, ...citation }
    );
  }
  if (tool === "text") return { id, type: tool, ...at, width: 320, text };
  if (tool === "line" || tool === "arrow" || tool === "double-arrow")
    return {
      id,
      type: tool === "double-arrow" ? "arrow" : tool,
      from: at,
      to: { x: at.x + 180, y: at.y + 60 },
      ...(tool === "double-arrow" ? { double: true } : {}),
      style: { stroke: "#b73e35", strokeWidth: 3 },
    };
  return {
    id,
    type: tool,
    ...at,
    width: 240,
    height: 130,
    style: { fill: "transparent", stroke: "#b73e35", strokeWidth: 3 },
  };
}
