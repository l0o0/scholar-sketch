import {
  resolvedMarkdownDecorations,
  type MarkdownDecorationTarget,
  type MarkdownDecorationDeclarations,
} from "../modules/markdown/style-decoration";
import type { MarkdownStyle } from "../modules/markdown/style-presets";
import type { EditorAppearance } from "../modules/markdown/editor-protocol";
import {
  appearanceFontFamily,
  normalizeBackgroundColor,
  normalizeFontFamily,
} from "../modules/markdown/preferences";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Extension } from "@codemirror/state";
import { tags } from "@lezer/highlight";
import type {
  EditorMode,
  EditorSurface,
  EditorTheme,
} from "../modules/markdown/editor-protocol";
import { THEME_TOKENS } from "../modules/markdown/theme-tokens";
import {
  proseSideInsets,
  PROSE_TOP_INSET,
} from "../modules/markdown/prose-layout";

import { CODE_FONT_FAMILY as FONT_MONO } from "../ui/theme";

const FONT_PROSE =
  'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const editorInsets = proseSideInsets("vw");
const listIndent = "1.55em";

function createLiveEditorGeometry(leftInset: string) {
  return {
    contentPadding: `${PROSE_TOP_INSET} 0 8px`,
    linePadding: `0 ${editorInsets.right} 0 ${leftInset}`,
    draftInsets: `${leftInset} ${editorInsets.right}`,
    listStart: `calc(${leftInset} + ${listIndent})`,
    tableMargin: `0 ${editorInsets.right} 0 ${leftInset}`,
    tablePadding: "0",
    tableEdgeSize: editorInsets.right,
    tableCellMinHeight: "1.7em",
  } as const;
}

const LIVE_EDITOR_GEOMETRY = createLiveEditorGeometry(editorInsets.left);

