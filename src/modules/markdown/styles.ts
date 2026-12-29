import { markdownAgentDraftCss } from "./agent-draft-display";
import { previewDocumentCss } from "./preview";
import { THEME_TOKENS, themeTokenCss } from "./theme-tokens";

/**
 * Inject polished editor styles into a Zotero main window.
 */
export function responsiveToolbarSizingCSS(): string {
  return `
.zotero-markdown-toolbar {
  --zmd-toolbar-icon-size: 16px;
  --zmd-toolbar-control-size: 32px;
}
.zotero-markdown-toolbar-inner { flex-wrap: nowrap; }
.zotero-markdown-group-trigger { display: none; }
.zotero-markdown-toolbar[data-toolbar-layout="grouped"] [data-toolbar-group="heading"],
.zotero-markdown-toolbar[data-toolbar-layout="grouped"] [data-toolbar-group="insert"],
.zotero-markdown-toolbar[data-toolbar-layout="compact"] [data-toolbar-group="format"],
.zotero-markdown-toolbar[data-toolbar-layout="compact"] [data-toolbar-group="insert"] { display: inline-flex; }
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="h1"],
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="h2"],
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="h3"],
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="image"],
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="annotation"],
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-table-control,
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="task"],
.zotero-markdown-toolbar:not([data-toolbar-layout="full"]) .zotero-markdown-fmt > [data-action="code"],
.zotero-markdown-toolbar[data-toolbar-layout="compact"] .zotero-markdown-fmt > [data-action],
.zotero-markdown-toolbar[data-toolbar-layout="compact"] .zotero-markdown-toolbar-inner > [data-action="save"],
.zotero-markdown-toolbar[data-toolbar-layout="compact"] .zotero-markdown-toolbar-inner > [data-action="redo"],
.zotero-markdown-toolbar[data-toolbar-layout="compact"] .zotero-markdown-btn-save + .zotero-markdown-sep,
.zotero-markdown-toolbar:not([data-toolbar-layout="compact"]) .zotero-markdown-compact-action { display: none; }
.zotero-markdown-toolbar[data-toolbar-tight] .zotero-markdown-toolbar-inner > .zotero-markdown-sep { display: none; }`;
}

export function toolbarWidthAlignmentCSS(): string {
  return `
.zotero-markdown-toolbar {
  position: absolute;
  inset-block-start: 0;
  inset-inline: 0;
  padding: 12px;
  box-sizing: border-box;
  pointer-events: none;
}

.zotero-markdown-toolbar-inner {
  width: max-content;
  max-width: 100%;
  padding: 4px 6px;
  box-sizing: border-box;
  border: 1px solid var(--zmd-border);
  border-radius: 12px;
  background: var(--zmd-toolbar-bg, var(--zmd-surface));
  box-shadow: 0 4px 18px rgb(0 0 0 / 7%), 0 1px 3px rgb(0 0 0 / 4%);
  pointer-events: auto;
}

.theme-dark .zotero-markdown-toolbar-inner {
  box-shadow: 0 4px 18px rgb(0 0 0 / 22%), 0 1px 3px rgb(0 0 0 / 12%);
}

.zotero-markdown-toolbar[data-toolbar-mode="auto"] {
  transition: opacity 160ms ease;
}

.zotero-markdown-toolbar[data-toolbar-collapsed="true"] {
  opacity: 0;
}

.zotero-markdown-toolbar[data-toolbar-collapsed="true"] .zotero-markdown-toolbar-inner {
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .zotero-markdown-toolbar[data-toolbar-mode="auto"] {
    transition: none;
  }
}`;
}

export function sidebarEditorGeometryCSS(): string {
  return `
item-pane-sidenav .btn[data-pane$="-scholar-sketch"] {
  background-size: 20px 20px !important;
  background-position: center;
  background-repeat: no-repeat;
}

item-pane-custom-section[data-pane$="-scholar-sketch"] > collapsible-section[data-pane$="-scholar-sketch"] > .head .title::before {
  background-size: 16px 16px !important;
  background-position: center;
  background-repeat: no-repeat;
}

item-pane-custom-section.scholar-sketch-attachment-section > collapsible-section {
  padding: 0 !important;
}

item-pane-custom-section.scholar-sketch-attachment-section > collapsible-section > .head {
  display: none !important;
}

item-pane-custom-section.scholar-sketch-attachment-section > collapsible-section > [data-type="body"] {
  margin: 0;
  padding: 0 !important;
}

.scholar-sketch-pane-view[hidden],
.scholar-sketch-whiteboard-message[hidden],
.scholar-sketch-pane-view > button[hidden] {
  display: none !important;
}

.scholar-sketch-whiteboard-host {
  display: flex;
  flex: 0 0 auto;
  min-width: 0;
  min-height: 241px;
  overflow: hidden;
  resize: vertical;
}

.scholar-sketch-whiteboard-message {
  padding: 8px;
  font-size: 12px;
  color: var(--fill-secondary);
}

.zmd-sidebar-focus-section .scholar-sketch-whiteboard-host {
  flex: 1 1 auto;
  height: auto !important;
  min-height: 0;
  resize: none;
}

.zmd-sidebar-focus-section .scholar-sketch-pane-view:not([hidden]) {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-block-size: 0;
}

.zmd-sidebar {
  height: auto;
}

.zmd-sidebar-editor-host {
  flex: 0 0 auto;
  block-size: min(50vh, 600px);
  min-block-size: 320px;
  max-block-size: 600px;
}

.zmd-sidebar-focus-mode {
  overflow: hidden !important;
  --min-scroll-height: 0px;
}

.zmd-sidebar-focus-shell > #zotero-item-pane-header {
  display: none !important;
}

.zmd-sidebar-focus-mode > [data-pane]:not(.zmd-sidebar-focus-section) {
  display: none !important;
}

.zmd-sidebar-focus-mode > .zmd-sidebar-focus-section {
  position: absolute !important;
  inset: 0;
  display: flex !important;
  block-size: 100%;
  min-block-size: 0;
  margin: 0;
  padding: 0;
}

.zmd-sidebar-focus-section > collapsible-section,
.zmd-sidebar-focus-section > collapsible-section > [data-type="body"],
.zmd-sidebar-focus-section .zmd-sidebar {
  flex: 1 1 auto;
  min-block-size: 0;
}

.zmd-sidebar-focus-section > collapsible-section {
  block-size: 100%;
  padding: 0 !important;
}

.zmd-sidebar-focus-section > collapsible-section > .head {
  display: none !important;
}

.zmd-sidebar-focus-section > collapsible-section > [data-type="body"] {
  display: flex;
  flex-direction: column;
  overflow: visible;
  margin: 0;
  padding: 0 !important;
}

.zmd-sidebar-focus-section .zmd-sidebar {
  block-size: 100%;
  padding: 0;
}

.zmd-sidebar-focus-section .zmd-sidebar-editor-host {
  flex: 1 1 auto;
  block-size: 100%;
  min-block-size: 0;
  max-block-size: none;
  border: 0;
  border-radius: 0;
}

.zmd-sidebar-toolbar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  box-sizing: border-box;
  flex: 0 0 auto;
  block-size: 41px;
  min-block-size: 41px;
  padding: 2px 8px;
  border-bottom: var(--material-panedivider);
  background: var(--material-toolbar);
}

.zmd-sidebar-toolbar-spacer {
  flex: 1 1 auto;
  min-width: 4px;
}

.zmd-sidebar-toolbar-separator {
  flex: 0 0 1px;
  width: 1px;
  height: 20px;
  margin: 0 5px;
  background: var(--zmd-border);
}

.zmd-sidebar-toolbar-button {
  appearance: none;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 35px;
  width: 35px;
  height: 35px;
  min-height: 35px;
  max-height: 35px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fill-secondary, var(--zmd-text-muted));
  cursor: pointer;
}

.zmd-sidebar-toolbar-button:hover:not(:disabled) {
  background: var(--fill-quinary, var(--zmd-toolbar-hover-bg));
}

.zmd-sidebar-toolbar-button:active:not(:disabled),
.zmd-sidebar-toolbar-button[aria-expanded="true"]:not(:disabled),
.zmd-sidebar-toolbar-button[aria-pressed="true"]:not(:disabled) {
  background: var(--fill-quarternary, var(--zmd-toolbar-active-bg));
}

.zmd-sidebar-toolbar-button:disabled {
  background: transparent;
  opacity: 0.45;
  cursor: default;
}

.zmd-sidebar-toolbar-button .zmd-icon {
  width: 17px;
  height: 17px;
}

.zmd-sidebar-more-menu {
  position: absolute;
  z-index: 20;
  inset-block-start: 39px;
  inset-inline-end: 4px;
  min-inline-size: 190px;
  padding: 4px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  box-shadow: var(--zmd-menu-shadow);
}

.zmd-sidebar-more-menu-item {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  padding: 5px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--zmd-text);
  font: inherit;
  font-size: 12px;
  text-align: start;
  cursor: pointer;
}

.zmd-sidebar-more-menu-item:hover {
  background: var(--fill-quinary, var(--zmd-toolbar-hover-bg));
}

.zmd-sidebar-more-menu-item .zmd-btn-inner {
  display: inline-flex;
  flex: 0 0 17px;
}

.zmd-sidebar-more-menu-item .zmd-icon {
  width: 16px;
  height: 16px;
}`;
}

function sidebarResizeCSS(): string {
  return `
.zmd-outline-resize, .zmd-backlinks-resize {
  position: absolute; inset-block: 0; inline-size: 10px; z-index: 3;
  display: flex; align-items: center; justify-content: center;
  cursor: col-resize; touch-action: none; outline: none; background: transparent;
}
.zmd-outline-resize::before, .zmd-backlinks-resize::before {
  content: ""; inline-size: 3px; block-size: 28px; border-radius: 999px;
  background: color-mix(in srgb, var(--zmd-text-muted) 45%, transparent);
  transition: background-color 140ms ease, transform 140ms ease;
  pointer-events: none;
}
.zmd-outline-resize:hover::before, .zmd-backlinks-resize:hover::before {
  background: var(--zmd-text-muted); transform: scaleY(1.2);
}
.zmd-outline-resize:focus-visible::before, .zmd-backlinks-resize:focus-visible::before,
.is-resizing > .zmd-outline-resize::before, .is-resizing > .zmd-backlinks-resize::before {
  background: var(--zmd-accent); transform: scaleY(1.2);
}
.zmd-outline-resize:focus-visible::before, .zmd-backlinks-resize:focus-visible::before {
  outline: 2px solid var(--zmd-accent); outline-offset: 1px;
}
.zmd-outline-resize[hidden], .zmd-backlinks-resize[hidden] { display: none; }
@media (prefers-reduced-motion: reduce) {
  .zmd-outline-resize::before, .zmd-backlinks-resize::before { transition: none; }
}
@media (forced-colors: active) {
  .zmd-outline-resize::before, .zmd-backlinks-resize::before,
  .zmd-outline-resize:hover::before, .zmd-backlinks-resize:hover::before { background: ButtonText; forced-color-adjust: none; }
  .zmd-outline-resize:focus-visible::before, .zmd-backlinks-resize:focus-visible::before,
  .is-resizing > .zmd-outline-resize::before, .is-resizing > .zmd-backlinks-resize::before { background: Highlight; outline-color: Highlight; }
}
`;
}

