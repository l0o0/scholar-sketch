import {
  parseStyleRules,
  type CssDeclaration,
  type StyleCssIssue,
} from "../style-rules";
import {
  normalizeStyleColor,
  normalizeDecorationValue,
  type MarkdownDecorationProperty,
} from "../markdown/style-decoration";

const prefix = "--zmd-slide-";
const fonts = {
  sans: '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  serif:
    '"Iowan Old Style", "Palatino Linotype", Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "JetBrains Mono", monospace',
};
const choices: Record<string, readonly string[]> = {
  "heading-font": Object.keys(fonts),
  "body-font": Object.keys(fonts),
  footer: ["show", "hide"],
  progress: ["show", "hide"],
  "heading-rule": ["accent", "subtle", "none"],
};
const ranges: Record<string, readonly [number, number, string]> = {
  size: [18, 30, "px"],
  "line-height": [1.25, 1.9, ""],
  "padding-x": [40, 104, "px"],
  "padding-y": [32, 84, "px"],
  radius: [0, 20, "px"],
};
const palette = [
  "background",
  "text",
  "heading",
  "accent",
  "cover-background",
  "cover-text",
  "section-background",
  "section-text",
];
const defaults: Record<string, string> = {
  "heading-font": "serif",
  "body-font": "sans",
  size: "24px",
  "line-height": "1.45",
  "padding-x": "76px",
  "padding-y": "48px",
  radius: "6px",
  background: "#fcfbf8",
  text: "#242a35",
  heading: "#14213d",
  accent: "#25549a",
  footer: "show",
  progress: "hide",
  "heading-rule": "accent",
};

const targets = {
  cover: '[data-layout="title"]',
  section: '[data-layout="section"]',
  h2: "h2",
  blockquote: "blockquote",
  code: "code",
  pre: "pre",
  table: "table",
  th: "th",
  td: "td",
  citation: ":is(.zmd-slides-citation, [data-slides-citation])",
  image: ".zmd-slides-figure img",
  footer: ".zmd-slides-page-footer",
};
type Target = keyof typeof targets;
const properties = [
  "color",
  "background-color",
  "border-color",
  "font-weight",
  "font-style",
  "text-align",
  "text-decoration",
  "letter-spacing",
  "border-radius",
] as const;

export interface SlideStyle {
  tokens: Record<string, string>;
  rules: { target: Target; declarations: Record<string, string> }[];
}

function numeric(value: string, min: number, max: number, unit: string) {
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z]*)$/.exec(value);
  if (!match) return null;
  const n = Number(match[1]);
  if (n < min || n > max || (match[2] !== unit && !(n === 0 && !match[2])))
    return null;
  return String(n) + unit;
}

function tokenValue(name: string, value: string) {
  if (Object.hasOwn(choices, name))
    return choices[name].includes(value) ? value : null;
  if (Object.hasOwn(ranges, name)) return numeric(value, ...ranges[name]);
  if (palette.includes(name)) return normalizeStyleColor(value);
  return null;
}

function decorationValue(name: string, value: string): string | null {
  if (name === "letter-spacing") return numeric(value, -0.05, 0.15, "em");
  if (name === "border-radius") return numeric(value, 0, 24, "px");
  if (name === "color" || name.endsWith("-color")) {
    const variable = /^var\(\s*--zmd-slide-([a-z-]+)\s*\)$/.exec(value);
    if (variable && palette.includes(variable[1]))
      return `var(${prefix}${variable[1]})`;
    return (
      normalizeStyleColor(value) ??
      (/^(currentcolor|transparent)$/i.test(value) ? value.toLowerCase() : null)
    );
  }
  return normalizeDecorationValue(name as MarkdownDecorationProperty, value);
}

const byteLimit = 16 * 1024;
const utf8 = new TextEncoder();
type Result =
  { ok: true; style: SlideStyle } | { ok: false; issues: StyleCssIssue[] };
const issue = (
  line: number,
  code: StyleCssIssue["code"],
  detail: string,
): StyleCssIssue => ({
  line,
  code,
  detail: detail.slice(0, 120),
  message: code + ": " + detail.slice(0, 120),
});

export function compileSlideStyleCss(css: string): Result {
  const tooLarge = () => ({
    ok: false as const,
    issues: [issue(1, "limit", "16 KiB")],
  });
  if (css.length > byteLimit || utf8.encode(css).byteLength > byteLimit)
    return tooLarge();
  let rules: { selector: ":root" | Target; declarations: CssDeclaration[] }[];
  try {
    rules = parseStyleRules(
      css,
      (selector) =>
        selector === ":root" || Object.hasOwn(targets, selector)
          ? { selector: selector as ":root" | Target }
          : undefined,
      Infinity,
    );
  } catch (error) {
    return { ok: false, issues: [error as StyleCssIssue] };
  }
  const tokens = { ...defaults };
  const issues: StyleCssIssue[] = [];
  const style: SlideStyle = { tokens, rules: [] };
  let decorationCount = 0;
  for (const rule of rules) {
    const root = rule.selector === ":root";
    if (!root && ++decorationCount > 32)
      return {
        ok: false,
        issues: [issue(rule.declarations[0]?.line ?? 1, "limit", "32")],
      };
    const declarations: Record<string, string> = {};
    for (const { property, value, line } of rule.declarations) {
      if (root) {
        const name = property.slice(prefix.length);
        if (
          !property.startsWith(prefix) ||
          !(Object.hasOwn(defaults, name) || palette.includes(name))
        ) {
          issues.push(issue(line, "variable", property));
          continue;
        }
        const normalized = tokenValue(name, value);
        if (normalized === null) issues.push(issue(line, "value", value));
        else tokens[name] = normalized;
      } else if (!(properties as readonly string[]).includes(property)) {
        issues.push(issue(line, "property", property));
      } else {
        const normalized = decorationValue(property, value);
        if (normalized === null) issues.push(issue(line, "value", value));
        else declarations[property] = normalized;
      }
    }
    if (rule.selector !== ":root" && Object.keys(declarations).length)
      style.rules.push({ target: rule.selector, declarations });
  }
  if (issues.length) return { ok: false, issues };
  for (const part of ["cover", "section"]) {
    tokens[part + "-background"] ??= tokens.background;
    if (part === "section") tokens["section-text"] ??= tokens.text;
  }
  if (utf8.encode(serializeSlideStyleCss(style)).byteLength > byteLimit)
    return tooLarge();
  return { ok: true, style };
}