function createLivePreviewStyles(
  liveGeometry: ReturnType<typeof createLiveEditorGeometry>,
) {
  return {
    ".zmd-agent-draft": {
      marginInline: liveGeometry.draftInsets,
    },
    ".zmd-lp-mermaid": {
      margin: liveGeometry.tableMargin,
    },
    ".zmd-lp-html-table": {
      margin: liveGeometry.tableMargin,
      paddingBlock: "0.5em",
      overflowX: "auto",
    },
    ".zmd-lp-html-table table": {
      borderCollapse: "collapse",
      width: "100%",
    },
    ".zmd-lp-html-table th, .zmd-lp-html-table td": {
      border: "1px solid rgba(127, 127, 127, 0.35)",
      padding: "0.4em 0.75em",
      verticalAlign: "middle",
    },
    ".zmd-lp-html-table th": {
      backgroundColor: "rgba(127, 127, 127, 0.08)",
      fontWeight: "600",
    },
    ".zmd-lp-html-table caption": {
      fontWeight: "600",
      paddingBottom: "0.4em",
    },
    ".zmd-lp-html-table p": {
      margin: "0.4em 0",
    },
    // Visible MD markers on the active (source) line — muted, keep line metrics
    ".zmd-lp-syntax": {
      opacity: "0.45",
      fontWeight: "400",
    },
    // Vertical margins on .cm-line break CM's click-to-position mapping.
    ".cm-line.zmd-lp-h1": {
      fontSize: "1.75em",
      fontWeight: "700",
      lineHeight: "1.3",
      paddingTop: "0.65em",
      paddingBottom: "0.35em",
    },
    ".cm-line.zmd-lp-h2": {
      fontSize: "1.4em",
      fontWeight: "650",
      lineHeight: "1.35",
      paddingTop: "0.8em",
      paddingBottom: "0.35em",
    },
    ".cm-line.zmd-lp-h3": {
      fontSize: "1.2em",
      fontWeight: "600",
      lineHeight: "1.4",
      paddingTop: "0.65em",
      paddingBottom: "0.25em",
    },
    ".cm-line.zmd-lp-h4, .cm-line.zmd-lp-h5, .cm-line.zmd-lp-h6": {
      fontSize: "1.05em",
      fontWeight: "600",
      paddingTop: "0.5em",
      paddingBottom: "0.2em",
    },
    // Reserve the same gutter for the raw prefix and the rendered marker.
    // Wrapped lines then start under the item text, even while editing.
    ".cm-line.zmd-lp-list-item": {
      paddingInlineStart: liveGeometry.listStart,
      textIndent: `-${listIndent}`,
    },
    ".cm-line.zmd-lp-list-item + .cm-line.zmd-lp-list-item": {
      paddingTop: "0.25em",
    },
    ".zmd-lp-list-item > .zmd-lp-syntax:first-child, .zmd-lp-list-marker": {
      display: "inline-block",
      minWidth: listIndent,
      textIndent: "0",
      whiteSpace: "pre",
    },
    ".zmd-lp-list-marker": {
      userSelect: "none",
      opacity: "0.68",
    },
    ".cm-line.zmd-lp-quote": {
      borderLeft: "3px solid",
      margin: liveGeometry.tableMargin,
      padding: "0 1em",
    },
    ".cm-line.zmd-lp-quote:not(.zmd-lp-callout)": {
      borderLeftWidth: "2px",
    },
    ".cm-line.zmd-lp-quote-first": {
      borderTopRightRadius: "5px",
      paddingTop: "0.5em",
    },
    ".cm-line.zmd-lp-quote-last": {
      borderBottomRightRadius: "5px",
      paddingBottom: "0.5em",
    },
    ".zmd-lp-strong": {
      fontWeight: "700",
    },
    ".zmd-lp-em": {
      fontStyle: "italic",
    },
    ".zmd-lp-strike": {
      textDecoration: "line-through",
    },
    ".cm-line.zmd-lp-quote.zmd-lp-callout": {
      borderLeftColor: "var(--zmd-callout-color)",
      backgroundColor:
        "color-mix(in srgb, var(--zmd-callout-color) 8%, transparent)",
    },
    ".cm-line.zmd-lp-callout-first": {
      borderTopRightRadius: "6px",
      paddingTop: "0.25em",
    },
    ".cm-line.zmd-lp-callout-last": {
      borderBottomRightRadius: "6px",
      paddingBottom: "0.25em",
    },
    ".zmd-lp-callout-marker": {
      color: "var(--zmd-callout-color)",
      backgroundColor:
        "color-mix(in srgb, var(--zmd-callout-color) 14%, transparent)",
      borderRadius: "4px",
      padding: "0 3px",
      fontSize: "0.85em",
      fontWeight: "600",
    },
    ".zmd-lp-callout-title": {
      color: "var(--zmd-callout-color)",
      fontWeight: "600",
    },
    ".zmd-lp-tag": {
      color: "var(--zmd-style-link, var(--zmd-accent, #2563eb))",
      backgroundColor:
        "color-mix(in srgb, var(--zmd-style-link, var(--zmd-accent, #2563eb)) 12%, transparent)",
      borderRadius: "999px",
      padding: "0 0.3em",
    },
    ".zmd-lp-block-id": {
      opacity: "0.45",
      fontSize: "0.85em",
    },
    ".zmd-lp-highlight": {
      // Matches the preview's <mark> so both modes look alike.
      backgroundColor:
        "color-mix(in srgb, var(--zmd-style-accent, #facc15) 30%, transparent)",
      borderRadius: "2px",
    },
    ".zmd-lp-html-sup, .zmd-lp-html-sub, .zmd-lp-html-table sup, .zmd-lp-html-table sub":
      {
        fontSize: "0.75em",
        lineHeight: "0",
      },
    ".zmd-lp-html-sup, .zmd-lp-html-table sup": {
      verticalAlign: "super",
    },
    ".zmd-lp-html-sub, .zmd-lp-html-table sub": {
      verticalAlign: "sub",
    },
    ".zmd-lp-html-mark, .zmd-lp-html-table mark": {
      backgroundColor: "rgba(250, 204, 21, 0.35)",
      color: "inherit",
    },
    ".zmd-lp-html-kbd, .zmd-lp-html-table kbd": {
      fontFamily: FONT_MONO,
      fontSize: "0.85em",
      border: "1px solid currentColor",
      borderRadius: "3px",
      padding: "0.05em 0.3em",
    },
    ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code": {
      fontFamily: FONT_MONO,
      fontSize: "0.9em",
      borderRadius: "4px",
      padding: "0.1em 0.32em",
      boxDecorationBreak: "clone",
    },
    ".zmd-lp-link": {
      textDecoration: "underline",
      textUnderlineOffset: "0.15em",
      cursor: "pointer",
    },
    // Borders live on cells, not the CM line. Line borders sit outside the
    // padding box that positions edge actions, so they drift by 1px from cell
    // borders on the last row and split the add-column rail into blocks.
    ".cm-line.zmd-lp-table-row": {
      position: "relative",
      display: "grid",
      gridTemplateColumns:
        "repeat(var(--zmd-table-columns), minmax(4.5rem, 1fr))",
      margin: liveGeometry.tableMargin,
      padding: liveGeometry.tablePadding,
      boxSizing: "border-box",
      overflow: "visible",
      border: "none",
      backgroundColor: "transparent",
    },
    ".cm-line.zmd-lp-table-row.cm-activeLine": {
      backgroundColor: "transparent",
    },
    ".cm-line.zmd-lp-table-last-row": {
      paddingBottom: liveGeometry.tableEdgeSize,
    },
    ".cm-line.zmd-lp-table-delimiter": {
      height: "0",
      minHeight: "0",
      maxHeight: "0",
      padding: "0",
      margin: "0",
      border: "none",
      lineHeight: "0",
      fontSize: "0",
      overflow: "hidden",
    },
    ".cm-line.zmd-lp-table-delimiter.cm-activeLine": {
      backgroundColor: "transparent",
    },
    ".cm-line.zmd-lp-table-delimiter > *": {
      display: "none",
    },
    ".zmd-lp-table-cell": {
      display: "block",
      boxSizing: "border-box",
      gridRow: "1",
      minWidth: "0",
      minHeight: liveGeometry.tableCellMinHeight,
      lineHeight: "1.7",
      padding: "0.28em 0.65em",
      overflow: "hidden",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      fontVariantNumeric: "tabular-nums",
      backgroundColor: "var(--zmd-table-bg)",
      borderBottom: "1px solid var(--zmd-table-border)",
      borderRight: "1px solid var(--zmd-table-border)",
    },
    '.zmd-lp-table-cell[data-zmd-table-cell-column="0"]': {
      borderLeft: "1px solid var(--zmd-table-border)",
    },
    ".zmd-lp-table-header-cell": {
      fontWeight: "650",
      backgroundColor: "var(--zmd-table-header-bg)",
      borderTop: "1px solid var(--zmd-table-border)",
    },
    ".zmd-lp-table-cell-active": {
      backgroundColor: "var(--zmd-table-active-bg)",
    },
    ".zmd-lp-table-cell.zmd-lp-table-cell-selected": {
      backgroundColor: "var(--zmd-table-selection-bg)",
      boxShadow: "inset 0 0 0 2px var(--zmd-table-selection-line)",
    },
    ".zmd-lp-table-cell.zmd-lp-table-drag-source": {
      backgroundColor: "var(--zmd-drag-source-bg)",
      boxShadow: "inset 0 0 0 1px var(--zmd-drag-source-line)",
    },
    ".zmd-lp-table-cell.zmd-lp-table-drop-target": {
      backgroundColor: "var(--zmd-drag-target-bg)",
      boxShadow: "inset 0 0 0 1px var(--zmd-drag-target-line)",
    },
    ".zmd-lp-table-cell-editing": {
      minHeight: "1.35em",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      textOverflow: "clip",
      outline: "none",
      caretColor: "currentColor",
      cursor: "text",
    },
    ".cm-line.zmd-lp-table-row > .cm-widgetBuffer": {
      display: "none",
    },
    '.cm-line.zmd-lp-table-row > span[contenteditable="false"]:empty': {
      display: "none",
    },
    ".cm-line.zmd-lp-table-row > br": {
      display: "none",
    },
    ".cm-line.zmd-lp-table-row > :not(.zmd-lp-table-cell):not(.zmd-lp-table-edge-actions)":
      {
        display: "none",
      },
    ".zmd-lp-table-edge-actions": {
      position: "absolute",
      inset: "0",
      display: "grid",
      gridTemplateColumns:
        "repeat(var(--zmd-table-columns), minmax(4.5rem, 1fr))",
      gridTemplateRows: "1fr",
      gridColumn: "1 / -1",
      gridRow: "1",
      zIndex: "2",
      pointerEvents: "none",
      "--zmd-table-edge-size": liveGeometry.tableEdgeSize,
    },
    ".zmd-lp-table-row-handle": {
      position: "absolute",
      top: "0",
      bottom: "0",
      left: "-20px",
      width: "16px",
      padding: "0",
      border: "1px solid var(--zmd-table-border)",
      borderRadius: "4px",
      backgroundColor: "var(--zmd-table-header-bg)",
      color: "var(--zmd-table-delimiter-text)",
      display: "grid",
      placeItems: "center",
      opacity: "0",
      cursor: "grab",
      pointerEvents: "auto",
      zIndex: "3",
    },
    ".zmd-lp-table-row-handle::before": {
      content: '"⋮"',
      fontSize: "13px",
      lineHeight: "1",
    },
    ".cm-line.zmd-lp-table-last-row .zmd-lp-table-row-handle": {
      bottom: "var(--zmd-table-edge-size)",
    },
    ".cm-line.zmd-lp-table-row:hover .zmd-lp-table-row-handle": {
      opacity: "1",
    },
    ".zmd-lp-table-row-handle:active": {
      cursor: "grabbing",
    },
    ".zmd-lp-table-column-handle": {
      gridRow: "1",
      alignSelf: "start",
      justifySelf: "center",
      width: "32px",
      height: "16px",
      marginTop: "-20px",
      padding: "0",
      border: "1px solid var(--zmd-table-border)",
      borderRadius: "4px",
      backgroundColor: "var(--zmd-table-header-bg)",
      color: "var(--zmd-table-delimiter-text)",
      display: "grid",
      placeItems: "center",
      opacity: "0",
      cursor: "grab",
      pointerEvents: "auto",
      zIndex: "3",
    },
    ".zmd-lp-table-column-handle::before": {
      content: '"⋯"',
      fontSize: "13px",
      lineHeight: "1",
      letterSpacing: "1px",
    },
    ".zmd-lp-table-column-handle:hover": {
      opacity: "1",
    },
    ".zmd-lp-table-row-handle.is-selected, .zmd-lp-table-column-handle.is-selected":
      {
        opacity: "1",
        backgroundColor: "var(--zmd-table-selection-bg)",
        borderColor: "var(--zmd-table-selection-line)",
        color: "var(--zmd-table-selection-line)",
      },
    ".zmd-lp-table-column-handle:active": {
      cursor: "grabbing",
    },
    ".zmd-lp-table-edge-action": {
      position: "absolute",
      boxSizing: "border-box",
      display: "grid",
      placeItems: "center",
      padding: "0",
      border: "1px solid var(--zmd-table-border)",
      backgroundColor: "var(--zmd-table-bg)",
      color: "var(--zmd-table-delimiter-text)",
      font: "inherit",
      fontSize: "1.45em",
      fontWeight: "400",
      lineHeight: "1",
      opacity: "0",
      cursor: "pointer",
      pointerEvents: "auto",
      transition: "opacity 120ms ease-out, background-color 120ms ease-out",
    },
    ".zmd-lp-table-edge-action.is-column": {
      top: "0",
      left: "100%",
      width: liveGeometry.tableEdgeSize,
      height: "100%",
      overflow: "hidden",
      border: "none",
      borderTop: "1px solid var(--zmd-table-border)",
      borderRight: "1px solid var(--zmd-table-border)",
      borderBottom: "1px solid var(--zmd-table-border)",
      backgroundColor: "var(--zmd-table-bg)",
      color: "transparent",
    },
    ".zmd-lp-table-edge-action.is-row": {
      top: "auto",
      bottom: "0",
      left: "0",
      width: "100%",
      height: liveGeometry.tableEdgeSize,
      borderTop: "0",
    },
    ".zmd-lp-table-edge-action.is-column .zmd-lp-table-edge-glyph": {
      position: "absolute",
      left: "50%",
      top: "50%",
      transform: "translate(-50%, -50%)",
      color: "var(--zmd-table-delimiter-text)",
      pointerEvents: "none",
    },
    ".zmd-lp-table-edge-action.is-column.is-table-hovered": {
      opacity: "1",
      color: "transparent",
      backgroundColor: "var(--zmd-table-active-bg)",
    },
    ".zmd-lp-table-edge-action:not(.is-column):hover, .zmd-lp-table-edge-action:not(.is-column):focus-visible":
      {
        opacity: "1",
        color: "var(--zmd-table-delimiter-text)",
        backgroundColor: "var(--zmd-table-active-bg)",
        outline: "none",
      },
    ".zmd-lp-table-edge-action.is-column:hover, .zmd-lp-table-edge-action.is-column:focus-visible":
      {
        opacity: "1",
        color: "transparent",
        backgroundColor: "var(--zmd-table-active-bg)",
        outline: "none",
      },
    ".zmd-lp-table-align-center": {
      textAlign: "center",
    },
    ".zmd-lp-table-align-right": {
      textAlign: "right",
    },
    ".cm-line.zmd-lp-code-block, .cm-line.zmd-lp-code-fence": {
      fontFamily: FONT_MONO,
      fontSize: "max(13px, 0.9em)",
      lineHeight: "1.65",
      fontVariantLigatures: "none",
      tabSize: "4",
      margin: liveGeometry.tableMargin,
      padding: "0 20px",
      backgroundColor: "var(--zmd-code-block-bg)",
      borderLeft: "1px solid var(--zmd-code-border)",
      borderRight: "1px solid var(--zmd-code-border)",
      backgroundClip: "padding-box",
    },
    ".cm-line.zmd-lp-code-fence-open": {
      borderTop: "1px solid var(--zmd-code-border)",
      borderRadius: "6px 6px 0 0",
      paddingTop: "0",
    },
    ".cm-line.zmd-lp-code-fence-close": {
      borderBottom: "1px solid var(--zmd-code-border)",
      borderRadius: "0 0 6px 6px",
      paddingBottom: "0",
    },
    ".zmd-lp-task-checkbox": {
      appearance: "auto",
      width: "1em",
      height: "1em",
      margin: "0 0.3em 0 0",
      verticalAlign: "-0.1em",
      accentColor: "var(--zmd-menu-check)",
      cursor: "pointer",
    },
    ".zmd-lp-task-checkbox:disabled": { cursor: "default" },
    ".zmd-lp-horizontal-rule": {
      display: "inline-block",
      width: "100%",
      height: "1em",
      verticalAlign: "middle",
      background:
        "linear-gradient(var(--zmd-code-border), var(--zmd-code-border)) center / 100% 1px no-repeat",
    },
    ".zmd-lp-image": {
      display: "block",
      width: "100%",
      padding: "0.55em 0",
      boxSizing: "border-box",
    },
    ".zmd-lp-image img": {
      display: "block",
      maxWidth: "100%",
      height: "auto",
      objectFit: "contain",
      borderRadius: "4px",
    },
    ".zmd-lp-image-missing": {
      fontSize: "0.9em",
      padding: "0.65em 0.8em",
      border: "1px dashed currentColor",
      borderRadius: "4px",
      opacity: "0.65",
    },
  };
}

