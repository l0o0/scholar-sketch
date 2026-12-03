export const readerStyles = `
.sketch-artifact {
  --artifact-line: color-mix(in srgb, CanvasText 20%, transparent);
  --artifact-subtle: color-mix(in srgb, CanvasText 6%, Canvas);
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  color: CanvasText;
  background: Canvas;
  color-scheme: light dark;
  font: menu;
}
.sketch-artifact [hidden] { display: none !important; }
.sketch-artifact header {
  padding: 12px 20px;
  border-bottom: 1px solid var(--artifact-line);
}
.sketch-artifact h1 {
  font-size: 17px;
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}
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
  border: 1px solid var(--artifact-line);
  border-radius: 5px;
  background: Canvas;
  padding: 4px 7px;
}
.sketch-artifact button {
  background: var(--artifact-subtle);
  overflow-wrap: anywhere;
}
.sketch-artifact button:enabled:hover {
  background: color-mix(in srgb, CanvasText 12%, Canvas);
}
.sketch-artifact button:disabled,
.sketch-artifact select:disabled { opacity: .6; }
.sketch-artifact :focus-visible {
  outline: 2px solid AccentColor;
  outline-offset: 1px;
}
.sketch-artifact header select { max-width: min(40vw, 30rem); }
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
.sketch-artifact-edit-unanchored { max-width: 78rem; margin: auto; }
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
  padding: 18px min(4vw, 38px);
}
.sketch-artifact article {
  max-width: 78rem;
  margin: auto;
  line-height: 1.48;
  overflow-wrap: anywhere;
}
.sketch-artifact-block {
  padding: 0 0 14px;
  margin: 0 0 18px;
  border-bottom: 1px solid var(--artifact-line);
}
.sketch-artifact-block > .sketch-artifact-controls { margin-top: 8px; }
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
.sketch-artifact blockquote {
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
`;
