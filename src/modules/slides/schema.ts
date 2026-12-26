import {
  ArtifactError,
  ASSET_TYPES,
  MAX_ASSETS,
  MAX_ASSET_BYTES,
  MAX_FEEDBACK,
  MAX_JSON_BYTES,
  MAX_PACKAGE_BYTES,
  MAX_REVISIONS,
  MAX_STORED_ASSET_BYTES,
  array,
  date,
  hashId,
  id,
  invalid,
  parseAssetFilename,
  parseSource,
  parseStoredAsset,
  record,
  text,
  unique,
  type ArtifactSource,
  type StoredAsset,
} from "../research-package/schema";
import { canonicalSlideStyleCss } from "./style-css";
import { suggestSlideLayout } from "./auto-layout";

import {
  parseSlideVisuals,
  type SlidePlacement,
  type SlideOverlay,
} from "./visuals";
export {
  parseSlidePoint,
  type SlidePoint,
  type SlidePlacement,
  type SlideOverlay,
  type OverlayStyle,
} from "./visuals";

export { SLIDES_MIME_TYPE } from "./detect";
export const SLIDES_FILENAME = "deck.slides.json";
export const SLIDE_LAYOUTS = [
  "title",
  "section",
  "statement",
  "fact",
  "content",
  "two-column",
  "image-left",
  "image-right",
  "quote",
  "blank",
] as const;

export const SLIDES_LIMITS = {
  jsonBytes: MAX_JSON_BYTES,
  imageBytes: MAX_ASSET_BYTES,
  packageBytes: MAX_PACKAGE_BYTES,
  storedAssetBytes: MAX_STORED_ASSET_BYTES,
  images: MAX_ASSETS,
  revisions: MAX_REVISIONS,
  slides: 200,
  blocksPerSlide: 64,
  text: 32_768,
  buildSteps: 20,
} as const;

export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];
export type SlideBlock =
  | { id: string; type: "heading" | "text"; text: string }
  | { id: string; type: "image"; asset: string; caption?: string };
export interface Slide {
  id: string;
  layout: SlideLayout;
  blocks: SlideBlock[];
  notes?: string;
  columnRatio?: number;
  positioning?: "layout" | "free";
  placements?: Record<string, SlidePlacement>;
  overlays?: SlideOverlay[];
  /** Presentation build order: element ID (block or overlay) to the step that reveals it. */
  steps?: Record<string, number>;
}
export interface SlideDeck {
  schemaVersion: 1;
  title: string;
  slides: Slide[];
  style?: SlideDeckStyle;
}
export interface SlideDeckStyle {
  presetId?: string;
  name?: string;
  css: string;
}
export type SlidePatch =
  | { slideId: string; blockId?: undefined; value: Slide }
  | { slideId: string; blockId: string; value: SlideBlock };

export interface SlidesRevision {
  revision: string;
  parentRevision?: string;
  createdAt: string;
  deck: SlideDeck;
  source?: ArtifactSource;
  feedbackIds: string[];
  assets: StoredAsset[];
  visualReviewSlideIds?: string[];
}

export function parseSlideAssetPath(value: unknown): string {
  if (typeof value !== "string") invalid("slide image path");
  const match = /^assets\/([^/]+)$/u.exec(value);
  if (
    !match ||
    !/^[A-Za-z0-9][A-Za-z0-9 _.-]*\.(?:png|jpe?g|webp)$/iu.test(match[1]) ||
    !parseAssetFilename(match[1])
  )
    invalid("slide image path");
  return value;
}

export function slideAssetPath(asset: StoredAsset) {
  return `assets/${asset.hash}.${ASSET_TYPES[asset.mimeType]}`;
}