const tableContextMenuStyles = {
  ".zmd-table-context-menu": {
    position: "fixed",
    zIndex: "100",
    width: "196px",
    padding: "6px",
    border: "1px solid var(--zmd-menu-border)",
    borderRadius: "8px",
    backgroundColor: "var(--zmd-menu-bg)",
    boxShadow: "0 10px 28px var(--zmd-menu-shadow)",
    boxSizing: "border-box",
    fontFamily: FONT_PROSE,
  },
  ".zmd-table-context-menu[hidden]": {
    display: "none",
  },
  ".zmd-table-context-item": {
    appearance: "none",
    position: "relative",
    display: "flex",
    alignItems: "center",
    width: "100%",
    minHeight: "32px",
    padding: "0 30px 0 10px",
    border: "none",
    borderRadius: "5px",
    backgroundColor: "transparent",
    color: "var(--zmd-menu-text)",
    font: "inherit",
    fontSize: "12px",
    letterSpacing: "0",
    textAlign: "left",
    cursor: "pointer",
  },
  ".zmd-table-context-item:hover:not(:disabled)": {
    backgroundColor: "var(--zmd-menu-hover)",
  },
  ".zmd-table-context-item:disabled": {
    color: "var(--zmd-menu-disabled)",
    cursor: "default",
  },
  ".zmd-table-context-item.is-checked::after": {
    content: '"✓"',
    position: "absolute",
    right: "10px",
    color: "var(--zmd-menu-check)",
    fontWeight: "700",
  },
  ".zmd-table-context-separator": {
    height: "1px",
    margin: "5px 4px",
    backgroundColor: "var(--zmd-menu-border)",
  },
};