export function outlineSidebarCSS(): string {
  return `
${sidebarResizeCSS()}
.zotero-markdown-outline-sidebar {
  position: relative;
  box-sizing: border-box;
  flex: 0 0 auto;
  inline-size: var(--zmd-outline-width, 220px);
  min-inline-size: 0;
  min-block-size: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--zmd-surface-2);
  border-inline-end: 1px solid var(--zmd-border);
}
.zotero-markdown-outline-sidebar[hidden],
.zotero-markdown-root.is-outline-collapsed .zotero-markdown-outline-sidebar { display: none; }
.zotero-markdown-outline-sidebar.is-floating {
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  z-index: 5;
  inline-size: min(var(--zmd-outline-width, 220px), calc(100% - 16px));
  box-shadow: 4px 0 16px rgb(0 0 0 / 10%);
}
.zmd-outline-resize { inset-inline-end: 0; }
.zotero-markdown-sidebar-title { flex: 0 0 auto; padding: 14px 16px; font-size: 13px; font-weight: 600; border-bottom: 1px solid var(--zmd-border); }
.zotero-markdown-outline-list { flex: 1 1 auto; min-block-size: 0; overflow: auto; padding: 8px 10px; }
.zotero-markdown-outline-sidebar:not(.is-floating) .zotero-markdown-outline-list { margin-inline-end: 10px; }
.zotero-markdown-outline-item { outline: none; }
.zotero-markdown-outline-item > [role="group"][hidden] { display: none; }
.zmd-outline-row { display: flex; align-items: center; gap: 4px; min-inline-size: 0; box-sizing: border-box; block-size: 30px; padding-inline-end: 8px; border-radius: 5px; color: var(--zmd-text-muted); font-size: 12px; line-height: 30px; cursor: pointer; }
.zmd-outline-row:hover { background: var(--zmd-surface); color: var(--zmd-text); }
.zmd-outline-label { min-inline-size: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.zmd-outline-disclosure { flex: 0 0 12px; block-size: 20px; position: relative; }
.has-children > .zmd-outline-row > .zmd-outline-disclosure::before { content: ""; position: absolute; inset-inline-start: 2px; top: 6px; inline-size: 5px; block-size: 5px; border-inline-end: 1.5px solid currentColor; border-block-end: 1.5px solid currentColor; transform: rotate(-45deg); }
.has-children[aria-expanded="true"] > .zmd-outline-row > .zmd-outline-disclosure::before { transform: rotate(45deg); }
.zotero-markdown-outline-item[aria-level="1"] > .zmd-outline-row { color: var(--zmd-text); font-weight: 600; }
.zotero-markdown-outline-item.is-active > .zmd-outline-row { background: var(--zmd-selected-bg); color: var(--zmd-text); font-weight: 600; }
.zotero-markdown-outline-item:focus-visible > .zmd-outline-row { outline: 2px solid var(--zmd-accent); outline-offset: -2px; }
.zotero-markdown-outline-empty { padding: 10px 8px; color: var(--zmd-text-muted); font-size: 12px; }

.zmd-document-sidebar-tabs {
  display: flex;
  flex: 0 0 auto;
  align-items: stretch;
  gap: 4px;
  min-block-size: 41px;
  padding-inline: 10px;
  border-block-end: 1px solid var(--zmd-border);
}
.is-floating > .zmd-document-sidebar-tabs { padding-inline-end: 40px; }
.zmd-document-sidebar-tabs > button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  margin: 0;
  padding: 6px 8px;
  border: 0;
  border-block-end: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--zmd-text-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.zmd-document-sidebar-tabs > button:hover { color: var(--zmd-text); }
.zmd-document-sidebar-tabs > button[aria-selected="true"] { border-block-end-color: var(--zmd-accent); color: var(--zmd-text); font-weight: 600; }
.zmd-document-sidebar-tabs > button:focus-visible { outline: 2px solid var(--zmd-accent); outline-offset: -3px; }
.zmd-document-sidebar-tabs .zmd-icon { width: 15px; height: 15px; }
.zmd-references-sidebar, .zmd-review-sidebar {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-block-size: 0;
  min-inline-size: 0;
}
.zmd-review-sidebar {
  overflow: auto;
  color: inherit;
  padding: 12px;
  gap: 12px;
}
.zmd-references-sidebar[hidden], .zmd-review-sidebar[hidden], .zmd-review-sidebar [hidden] { display: none; }
.zmd-review-sidebar footer, .zmd-review-sidebar form > div {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}
.zmd-review-sidebar p, .zmd-review-sidebar h3 { margin: 0; font-size: inherit; }
.zmd-review-sidebar p:empty { display: none; }
.zmd-review-sidebar blockquote {
  margin: 0;
  padding-inline-start: 8px;
  border-inline-start: 2px solid #ba7f17;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.zmd-review-sidebar .zmd-review-list > article {
  display: grid;
  gap: 8px;
  padding: 12px 0;
  border-block-end: 1px solid color-mix(in srgb, CanvasText 12%, Canvas);
}
.zmd-review-sidebar article:first-child { padding-block-start: 0; }
.zmd-review-sidebar button {
  padding: 3px 6px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, CanvasText 20%, Canvas);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.zmd-review-sidebar button:hover:not(:disabled) { background: color-mix(in srgb, CanvasText 8%, transparent); }
.zmd-review-sidebar textarea {
  box-sizing: border-box;
  width: 100%;
  resize: vertical;
  padding: 6px;
  margin: 8px 0 4px;
  font: inherit;
}
.zmd-collab-suggestions:empty { display: none; }
.zmd-collab-card { display: grid; gap: 6px; margin-block: 8px; }
.zmd-collab-card > section { border-block-start: 1px solid color-mix(in srgb, CanvasText 15%, transparent); padding-block-start: 6px; }
.zmd-collab-byline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: 0.9em; }
.zmd-suggestion-diff { white-space: pre-wrap; overflow-wrap: anywhere; }
.zmd-suggestion-diff del { background: color-mix(in srgb, #d54242 20%, transparent); }
.zmd-suggestion-diff ins { background: color-mix(in srgb, #38945a 22%, transparent); }
.zmd-suggestion-warning { color: light-dark(#9f1414, #ff9e9e); }
.zmd-paper-reference-missing { color: var(--fill-critical, #b22d37); }
.zmd-review-secondary { display: grid; gap: 6px; }
.zmd-review-secondary details > div > div { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; margin-block: 6px; }
.zmd-review-session { display: grid; gap: 5px; padding-block: 8px; }
.zmd-review-session code { user-select: text; overflow-wrap: anywhere; }
.zmd-review-session button { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: start; }
.zmd-review-message { border-inline-start: 1px solid color-mix(in srgb, CanvasText 20%, Canvas); padding-inline-start: 8px; }
.zmd-review-message p { white-space: pre-wrap; overflow-wrap: anywhere; }
.zmd-review-message button { margin-block-start: 4px; }
.zotero-markdown-preview-inner mark[data-zmd-review] {
  color: inherit;
  background: color-mix(in srgb, #e3aa32 28%, transparent);
  text-decoration: underline dotted #ba7f17;
  text-underline-offset: 3px;
}

.zotero-markdown-workspace { position: relative; display: flex; flex-direction: column; flex: 1 1 auto; min-inline-size: 0; min-block-size: 0; overflow: hidden; background: var(--zmd-surface); }
`;
}

