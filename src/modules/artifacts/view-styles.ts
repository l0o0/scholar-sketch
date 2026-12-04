import { markdownProseCss } from "../markdown/prose-styles";
import { PROSE_INSETS } from "../markdown/prose-layout";
import { DEFAULT_MARKDOWN_STYLE } from "../markdown/style-presets";
import { THEME_TOKENS, themeTokenCss } from "../markdown/theme-tokens";

export const readerStyles = `
${themeTokenCss(".sketch-artifact", THEME_TOKENS.light)}
@media (prefers-color-scheme: dark) {
  ${themeTokenCss(".sketch-artifact", THEME_TOKENS.dark)}
}
.sketch-artifact {
  --artifact-line: var(--zmd-border);
  --artifact-subtle: var(--zmd-surface-2);
  --artifact-measure: calc(${DEFAULT_MARKDOWN_STYLE.contentWidth}px - ${PROSE_INSETS.left} - ${PROSE_INSETS.right});
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  color: var(--zmd-text);
  background: var(--zmd-surface);
  color-scheme: light dark;
  font: 13px/1.5 var(--zmd-font-ui);
}
.sketch-artifact [hidden] { display: none !important; }
.sketch-artifact h2 {
  font-size: 15px;
  margin: 0.65em 0;
}
.sketch-artifact-controls, .sketch-artifact-source-refs {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sketch-artifact label {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}
.sketch-artifact button,
.sketch-artifact input,
.sketch-artifact select,
.sketch-artifact textarea {
  color: inherit;
  font: inherit;
  box-sizing: border-box;
  border: 1px solid var(--artifact-line);
  border-radius: 5px;
  background: var(--zmd-surface);
  padding: 4px 8px;
}
.sketch-artifact button {
  appearance: none;
  background: var(--artifact-subtle);
  overflow-wrap: anywhere;
}
.sketch-artifact button:enabled:hover {
  background: color-mix(in srgb, var(--zmd-text) 8%, var(--zmd-surface));
  cursor: pointer;
}
.sketch-artifact button:disabled,
.sketch-artifact select:disabled { opacity: .6; }
.sketch-artifact :focus-visible {
  outline: 2px solid var(--zmd-accent);
  outline-offset: 2px;
}
.sketch-artifact-toolbar {
  flex: none;
  position: relative;
  z-index: 1;
  padding: 8px clamp(12px, 2.5%, 28px);
  border-block-end: 1px solid var(--artifact-line);
}
.sketch-artifact-toolbar > .sketch-artifact-controls { gap: 4px 8px; }
.sketch-artifact-toolbar :is(button, select) {
  min-height: 30px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
}
.sketch-artifact-revision { position: relative; min-width: 0; color: var(--zmd-text-muted); }
.sketch-artifact-revision select {
  appearance: none;
  width: auto;
  max-width: min(38vw, 28em);
  padding-inline-end: 24px;
  color: var(--zmd-text);
  background: var(--artifact-subtle);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
}
.sketch-artifact-revision::after {
  content: "";
  position: absolute;
  inset-inline-end: 10px;
  top: calc(50% - 4px);
  width: 5px;
  height: 5px;
  border: solid currentColor;
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
  pointer-events: none;
}
.sketch-artifact-toolbar .sketch-artifact-sync {
  margin-inline-start: auto;
  color: var(--zmd-text-muted);
  font-size: 12px;
}
.sketch-artifact-toolbar .sketch-artifact-sync:disabled { opacity: 1; }
.sketch-artifact-toolbar:not(:has(.sketch-artifact-sync:not([hidden]))) .sketch-artifact-feedback-toggle { margin-inline-start: auto; }
.sketch-artifact-feedback-toggle[aria-expanded="true"],
.sketch-artifact-more-trigger[aria-expanded="true"] { background: var(--artifact-subtle); }
.sketch-artifact-more { position: relative; }
.sketch-artifact-toolbar .sketch-artifact-more-trigger { min-width: 32px; font-size: 18px; line-height: 1; }
.sketch-artifact-more-panel {
  position: absolute;
  inset-block-start: calc(100% + 5px);
  inset-inline-end: 0;
  z-index: 2;
  display: grid;
  min-width: min(14rem, 82cqw);
  max-width: calc(100cqw - 24px);
  padding: 4px;
  background: var(--zmd-surface);
  border: 1px solid var(--artifact-line);
  border-radius: 8px;
  box-shadow: var(--zmd-menu-shadow);
}
.sketch-artifact-more-panel button { text-align: start; padding-inline: 10px; }
.sketch-artifact-more-panel button:focus-visible { outline-offset: -2px; }
.sketch-artifact-status:not(:empty) { margin-top: 6px; }
.sketch-artifact-edit-status:not(:empty) {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-top: 6px;
}
.sketch-artifact-edit-status button {
  padding: 2px 0;
  border: 0;
  background: none;
  font-size: .92em;
}
.sketch-artifact-edit-status button::before {
  content: "";
  display: inline-block;
  width: .5em;
  height: .5em;
  margin-inline-end: .55em;
  vertical-align: .08em;
  border-radius: 50%;
  background: AccentColor;
}
.sketch-artifact-edit-status button:disabled { opacity: 1; }
.sketch-artifact-edit-status button:enabled:hover {
  background: none;
  text-decoration: underline;
  cursor: pointer;
}

.sketch-artifact-edit-preview {
  margin-block: .75em;
  padding: .4em .8em;
  border-inline-start: 2px solid AccentColor;
  background: color-mix(in srgb, AccentColor 5%, Canvas);
  overflow-anchor: none;
}
.sketch-artifact-edit-byline {
  display: block;
  font-size: .85em;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.sketch-artifact-edit-preview p {
  margin: .25em 0 0;
  max-height: min(16em, 40vh);
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.48;
}
.sketch-artifact-edit-preview[data-phase="editing"] p::after {
  content: "";
  display: inline-block;
  height: 1em;
  margin-inline-start: 2px;
  vertical-align: -.12em;
  border-inline-end: 2px solid AccentColor;
}
@media (prefers-reduced-motion: no-preference) {
  .sketch-artifact-edit-preview[data-phase="editing"] p::after {
    animation: sketch-artifact-caret 1.25s step-end 3;
  }
  @keyframes sketch-artifact-caret { 50% { opacity: 0; } }
}
.sketch-artifact-extract, .sketch-artifact-reclaim {
  width: min(34rem, 88vw);
  max-height: 82vh;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--artifact-line);
  border-radius: 9px;
  padding: 14px 18px;
}
.sketch-artifact-extract label { display: flex; margin: 8px 0; }
.sketch-artifact-extract select { max-width: 76%; }
.sketch-artifact-extract blockquote { max-height: 8em; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.sketch-artifact-extract::backdrop, .sketch-artifact-reclaim::backdrop { background: #19243566; }
.sketch-artifact-reclaim h2, .sketch-artifact-reclaim h3 { margin-block: 0 8px; }
.sketch-artifact-reclaim fieldset { border: 1px solid var(--artifact-line); min-width: 0; }
.sketch-artifact-reclaim-list { display: grid; gap: 5px; max-height: 28vh; overflow: auto; }
.sketch-artifact-reclaim section { margin-block: 8px; }
.sketch-artifact-reclaim ul { margin-block: 6px; max-height: 18vh; overflow: auto; overflow-wrap: anywhere; }
.sketch-artifact-reclaim p[role="status"]:empty { display: none; }
.sketch-artifact-reclaim details { margin-block: 10px; }
.sketch-artifact-reclaim details summary { cursor: pointer; }
.sketch-artifact-reclaim > .sketch-artifact-controls { justify-content: flex-end; }
.sketch-artifact-layout {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
}
.sketch-artifact-scroll {
  overflow: auto;
  flex: 1;
  min-width: 0;
  padding: clamp(28px, 5vh, 52px) clamp(16px, 4%, 38px) 64px;
}
.sketch-artifact article {
  min-width: 0;
  max-width: 78rem;
  margin-inline: auto;
  overflow-wrap: anywhere;
}
.sketch-artifact-title,
.sketch-artifact-edit-unanchored,
.sketch-artifact-block[data-kind="markdown"],
.sketch-artifact-sources {
  max-width: var(--artifact-measure);
  margin-inline: auto;
}
.sketch-artifact h1.sketch-artifact-title {
  margin-block: 0 1em;
  font-size: clamp(24px, 3cqw, 30px);
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -.025em;
  overflow-wrap: anywhere;
}
.sketch-artifact-block { margin-block: 0 24px; }
.sketch-artifact-prose {
  font-size: ${DEFAULT_MARKDOWN_STYLE.fontSize}px;
  line-height: ${DEFAULT_MARKDOWN_STYLE.lineHeight};
  user-select: text;
}
.sketch-artifact-block-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin-block-start: 8px;
}
.sketch-artifact-block-actions { margin-inline-start: auto; }
.sketch-artifact-block-actions button,
.sketch-artifact-source-refs button,
.sketch-artifact-sources button {
  border: 0;
  background: none;
  color: var(--zmd-text-muted);
  font-size: 12px;
}
.sketch-artifact-block-actions button { padding: 4px 6px; }
@media (hover: hover) and (pointer: fine) {
  .sketch-artifact-block:not(:hover):not(:focus-within) > .sketch-artifact-block-footer .sketch-artifact-block-actions {
    opacity: 0;
    pointer-events: none;
  }
}
.sketch-artifact-source-refs { gap: 4px 10px; color: var(--zmd-text-muted); }
.sketch-artifact-source-refs button,
.sketch-artifact-sources button {
  padding: 2px 0;
  color: var(--zmd-accent);
  text-align: start;
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, currentColor 37%, transparent);
  text-underline-offset: .18em;
}
.sketch-artifact-source-refs button {
  min-height: 24px;
  margin: 0;
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--zmd-accent-soft);
  text-decoration: none;
  font-variant-numeric: tabular-nums;
}
.sketch-artifact-source-refs button:enabled:hover { text-decoration: underline; }
.sketch-artifact-sources {
  margin-block: 28px;
  padding-block-start: 12px;
  border-block-start: 1px solid var(--artifact-line);
}
.sketch-artifact-sources summary {
  width: fit-content;
  padding-block: 4px;
  color: var(--zmd-text-muted);
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
}
.sketch-artifact-sources ol { padding-inline-start: 1.6em; }
.sketch-artifact-sources li { margin-block: .45em; }
.sketch-artifact-sources li::marker { color: var(--zmd-text-muted); }
.sketch-artifact-table {
  overflow: auto;
  margin: 8px 0 0;
}
.sketch-artifact table { border-collapse: collapse; min-width: 100%; }
.sketch-artifact th, .sketch-artifact td {
  text-align: start;
  vertical-align: top;
  padding: 5px 8px;
  border: 1px solid var(--artifact-line);
}
.sketch-artifact th { background: var(--artifact-subtle); }
.sketch-artifact th[aria-sort="ascending"] button::after { content: " ↑"; }
.sketch-artifact th[aria-sort="descending"] button::after { content: " ↓"; }
.sketch-artifact figure { margin: 0; }
.sketch-artifact figcaption { margin-top: 6px; }
.sketch-artifact-chart {
  position: relative;
  min-height: 14rem;
  height: clamp(14rem, 36vh, 26rem);
  margin: 32px 22px 44px 5.5rem;
  background: var(--artifact-subtle);
  border: 1px solid var(--artifact-line);
}
.sketch-artifact-chart-marks { position: absolute; inset: 0; overflow: clip; }
.sketch-artifact-chart-x, .sketch-artifact-chart-y,
.sketch-artifact-chart-baseline {
  position: absolute;
  pointer-events: none;
}
.sketch-artifact-chart-x, .sketch-artifact-chart-y { font-size: .85em; }
.sketch-artifact-chart-x {
  inset: 100% 0 auto;
  top: calc(100% + 6px);
  text-align: center;
}
.sketch-artifact-chart-x[data-axis]::after {
  content: attr(data-axis);
  display: block;
  margin-top: 18px;
}
.sketch-artifact-chart-y { inset: 0 calc(100% + 8px) 0 auto; }
.sketch-artifact-chart-y[data-axis]::after {
  content: attr(data-axis);
  position: absolute;
  bottom: calc(100% + 4px);
  right: 0;
  max-width: 7rem;
  text-align: end;
}
.sketch-artifact-chart-x > span, .sketch-artifact-chart-y > span {
  position: absolute;
  white-space: nowrap;
}
.sketch-artifact-chart-x > span { transform: translateX(-50%); }
.sketch-artifact-chart-x > .sketch-artifact-chart-category {
  max-width: min(9ch, 12%);
  overflow: hidden;
  text-overflow: ellipsis;
}
.sketch-artifact-chart-y > span { right: 0; transform: translateY(-50%); }
.sketch-artifact-chart-baseline {
  inset-inline: 0;
  height: 1px;
  background: currentColor;
  opacity: .45;
}
.sketch-artifact .sketch-artifact-chart-mark {
  appearance: none;
  position: absolute;
  box-sizing: border-box;
  border: 1px solid Canvas;
  padding: 0;
  background: AccentColor;
  cursor: pointer;
}
.sketch-artifact-chart-mark[data-shape="bar"] {
  min-height: 5px;
  transform: translate(-50%);
}
.sketch-artifact-chart-mark[data-shape="scatter"] {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
}
.sketch-artifact .sketch-artifact-chart-mark:enabled:hover {
  background: AccentColor;
}
.sketch-artifact-chart-mark[aria-pressed="true"],
.sketch-artifact-chart-mark:focus-visible, .sketch-artifact-chart-mark:hover {
  outline: 2px solid CanvasText;
  outline-offset: -2px;
  z-index: 1;
}
.sketch-artifact-chart + output:empty { display: none; }
.sketch-artifact-chart + output { display: block; margin-block: 0 4px; }
.sketch-artifact-image-scroll { overflow: auto; margin-top: 6px; }
.sketch-artifact-image-frame {
  position: relative;
  width: var(--image-zoom, 100%);
}
.sketch-artifact-image-frame img {
  display: block;
  width: 100%;
  height: auto;
}
.sketch-artifact-region {
  box-sizing: border-box;
  position: absolute;
  background: color-mix(in srgb, AccentColor 25%, transparent);
  border: 2px solid AccentColor;
  pointer-events: none;
}
.sketch-artifact-review {
  box-sizing: border-box;
  width: min(38%, 26rem);
  min-width: min(17rem, 45%);
  padding: 10px 14px;
  overflow: auto;
  border-inline-start: 1px solid var(--artifact-line);
  overflow-wrap: anywhere;
}
.sketch-artifact-review h2 { margin-inline-end: auto; }
.sketch-artifact-feedback-list, .sketch-artifact-feedback-list ul {
  list-style: none;
  padding-inline-start: 0;
}
.sketch-artifact-feedback-list li,
.sketch-artifact-composer,
.sketch-artifact-reply {
  padding-block: 8px;
  border-block-start: 1px solid var(--artifact-line);
}
.sketch-artifact-feedback-list ul { padding-inline-start: 10px; }
.sketch-artifact-review p { margin: 6px 0; white-space: pre-wrap; }
.sketch-artifact-review blockquote, .sketch-artifact-extract blockquote {
  margin: 6px 0;
  padding-inline-start: 8px;
  border-inline-start: 2px solid var(--artifact-line);
  white-space: pre-wrap;
}
.sketch-artifact textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  margin-block: 6px;
  resize: vertical;
}
.sketch-artifact pre { overflow: auto; }
${markdownProseCss(".sketch-artifact-prose")}
@container (max-width: 600px) {
  .sketch-artifact-layout { flex-direction: column; }
  .sketch-artifact-review {
    width: 100%;
    min-width: 0;
    max-height: 45%;
    border-inline-start: 0;
    border-block-start: 1px solid var(--artifact-line);
  }
  .sketch-artifact-toolbar > .sketch-artifact-controls { gap: 2px 3px; }
}
`;