export function liveEditorGeometry(surface: EditorSurface = "default") {
  return surface === "sidebar"
    ? createLiveEditorGeometry("20px")
    : LIVE_EDITOR_GEOMETRY;
}

export function codeSyntaxHighlighting(theme: EditorTheme): Extension {
  const tokens = THEME_TOKENS[theme];
  return syntaxHighlighting(
    HighlightStyle.define([
      {
        tag: [tags.comment, tags.lineComment, tags.blockComment],
        color: tokens.codeComment,
      },
      {
        tag: [tags.keyword, tags.operatorKeyword, tags.operator],
        color: tokens.codeKeyword,
      },
      {
        tag: [tags.string, tags.special(tags.string)],
        color: tokens.codeString,
      },
      {
        tag: [tags.number, tags.bool, tags.null],
        color: tokens.codeNumber,
      },
      {
        tag: [tags.function(tags.variableName), tags.className],
        color: tokens.codeFunction,
      },
      {
        tag: [tags.variableName, tags.propertyName, tags.attributeName],
        color: tokens.codeVariable,
      },
      { tag: tags.tagName, color: tokens.codeTag },
      {
        tag: [tags.punctuation, tags.bracket],
        color: tokens.codePunctuation,
      },
      {
        tag: tags.invalid,
        color: tokens.codeInvalid,
        textDecoration: "underline",
      },
    ]),
    { fallback: true },
  );
}