export function backlinksSidebarCSS(): string {
  return `
${sidebarResizeCSS()}
.zotero-markdown-backlinks-sidebar {
  position: relative;
  box-sizing: border-box;
  flex: 0 0 auto;
  inline-size: var(--zmd-backlinks-width, 300px);
  min-inline-size: 0;
  min-block-size: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--zmd-surface-2, #f8fafc);
  border-inline-start: 1px solid var(--zmd-border, #d8dee8);
}
.zmd-backlinks-resize { inset-inline-start: 0; }
.is-resizing { user-select: none; }
button.zmd-sidebar-close { display: none; }
.is-floating > button.zmd-sidebar-close {
  appearance: none; position: absolute; inset-block-start: 8px; inset-inline-end: 8px;
  z-index: 6; display: flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; min-width: 0; max-height: none; margin: 0; padding: 0;
  border: 0; border-radius: 5px; background: transparent; color: var(--zmd-text-muted);
  font: 20px/1 system-ui; cursor: pointer;
}
.is-floating > button.zmd-sidebar-close:hover { background: var(--zmd-surface); color: var(--zmd-text); }
.is-floating > button.zmd-sidebar-close:focus-visible { outline: 2px solid var(--zmd-accent); outline-offset: 1px; }
.is-floating .zotero-markdown-sidebar-title { padding-inline-end: 44px; }
.zotero-markdown-backlinks-sidebar.is-floating .zmd-backlinks > summary { padding-inline-end: 48px; }
.zotero-markdown-backlinks-sidebar .zmd-backlinks { padding: 0 12px 12px !important; }
.zotero-markdown-backlinks-sidebar .zmd-backlinks > summary {
  position: sticky;
  top: 0;
  margin-inline: -12px;
  padding: 12px 16px;
  font-size: 13px;
  font-weight: 600;
  background: var(--zmd-surface-2);
  border-bottom: 1px solid var(--zmd-border);
  z-index: 1;
}
.zmd-backlinks-count { color: var(--zmd-text-muted); font-weight: 400; margin-inline-start: 6px; font-variant-numeric: tabular-nums; }
.zmd-backlinks-refresh { float: inline-end; display: inline-flex; align-items: center; justify-content: center; border: 0; border-radius: 6px; padding: 4px; margin-block: -3px; background: transparent; color: var(--zmd-text-muted); cursor: pointer; }
.zmd-backlinks-refresh > img { display: block; -moz-context-properties: fill; fill: currentColor; }
.zmd-reference-header { display: flex; align-items: center; gap: 7px; padding-block: 10px; }
.zmd-reference-header .zmd-backlinks-count { white-space: nowrap; font-size: 11px; margin-inline-start: 4px; }
.zmd-reference-header .zmd-backlinks-refresh { flex: none; margin: 0; }
.zmd-reference-controls {
  display: flex; flex: 1 1 auto; min-inline-size: 0; padding: 2px;
  background: color-mix(in srgb, var(--zmd-text) 5%, transparent);
  border-radius: 8px;
}
.zmd-backlinks > .zmd-reference-controls { margin-block: 10px; }
/* Zotero's 25px macOS button cap clips wrapped labels and offsets single-line text. */
.zmd-reference-controls > button, .zmd-reference-filters > button, button.zmd-reference-open, button.zmd-reference-occurrence {
  appearance: none; box-sizing: border-box; min-inline-size: 0; height: auto; max-height: none; margin: 0;
}
.zmd-reference-controls > button, .zmd-reference-filters > button {
  display: flex; align-items: center; justify-content: center;
  padding: 4px 6px; border: 0; border-radius: 6px; font: inherit;
  font-size: 12px; line-height: 1.5; text-align: center; overflow-wrap: anywhere;
  color: var(--zmd-text-muted); background: transparent; cursor: pointer;
}
.zmd-reference-controls > button { flex: 1 1 0; }
.zmd-reference-controls button[aria-selected="true"] {
  color: var(--zmd-text); background: var(--zmd-surface); font-weight: 600;
  box-shadow: 0 1px 3px rgb(0 0 0 / 9%);
}
.zmd-reference-filters { display: flex; flex-wrap: wrap; gap: 3px; padding-block-end: 10px; }
.zmd-reference-filters[hidden] { display: none; }
.zmd-reference-filters > button { gap: 4px; font-size: 11px; font-variant-numeric: tabular-nums; }
.zmd-reference-filters button[aria-pressed="true"] { color: var(--zmd-accent); background: var(--zmd-accent-soft); font-weight: 600; }
.zmd-backlinks-status { color: var(--zmd-text-muted); margin-block: 10px; line-height: 1.6; }
.zmd-backlinks-status:empty { display: none; }
.zmd-reference-group {
  border: 1px solid var(--zmd-border); border-radius: 9px; background: var(--zmd-surface);
  content-visibility: auto; contain-intrinsic-size: auto 76px;
}
.zmd-reference-group + .zmd-reference-group { margin-block-start: 8px; }
.zmd-reference-group:is(:hover, :focus-within) { border-color: var(--zmd-border-strong); }
.zmd-reference-open {
  box-sizing: border-box; display: block; inline-size: 100%; text-align: start;
  border: 0; border-radius: 8px; padding: 10px; color: var(--zmd-text);
  background: transparent; font: inherit; cursor: pointer; list-style: none;
}
.zmd-reference-heading { display: flex; align-items: flex-start; gap: 7px; min-inline-size: 0; }
.zmd-reference-heading > svg, .zmd-reference-heading > img { flex: 0 0 16px; margin-block-start: 1px; }
.zmd-reference-title { min-inline-size: 0; font-size: 12px; font-weight: 600; line-height: 1.5; }
.zmd-reference-title, .zmd-reference-excerpt, .zmd-reference-occurrence > span:last-child {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere;
}
.zmd-reference-meta {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 7px;
  margin-block-start: 4px; margin-inline-start: 23px;
  font-size: 11px; line-height: 1.55; color: var(--zmd-text-muted); overflow-wrap: anywhere;
}
.zmd-reference-location {
  padding: 0 5px; border-radius: 4px; font-weight: 500; font-variant-numeric: tabular-nums;
  color: var(--zmd-accent); background: color-mix(in srgb, var(--zmd-accent) 8%, transparent);
}
.zmd-reference-excerpt { margin-block-start: 6px; margin-inline-start: 23px; font-size: 12px; line-height: 1.55; color: var(--zmd-text-muted); }
details.zmd-reference-group > summary { position: relative; }
details.zmd-reference-group .zmd-reference-heading { padding-inline-end: 15px; }
details.zmd-reference-group > summary::after {
  content: ""; position: absolute; inset-inline-end: 12px; top: 16px;
  inline-size: 5px; block-size: 5px; border-inline-end: 1.5px solid var(--zmd-text-muted);
  border-block-end: 1.5px solid var(--zmd-text-muted); transform: rotate(-45deg);
}
details.zmd-reference-group[open] > summary::after { transform: rotate(45deg); }
.zmd-reference-occurrences { margin: 0 6px 6px; padding-block-start: 4px; border-block-start: 1px solid var(--zmd-border); }
.zmd-reference-occurrence {
  display: flex; align-items: flex-start; gap: 7px; inline-size: 100%; border: 0;
  border-radius: 5px; padding: 6px 4px; background: transparent; color: var(--zmd-text);
  font: inherit; font-size: 12px; line-height: 1.5; text-align: start; cursor: pointer;
}
.zmd-reference-occurrence > span:last-child { flex: 1 1 0; min-inline-size: 0; }
.zmd-reference-ordinal {
  min-inline-size: 16px; margin-block-start: 1px; text-align: center;
  color: var(--zmd-text-muted); background: var(--zmd-surface-2); border-radius: 4px;
  font-size: 10px; line-height: 16px; font-variant-numeric: tabular-nums;
}
.zmd-backlinks-failures { border-top: 1px solid var(--zmd-border); padding-top: 10px; color: var(--zmd-text-muted); }
.zmd-backlinks-failures > summary { cursor: pointer; font-size: 12px; line-height: 1.6; }
.zmd-backlinks-download-all, .zmd-backlinks-download { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--zmd-border, #d8dee8); border-radius: 6px; padding: 3px 7px; background: transparent; color: var(--zmd-text-muted); font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; }
.zmd-backlinks-download-all { margin-block-start: 8px; }
.zmd-backlinks-download { flex: 0 0 auto; }
.zmd-backlinks-download-all[hidden] { display: none; }
.zmd-backlinks button:where(:hover:not(:disabled)) { background: var(--zmd-surface); color: var(--zmd-text); }
.zmd-reference-group > .zmd-reference-open:hover .zmd-reference-title { color: var(--zmd-accent); }
.zmd-backlinks button.zmd-reference-occurrence:hover { background: var(--zmd-surface-2); color: var(--zmd-accent); }
.zmd-backlinks button:focus-visible, .zmd-backlinks summary:focus-visible { outline: 2px solid var(--zmd-accent); outline-offset: -1px; }
.zmd-backlinks button:disabled { opacity: .55; cursor: default; }
.zmd-backlinks-failure-detail { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin-block-start: 4px; }
.zmd-backlinks-failure-reason { color: var(--zmd-text-muted); line-height: 1.6; }
.zmd-backlinks-download-status { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.zmd-backlinks-download-status.is-error { color: var(--zmd-danger, #b45309); }
.zotero-markdown-backlinks-sidebar[hidden] { display: none; }
.zotero-markdown-backlinks-sidebar.is-floating { position: absolute; inset-block: 0; inset-inline-end: 0; z-index: 5; inline-size: min(var(--zmd-backlinks-width, 300px), calc(100% - 16px)); box-shadow: -4px 0 16px rgb(0 0 0 / 10%); }
`;
}

