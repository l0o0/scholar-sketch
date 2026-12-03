import { getString } from "../../utils/locale";
import { canonicalSlideStyleCss, compileSlideStyleCss } from "./style-css";
import type { FluentMessageId } from "../../../typings/i10n";

export interface SlideCssPreset {
  id: string;
  name: string;
  css: string;
}
export interface SlideStyleSettings {
  version: 1;
  selectedId: string;
  presets: SlideCssPreset[];
}
const builtinLabels: Record<string, FluentMessageId> = {
  scholarly: "slides-style-scholarly",
  keynote: "slides-style-keynote",
  editorial: "slides-style-editorial",
  slate: "slides-style-slate",
};
function builtin(
  id: string,
  name: string,
  values: Record<string, string>,
  decorations = "",
): SlideCssPreset {
  const tokens = Object.entries(values)
    .map(([key, value]) => "--zmd-slide-" + key + ": " + value + ";")
    .join("\n");
  return {
    id,
    name,
    css: canonicalSlideStyleCss(":root {\n" + tokens + "\n}\n" + decorations),
  };
}
export const BUILTIN_SLIDE_PRESETS: readonly SlideCssPreset[] = [
  builtin("scholarly", "Scholarly", {
    "section-background": "#14213d",
    "section-text": "#fcfbf8",
  }),
  builtin(
    "keynote",
    "Keynote Clean",
    {
      "heading-font": "sans",
      "body-font": "sans",
      size: "26px",
      background: "#ffffff",
      text: "#1f2328",
      heading: "#0b0f17",
      accent: "#0f62fe",
      "section-background": "#f4f6f9",
      "section-text": "#0b0f17",
      "heading-rule": "none",
      radius: "4px",
    },
    "cover { text-align: center; }",
  ),
  builtin(
    "editorial",
    "Editorial Paper",
    {
      "body-font": "serif",
      background: "#f8f4ec",
      text: "#332d26",
      heading: "#1f1914",
      accent: "#9c3d28",
      "section-background": "#28221e",
      "section-text": "#f8f4ec",
      "heading-rule": "subtle",
      "line-height": "1.5",
    },
    "cover { text-align: center; }\nsection { border-color: #d99b66; }",
  ),
  builtin("slate", "Slate Dark", {
    "heading-font": "sans",
    background: "#111827",
    text: "#e5e7eb",
    heading: "#f9fafb",
    accent: "#38bdf8",
    "section-background": "#0b1120",
    "section-text": "#f9fafb",
    "cover-background": "#152237",
  }),
];
export function defaultSlideStyleSettings(): SlideStyleSettings {
  return { version: 1, selectedId: "scholarly", presets: [] };
}
export function slidePresets(settings: SlideStyleSettings) {
  return [...BUILTIN_SLIDE_PRESETS, ...settings.presets];
}
export function selectedSlidePreset(settings: SlideStyleSettings) {
  return (
    slidePresets(settings).find((p) => p.id === settings.selectedId) ??
    BUILTIN_SLIDE_PRESETS[0]
  );
}
export function slidePresetName(preset: SlideCssPreset) {
  return Object.hasOwn(builtinLabels, preset.id)
    ? getString(builtinLabels[preset.id])
    : preset.name;
}
export function isSlideStyleSettings(
  value: unknown,
): value is SlideStyleSettings {
  if (
    !value ||
    typeof value !== "object" ||
    !("version" in value) ||
    value.version !== 1 ||
    !("presets" in value) ||
    !Array.isArray(value.presets) ||
    value.presets.length > 32
  )
    return false;
  const ids = new Set(BUILTIN_SLIDE_PRESETS.map((p) => p.id));
  for (const p of value.presets) {
    if (
      !p ||
      typeof p.id !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(p.id) ||
      ids.has(p.id) ||
      typeof p.name !== "string" ||
      !p.name.trim() ||
      p.name.length > 80 ||
      typeof p.css !== "string" ||
      !compileSlideStyleCss(p.css).ok
    )
      return false;
    ids.add(p.id);
  }
  return (
    "selectedId" in value &&
    typeof value.selectedId === "string" &&
    ids.has(value.selectedId)
  );
}