export function livePreviewGeometryStyles(surface: EditorSurface = "default") {
  const geometry = liveEditorGeometry(surface);
  const tableRow =
    createLivePreviewStyles(geometry)[".cm-line.zmd-lp-table-row"];
  const codeBlock =
    createLivePreviewStyles(geometry)[
      ".cm-line.zmd-lp-code-block, .cm-line.zmd-lp-code-fence"
    ];
  return {
    tableMargin: tableRow.margin,
    tablePadding: tableRow.padding,
    tableEdgeSize: geometry.tableEdgeSize,
    codeBlockBackgroundClip: codeBlock.backgroundClip,
  };
}

export function appearanceTheme(
  theme: EditorTheme,
  backgroundColor?: string,
): EditorTheme {
  const color = normalizeBackgroundColor(backgroundColor);
  if (!color) return theme;
  const [r, g, b] = [1, 3, 5].map((start) =>
    parseInt(color.slice(start, start + 2), 16),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 140 ? "dark" : "light";
}

/** Syntax follows its document surface even when a legacy custom color differs from the shell. */
export function resolvedSyntaxTheme(
  theme: EditorTheme,
  appearance?: EditorAppearance,
  mode: EditorMode = "live",
): EditorTheme {
  const palette = appearance?.style?.[theme];
  return appearanceTheme(
    theme,
    palette
      ? mode === "source"
        ? palette.background
        : palette.codeBackground
      : appearance?.backgroundColor,
  );
}

function baseEditorThemeExtension(
  theme: EditorTheme,
  fontSize: number,
  mode: EditorMode = "source",
  surface: EditorSurface = "default",
  appearance?: EditorAppearance,
): Extension {
  const backgroundColor = normalizeBackgroundColor(appearance?.backgroundColor);
  theme = appearanceTheme(theme, backgroundColor);
  const size = Math.min(22, Math.max(11, fontSize || 14));
  const isLive = mode === "live";
  const fontFamily =
    normalizeFontFamily(appearance?.fontFamily) === "system"
      ? isLive
        ? FONT_PROSE
        : FONT_MONO
      : appearanceFontFamily(appearance?.fontFamily);
  const lineHeight = isLive ? "1.75" : "1.55";
  const liveGeometry = liveEditorGeometry(surface);
  const livePreviewStyles = createLivePreviewStyles(liveGeometry);
  const contentPadding = isLive ? liveGeometry.contentPadding : "14px 8px";
  const contentPaddingTop = `calc(${contentPadding.split(" ")[0]} + var(--zmd-editor-top-inset, 0px))`;
  const tokens = THEME_TOKENS[theme];
  const selectionStyles = {
    // CodeMirror puts drawSelection behind text with an inline z-index.
    // Live quotes and code have opaque fills that would hide the selection.
    "&.cm-editor.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: `var(--zmd-editor-selection, ${tokens.selection})`,
      },
    ".cm-activeLine": {
      backgroundColor: isLive
        ? "var(--zmd-line-focus, transparent)"
        : tokens.activeLine,
    },
    ...(isLive
      ? {
          ".cm-selectionLayer": {
            zIndex: "1 !important",
            pointerEvents: "none",
          },
          "&.cm-focused": {
            "--zmd-line-focus": tokens.activeLine,
          },
          ".cm-activeLine:is(.zmd-lp-h1, .zmd-lp-h2, .zmd-lp-h3, .zmd-lp-h4, .zmd-lp-h5, .zmd-lp-h6)":
            {
              backgroundClip: "content-box",
            },
        }
      : {}),
  };

  if (theme === "dark") {
    return EditorView.theme(
      {
        "&": {
          height: "100%",
          fontSize: `${size}px`,
          fontFamily,
          backgroundColor: backgroundColor || tokens.surface,
          color: tokens.text,
          "--zmd-code-block-bg": tokens.codeBlockBg,
          "--zmd-code-border": tokens.border,
          "--zmd-table-bg": tokens.tableBg,
          "--zmd-table-header-bg": tokens.tableHeaderBg,
          "--zmd-table-active-bg": tokens.tableActiveBg,
          "--zmd-table-selection-bg": tokens.accentSoft,
          "--zmd-table-selection-line": tokens.accent,
          "--zmd-table-border": tokens.borderStrong,
          "--zmd-table-delimiter-text": tokens.textMuted,
          "--zmd-drag-source-bg": tokens.accentSoft,
          "--zmd-drag-source-line": tokens.accent,
          "--zmd-drag-target-bg": tokens.successSoft,
          "--zmd-drag-target-line": tokens.success,
          "--zmd-menu-bg": tokens.surface2,
          "--zmd-menu-border": tokens.borderStrong,
          "--zmd-menu-text": tokens.text,
          "--zmd-menu-disabled": tokens.textFaint,
          "--zmd-menu-hover": "rgba(255, 255, 255, 0.08)",
          "--zmd-menu-check": tokens.accent,
          "--zmd-menu-shadow": tokens.menuShadow,
        },
        ".cm-scroller": {
          overflow: "auto",
          fontFamily,
          lineHeight,
        },
        ".cm-content": {
          caretColor: tokens.accent,
          padding: contentPadding,
          paddingTop: contentPaddingTop,
          maxWidth: isLive ? "50rem" : "none",
          margin: isLive ? "0 auto" : "0",
        },
        ".cm-line": {
          padding: isLive ? liveGeometry.linePadding : "0 2px 0 6px",
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: tokens.accent,
        },
        ...selectionStyles,
        ".cm-gutters": {
          backgroundColor: tokens.surface2,
          color: tokens.textFaint,
          border: "none",
          borderRight: `1px solid ${tokens.border}`,
        },
        ".cm-activeLineGutter": {
          backgroundColor: "rgba(255, 255, 255, 0.06)",
          color: tokens.textMuted,
        },
        ".cm-lineNumbers .cm-gutterElement": {
          padding: "0 10px 0 8px",
          minWidth: "2.5em",
        },
        ...livePreviewStyles,
        ...tableContextMenuStyles,
        ".cm-line.zmd-lp-quote": {
          ...livePreviewStyles[".cm-line.zmd-lp-quote"],
          borderLeftColor: tokens.borderStrong,
          color: "#c5cad3",
        },
        ".zmd-lp-list-marker": {
          ...livePreviewStyles[".zmd-lp-list-marker"],
          color: "#cbd5e1",
          fontWeight: "600",
        },
        ".cm-line.zmd-lp-list .zmd-lp-syntax": {
          color: "#cbd5e1",
          opacity: "0.8",
          fontWeight: "600",
        },
        ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code": {
          ...livePreviewStyles[
            ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code"
          ],
          backgroundColor: "rgba(255, 255, 255, 0.08)",
        },
        ".zmd-lp-link": {
          ...livePreviewStyles[".zmd-lp-link"],
          color: tokens.accent,
        },
      },
      { dark: true },
    );
  }

  return EditorView.theme({
    "&": {
      height: "100%",
      fontSize: `${size}px`,
      fontFamily,
      backgroundColor: backgroundColor || tokens.surface,
      color: tokens.text,
      "--zmd-code-block-bg": tokens.codeBlockBg,
      "--zmd-code-border": tokens.border,
      "--zmd-table-bg": tokens.tableBg,
      "--zmd-table-header-bg": tokens.tableHeaderBg,
      "--zmd-table-active-bg": tokens.tableActiveBg,
      "--zmd-table-selection-bg": tokens.accentSoft,
      "--zmd-table-selection-line": tokens.accent,
      "--zmd-table-border": tokens.borderStrong,
      "--zmd-table-delimiter-text": tokens.textMuted,
      "--zmd-drag-source-bg": tokens.accentSoft,
      "--zmd-drag-source-line": tokens.accent,
      "--zmd-drag-target-bg": tokens.successSoft,
      "--zmd-drag-target-line": tokens.success,
      "--zmd-menu-bg": tokens.surface,
      "--zmd-menu-border": tokens.borderStrong,
      "--zmd-menu-text": tokens.text,
      "--zmd-menu-disabled": tokens.textFaint,
      "--zmd-menu-hover": tokens.surface2,
      "--zmd-menu-check": tokens.accent,
      "--zmd-menu-shadow": tokens.menuShadow,
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily,
      lineHeight,
    },
    ".cm-content": {
      caretColor: tokens.accent,
      padding: contentPadding,
      paddingTop: contentPaddingTop,
      maxWidth: isLive ? "50rem" : "none",
      margin: isLive ? "0 auto" : "0",
    },
    ".cm-line": {
      padding: isLive ? liveGeometry.linePadding : "0 2px 0 6px",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: tokens.accent,
    },
    ...selectionStyles,
    ".cm-gutters": {
      backgroundColor: tokens.surface2,
      color: tokens.textFaint,
      border: "none",
      borderRight: `1px solid ${tokens.border}`,
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(37, 99, 235, 0.06)",
      color: tokens.textMuted,
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 8px",
      minWidth: "2.5em",
    },
    ...livePreviewStyles,
    ...tableContextMenuStyles,
    ".cm-line.zmd-lp-quote": {
      ...livePreviewStyles[".cm-line.zmd-lp-quote"],
      borderLeftColor: tokens.borderStrong,
      color: "#4b5563",
    },
    ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code": {
      ...livePreviewStyles[
        ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code"
      ],
      backgroundColor: "rgba(0, 0, 0, 0.06)",
    },
    ".zmd-lp-link": {
      ...livePreviewStyles[".zmd-lp-link"],
      color: tokens.accent,
    },
  });
}

