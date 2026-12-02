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
.sketch-artifact-reclaim {
  width: min(34rem, 88vw);
  max-height: 82vh;
  color: CanvasText;
  background: Canvas;
  border: 1px solid var(--artifact-line);
  border-radius: 9px;
  padding: 14px 18px;
}
.sketch-artifact-reclaim::backdrop { background: #19243566; }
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