function block(
  selector: string,
  props: Record<string, string>,
  variablePrefix = "",
) {
  return `${selector} {\n${Object.entries(props)
    .map(([key, val]) => `  ${variablePrefix}${key}: ${val};`)
    .join("\n")}\n}`;
}

export function serializeSlideStyleCss(style: SlideStyle) {
  const keys = [
    ...Object.keys(defaults),
    ...palette.filter((name) => !Object.hasOwn(defaults, name)),
  ];
  const ordered = Object.fromEntries(
    keys
      .filter((key) => Object.hasOwn(style.tokens, key))
      .map((key) => [key, style.tokens[key]]),
  );
  return [
    block(":root", ordered, prefix),
    ...style.rules.map((rule) => block(rule.target, rule.declarations)),
  ].join("\n\n");
}

export function canonicalSlideStyleCss(css: string) {
  const result = compileSlideStyleCss(css);
  if (!result.ok) {
    const first = result.issues[0];
    throw new Error(`CSS line ${first.line}: ${first.message}`);
  }
  return serializeSlideStyleCss(result.style);
}

// Keep optical decorations scoped to the page, including pages mounted in a
// second Zotero tab that shares the same chrome document.
let nextPage = 0;
export function applySlideStyle(page: HTMLElement, css: string): void {
  const result = compileSlideStyleCss(css);
  if (!result.ok) throw new Error(result.issues[0].message);
  const { tokens, rules } = result.style;
  if (!tokens["cover-text"]) page.style.removeProperty(prefix + "cover-text");
  for (const [key, value] of Object.entries(tokens)) {
    const font = key === "heading-font" || key === "body-font";
    page.style.setProperty(
      prefix + key,
      font ? fonts[value as keyof typeof fonts] : value,
    );
  }
  const coverAlign = rules
    .filter(
      (rule) => rule.target === "cover" && rule.declarations["text-align"],
    )
    .at(-1)?.declarations["text-align"];
  page.dataset.slideCoverAlign = coverAlign ?? "start";
  page.dataset.slideFooter = tokens.footer;
  page.dataset.slideProgress = tokens.progress;
  page.dataset.slideHeadingRule = tokens["heading-rule"];
  const previous = page.querySelector<HTMLStyleElement>(
    ":scope > style[data-slide-decoration]",
  );
  if (!rules.length) {
    previous?.remove();
    return;
  }
  const scope = String(++nextPage);
  page.dataset.slideStyleScope = scope;
  const cssScope = `.zmd-slides-page[data-slide-style-scope="${scope}"]`;
  const sheet =
    previous ??
    page.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", "style");
  sheet.dataset.slideDecoration = "";
  sheet.textContent = rules
    .map(({ target, declarations }) =>
      block(
        cssScope +
          (target === "cover" || target === "section" ? "" : " ") +
          targets[target],
        declarations,
      ),
    )
    .join("\n");
  if (!previous) page.append(sheet);
}

export function getSlideStyleCssReference() {
  return [
    "Scholar Sketch slide CSS. Return CSS only. Use :root with the listed --zmd-slide- variables.",
    ...Object.entries(choices).map(
      ([key, values]) => prefix + key + ": " + values.join(" | "),
    ),
    ...Object.entries(ranges).map(
      ([key, [low, high, unit]]) =>
        prefix + key + ": " + low + unit + " – " + high + unit,
    ),
    "Color variables (use #RGB or #RRGGBB): " +
      palette.map((k) => prefix + k).join(", "),
    "Decoration selectors: " +
      Object.keys(targets).join(", ") +
      ". Properties: " +
      properties.join(", ") +
      ".",
    "Decoration colors may use transparent, currentColor or var(--zmd-slide-COLOR). font-weight: normal, bold or 100–900; font-style: normal, italic, oblique; text-align: left, right, center, justify, start, end; text-decoration: none, underline, line-through, overline. Letter spacing -0.05em to 0.15em; corner radius 0–24px.",
    "Use at most 32 decoration rules and 16 KiB. No nested selectors, media queries, URLs, imports or other functions. Keep authors and citations legible.",
  ].join("\n");
}

export function slideTextContrast(style: SlideStyle) {
  const luminance = (hex: string) => {
    const rgb = [1, 3, 5]
      .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4,
      );
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const ratio = (fg: string, bg: string) => {
    const a = luminance(fg),
      b = luminance(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const t = style.tokens;
  return Math.min(
    ratio(t.text, t.background),
    ratio(t["cover-text"] ?? t.heading, t["cover-background"]),
    ratio(t["cover-text"] ?? t.text, t["cover-background"]),
    ratio(t["section-text"], t["section-background"]),
  );
}