export function parseSlideBlock(value: unknown): SlideBlock {
  const input = record(
    value,
    ["id", "type", "text", "asset", "caption"],
    "slide block",
  );
  const key = id(input.id, "slide block ID");
  if (input.type === "image" && input.text === undefined) {
    return {
      id: key,
      type: "image",
      asset: parseSlideAssetPath(input.asset),
      ...(input.caption === undefined
        ? {}
        : {
            caption: text(
              input.caption,
              "slide caption",
              SLIDES_LIMITS.text,
              true,
            ),
          }),
    };
  }
  if (
    (input.type === "heading" || input.type === "text") &&
    input.asset === undefined &&
    input.caption === undefined
  )
    return {
      id: key,
      type: input.type,
      text: text(input.text, "slide block text", SLIDES_LIMITS.text, true),
    };
  invalid("slide block type");
}

const slideFields = [
  "id",
  "layout",
  "blocks",
  "notes",
  "columnRatio",
  "positioning",
  "placements",
  "overlays",
  "steps",
];

function parseSlideSteps(
  value: unknown,
  ids: Iterable<string>,
): Record<string, number> {
  const input = record(value, [...ids], "slide build steps");
  return Object.fromEntries(
    Object.entries(input).map(([key, step]) => {
      if (
        !Number.isSafeInteger(step) ||
        (step as number) < 1 ||
        (step as number) > SLIDES_LIMITS.buildSteps
      )
        invalid("slide build step");
      return [key, step as number];
    }),
  );
}

/** Keep only build steps whose element still exists on the page. */
export function retainSlideSteps(
  steps: Record<string, number> | undefined,
  slide: Pick<Slide, "blocks" | "overlays">,
): Record<string, number> | undefined {
  if (!steps) return undefined;
  const ids = new Set([
    ...slide.blocks.map((b) => b.id),
    ...(slide.overlays ?? []).map((o) => o.id),
  ]);
  const kept = Object.entries(steps).filter(([key]) => ids.has(key));
  return kept.length ? Object.fromEntries(kept) : undefined;
}

export function parseSlide(value: unknown, mode?: "allow-auto"): Slide {
  const input = record(value, slideFields, "slide");
  const blocks = unique(
    array(input.blocks, "slide blocks", SLIDES_LIMITS.blocksPerSlide).map(
      parseSlideBlock,
    ),
    (block) => block.id,
    "slide block IDs",
  );
  // "auto" is an authoring instruction. Reopening and importing a deck must
  // never change a layout or reinterpret a corrupt saved page.
  const layout =
    mode === "allow-auto" && input.layout === "auto"
      ? suggestSlideLayout(blocks)
      : SLIDE_LAYOUTS.find((name) => name === input.layout);
  if (!layout) invalid("slide layout");
  const visuals = parseSlideVisuals(
    input,
    new Set(blocks.map((b) => b.id)),
    parseSlideAssetPath,
  );
  return {
    id: id(input.id, "slide ID"),
    layout,
    blocks,
    ...visuals,
    ...(input.steps === undefined
      ? {}
      : {
          steps: parseSlideSteps(input.steps, [
            ...blocks.map((b) => b.id),
            ...(visuals.overlays ?? []).map((o) => o.id),
          ]),
        }),
    ...(input.notes === undefined
      ? {}
      : { notes: text(input.notes, "slide notes", SLIDES_LIMITS.text, true) }),
  };
}