export function markdownModalCSS(): string {
  return `
.zotero-markdown-settings-host {
  position: fixed !important;
  inset: 0 !important;
  z-index: 1000;
  background: transparent !important;
}

.zotero-markdown-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.16);
}

.zotero-markdown-modal-backdrop[hidden] {
  display: none;
}

.zotero-markdown-modal {
  box-sizing: border-box;
  inline-size: min(460px, 100%);
  max-block-size: min(640px, 100%);
  overflow: auto;
  border: 1px solid var(--zmd-border);
  border-radius: 10px;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  box-shadow: 0 18px 50px rgba(15, 23, 42, 0.24);
}

.zotero-markdown-modal.is-settings {
  position: relative;
  inline-size: min(680px, 100%);
  block-size: min(440px, 100%);
  max-block-size: 100%;
  display: grid;
  grid-template-rows: 48px minmax(0, 1fr);
  overflow: hidden;
  border-radius: 10px;
}

.zotero-markdown-modal-header,
.zotero-markdown-modal-footer {
  display: flex;
  align-items: center;
}

.zotero-markdown-modal-header {
  justify-content: space-between;
  min-block-size: 48px;
  padding: 0 16px;
  border-block-end: 1px solid var(--zmd-border);
}

.zotero-markdown-modal-title {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}

.zotero-markdown-modal-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
}

.zotero-markdown-modal-body-settings {
  min-block-size: 0;
  padding: 0;
  gap: 0;
  overflow: visible;
}

.zotero-markdown-settings-workspace {
  display: grid;
  grid-template-columns: 152px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) 48px;
  min-block-size: 0;
  block-size: 100%;
}

.zotero-markdown-settings-navigation {
  min-block-size: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-inline-size: 0;
  padding: 12px;
  border-inline-end: 1px solid var(--zmd-border);
  background: var(--zmd-surface-2);
}

.zotero-markdown-settings-nav-item {
  flex-shrink: 0;
  overflow-wrap: anywhere;
  display: flex;
  align-items: center;
  gap: 8px;
  min-block-size: 34px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--zmd-text-muted);
  font: inherit;
  font-size: 13px;
  text-align: start;
  cursor: pointer;
}

.zotero-markdown-settings-nav-item:hover {
  background: var(--zmd-bg);
  color: var(--zmd-text);
}

.zotero-markdown-settings-nav-item[aria-selected="true"] {
  background: var(--zmd-selected-bg, var(--zmd-surface-2));
  color: var(--zmd-text);
  font-weight: 600;
}

.zotero-markdown-settings-nav-item:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 1px;
}

.zotero-markdown-settings-nav-icon,
.zotero-markdown-settings-nav-icon .zmd-icon {
  display: inline-flex;
  inline-size: 16px;
  block-size: 16px;
  flex: 0 0 16px;
}

.zotero-markdown-settings-main {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
  padding: 24px 24px 0;
  overflow: hidden;
}

.zotero-markdown-settings-page {
  flex: 1 1 auto;
  min-block-size: 0;
  overflow: auto;
  scrollbar-gutter: stable;
  padding-inline-end: 12px;
}

.zotero-markdown-settings-page-title {
  margin: 0 0 20px;
  color: var(--zmd-text);
  font-size: 15px;
  font-weight: 650;
}

.zotero-markdown-settings-page-title:focus {
  outline: none;
}

/* Local MCP connections are managed independently of the settings draft. */
.zmd-mcp-settings {
  display: grid;
  gap: 10px;
  margin-block: -12px 10px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--zmd-text);
  overflow-wrap: anywhere;
}

.zmd-mcp-settings :is(p, h4, ul, fieldset, legend) {
  min-width: 0;
  padding: 0;
  margin: 0;
  border: 0;
  font: inherit;
}
.zmd-mcp-settings :is(p, ul, code) { color: var(--zmd-text-muted); font-size: 12px; }
.zmd-mcp-settings h4 { font-weight: 600; margin-block-start: 6px; }
.zmd-mcp-settings ul { padding-inline-start: 18px; }
.zmd-mcp-settings ul:empty { display: none; }

.zmd-mcp-settings :is(form, .zmd-mcp-connection) {
  display: grid;
  gap: 12px;
  min-width: 0;
  margin: 0;
  padding: 14px;
  border: 1px solid var(--zmd-border);
  border-radius: 10px;
}
.zmd-mcp-connection + .zmd-mcp-connection { margin-top: 10px; }
.zmd-mcp-settings :is(.zmd-mcp-service, .zmd-mcp-actions, .zmd-mcp-identity, fieldset > div) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.zmd-mcp-service p { flex: 1 1 200px; }
.zmd-mcp-identity label { flex: 1 1 184px; min-width: 0; }
.zmd-mcp-settings :is(label, fieldset) { display: flex; align-items: center; gap: 8px; }
.zmd-mcp-settings fieldset { flex-wrap: wrap; column-gap: 14px; }
.zmd-mcp-settings legend { float: inline-start; font-weight: 500; }
.zmd-mcp-settings fieldset > div { width: 100%; }
.zmd-mcp-settings code { flex: 1 1 180px; }
.zmd-mcp-settings input[type="checkbox"] { margin: 0; accent-color: var(--zmd-accent); }
.zmd-mcp-settings input[type="text"] {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-bg);
  color: inherit;
  font: inherit;
}
.zmd-mcp-settings button {
  appearance: none;
  box-sizing: border-box;
  max-width: 100%;
  max-height: none;
  height: auto;
  margin: 0;
  padding: 5px 10px;
  border: 1px solid var(--zmd-border);
  border-radius: 7px;
  background: var(--zmd-surface);
  color: inherit;
  font: inherit;
  font-size: 12px;
  white-space: normal;
  cursor: pointer;
}
.zmd-mcp-settings button[type="submit"] {
  justify-self: end;
  background: var(--zmd-text);
  color: var(--zmd-surface);
  border-color: transparent;
  font-weight: 600;
}
.zmd-mcp-settings .zmd-mcp-actions button:last-child { color: var(--zmd-danger); }
.zmd-mcp-settings button:disabled { opacity: .5; cursor: default; }
.zmd-mcp-settings button:enabled:hover { border-color: var(--zmd-accent); }
.zmd-mcp-settings .zmd-mcp-service button { margin-inline-start: auto; }
.zmd-mcp-settings [role="status"]:empty { position: absolute; }
.zmd-mcp-settings :is(input,button):focus-visible { outline: 2px solid var(--zmd-accent); outline-offset: 2px; }
.zmd-mcp-settings [role="status"]:not(:empty) {
  position: sticky;
  bottom: 0;
  padding: 10px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  color: var(--zmd-text);
  background: var(--zmd-surface-2);
}

.zmd-agent-setup {
  display: grid;
  margin-block-start: -6px;
  gap: 10px;
  font-size: 13px;
}
.zmd-agent-setup label {
  display: grid;
  grid-template-columns: minmax(90px, 32%) minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  overflow-wrap: anywhere;
}
.zmd-agent-setup :is(input, select) { min-width: 0; width: 100%; margin: 0; }
.zmd-agent-executor { position: relative; }
.zmd-agent-executor select { appearance: none; padding-inline-end: 28px; cursor: pointer; }
.zmd-agent-executor::after {
  content: "";
  pointer-events: none;
  position: absolute;
  inset-inline-end: 12px;
  top: calc(50% - 5px);
  width: 6px;
  height: 6px;
  border: solid var(--zmd-text-muted);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}
.zmd-agent-setup p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--zmd-text-muted); }
.zmd-agent-pointer-title {
  margin: 18px 0;
  padding-top: 16px;
  border-top: 1px solid var(--zmd-border);
  font-size: 14px;
  font-weight: 600;
}
.zmd-pointer-settings { display:grid; gap:10px; margin-block-start:-9px; color:var(--zmd-text); font-size:13px; }
.zmd-pointer-settings p { margin:0; color:var(--zmd-text-muted); }
/* Zotero caps native buttons at 25px, collapsing a stacked SVG to zero. */
.zmd-pointer-settings button {
  appearance:none; display:flex; align-items:center; justify-content:center; gap:6px;
  max-height:none; height:auto; min-height:0; box-sizing:border-box;
  min-inline-size:0; margin:0; border:1px solid var(--zmd-border); background:transparent;
  border-radius:8px; font:inherit; color:inherit; cursor:pointer;
}
.zmd-pointer-settings button:disabled { opacity:.5; cursor:default; }
.zmd-pointer-settings button:not(:disabled):hover { background:var(--zmd-surface-2); border-color:var(--zmd-accent); }
.zmd-pointer-settings button[aria-pressed="true"] {
  background:color-mix(in srgb, var(--zmd-accent) 9%, transparent); border-color:var(--zmd-accent);
  color:var(--zmd-accent); font-weight:600;
}
.zmd-pointer-settings :is(input,button):focus-visible { outline:2px solid var(--zmd-accent); outline-offset:2px; }
.zmd-pointer-field { display:grid; align-items:center; grid-template-columns:32px minmax(0,1fr) auto; gap:10px; }
.zmd-pointer-field svg { display:block; }
.zmd-pointer-field input {
  box-sizing:border-box; min-width:0; width:100%; margin:0; padding:7px 10px; font:inherit; color:inherit;
  background:var(--zmd-bg); border:1px solid var(--zmd-border); border-radius:7px;
}
.zmd-pointer-field button { height:34px; padding:7px 10px; }
.zmd-pointer-names { display:flex; flex-wrap:wrap; gap:6px; max-height:108px; overflow:auto; padding:4px; margin:-4px; }
.zmd-pointer-names button { padding:4px 9px; border-radius:16px; font-size:12px; overflow-wrap:anywhere; }
.zmd-pointer-names svg { width:18px; height:18px; flex:none; }
.zmd-pointer-options { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; margin-top:4px; }
.zmd-pointer-options button { flex-direction:column; gap:3px; padding:7px 3px; line-height:1.35; overflow-wrap:anywhere; }
.zmd-pointer-options svg { width:40px; height:40px; flex:none; filter:drop-shadow(0 2px 2px #15193716); }
.zmd-pointer-options [data-pointer="none"] svg { color:var(--zmd-text-muted); width:32px; height:32px; margin:4px; }

.zotero-markdown-settings-description {
  margin: -8px 0 14px;
  color: var(--zmd-text-muted);
  font-size: 12px;
}

.zotero-markdown-settings-check-row,
.zotero-markdown-settings-row,
.zotero-markdown-settings-shortcut-row {
  box-sizing: border-box;
  min-block-size: 52px;
  border-block-end: 1px solid var(--zmd-border);
  color: var(--zmd-text);
  font-size: 13px;
}

.zotero-markdown-settings-check-row {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
}

.zotero-markdown-settings-check-row input {
  accent-color: var(--zmd-accent);
}

.zotero-markdown-settings-row,
.zotero-markdown-settings-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.zotero-markdown-settings-select {
  appearance: auto;
  min-block-size: 32px;
  inline-size: 160px;
  max-inline-size: 100%;
  padding: 4px 8px;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
  background: var(--zmd-bg);
  color: var(--zmd-text);
  font: inherit;
}

select[name="whiteboardFontFamily"].zotero-markdown-settings-select {
  margin-inline-end: 40px;
}
.zotero-markdown-settings-color-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.zotero-markdown-settings-color-inline input[type="color"] {
  appearance: none;
  inline-size: 42px;
  block-size: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  box-shadow: none;
  cursor: pointer;
}

.zotero-markdown-settings-color-inline input[type="color"]::-moz-color-swatch {
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
}

.zotero-markdown-settings-color-inline input[type="color"]::-webkit-color-swatch-wrapper {
  padding: 0;
}

.zotero-markdown-settings-color-inline input[type="color"]::-webkit-color-swatch {
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
}

.zotero-markdown-settings-shortcut-controls {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
}

.zotero-markdown-settings-shortcuts-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-block-end: 12px;
}

.zotero-markdown-settings-shortcuts-header .zotero-markdown-settings-page-title,
.zotero-markdown-settings-shortcuts-header .zotero-markdown-settings-description {
  margin-block: 0;
}

.zotero-markdown-settings-shortcut-surface {
  box-sizing: border-box;
  display: inline-grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: 3px;
  gap: 2px;
  border: 1px solid var(--zmd-border);
  border-radius: 9px;
  background: var(--zmd-surface-2);
}

.zotero-markdown-settings-shortcut-surface > button {
  appearance: none;
  min-inline-size: 0;
  min-block-size: 28px;
  padding: 3px 12px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--zmd-text-muted);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  line-height: 1.4;
  cursor: pointer;
}

.zotero-markdown-settings-slash-language {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.zotero-markdown-settings-shortcut-surface > button:hover {
  color: var(--zmd-text);
}

.zotero-markdown-settings-shortcut-surface > button[aria-checked="true"] {
  border-color: var(--zmd-border);
  background: var(--zmd-surface);
  color: var(--zmd-text);
  box-shadow: var(--zmd-shadow);
}

.zotero-markdown-modal.is-settings .zotero-markdown-settings-shortcut-surface > button:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 1px;
}

.zotero-markdown-settings-shortcut-list {
  border-block-start: 1px solid var(--zmd-border);
}

.zotero-markdown-settings-shortcut-keys {
  min-inline-size: 132px;
  color: var(--zmd-text-muted);
  font: inherit;
  font-size: 12px;
}

.zotero-markdown-settings-shortcut-row.is-editable {
  margin-block-start: 10px;
  border-block-start: 1px solid var(--zmd-border);
}

.zotero-markdown-settings-color-row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-block-size: 56px;
  flex-wrap: wrap;
  padding-block: 10px;
  border-block-end: 1px solid var(--zmd-border);
  color: var(--zmd-text);
  font-size: 13px;
}

.zotero-markdown-settings-color-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.zotero-markdown-settings-color-select {
  appearance: auto;
  min-block-size: 32px;
  inline-size: 160px;
  max-inline-size: 100%;
  padding: 4px 8px;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
  background: var(--zmd-bg);
  color: var(--zmd-text);
  font: inherit;
}

.zotero-markdown-settings-palette-wrap {
  position: relative;
  display: inline-flex;
}

.zotero-markdown-settings-palette {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 16%);
}
.zotero-markdown-settings-palette-content {
  display: grid;
  grid-template-columns: repeat(6, 24px);
  gap: 6px;
  padding: 12px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-surface);
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14);
}

.zotero-markdown-settings-palette-content > .is-close {
  grid-column: 1 / -1;
  justify-self: end;
}
.zotero-markdown-modal-button.is-icon {
  inline-size: 32px;
  min-inline-size: 32px;
  block-size: 32px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  --zmd-toolbar-icon-size: 16px;
}
.zotero-markdown-settings-palette-sample {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  block-size: 34px;
  margin-block-end: 2px;
}

.zotero-markdown-settings-palette-sample-card {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  inline-size: 52px;
  block-size: 24px;
  border: 2px solid;
  border-radius: 5px;
  box-sizing: border-box;
  padding: 4px;
}

.zotero-markdown-settings-palette-sample-line {
  display: block;
  inline-size: 28px;
  block-size: 3px;
  border-radius: 2px;
}

.zotero-markdown-settings-palette[hidden] {
  display: none;
}

.zotero-markdown-settings-palette-swatch {
  box-sizing: border-box;
  inline-size: 24px;
  block-size: 24px;
  border: 1px solid rgb(15 23 42 / 18%);
  border-radius: 3px;
}

.zotero-markdown-shortcut-overflow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 32px;
  block-size: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--zmd-text-muted);
  cursor: pointer;
}

.zotero-markdown-shortcut-overflow:hover {
  background: var(--zmd-surface-2);
  color: var(--zmd-text);
}

.zotero-markdown-shortcut-overflow-menu {
  position: absolute;
  z-index: 2;
  inset-block-start: calc(100% + 4px);
  inset-inline-end: 0;
  display: flex;
  flex-direction: column;
  min-inline-size: 112px;
  padding: 4px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-surface);
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14);
}

.zotero-markdown-shortcut-overflow-menu[hidden] {
  display: none;
}

.zotero-markdown-shortcut-overflow-menu .zotero-markdown-modal-button {
  justify-content: flex-start;
  border: 0;
  text-align: start;
}

.zotero-markdown-settings-about {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 14px 18px;
  margin: 0;
  padding-block: 8px;
  font-size: 13px;
}

.zotero-markdown-settings-help {
  margin-block-start: 24px;
  padding: 16px;
  border: 1px solid var(--zmd-border);
  border-radius: 10px;
  background: var(--zmd-surface);
}

.zotero-markdown-settings-help h4 {
  margin: 0 0 8px;
  font-size: 14px;
}

.zotero-markdown-settings-help p {
  margin: 0 0 14px;
  color: var(--zmd-text-muted);
  line-height: 1.6;
}

.zotero-markdown-settings-about dt {
  color: var(--zmd-text-muted);
}

.zotero-markdown-settings-about dd {
  margin: 0;
  color: var(--zmd-text);
  overflow-wrap: anywhere;
}

.zotero-markdown-settings-about-section {
  margin-block: 20px;
  padding-block-start: 16px;
  border-block-start: 1px solid var(--zmd-border);
  font-size: 13px;
}

.zotero-markdown-settings-about-section h4 {
  margin: 0 0 10px;
  color: var(--zmd-text);
  font-size: 13px;
  font-weight: 650;
}

.zotero-markdown-settings-about-section p {
  margin: 4px 0 12px;
  color: var(--zmd-text-muted);
  line-height: 1.6;
}

.zotero-markdown-settings-release-highlights {
  display: grid;
  gap: 4px;
  list-style: none;
  padding: 0;
  margin: 0;
}

.zotero-markdown-settings-release-highlights strong {
  font-weight: 550;
}

.zotero-markdown-settings-about-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.zotero-markdown-settings-footer {
  grid-column: 1 / -1;
  flex: 0 0 auto;
  min-block-size: 48px;
  padding: 0 24px;
  border-block-start: 1px solid var(--zmd-border);
}

.zotero-markdown-settings-footer .zotero-markdown-modal-button.is-primary {
  min-inline-size: 72px;
  border-color: var(--zmd-text);
  background: var(--zmd-text);
  color: var(--zmd-surface);
}

@media (max-width: 560px) {
  .zotero-markdown-modal.is-settings {
    block-size: min(440px, 100%);
  }

  .zotero-markdown-settings-workspace {
    grid-template-columns: 116px minmax(0, 1fr);
  }
  .zotero-markdown-settings-navigation { padding: 8px; }
  .zotero-markdown-settings-nav-item { padding: 0 6px; gap: 6px; }

  .zotero-markdown-settings-main {
    padding: 16px 12px 0;
  }

  .zotero-markdown-settings-row,
  .zotero-markdown-settings-shortcut-row,
  .zotero-markdown-settings-color-row {
    align-items: flex-start;
    flex-direction: column;
    padding-block: 12px;
  }

  .zotero-markdown-settings-shortcut-controls {
    inline-size: 100%;
  }

  .zotero-markdown-settings-shortcuts-header {
    align-items: flex-start;
    flex-direction: column;
  }

  .zotero-markdown-settings-select {
    max-inline-size: none;
  }

  select[name="whiteboardFontFamily"].zotero-markdown-settings-select { margin-inline-end: 0; }
  .zotero-markdown-settings-color-controls {
    inline-size: 100%;
    align-items: flex-start;
  }
}

@media (max-width: 400px) {
  .zotero-markdown-settings-shortcut-surface {
    inline-size: 100%;
    grid-template-columns: minmax(0, 1fr);
  }
}


.zotero-markdown-settings-row:last-child,
.zotero-markdown-settings-check-row:last-child { border-bottom: 0; }
.zotero-markdown-settings-color-value {
  font: 12px ui-monospace, monospace;
  color: var(--zmd-text-muted);
}
.zotero-markdown-settings-color-inline { flex-wrap: wrap; }
.zotero-markdown-settings-color-inline .zotero-markdown-modal-button,
.zotero-markdown-settings-palette-wrap .zotero-markdown-modal-button {
  border-color: transparent;
  background: transparent;
  padding-inline: 4px;
}
.zotero-markdown-modal.is-settings :focus-visible:where(:not(.zotero-markdown-settings-page-title)) {
  outline: 2px solid var(--zmd-text-muted);
  outline-offset: 2px;
}
.zotero-markdown-modal-info {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 10px 14px;
  margin: 0;
  font-size: 12px;
  user-select: text;
  -moz-user-select: text;
  cursor: text;
}

.zotero-markdown-modal-info dt {
  color: var(--zmd-text-muted);
}

.zotero-markdown-modal-info dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.zotero-markdown-modal-label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--zmd-text-muted);
  font-size: 12px;
}

.zotero-markdown-modal-input {
  box-sizing: border-box;
  inline-size: 100%;
  min-block-size: 34px;
  padding: 6px 9px;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
  background: var(--zmd-bg);
  color: var(--zmd-text);
  font: inherit;
  font-size: 13px;
}

.zotero-markdown-modal-input.is-small {
  inline-size: 76px;
}

.zotero-markdown-modal-shortcut-control {
  min-block-size: 34px;
  min-inline-size: 126px;
  padding: 4px 7px;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
  background: var(--zmd-bg);
  color: var(--zmd-text);
  font: inherit;
  cursor: pointer;
}

.zotero-markdown-modal-shortcut-control:hover,
.zotero-markdown-modal-shortcut-control.is-recording {
  background: var(--zmd-surface-2);
}

.zotero-markdown-modal-shortcut-control.is-recording {
  border-color: var(--zmd-accent);
}

.zotero-markdown-modal-shortcut-control:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 2px;
}

.zotero-markdown-modal-shortcut-control .zotero-markdown-modal-shortcut-value {
  border: 0;
  padding: 0;
  background: transparent;
}

.zotero-markdown-modal-shortcut-value {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--zmd-text-muted);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
}

.zotero-markdown-modal-shortcut-value kbd {
  min-inline-size: 20px;
  padding: 2px 5px;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 4px;
  background: var(--zmd-surface-2);
  color: var(--zmd-text);
  font: inherit;
  font-size: 11px;
  line-height: 1.2;
  text-align: center;
}

.zotero-markdown-modal-input:focus-visible,
.zotero-markdown-modal-button:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 2px;
}

.zotero-markdown-modal-footer {
  justify-content: flex-end;
  gap: 8px;
  margin-block-start: 4px;
}

.zotero-markdown-modal-button {
  min-block-size: 32px;
  padding: 0 11px;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 6px;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.zotero-markdown-modal-button:hover {
  background: var(--zmd-surface-2);
}

.zotero-markdown-modal-button.is-primary {
  border-color: var(--zmd-accent);
  background: var(--zmd-accent);
  color: #fff;
}

.zotero-markdown-modal-button.is-close {
  min-block-size: 30px;
  inline-size: 30px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--zmd-text-muted);
  font-size: 22px;
  line-height: 1;
}

.zotero-markdown-modal-error {
  margin: 0;
  color: var(--zmd-danger, #c2410c);
  font-size: 12px;
}

.zotero-markdown-paper-dialog {
  box-sizing: border-box;
  width: min(560px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  margin: auto;
  padding: 24px;
  border: 1px solid var(--zmd-border);
  border-radius: 12px;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  font: 14px/1.5 system-ui, sans-serif;
}
.zotero-markdown-paper-dialog::backdrop { background: #0006; }
.zotero-markdown-paper-dialog form { display: grid; gap: 16px; }

.zmd-style-settings {
  container-type: inline-size;
  margin-block: 12px 24px;
  color: var(--zmd-text);
  font-size: 13px;
}
.zmd-style-header { position: relative; display: flex; align-items: center; gap: 6px; margin-block-end: 12px; }
.zmd-style-header > h4 { margin: 0; font-size: 13px; font-weight: 600; }
.zmd-style-help { display: flex; }
.zmd-style-help-button { display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box; inline-size: 24px; block-size: 24px; min-inline-size: 0; min-block-size: 0; margin: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--zmd-text-muted); cursor: help; }
.zmd-style-help-button:hover, .zmd-style-help-button:focus-visible { background: var(--zmd-surface-2); color: var(--zmd-text); }
.zmd-style-help-button .zmd-icon { inline-size: 16px; block-size: 16px; }
.zmd-style-help-tooltip { position: absolute; z-index: 10; inset-block-start: 100%; inset-inline-start: 0; box-sizing: border-box; inline-size: min(340px, 100%); margin: 0; padding: 10px 12px; border: 1px solid var(--zmd-border); border-radius: 8px; background: var(--zmd-surface); color: var(--zmd-text); box-shadow: 0 6px 20px #0002; font-size: 12px; font-weight: 400; line-height: 1.6; white-space: pre-line; overflow-wrap: anywhere; }
.zmd-style-help-tooltip[hidden] { display: none; }
.zmd-style-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.zmd-style-toolbar > select { flex: 1 1 160px; min-inline-size: 100px; }
.zmd-style-toolbar > button { flex: 0 0 auto; }
.zmd-style-toolbar button:disabled { opacity: .45; cursor: default; }
.zmd-style-name-dialog { box-sizing: border-box; inline-size: min(380px, calc(100vw - 32px)); max-block-size: calc(100vh - 32px); overflow-y: auto; margin: auto; padding: 24px; border: 1px solid var(--zmd-border-strong); border-radius: 12px; background: var(--zmd-surface); color: var(--zmd-text); box-shadow: 0 16px 48px #0003; font: 13px/1.5 system-ui, sans-serif; }
.zmd-style-name-dialog::backdrop { background: #0006; }
.zmd-style-name-dialog h3 { margin: 0 0 20px; font-size: 17px; font-weight: 600; }
.zmd-style-name-dialog label { display: block; margin-block-end: 6px; color: var(--zmd-text-muted); }
.zmd-style-name-dialog input { box-sizing: border-box; display: block; inline-size: 100%; min-inline-size: 0; margin: 0; }
.zmd-style-name-dialog .zotero-markdown-modal-error { margin-block-start: 8px; }
.zmd-style-name-dialog footer { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 24px; }
.zmd-style-name-dialog button { min-inline-size: 72px; }
.zmd-style-locked[hidden] { display: none; }
.zmd-style-locked { color: var(--zmd-text-muted); margin: 10px 0 0; font-size: 12px; }
.zmd-style-css-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-block: 14px 8px; }
.zmd-style-css-tools > label { flex: 1; font-weight: 600; }
.zmd-style-css-tools > button:disabled { opacity: .45; cursor: default; }
.zmd-style-css { box-sizing: border-box; display: block; inline-size: 100%; block-size: 240px; min-block-size: 160px; resize: vertical; padding: 12px; border: 1px solid var(--zmd-border-strong); border-radius: 8px; background: var(--zmd-bg); color: var(--zmd-text); font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; tab-size: 2; }
.zmd-style-css[readonly] { color: var(--zmd-text-muted); }
.zmd-style-css[aria-invalid="true"] { border-color: var(--zmd-danger, #b42318); }
.zmd-style-css-diagnostics { margin-block: 8px; color: var(--zmd-danger, #b42318); font-size: 12px; }
.zmd-style-css-diagnostics p { margin: 0 0 4px; }
.zmd-style-css-diagnostics ul { margin: 0; padding-inline-start: 18px; overflow-wrap: anywhere; }
.zmd-style-copy-status { margin: 8px 0; color: var(--zmd-text-muted); font-size: 12px; }
.zmd-style-preview-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-block: 16px 8px; }
.zmd-style-segments { display: flex; gap: 3px; padding: 3px; border-radius: 7px; background: var(--zmd-bg); }
.zmd-style-segments > button { flex: 1; min-inline-size: 0; border: 0; background: transparent; color: var(--zmd-text-muted); }
.zmd-style-segments > button[aria-pressed="true"] { background: var(--zmd-surface); color: var(--zmd-text); box-shadow: 0 1px 3px rgba(0,0,0,.1); }
.zmd-style-preview { box-sizing: border-box; min-inline-size: 0; block-size: 280px; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; border: 1px solid var(--zmd-border); border-radius: 8px; }
.zmd-style-preview .zotero-markdown-preview-inner { padding: 18px; box-sizing: border-box; }
.zmd-style-preview a { pointer-events: none; }
.zmd-style-settings :focus-visible { outline: 2px solid var(--zmd-accent); outline-offset: 2px; }
@container (max-width: 340px) {
  .zmd-style-toolbar > select { flex-basis: 100%; inline-size: 100%; }
  .zmd-style-css-tools > label { flex-basis: 100%; }
}

.zotero-markdown-paper-dialog h2 { margin: 0; font-size: 18px; }
.zotero-markdown-paper-dialog p { margin: 0; color: var(--zmd-text-muted); }
.zotero-markdown-paper-dialog label { display: grid; gap: 6px; }
.zotero-markdown-paper-dialog label.zotero-markdown-paper-attach { display: flex; align-items: center; gap: 8px; }
.zotero-markdown-paper-dialog input:not([type="checkbox"]),
.zotero-markdown-paper-dialog select {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  padding: 8px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-bg);
  color: var(--zmd-text);
  font: inherit;
}
.zotero-markdown-paper-file { display: flex; gap: 8px; }
.zotero-markdown-paper-dialog button {
  padding: 7px 12px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-surface-2);
  color: var(--zmd-text);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.zotero-markdown-paper-dialog footer { display: flex; justify-content: flex-end; gap: 8px; }
.zotero-markdown-paper-dialog button[type="submit"] { background: var(--zmd-accent); color: white; }
.zotero-markdown-paper-dialog :focus-visible { outline: 2px solid var(--zmd-accent); outline-offset: 2px; }
`;
}

