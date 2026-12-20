import type { Slide } from "../../../src/modules/slides/schema";
import type { SlidesMessages } from "./locale";

/** Starting points for common research-talk slides, in menu order. */
export const SLIDE_TEMPLATES = [
  "cover",
  "agenda",
  "comparison",
  "key-number",
  "metrics",
  "statement",
  "chart",
  "quote",
  "closing",
] as const;
export type SlideTemplate = (typeof SLIDE_TEMPLATES)[number];

export const slideTemplateNames: Record<SlideTemplate, keyof SlidesMessages> = {
  cover: "titleLayout",
  agenda: "tplAgenda",
  comparison: "tplComparison",
  "key-number": "tplKeyNumber",
  metrics: "tplMetrics",
  statement: "tplStatement",
  chart: "tplChart",
  quote: "tplQuote",
  closing: "tplClosing",
};

/** A new slide with placeholder text in the reader's language. */
export function templateSlide(
  template: SlideTemplate,
  msg: SlidesMessages,
  newId: () => string,
): Slide {
  const heading = (text: string) => ({
    id: newId(),
    type: "heading" as const,
    text,
  });
  const body = (text: string) => ({ id: newId(), type: "text" as const, text });
  const list = (text: string) =>
    text
      .split("\n")
      .map((line, i) => `${i + 1}. ${line}`)
      .join("\n");
  switch (template) {
    case "cover":
      return {
        id: newId(),
        layout: "title",
        blocks: [heading(msg.deckTitle), body(msg.tplCoverByline)],
      };
    case "agenda":
      return {
        id: newId(),
        layout: "content",
        blocks: [heading(msg.tplAgenda), body(list(msg.tplAgendaItems))],
      };
    case "comparison":
      return {
        id: newId(),
        layout: "two-column",
        blocks: [
          heading(msg.tplComparison),
          body(`**${msg.tplOptionA}**\n\n- ${msg.tplPoint}\n- ${msg.tplPoint}`),
          body(`**${msg.tplOptionB}**\n\n- ${msg.tplPoint}\n- ${msg.tplPoint}`),
        ],
      };
    case "key-number":
      return {
        id: newId(),
        layout: "fact",
        blocks: [heading("42%"), body(msg.tplKeyNumberText)],
      };
    case "metrics":
      return {
        id: newId(),
        layout: "fact",
        blocks: [
          heading("{{mean}}"),
          body(msg.tplMetricSummary),
          body(
            `| ${msg.tplMetricHeaders} |\n| --- | --- | --- |\n| 1.2 °C | 1.8 °C | 2.4 °C |`,
          ),
        ],
      };
    case "statement":
      return {
        id: newId(),
        layout: "statement",
        blocks: [heading(msg.tplStatementText)],
      };
    case "chart":
      return {
        id: newId(),
        layout: "content",
        blocks: [
          heading(msg.tplChartTitle),
          body(
            [
              "```chart",
              "type: bar",
              "labels: 2022, 2023, 2024",
              `${msg.tplOptionA}: 12, 18, 24`,
              `${msg.tplOptionB}: 9, 11, 16`,
              "```",
            ].join("\n"),
          ),
        ],
      };
    case "quote":
      return {
        id: newId(),
        layout: "quote",
        blocks: [
          body(`> ${msg.tplQuoteText}`),
          body(`— ${msg.tplQuoteSource}`),
        ],
      };
    case "closing":
      return {
        id: newId(),
        layout: "section",
        blocks: [heading(msg.tplClosing), body(msg.tplClosingText)],
      };
  }
}