/** Presets customize the document; toolbar and completion colors stay native. */
export function editorThemeExtension(
  theme: EditorTheme,
  fontSize: number,
  mode: EditorMode = "source",
  surface: EditorSurface = "default",
  appearance?: EditorAppearance,
): Extension {
  const style = appearance?.style;
  const base = baseEditorThemeExtension(
    theme,
    style?.fontSize ?? fontSize,
    mode,
    surface,
    style ? { fontFamily: style.fontFamily, backgroundColor: "" } : appearance,
  );
  return style
    ? [
        mode === "live" ? markdownDecorationTheme(style, theme) : [],
        markdownStyleTheme(style, theme, mode),
        base,
      ]
    : base;
}

function markdownStyleTheme(
  style: MarkdownStyle,
  theme: EditorTheme,
  mode: EditorMode,
): Extension {
  const colors = style[theme];
  const codeText =
    THEME_TOKENS[appearanceTheme(theme, colors.codeBackground)].text;
  const live = mode === "live";
  const fontFamily =
    style.fontFamily === "system" && !live
      ? FONT_MONO
      : appearanceFontFamily(style.fontFamily);
  const headings = Object.fromEntries(
    style.headings.map((heading, index) => [
      `.cm-line.zmd-lp-h${index + 1}`,
      {
        fontSize: `${heading.size}em`,
        fontWeight: String(heading.weight),
        letterSpacing: "-0.01em",
        lineHeight: "1.3",
        paddingTop: `max(0px, calc(${heading.before}em - var(--zmd-gap-before, 0px)))`,
        paddingBottom: `max(0px, calc(${heading.after}em - var(--zmd-gap-after, 0px)))`,
        color: colors.heading,
      },
    ]),
  );
  return EditorView.theme({
    "&": {
      fontSize: `${style.fontSize}px`,
      backgroundColor: colors.background,
      color: colors.text,
      "--zmd-editor-selection": `${colors.accent}${theme === "dark" ? "4d" : "33"}`,
    },
    "&.cm-focused": { "--zmd-line-focus": `${colors.accent}0a` },
    ".cm-scroller": {
      fontFamily,
      lineHeight: String(style.lineHeight),
    },
    ".cm-content": {
      caretColor: colors.accent,
      ...(live
        ? {
            maxWidth: `${style.contentWidth}px`,
            // Even a zero-spacing preset must leave an editable line target.
            "--zmd-prose-gap": `${Math.max(8, style.fontSize * style.paragraphSpacing)}px`,
          }
        : {}),
      "--zmd-code-block-bg": colors.codeBackground,
      "--zmd-code-border": colors.codeBorder,
      "--zmd-table-bg": colors.background,
      "--zmd-table-header-bg": colors.tableHeader,
      "--zmd-table-border": colors.tableBorder,
      "--zmd-table-delimiter-text": colors.text,
      "--zmd-table-active-bg": `${colors.accent}0d`,
      "--zmd-table-selection-bg": `${colors.accent}26`,
      "--zmd-table-selection-line": colors.accent,
    },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: colors.accent },
    ...(live
      ? {
          ...headings,
          ".cm-line.zmd-lp-prose-break": {
            lineHeight: "var(--zmd-prose-gap)",
          },
          ".zmd-lp-prose-break + .cm-line": {
            "--zmd-gap-before": "var(--zmd-prose-gap)",
          },
          ".cm-line:has(+ .zmd-lp-prose-break)": {
            "--zmd-gap-after": "var(--zmd-prose-gap)",
          },
          ".cm-line.zmd-lp-paragraph-start": {
            paddingTop: `max(0px, calc(${style.paragraphSpacing}em - var(--zmd-gap-before, 0px)))`,
          },
          ".cm-content > .cm-line:first-child:not(.zmd-lp-quote)": {
            paddingTop: "0",
          },
          ".cm-line.zmd-lp-quote": {
            color: colors.text,
            backgroundColor: colors.quoteBackground,
            borderLeftColor: colors.quoteBorder,
          },
          ".zmd-lp-link, .zmd-wikilink": { color: colors.link },
          ".zmd-lp-list-marker, .cm-line.zmd-lp-list .zmd-lp-syntax": {
            color: colors.text,
          },
          ".zmd-lp-task-checkbox": { accentColor: colors.accent },
          ".cm-line.zmd-lp-code-block, .cm-line.zmd-lp-code-fence": {
            color: codeText,
          },
          ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code": {
            backgroundColor: colors.codeBackground,
            color: codeText,
          },
          ".zmd-lp-html-mark, .zmd-lp-html-table mark": {
            backgroundColor: `${colors.accent}30`,
          },
          ".zmd-lp-html-table th, .zmd-lp-html-table td": {
            borderColor: colors.tableBorder,
          },
          ".zmd-lp-html-table th": { backgroundColor: colors.tableHeader },
          ".zmd-lp-table-cell": { lineHeight: String(style.lineHeight) },
        }
      : {}),
  });
}