export function injectMarkdownStyles(win: Window) {
  const doc = win.document;
  const id = `${addon.data.config.addonRef}-markdown-styles`;
  // Always refresh styles during development so UI tweaks apply without restart
  const existing = doc.getElementById(id);
  if (existing) existing.remove();

  const style = doc.createElement("style");
  style.id = id;
  style.textContent = `
${markdownAgentDraftCss}
/* ========== tokens ========== */
${themeTokenCss(".zotero-markdown-root", THEME_TOKENS.light)}

${themeTokenCss(".zotero-markdown-root.theme-dark", THEME_TOKENS.dark)}
.zotero-markdown-root {
  --zmd-toolbar-bg: #fcfcfd;
  --zmd-selected-bg: #e9ebef;
  --zmd-toolbar-hover-bg: #0000000d;
  --zmd-toolbar-active-bg: #0000001a;
}
.zotero-markdown-root.theme-dark {
  --zmd-toolbar-bg: var(--zmd-surface);
  --zmd-selected-bg: #303640;
  --zmd-toolbar-hover-bg: #ffffff0f;
  --zmd-toolbar-active-bg: #ffffff1f;
}


/* XUL tab-content positioning */
.zotero-markdown-tab-content,
tab-content.zotero-markdown-tab-content {
  position: relative !important;
  height: 100% !important;
  width: 100% !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.zotero-markdown-root {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--zmd-bg);
  color: var(--zmd-text);
  font-family: var(--zmd-font-ui);
  box-sizing: border-box;
  overflow: hidden;
}

${outlineSidebarCSS()}

${backlinksSidebarCSS()}

${markdownModalCSS()}

/* ========== toolbar ========== */
${responsiveToolbarSizingCSS()}

.zotero-markdown-toolbar {
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  flex: 0 0 auto;
  z-index: 2;
}

.zotero-markdown-toolbar-inner {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  width: 100%;
}

.zotero-markdown-toolbar[hidden],
button.zotero-markdown-toolbar-restore[hidden] { display: none; }

${toolbarWidthAlignmentCSS()}

.zotero-markdown-fmt,
.zotero-markdown-table-control {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.zotero-markdown-table-control {
  position: relative;
}

.zotero-markdown-table-picker {
  position: fixed;
  z-index: 12;
  box-sizing: border-box;
  width: 190px;
  overflow: auto;
  padding: 10px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  box-shadow: var(--zmd-menu-shadow);
}

.zotero-markdown-table-picker[hidden] {
  display: none;
}

.zotero-markdown-table-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 4px;
}

.zotero-markdown-table-cell {
  appearance: none;
  aspect-ratio: 1;
  min-width: 0;
  padding: 0;
  border: 1px solid var(--zmd-border-strong);
  border-radius: 2px;
  background: var(--zmd-surface-2);
  cursor: pointer;
}

.zotero-markdown-table-cell.is-selected {
  border-color: var(--zmd-accent);
  background: var(--zmd-accent-soft);
}

.zotero-markdown-table-size {
  min-height: 18px;
  margin-top: 8px;
  color: var(--zmd-text-muted);
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}

.zotero-markdown-toolbar-actions {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  flex-wrap: nowrap;
  gap: 2px;
  margin-inline-start: auto;
}

.zotero-markdown-group-symbol {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  font-weight: 550;
  line-height: 1;
}
.zotero-markdown-group-chevron { display: inline-flex; margin-left: 1px; }
.zotero-markdown-group-chevron .zmd-icon { width: 8px; height: 8px; }
.zotero-markdown-toolbar-popover {
  position: fixed;
  z-index: 20;
  box-sizing: border-box;
  width: max-content;
  min-width: 168px;
  padding: 4px;
  overflow: auto;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  box-shadow: var(--zmd-menu-shadow);
}
.zotero-markdown-toolbar-popover[hidden] { display: none; }
.zotero-markdown-toolbar-popover .zmd-btn-inner { display: flex; }
.zotero-markdown-toolbar-popover .zotero-markdown-more-menu-item { white-space: nowrap; }
.zotero-markdown-toolbar-popover button:focus-visible,
.zotero-markdown-more-menu-item:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: -2px;
}

.zotero-markdown-more-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  left: auto;
  z-index: 10;
  box-sizing: border-box;
  width: max-content;
  min-width: 12rem;
  max-width: min(16rem, calc(100% - 8px));
  padding: 4px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  box-shadow: var(--zmd-menu-shadow);
}

.zotero-markdown-more-menu[hidden],
.zotero-markdown-export-submenu[hidden] {
  display: none;
}

.zotero-markdown-more-menu-item {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  padding: 0 10px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--zmd-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.zotero-markdown-more-menu-item:hover {
  background: var(--zmd-surface-2);
}

.zotero-markdown-more-menu-shortcut,
.zotero-markdown-more-menu-chevron {
  margin-left: auto;
  flex: 0 0 auto;
  color: var(--zmd-text-muted);
  font-size: 11px;
}

.zotero-markdown-more-menu-chevron {
  display: inline-block;
  transition: transform 0.12s ease;
}

.zotero-markdown-more-menu-separator {
  height: 1px;
  margin: 6px 4px;
  background: var(--zmd-border);
}

.zotero-markdown-export-submenu {
  position: fixed;
  z-index: 20;
  display: flex;
  flex-direction: column;
  width: 176px;
  box-sizing: border-box;
  padding: 4px;
  overflow: auto;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  box-shadow: var(--zmd-menu-shadow);
}

/* Icon + label layout */
.zmd-btn-inner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  line-height: 1;
  pointer-events: none; /* clicks hit the button, not SVG children */
}

.zmd-btn-inner-icon {
  gap: 0;
}

.zmd-btn-label {
  font-size: 12px;
  font-weight: inherit;
  letter-spacing: 0.01em;
}

.zmd-icon {
  display: block;
  width: var(--zmd-toolbar-icon-size);
  height: var(--zmd-toolbar-icon-size);
  flex: 0 0 auto;
  background-color: currentColor;
  mask-image: var(--zmd-icon-url);
  mask-mode: alpha;
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
}

.zotero-markdown-sep {
  width: 1px;
  min-width: 1px;
  height: calc(var(--zmd-toolbar-control-size) * 0.55);
  background: var(--zmd-border);
  margin: 0 6px;
  flex: 0 0 auto;
  align-self: center;
}

/* Generic buttons — one treatment for save, history, and format icons */
.zotero-markdown-btn,
.zotero-markdown-btn-save,
.zotero-markdown-more {
  appearance: none;
  -moz-appearance: none;
  box-sizing: border-box;
  flex: 0 0 var(--zmd-toolbar-control-size);
  width: var(--zmd-toolbar-control-size);
  min-width: var(--zmd-toolbar-control-size);
  height: var(--zmd-toolbar-control-size);
  border: none;
  background: transparent;
  box-shadow: none;
  filter: none;
  color: var(--zmd-text-muted);
  border-radius: var(--zmd-radius);
  padding: 0;
  font-size: 12px;
  font-family: inherit;
  font-weight: 400;
  line-height: 1.2;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.zotero-markdown-group-trigger { display: none; }

.zotero-markdown-btn:hover,
.zotero-markdown-btn-save:hover,
.zotero-markdown-more:hover {
  background: var(--zmd-toolbar-hover-bg);
  color: var(--zmd-text);
  box-shadow: none;
}

.zotero-markdown-btn:active,
.zotero-markdown-btn-save:active,
.zotero-markdown-more:active {
  background: var(--zmd-toolbar-active-bg);
  transform: translateY(0.5px);
  box-shadow: none;
}

/* Common interaction states, including icon masks inheriting currentColor. */
.zotero-markdown-toolbar button[aria-pressed="true"],
.zotero-markdown-toolbar button[aria-expanded="true"] {
  color: var(--zmd-text);
  background: var(--zmd-toolbar-active-bg);
}
.zotero-markdown-toolbar button:focus-visible,
.zmd-sidebar-toolbar-button:focus-visible,
.zmd-sidebar-more-menu-item:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 1px;
}
.zotero-markdown-toolbar button:disabled {
  opacity: 0.45;
  cursor: default;
  background: transparent;
}

/* The current mode stays readable while yielding space to fixed icon controls. */
.zotero-markdown-toolbar-actions {
  flex: 0 1 auto;
  min-width: 0;
}
.zotero-markdown-btn.zotero-markdown-mode-toggle {
  flex: 0 1 auto;
  width: auto;
  min-width: 50px;
  max-width: 9rem;
  padding: 0 7px;
  gap: 5px;
}
.zotero-markdown-mode-icon { display: inline-flex; flex: 0 0 auto; }
.zotero-markdown-mode-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zotero-markdown-mode-chevron { flex: 0 0 auto; font-size: 12px; line-height: 1; }
.zotero-markdown-toolbar[data-toolbar-layout="compact"] .zotero-markdown-mode-icon { display: none; }
.zotero-markdown-mode-menu {
  position: fixed;
  z-index: 20;
  box-sizing: border-box;
  width: max-content;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  box-shadow: var(--zmd-menu-shadow);
}
.zotero-markdown-mode-menu[hidden] { display: none; }
.zotero-markdown-mode-menu .zotero-markdown-more-menu-item {
  position: relative;
  min-height: 30px;
  padding-inline: 28px 12px;
  white-space: nowrap;
}
.zotero-markdown-mode-menu [aria-checked="true"]::before {
  position: absolute;
  inset-inline-start: 8px;
  content: "✓";
  color: var(--zmd-accent);
}
.zotero-markdown-table-cell:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 1px;
}

/* ========== body ========== */
.zotero-markdown-body {
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: row;
  overflow: hidden;
  background: var(--zmd-surface);
}

.zotero-markdown-editor-host,
.zotero-markdown-preview-host {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.zotero-markdown-editor-host {
  display: flex;
  flex-direction: column;
}
/* Side-by-side: the editor and a rendered preview share the host. */
.zotero-markdown-editor-host.is-split {
  flex-direction: row;
}
.zotero-markdown-editor-host.is-split > .zmd-editor-wrap {
  flex: 1 1 50%;
  width: auto;
  min-width: 0;
}
.zotero-markdown-split-preview {
  flex: 1 1 50%;
  min-width: 0;
  overflow: auto;
  border-inline-start: 1px solid var(--zmd-border);
}
.zotero-markdown-split-preview:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: -2px;
}

.zotero-markdown-root.mode-edit .zotero-markdown-editor-host,
.zotero-markdown-root.mode-live .zotero-markdown-editor-host,
.zotero-markdown-root.mode-source .zotero-markdown-editor-host {
  display: flex;
}
.zotero-markdown-root.mode-edit .zotero-markdown-preview-host,
.zotero-markdown-root.mode-live .zotero-markdown-preview-host,
.zotero-markdown-root.mode-source .zotero-markdown-preview-host {
  display: none;
}
.zotero-markdown-root.mode-preview .zotero-markdown-editor-host {
  display: none;
}
.zotero-markdown-root.mode-preview .zotero-markdown-preview-host {
  display: block;
  overflow: auto;
}

/* ========== editor (iframe + CodeMirror) ========== */
.zmd-editor-wrap {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--zmd-surface);
  box-sizing: border-box;
}

.zmd-codemirror-iframe {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  border: none;
  display: block;
  background: var(--zmd-surface);
}

/* legacy textarea (kept for emergency fallback; unused by default) */
.zmd-gutter {
  display: none;
}

.zmd-textarea {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 14px 18px;
  border: none;
  outline: none;
  resize: none;
  box-sizing: border-box;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  caret-color: var(--zmd-accent);
  white-space: pre;
  overflow: auto;
  tab-size: 4;
}

/* Reading keeps navigation, save, review and display controls in the toolbar. */
.mode-preview .zotero-markdown-fmt,
.mode-preview .zotero-markdown-toolbar-inner > .zotero-markdown-sep,
.mode-preview .zotero-markdown-toolbar-inner > [data-action="undo"],
.mode-preview .zotero-markdown-toolbar-inner > [data-action="redo"],
.mode-preview .zotero-markdown-toolbar-inner > [data-action="save"]:disabled {
  display: none;
}

/* ========== preview (read-only export surface) ========== */
.zotero-markdown-preview-host {
  display: none;
  overflow: auto;
  padding: 0;
  scroll-padding-top: var(--zmd-toolbar-inset, 0px);
  box-sizing: border-box;
}

.zotero-markdown-preview-page {
  min-height: 100%;
  padding-block-start: var(--zmd-toolbar-inset, 0px);
  box-sizing: border-box;
}

.zotero-markdown-preview-bar {
  display: flex;
  justify-content: flex-end;
  box-sizing: border-box;
  max-width: var(--zmd-style-width);
  margin: 0 auto;
  padding: 12px 30px 0;
}
.zotero-markdown-workspace:has(> .zotero-markdown-toolbar:is([data-toolbar-mode="auto"], [data-toolbar-mode="always"])) .zotero-markdown-preview-bar { display: none; }

.zotero-markdown-preview-back {
  appearance: none;
  border: 1px solid var(--zmd-border);
  background: var(--zmd-surface);
  color: var(--zmd-text);
  border-radius: var(--zmd-radius);
  min-height: 32px;
  padding: 0 12px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.zotero-markdown-preview-back:hover {
  background: var(--zmd-surface-2);
}

.zotero-markdown-preview-error-state {
  display: grid;
  justify-items: center;
  gap: 12px;
  max-width: 46em;
  margin: 48px auto;
  padding: 24px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  color: var(--zmd-text-muted);
  text-align: center;
}

.zotero-markdown-preview-error-state p {
  margin: 0;
}

.zotero-markdown-preview-error-state button {
  appearance: none;
  border: 1px solid var(--zmd-border);
  background: var(--zmd-surface);
  color: var(--zmd-text);
  border-radius: var(--zmd-radius);
  min-height: 32px;
  padding: 0 12px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.zotero-markdown-preview-error-state button:hover {
  background: var(--zmd-surface-2);
}

${previewDocumentCss()}

.zotero-markdown-image-missing {
  display: block;
  padding: 12px 14px;
  border: 1px dashed var(--zmd-border);
  border-radius: 4px;
  color: var(--zmd-text-muted);
  font-size: 13px;
}

/* ========== status bar ========== */
.zotero-markdown-statusbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
  padding: 3px 16px;
  height: 28px;
  border-top: 1px solid var(--zmd-border);
  background: var(--zmd-surface-2);
  font-size: 11px;
  min-height: 26px;
  overflow: visible;
  color: var(--zmd-text-muted);
}

.zmd-agent-presence:not([hidden]) {
  display:flex; align-items:center; flex:0 0 auto; align-self:center; gap:7px;
  box-sizing:border-box; max-inline-size:calc(100% - 20px); min-inline-size:0;
  margin:5px 10px 0; padding:3px 6px 3px 10px; border:1px solid var(--zmd-border);
  border-radius:9px; background:var(--zmd-surface); color:var(--zmd-text); font:12px/1.5 system-ui,sans-serif;
}
.zmd-agent-presence .zmd-agent-phase-icon {color:var(--zmd-accent); font-weight:700; flex:none;}
.zmd-agent-phase-icon > svg {display:block; width:20px; height:20px; pointer-events:none;}
.zmd-agent-presence[data-state="working"] .zmd-agent-phase-icon:empty {inline-size:7px; block-size:7px; border-radius:50%;background:currentColor;}
.zmd-agent-presence[data-state="blocked"] .zmd-agent-phase-icon {color:light-dark(#99600c,#eebe68);}
.zmd-agent-presence[data-state="error"] .zmd-agent-phase-icon {color:var(--zmd-danger);}
.zmd-agent-presence[data-state="done"] .zmd-agent-phase-icon {color:light-dark(#287449,#89cda1);}
.zmd-agent-phase-text {overflow:hidden; text-overflow:ellipsis; white-space:nowrap;}
.zmd-agent-presence progress {inline-size:32px; block-size:3px; flex:none;accent-color:var(--zmd-accent);}
.zmd-agent-presence button {flex:none; background:transparent; color:var(--zmd-accent); border:0; border-radius:4px; padding:2px 5px; font:inherit; cursor:pointer;}
.zmd-agent-presence button:hover {background:var(--zmd-surface-2);}
.zmd-agent-presence button:disabled {color:var(--zmd-text-muted);cursor:default;}
@media (prefers-reduced-motion: no-preference) {
  .zmd-agent-presence[data-state="working"] .zmd-agent-phase-icon:empty { animation:zmd-agent-breathe 1.6s ease-in-out infinite alternate; }
  @keyframes zmd-agent-breathe { from {opacity:.45} to {opacity:1} }
}
.zmd-agent-status:not([hidden]) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  border: 0;
  border-radius: 5px;
  padding: 2px 6px;
  font: inherit;
  background: color-mix(in srgb, var(--zmd-accent) 9%, transparent);
  color: var(--zmd-accent);
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
}
.zmd-agent-status::before {
  content: "";
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: currentColor;
}
.zotero-markdown-meta {
  flex: 1 1 0;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  font-variant-numeric: tabular-nums;
}

.zotero-markdown-save-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.zotero-markdown-save-status::before {
  content: "✓";
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

.zmd-attachment-sync {
  font: inherit;
  color: inherit;
  background: transparent;
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
}
.zmd-attachment-sync:not(:disabled) { cursor: pointer; text-decoration: underline; }
.zmd-attachment-sync:disabled { opacity: .75; }
.zotero-markdown-save-status.is-saved {
  color: var(--zmd-text-muted);
}

.zotero-markdown-save-status.is-saved::before {
  color: var(--zmd-success);
}

.zotero-markdown-save-status.is-dirty {
  color: var(--zmd-warn);
}

.zotero-markdown-save-status.is-dirty::before {
  content: "•";
  font-size: 17px;
}

.zotero-markdown-save-status.is-error {
  color: var(--zmd-danger);
}

.zotero-markdown-save-status.is-error::before {
  content: "!";
}

.zotero-markdown-save-status.has-feedback {
  position: relative;
  overflow: visible;
  --zmd-warn: #b45309;
  --zmd-danger: #b91c1c;
  max-width: min(70%, 36rem);
}

.theme-dark .zotero-markdown-save-status.has-feedback {
  --zmd-warn: #f0b86c;
  --zmd-danger: #f28b82;
}

.zotero-markdown-save-status.has-feedback::before {
  content: none;
}

.zmd-status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

button.zmd-status-summary,
button.zmd-collab-mode,
button.zotero-markdown-toolbar-restore {
  appearance: none;
  height: auto;
  min-height: 0;
  line-height: inherit;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  width: 100%;
  max-height: none;
  padding: 2px 3px;
  margin: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
button.zmd-collab-mode,
button.zotero-markdown-toolbar-restore {
  width: auto;
  flex: 0 0 auto;
  padding-inline: 6px;
  white-space: nowrap;
}
button.zmd-collab-mode:disabled { cursor: default; }
button.zmd-status-summary:hover,
button.zmd-collab-mode:enabled:hover,
button.zotero-markdown-toolbar-restore:hover { background: var(--zmd-toolbar-hover-bg); }
button.zmd-status-summary:focus-visible,
button.zmd-collab-mode:focus-visible,
button.zotero-markdown-toolbar-restore:focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 2px;
}
.zmd-status-details {
  position: absolute;
  z-index: 30;
  inset-inline-end: 0;
  bottom: calc(100% + 10px);
  box-sizing: border-box;
  width: min(360px, 80vw);
  max-height: min(260px, 50vh);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 12px;
  border: 1px solid var(--zmd-border);
  border-radius: 10px;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  box-shadow: 0 6px 24px rgb(0 0 0 / 16%);
  white-space: normal;
  line-height: 1.5;
}
.zmd-status-details[hidden] { display: none; }
.zmd-status-details p { margin: 0 0 10px; overflow-wrap: anywhere; }
.zmd-status-details > div { display: flex; justify-content: flex-end; gap: 8px; }
.zmd-status-details button {
  appearance: none;
  min-width: 0;
  margin: 0;
  padding: 4px 10px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-surface-2);
  color: var(--zmd-text);
  font: inherit;
  cursor: pointer;
}
.zmd-status-details button[hidden] { display: none; }
.zmd-status-details button:focus-visible { outline: 2px solid var(--zmd-accent); }

.zmd-status-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
}

.zotero-markdown-save-status.is-saved .zmd-status-icon,
.zotero-markdown-save-status.is-success .zmd-status-icon {
  color: var(--zmd-success);
}

.zotero-markdown-save-status.is-warning {
  color: var(--zmd-warn);
}

.zotero-markdown-save-status.is-busy .zmd-status-icon,
.zotero-markdown-save-status.is-saving .zmd-status-icon {
  color: var(--zmd-accent);
  animation: zmd-status-spin 1s linear infinite;
}

@keyframes zmd-status-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .zotero-markdown-save-status.is-busy .zmd-status-icon,
  .zotero-markdown-save-status.is-saving .zmd-status-icon {
    animation: none;
  }
}

.zotero-markdown-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  background: var(--zmd-surface);
  border: 1px solid var(--zmd-border);
  color: var(--zmd-text-muted);
  flex: 0 0 auto;
}

.zotero-markdown-chip.is-stored {
  color: var(--zmd-accent);
  border-color: rgba(37, 99, 235, 0.25);
  background: var(--zmd-accent-soft);
}

.zotero-markdown-chip.is-linked {
  color: var(--zmd-success);
  border-color: rgba(5, 150, 105, 0.25);
  background: var(--zmd-success-soft);
}

/* ========== sidebar (item pane Markdown section) ========== */
${themeTokenCss(".zmd-sidebar", THEME_TOKENS.light)}
.zmd-sidebar {
  --zmd-toolbar-hover-bg: #0000000d;
  --zmd-toolbar-active-bg: #0000001a;
}
@media (prefers-color-scheme: dark) {
  ${themeTokenCss(".zmd-sidebar", THEME_TOKENS.dark)}
  .zmd-sidebar {
    --zmd-toolbar-hover-bg: #ffffff0f;
    --zmd-toolbar-active-bg: #ffffff1f;
  }
}
${themeTokenCss(
  ':root:is([data-theme="light"], [theme="light"], .theme-light) .zmd-sidebar',
  THEME_TOKENS.light,
)}
:root:is([data-theme="light"], [theme="light"], .theme-light) .zmd-sidebar {
  --zmd-toolbar-hover-bg: #0000000d;
  --zmd-toolbar-active-bg: #0000001a;
}
${themeTokenCss(
  ':root:is([data-theme="dark"], [theme="dark"], .theme-dark) .zmd-sidebar',
  THEME_TOKENS.dark,
)}
:root:is([data-theme="dark"], [theme="dark"], .theme-dark) .zmd-sidebar {
  --zmd-toolbar-hover-bg: #ffffff0f;
  --zmd-toolbar-active-bg: #ffffff1f;
}

${sidebarEditorGeometryCSS()}

.zmd-sidebar [hidden] {
  display: none !important;
}

.zmd-sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  box-sizing: border-box;
  padding: 4px 10px 10px;
  color: var(--zmd-text);
  font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 13px;
}

.zmd-reader-list {
  min-inline-size: 0;
  max-block-size: min(60vh, 520px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 9px;
  background: var(--material-sidepane, var(--zmd-surface-2));
}
.zmd-sidebar-focus-section .zmd-reader-list {
  flex: 1;
  min-block-size: 0;
  max-block-size: none;
}
.zmd-reader-list-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--zmd-text);
}
.zmd-reader-list-title .icon {
  inline-size: 20px;
  block-size: 20px;
}
.zmd-reader-list > input {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
  inline-size: 100%;
  min-inline-size: 0;
  box-sizing: border-box;
  margin: 0 0 8px;
  padding: 5px 9px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  font: inherit;
}
.zmd-reader-header, .zmd-reader-group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
  color: var(--zmd-text-muted);
  border-block-start: 1px solid var(--zmd-border);
  padding-block: 4px;
}
.zmd-reader-header {
  gap: 5px;
  border-block-start: 0;
  border-block-end: 1px solid var(--zmd-border);
  padding: 1px 8px 1px 4px;
  color: var(--zmd-text);
}
.zmd-reader-header strong, .zmd-reader-note .zmd-reader-parent {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.zmd-reader-header .zmd-icon { transform: rotate(90deg); }
.zmd-reader-group button:first-child {
  appearance: none;
  flex: 1;
  margin: 0;
  padding: 5px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  text-align: start;
  cursor: pointer;
}
.zmd-reader-group .zmd-sidebar-toolbar-button {
  flex-basis: 24px;
  width: 24px;
  height: 24px;
  min-height: 24px;
}
.zmd-reader-group button[aria-expanded="true"]:not(:hover) { background: transparent; }
.zmd-reader-group button[aria-expanded="true"] .zmd-icon { transform: rotate(180deg); }
.zmd-reader-cards {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  padding: 0 0 10px;
}
.zmd-reader-message {
  color: var(--zmd-text-muted);
  padding: 6px 2px;
  font-size: 12px;
}
.zmd-reader-message:empty { display: none; }
button.zmd-reader-note {
  appearance: none;
  /* Override Zotero's fixed height for native toolbar buttons. */
  block-size: auto;
  min-block-size: 0;
  max-block-size: none;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  min-width: 0;
  margin: 0;
  padding: 6px 9px 4px;
  gap: 3px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  font: inherit;
  text-align: start;
  line-height: 1.45;
  color: var(--zmd-text);
  background: var(--zmd-surface);
  cursor: pointer;
}
.zmd-reader-note:is(:hover,:focus-visible) { border-color: var(--zmd-accent); }
.zmd-reader-note-title {
  display: flex;
  gap: 4px;
  align-items: flex-start;
}
.zmd-reader-note-title .icon {
  flex: none;
  margin-block-start: calc((1lh - 16px) / 2);
}
.zmd-reader-note strong, .zmd-reader-note .zmd-reader-excerpt {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: normal;
}
.zmd-reader-note-title strong { min-inline-size: 0; text-wrap: balance; }
.zmd-reader-note .zmd-reader-parent, .zmd-reader-note time {
  font-size: 12px;
  color: var(--zmd-text-muted);
}
.zmd-reader-note .zmd-reader-parent .icon {
  vertical-align: text-bottom;
  margin-inline-end: 4px;
}
.zmd-reader-note .zmd-reader-parent {
  margin-inline: -9px;
  padding: 0 9px 4px;
  border-block-end: 1px solid var(--zmd-border);
}
.zmd-reader-note time { align-self: flex-end; font-variant-numeric: tabular-nums; }
.zmd-reader-notes .zmd-sidebar-toolbar { flex-wrap: wrap; block-size: auto; }

.zmd-sidebar-list {
  flex: 0 0 auto;
  max-height: 38%;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 6px;
}

.zmd-sidebar-list-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  background: var(--zmd-surface);
  color: var(--zmd-text);
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.zmd-sidebar-list-item:hover {
  background: var(--zmd-surface-2);
}
.zmd-sidebar-list-item.is-active {
  border-color: var(--zmd-accent);
  background: var(--zmd-accent-soft);
}
.zmd-sidebar-list-item strong {
  font-size: 12px;
  font-weight: 600;
}
.zmd-sidebar-list-item span {
  font-size: 11px;
  color: var(--zmd-text-muted);
}
.zmd-sidebar-list-item .zmd-sidebar-list-snippet {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.zmd-sidebar-editor-host {
  position: relative;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--zmd-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--zmd-surface);
}
.zmd-sidebar-editor-host .zmd-editor-wrap {
  position: absolute;
  inset: 0;
}

.zmd-sidebar-empty,
.zmd-sidebar-hint {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 16px;
  text-align: center;
  color: var(--zmd-text-muted);
}
.zmd-sidebar-empty p,
.zmd-sidebar-hint p {
  margin: 0;
}

.zmd-sidebar-action {
  padding: 5px 12px;
  border: 1px solid var(--zmd-border);
  border-radius: 6px;
  background: var(--zmd-accent);
  color: #fff;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.zmd-sidebar-action:hover {
  opacity: 0.9;
}
`;
  doc.documentElement?.appendChild(style);
}