export function parseSlideDeckStyle(value: unknown): SlideDeckStyle {
  const input = record(value, ["presetId", "name", "css"], "slide style");
  const css = text(input.css, "slide style CSS", 16 * 1024, true);
  let canonical: string;
  try {
    canonical = canonicalSlideStyleCss(css);
  } catch (error) {
    invalid(
      `slide style CSS: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return {
    ...(input.presetId === undefined
      ? {}
      : { presetId: id(input.presetId, "slide style preset ID") }),
    ...(input.name === undefined
      ? {}
      : { name: text(input.name, "slide style name", 80) }),
    css: canonical,
  };
}

/** A malformed visual binding must not hide independently readable slides. */
export function previewSlideDeckStyle(value: unknown): {
  style?: SlideDeckStyle;
  styleIssue?: true;
} {
  if (value === undefined) return {};
  try {
    return { style: parseSlideDeckStyle(value) };
  } catch (error) {
    if (!(error instanceof ArtifactError)) throw error;
    return { styleIssue: true };
  }
}

export function parseSlideDeck(value: unknown, mode?: "allow-auto"): SlideDeck {
  const input = record(
    value,
    ["schemaVersion", "title", "slides", "style"],
    "slide deck",
  );
  if (input.schemaVersion !== 1) invalid("slides schema version");
  const slides = unique(
    array(input.slides, "slides", SLIDES_LIMITS.slides).map((value) =>
      parseSlide(value, mode),
    ),
    (slide) => slide.id,
    "slide IDs",
  );
  if (!slides.length) invalid("empty slide deck");
  return {
    schemaVersion: 1,
    title: text(input.title, "slide deck title", 300),
    slides,
    ...(input.style === undefined
      ? {}
      : { style: parseSlideDeckStyle(input.style) }),
  };
}

/** Preserve the user's manual layout when an external editor submits only semantic blocks. */
export function inheritSlideVisuals(before: Slide, after: Slide): Slide {
  const ids = new Set(after.blocks.map((b) => b.id));
  const positioning = after.positioning ?? before.positioning;
  const inherited =
    before.placements &&
    Object.fromEntries(
      Object.entries(before.placements).filter(([key]) => ids.has(key)),
    );
  const overlays = after.overlays ?? before.overlays;
  return parseSlide({
    ...after,
    positioning,
    placements:
      positioning === "free" ? (after.placements ?? inherited) : undefined,
    columnRatio: after.columnRatio ?? before.columnRatio,
    overlays,
    steps:
      after.steps ??
      retainSlideSteps(before.steps, { blocks: after.blocks, overlays }),
  });
}

export function patchSlideDeck(deck: SlideDeck, value: unknown): SlideDeck {
  const patch = record(value, ["slideId", "blockId", "value"], "slide patch");
  const slideId = id(patch.slideId, "slide ID");
  const selected = deck.slides.find((slide) => slide.id === slideId);
  if (!selected) invalid("slide patch target");
  let replacement: Slide;
  if (patch.blockId === undefined) {
    replacement = inheritSlideVisuals(selected, parseSlide(patch.value));
    if (replacement.id !== selected.id) invalid("changed slide ID");
  } else {
    const blockId = id(patch.blockId, "block ID");
    const block = parseSlideBlock(patch.value);
    if (
      block.id !== blockId ||
      !selected.blocks.some((item) => item.id === blockId)
    )
      invalid("slide block patch target");
    replacement = {
      ...selected,
      blocks: selected.blocks.map((item) =>
        item.id === blockId ? block : item,
      ),
    };
  }
  return {
    ...deck,
    slides: deck.slides.map((slide) =>
      slide.id === slideId ? replacement : slide,
    ),
  };
}

export function slideImagePaths(deck: SlideDeck): string[] {
  return [
    ...new Set(
      deck.slides.flatMap(({ blocks, overlays }) =>
        [...blocks, ...(overlays ?? [])].flatMap((block) =>
          block.type === "image" ? [block.asset] : [],
        ),
      ),
    ),
  ];
}

export function parseSlideFeedbackIds(value: unknown) {
  return unique(
    array(value, "slide feedback IDs", MAX_FEEDBACK).map((entry) =>
      id(entry, "feedback ID"),
    ),
    (entry) => entry,
    "slide feedback IDs",
  );
}

export function parseSlidesRevision(value: unknown): SlidesRevision {
  const input = record(
    value,
    [
      "revision",
      "parentRevision",
      "createdAt",
      "deck",
      "source",
      "feedbackIds",
      "assets",
      "visualReviewSlideIds",
    ],
    "slides revision",
  );
  const deck = parseSlideDeck(input.deck);
  const assets = unique(
    array(input.assets, "slides resources", MAX_ASSETS).map(parseStoredAsset),
    slideAssetPath,
    "slides resources",
  );
  const received = new Set(assets.map(slideAssetPath));
  if (
    received.size !== slideImagePaths(deck).length ||
    slideImagePaths(deck).some((path) => !received.has(path))
  )
    invalid("slides revision resources");
  if (assets.reduce((sum, asset) => sum + asset.size, 0) > MAX_PACKAGE_BYTES)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Slide resources exceed the size limit",
    );
  return {
    revision: hashId(input.revision, "slides revision"),
    ...(input.parentRevision === undefined
      ? {}
      : {
          parentRevision: hashId(
            input.parentRevision,
            "previous slides revision",
          ),
        }),
    createdAt: date(input.createdAt, "slides revision timestamp"),
    deck,
    ...(input.source === undefined
      ? {}
      : { source: parseSource(input.source) }),
    ...(input.visualReviewSlideIds === undefined
      ? {}
      : {
          visualReviewSlideIds: unique(
            array(
              input.visualReviewSlideIds,
              "slides to review",
              SLIDES_LIMITS.slides,
            ).map((value) => {
              const key = id(value, "slide ID");
              if (!deck.slides.some((slide) => slide.id === key))
                invalid("slide to review");
              return key;
            }),
            (key) => key,
            "slide review IDs",
          ),
        }),
    feedbackIds: parseSlideFeedbackIds(input.feedbackIds),
    assets,
  };
}

/** Preview only. Preserve every independent valid block and flag substitutions. */
export function parseSlideDeckPreview(value: unknown) {
  const { style, ...input } = record(
    value,
    ["schemaVersion", "title", "slides", "style"],
    "slide deck",
  );
  let damaged = false;
  const slides = array(input.slides, "slides", SLIDES_LIMITS.slides).map(
    (value) => {
      const { blocks, ...slide } = record(value, slideFields, "slide");
      const candidates = array(
        blocks,
        "slide blocks",
        SLIDES_LIMITS.blocksPerSlide,
      ).map((entry) => {
        try {
          return parseSlideBlock(entry);
        } catch (error) {
          if (!(error instanceof ArtifactError)) throw error;
          return null;
        }
      });
      const reserved = new Set(
        candidates.flatMap((block) => (block ? [block.id] : [])),
      );
      const seen = new Set<string>();
      const validated = candidates.map((block, index): SlideBlock => {
        if (block && !seen.has(block.id)) {
          seen.add(block.id);
          return block;
        }
        damaged = true;
        let placeholder = `unavailable-${index + 1}`;
        while (reserved.has(placeholder)) placeholder += "-";
        reserved.add(placeholder);
        return { id: placeholder, type: "text", text: "" };
      });
      const {
        columnRatio,
        positioning,
        placements,
        overlays,
        steps,
        ...semantic
      } = slide;
      const page = { ...semantic, blocks: validated };
      try {
        const visuals = parseSlideVisuals(
          { columnRatio, positioning, placements, overlays },
          new Set(validated.map((block) => block.id)),
          parseSlideAssetPath,
        );
        return {
          ...page,
          ...visuals,
          ...(steps === undefined
            ? {}
            : {
                steps: parseSlideSteps(steps, [
                  ...validated.map((b) => b.id),
                  ...(visuals.overlays ?? []).map((o) => o.id),
                ]),
              }),
        };
      } catch (error) {
        if (!(error instanceof ArtifactError)) throw error;
        damaged = true;
        return page;
      }
    },
  );
  const deck = parseSlideDeck({ ...input, slides });
  const binding = previewSlideDeckStyle(style);
  if (binding.style) deck.style = binding.style;
  return {
    deck,
    damaged: damaged || !!binding.styleIssue,
    styleIssue: binding.styleIssue,
  };
}