function markdownDecorationTheme(
  style: MarkdownStyle,
  theme: EditorTheme,
): Extension {
  const rules = resolvedMarkdownDecorations(style, theme);
  const selectors: Record<MarkdownDecorationTarget, string> = {
    h1: ".cm-line.zmd-lp-h1",
    h2: ".cm-line.zmd-lp-h2",
    h3: ".cm-line.zmd-lp-h3",
    h4: ".cm-line.zmd-lp-h4",
    h5: ".cm-line.zmd-lp-h5",
    h6: ".cm-line.zmd-lp-h6",
    blockquote: ".cm-line.zmd-lp-quote",
    a: ".zmd-lp-link, .zmd-wikilink",
    pre: ".cm-line.zmd-lp-code-block, .cm-line.zmd-lp-code-fence",
    code: ".zmd-lp-code, .zmd-lp-html-code, .zmd-lp-html-table code, .cm-line.zmd-lp-code-block",
    th: ".zmd-lp-table-header-cell, .zmd-lp-html-table th",
    td: ".zmd-lp-table-cell:not(.zmd-lp-table-header-cell), .zmd-lp-html-table td",
  };
  const result: Record<string, Record<string, string>> = {};
  const camel = (declarations: MarkdownDecorationDeclarations) =>
    Object.fromEntries(
      Object.entries(declarations).map(([property, value]) => [
        property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
        value,
      ]),
    );
  // Code declarations target the inner text in HTML and therefore override
  // inherited pre text styles even when the pre rule occurs later in CSS.
  for (const target of [
    "pre",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "blockquote",
    "a",
    "th",
    "td",
    "code",
  ] as const) {
    const declarations = rules[target];
    if (!declarations) continue;
    const values = camel(declarations);
    if ((target === "th" || target === "td") && values.backgroundColor) {
      const backgroundColor = values.backgroundColor;
      delete values.backgroundColor;
      const idleCell = selectors[target]
        .split(", ")
        .map((selector) =>
          selector.startsWith(".zmd-lp-table-")
            ? `${selector}:not(.zmd-lp-table-cell-selected):not(.zmd-lp-table-cell-active):not(.zmd-lp-table-drag-source):not(.zmd-lp-table-drop-target)`
            : selector,
        )
        .join(", ");
      result[idleCell] = { backgroundColor };
    }
    if (target === "pre" && values.borderRadius) {
      const radius = values.borderRadius;
      delete values.borderRadius;
      result[".cm-line.zmd-lp-code-fence-open"] = {
        borderTopLeftRadius: radius,
        borderTopRightRadius: radius,
      };
      result[".cm-line.zmd-lp-code-fence-close"] = {
        borderBottomLeftRadius: radius,
        borderBottomRightRadius: radius,
      };
    }
    result[selectors[target]] = values;
  }
  return EditorView.theme(result);
}
