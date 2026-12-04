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
} from "../../whiteboard/src/whiteboard/icons";
import type { Slide, SlideOverlay } from "../../../src/modules/slides/schema";
import type { SlidesOperations } from "./protocol";
import { lm, slidesWebMessages } from "./locale";
import { MenuItem, SlideMenu } from "./menu";
import { SlideIcon } from "./slide-icons";
import { sid } from "./editor-state";

export type ContentTool = "heading" | "text" | "math" | "table" | "image";
export type CanvasTool = SlideOverlay["type"] | "double-arrow" | "excerpt-card";
type ItemType = CanvasTool | Slide["blocks"][number]["type"];
export const elementNames: Record<ItemType, readonly [string, string, string]> =
  {
    rect: ["Rectangle", "矩形", "Прямоугольник"],
    ellipse: ["Ellipse", "椭圆", "Эллипс"],
    line: ["Line", "直线", "Линия"],
    arrow: ["Arrow", "箭头", "Стрелка"],
    "double-arrow": ["Double arrow", "双向箭头", "Двойная стрелка"],
    text: ["Text", "文本", "Текст"],
    image: ["Image", "图片", "Изображение"],
    "citation-card": ["Citation", "文献卡", "Карточка источника"],
    "excerpt-card": ["PDF excerpt", "PDF 摘录卡", "Цитата из PDF"],
    heading: ["Heading", "标题", "Заголовок"],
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
}: {
  locale: string;
  content(tool: ContentTool): void;
  canvas(tool: CanvasTool): void;
  addSlide(): void;
}) {
  const t = (en: string, zh: string, ru: string) => lm(locale, en, zh, ru);
  const msg = slidesWebMessages(locale);
  const pageLabel = t("Page content", "页面内容", "Содержимое слайда");
  const canvasLabel = t("Free elements", "自由元素", "Свободные элементы");
  return (
    <SlideMenu
      className="ss-insert-menu"
      icon={<SlideIcon name="plus" />}
      label={t("Insert", "插入", "Вставить")}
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
            ["text", t("Body text", "正文", "Основной текст"), <IconText />],
            [
              "math",
              t("Equation", "公式", "Формула"),
              <SlideIcon name="math" />,
            ],
            [
              "table",
              t("Table", "表格", "Таблица"),
              <SlideIcon name="table" />,
            ],
            ["image", t("Image", "图片", "Изображение"), <IconImage />],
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
              ? t("Text box", "文本框", "Текстовое поле")
              : type === "image"
                ? t("Free image", "自由图片", "Свободное изображение")
                : t(...elementNames[type])}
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
