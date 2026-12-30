import { calloutCss } from "../markdown/callout-syntax";

export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;

declare const __SLIDES_MATH_CSS__: string;
export const slidesMathCss =
  typeof __SLIDES_MATH_CSS__ === "string" ? __SLIDES_MATH_CSS__ : "";
export const slideLayout = `${slidesMathCss}
.zmd-slides-page {
  --paper: var(--zmd-slide-background, #fcfbf8);
  --ink: var(--zmd-slide-text, #242a35);
  --heading: var(--zmd-slide-heading, #14213d);
  --accent: var(--zmd-slide-accent, #25549a);
  --muted: color-mix(in srgb, var(--ink) 74%, var(--paper));
  --line: color-mix(in srgb, var(--ink) 22%, var(--paper));
  --wash: color-mix(in srgb, var(--accent) 8%, var(--paper));
  background: var(--paper); color: var(--ink);
  width: 1280px; height: 720px; box-sizing: border-box; position: relative;
  display: grid; grid-template-rows: minmax(0,1fr) auto;
  padding: var(--zmd-slide-padding-y, 52px) var(--zmd-slide-padding-x, 72px);
  font: var(--zmd-slide-size, 24px)/var(--zmd-slide-line-height, 1.45) var(--zmd-slide-body-font, system-ui, sans-serif);
  text-align: start; print-color-adjust: exact;
}
.zmd-slides-page[data-layout="title"] { --paper: var(--zmd-slide-cover-background, var(--zmd-slide-background,#fcfbf8)); --ink:var(--zmd-slide-cover-text,var(--zmd-slide-text,#242a35)); }
.zmd-slides-page[data-layout="section"] { --paper:var(--zmd-slide-section-background,#14213d); --ink:var(--zmd-slide-section-text,#fcfbf8); --heading:var(--ink); }
.zmd-slides-blocks { position:relative; min-height:0; min-width:0; display:grid; align-content:start; gap:.72em; }
.zmd-slides-block { min-width:0; position:relative; overflow-wrap:break-word; }
.zmd-slides-block h2 { margin:0; color:var(--heading); font: 700 2.05em/1.13 var(--zmd-slide-heading-font, Georgia, "Songti SC", serif); letter-spacing:-.025em; }
.zmd-slides-page:is([data-layout="title"],[data-layout="section"]) .zmd-slides-blocks { align-content:safe center; gap:1.05em; }
.zmd-slides-cover-content { display:grid; gap:1.05em; min-width:0; border-inline-start:.23em solid var(--accent); padding-inline-start:1.45em; }
.zmd-slides-page[data-layout="title"][data-slide-cover-align="center"] .zmd-slides-cover-content { border:0; padding-inline:0; }
.zmd-slides-page[data-layout="title"][data-slide-cover-align="center"][data-slide-heading-rule="subtle"] .zmd-slides-cover-content::before { content:""; width:5em; height:1px; background:var(--accent); justify-self:center; }
.zmd-slides-page[data-layout="section"] { border-color:var(--accent); }
.zmd-slides-page[data-layout="section"]::before { content:""; position:absolute; inset-inline-start:var(--zmd-slide-padding-x,72px); top:27%; height:46%; border-inline-start:4px solid; border-color:inherit; }
.zmd-slides-page[data-layout="section"] .zmd-slides-blocks { padding-inline-start:1.45em; }
.zmd-slides-page[data-layout="section"]:is([data-slide-heading-rule="none"],[data-slide-heading-rule="subtle"]) .zmd-slides-blocks { padding-inline:0; }
.zmd-slides-page[data-layout="section"]:is([data-slide-heading-rule="none"],[data-slide-heading-rule="subtle"])::before { inset-inline:var(--zmd-slide-padding-x,72px); top:var(--zmd-slide-padding-y,52px); height:0; border:0; border-top:2px solid; border-color:inherit; }
.zmd-slides-page[data-layout="title"] h2 { font-size:3.05em; color:var(--zmd-slide-cover-text,var(--heading)); }
.zmd-slides-page[data-layout="section"] h2 { font-size:2.75em; }
.zmd-slides-page[data-layout="title"] [data-block-type="text"] { font-size:1.12em; }
.zmd-slides-page[data-layout="title"] .zmd-slides-cover-source { font-size:.78em; color:var(--muted); margin-top:1.15em; }
.zmd-slides-page:is([data-layout="content"],[data-layout="two-column"]) .zmd-slides-block:first-child[data-block-type="heading"] { padding-bottom:.68em; }
.zmd-slides-page:is([data-layout="content"],[data-layout="two-column"]) .zmd-slides-block:first-child[data-block-type="heading"]::after { content:""; position:absolute; inset-inline-start:0; bottom:0; height:3px; width:1.8em; background:var(--accent); }
.zmd-slides-page[data-slide-heading-rule="subtle"] .zmd-slides-block:first-child[data-block-type="heading"]::after { width:100%; height:1px; background:var(--line); }
.zmd-slides-page[data-slide-heading-rule="none"] .zmd-slides-block:first-child[data-block-type="heading"]::after { display:none; }
.zmd-slides-page[data-layout="two-column"] .zmd-slides-blocks { grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:2.2em; }
.zmd-slides-page[data-layout="two-column"] [data-block-type="heading"] { grid-column:1/-1; }
.zmd-slides-page[data-figure-layout] .zmd-slides-blocks { align-content:stretch; grid-template-rows:var(--figure-rows); }
.zmd-slides-page[data-figure-layout] [data-block-type="image"] { min-height:0; }
.zmd-slides-figure-text { align-self:safe center; }
.zmd-slides-figure { margin:0; height:100%; min-height:0; display:grid; grid-template-rows:minmax(0,1fr) auto; gap:.34em; align-items:center; }
.zmd-slides-figure img { display:block; margin:auto; width:auto; height:auto; max-width:100%; max-height:100%; min-height:0; min-width:0; object-fit:contain; box-sizing:border-box; border:1px solid var(--line); border-radius:var(--zmd-slide-radius,6px); box-shadow:0 2px 7px #0001; }
.zmd-slides-figure figcaption { font-size:.72em; text-align:center; color:var(--muted); }
.zmd-slides-block :is(p,ul,ol,pre,blockquote,table) { margin:0 0 .6em; }
.zmd-slides-block :is(p,ul,ol,pre,blockquote,table):last-child { margin-bottom:0; }
.zmd-slides-block :is(ul,ol) { padding-inline-start:1.35em; }
.zmd-slides-block li + li { margin-block-start:.28em; }
.zmd-slides-block li::marker { color:var(--accent); }
.zmd-slides-block blockquote { margin-inline:0; padding:.55em .85em; background:var(--wash); border-inline-start:.17em solid var(--accent); border-radius:var(--zmd-slide-radius,6px); }
.zmd-slides-block :is(code,pre) { font-family:ui-monospace,Menlo,Consolas,monospace; background:var(--wash); border-radius:var(--zmd-slide-radius,6px); }
.zmd-slides-block pre { padding:.6em .85em; border:1px solid var(--line); white-space:pre-wrap; }
.zmd-slides-block :not(pre) > code { padding:.06em .22em; }
.zmd-slides-page pre.zmd-slides-code { font-size:.78em; line-height:1.5; white-space:pre; overflow:hidden; }
.zmd-slides-page pre.zmd-slides-code > code { background:none; display:block; }
.zmd-slides-code-line { display:block; padding-inline:.4em; margin-inline:-.4em; border-radius:3px; }
.zmd-slides-code[data-line-focus] .zmd-slides-code-line:not([data-focus]) { opacity:.38; }
.zmd-slides-code[data-line-focus] .zmd-slides-code-line[data-focus] { background:color-mix(in srgb, var(--accent) 14%, transparent); }
.zmd-slides-page :is(.hljs-comment,.hljs-quote) { color:var(--muted); font-style:italic; }
.zmd-slides-page :is(.hljs-keyword,.hljs-selector-tag,.hljs-operator,.hljs-built_in) { color:var(--accent); }
.zmd-slides-page :is(.hljs-string,.hljs-regexp,.hljs-addition) { color:color-mix(in srgb, #2f8f4e 78%, var(--ink)); }
.zmd-slides-page :is(.hljs-number,.hljs-literal) { color:color-mix(in srgb, #b45309 78%, var(--ink)); }
.zmd-slides-page :is(.hljs-title,.hljs-section,.hljs-name,.hljs-tag) { color:var(--heading); font-weight:600; }
.zmd-slides-page .hljs-deletion { color:#c2410c; }
.zmd-slides-mermaid { margin:0; min-height:0; display:grid; place-items:center; }
.zmd-slides-chart { margin:0; min-height:0; display:grid; place-items:center; color:var(--ink); }
.zmd-slides-chart svg { display:block; width:100%; height:auto; max-height:100%; overflow:visible; }
/* Fit a single chart below its heading, keeping its legend above the footer. */
.zmd-slides-page[data-layout="content"][data-positioning="layout"] .zmd-slides-blocks:has(
  > [data-block-type="heading"]:first-child + [data-block-type="text"]:last-child > div > .zmd-slides-chart:only-child:not([data-chart-error])
) {
  grid-template-rows:auto minmax(5em,1fr);
  & > :last-child > div, & .zmd-slides-chart { height:100%; }
  & .zmd-slides-chart { grid-template-rows:minmax(0,1fr); }
}
.zmd-slides-chart[data-chart-error] pre { border-inline-start:3px solid #dc2626; padding-inline-start:.6em; white-space:pre-wrap; }
/* Mermaid draws with its light palette; a white card keeps it legible on dark themes. */
${calloutCss(".zmd-slides-block")}
.zmd-slides-mermaid img { display:block; max-width:100%; max-height:100%; object-fit:contain; background:#fff; padding:.4em; border-radius:var(--zmd-slide-radius,6px); box-sizing:border-box; }
.zmd-slides-block table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; font-size:.92em; }
.zmd-slides-block :is(th,td) { padding:.38em .75em; border-bottom:1px solid var(--line); text-align:start; }
.zmd-slides-block th { background:var(--wash); color:var(--heading); line-height:1.26; }
.zmd-slides-block [data-numeric] { text-align:end; }
.zmd-slides-block a { color:var(--accent); text-underline-offset:.16em; }
.zmd-slides-block .zmd-slides-citation { display:inline; padding:.08em .38em; color:color-mix(in srgb,var(--accent) 89%,var(--ink)); background:var(--wash); border:0; border-radius:.3em; font:inherit; font-size:.86em; text-decoration:none; box-decoration-break:clone; }
.zmd-slides-block a.zmd-slides-citation:is(:hover,:focus-visible) { text-decoration:underline; }
.zmd-slides-missing { color:#b03f32; text-decoration:underline dotted; }
.zmd-slides-page-footer { display:flex; justify-content:space-between; gap:2em; align-items:end; min-width:0; height:2.3em; font-size:.62em; color:var(--muted); font-variant-numeric:tabular-nums; }
.zmd-slides-page-footer > span:first-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.zmd-slides-page[data-slide-footer="hide"] .zmd-slides-page-footer { display:none; }
.zmd-slides-progress { display:none; position:absolute; inset-inline-start:0; bottom:0; height:2px; background:var(--accent); }
.zmd-slides-page[data-slide-progress="show"] .zmd-slides-progress { display:block; }
.zmd-slides-page { isolation:isolate; }
.zmd-slides-page[data-layout="statement"] .zmd-slides-blocks,.zmd-slides-page[data-layout="fact"] .zmd-slides-blocks,.zmd-slides-page[data-layout="quote"] .zmd-slides-blocks { align-content:safe center; max-width:94%; }
.zmd-slides-page[data-layout="statement"] h2 { font-size:3.25em; max-width:20ch; }
.zmd-slides-page[data-layout="fact"] h2 { font:750 4.2em/.99 var(--zmd-slide-body-font,system-ui,sans-serif); font-variant-numeric:tabular-nums; color:var(--accent); }
.zmd-slides-block table[data-metrics] { table-layout:fixed; border-collapse:separate; margin-top:1.1em; border-spacing:0; }
.zmd-slides-block table[data-metrics] :is(th,td) { background:none; border:0; padding:0 .8em; text-align:start; }
.zmd-slides-block table[data-metrics] :is(th,td):first-child { padding-inline-start:0; }
.zmd-slides-block table[data-metrics] :is(th,td):not(:first-child) { border-inline-start:1px solid var(--line); }
.zmd-slides-block table[data-metrics] th { color:var(--muted); font-size:1em; font-weight:500; padding-inline-start:1.5em; }
.zmd-slides-block table[data-metrics] td { padding-top:.16em; color:var(--heading); font-size:1.9em; font-weight:650; line-height:1.2; letter-spacing:-.025em; }
.zmd-slides-page[data-layout="quote"] .zmd-slides-blocks { padding-inline-start:1.6em; border-inline-start:.18em solid var(--accent); }
.zmd-slides-page:where([data-layout="quote"])[data-positioning="layout"] .zmd-slides-blocks:has(blockquote) { border:0; padding-inline-start:0; }
.zmd-slides-page[data-layout="quote"] [data-block-type="text"] { font:1.32em/1.5 var(--zmd-slide-heading-font,Georgia,serif); }
.zmd-slides-page[data-layout="quote"] [data-block-type="text"]:last-child:not(:first-child) { color:var(--muted); justify-self:end; font-size:.86em; }
/* Short academic pages share the same structure across editing and export.
   Keep the original blocks and list items available for editing and review. */
.zmd-slides-page[data-composition] .zmd-slides-blocks { align-content:safe center; gap:1.55em; }
.zmd-slides-page[data-composition] h2 { text-wrap:balance; line-height:1.21; }
.zmd-slides-page[data-composition="agenda"] .zmd-slides-blocks {
  grid-template-columns:minmax(0,1fr) minmax(0,1.55fr);
  align-items:start;
}
.zmd-slides-page[data-composition="agenda"] h2 { font-size:2.6em; }
.zmd-slides-page[data-composition="agenda"] ol {
  margin:0; padding:0; list-style-type:decimal-leading-zero; font-size:1.35em; font-weight:550;
}
.zmd-slides-page[data-composition="agenda"] li {
  margin:0; padding:.55em 0 .55em .7em; margin-inline-start:2em; border-bottom:1px solid var(--line);
}
.zmd-slides-page[data-composition="agenda"] li::marker { content:counter(list-item,decimal-leading-zero); font-size:.85em; font-weight:600; font-variant-numeric:tabular-nums; }
.zmd-slides-page[data-composition="comparison"] [data-block-type="text"] {
  border-top:2px solid var(--line); padding-top:.8em; font-size:1.18em;
}
.zmd-slides-page[data-composition="comparison"] [data-block-type="text"] strong { font-size:1.34em; color:var(--heading); }
.zmd-slides-page[data-composition="comparison"] li + li { margin-block-start:.52em; }
.zmd-slides-page:is([data-composition="comparison"],[data-composition="evidence"]) .zmd-slides-citation {
  display:inline-block; max-width:100%; box-sizing:border-box; overflow-wrap:anywhere; font-size:.74em; vertical-align:baseline;
}
.zmd-slides-page[data-composition="evidence"] .zmd-slides-blocks { row-gap:1.35em; }
.zmd-slides-page[data-composition="evidence"] [data-block-type="text"] > div {
  display:grid; grid-template-rows:auto 1fr auto; height:100%; gap:.62em;
  padding-inline-start:.82em; border-inline-start:2px solid var(--line);
}
.zmd-slides-page[data-composition="evidence"] p { margin:0; min-width:0; overflow-wrap:anywhere; }
.zmd-slides-page[data-composition="evidence"] p:nth-child(2) {
  font-size:1.2em; font-weight:450; line-height:1.42; text-wrap:balance; font-variant-numeric:tabular-nums;
}
.zmd-slides-page[data-composition="evidence"] p:nth-child(2) strong {
  display:inline-block; max-width:100%; vertical-align:baseline; font-weight:750; color:var(--accent);
}
.zmd-slides-page[data-composition="evidence"] :is(p:first-child strong,p:last-child em) {
  color:var(--muted); font-size:.85em; font-weight:500; font-style:normal;
}
.zmd-slides-page[data-composition="evidence"] .zmd-slides-block:last-child h2 {
  font:650 1.38em/1.38 var(--zmd-slide-body-font,system-ui); letter-spacing:0;
  background:var(--wash); padding:.58em .82em; border-radius:var(--zmd-slide-radius,6px);
}
.zmd-slides-page[data-composition="lead"] [data-block-type="text"] { font-size:1.42em; text-wrap:pretty; max-width:95%; }
.zmd-slides-page[data-composition="excerpt"] blockquote {
  background:transparent; border-radius:0; padding:.2em 0 .2em .82em;
  font:1.5em/1.55 var(--zmd-slide-heading-font,serif); margin-bottom:0;
}
.zmd-slides-page[data-composition="excerpt"] blockquote .zmd-slides-citation {
  font:500 .63em/1.5 var(--zmd-slide-body-font,system-ui); margin-inline-start:.35em; display:inline-block; max-width:100%; vertical-align:middle;
}
.zmd-slides-page[data-composition="excerpt"] blockquote + p {
  margin-top:1.75em; padding-top:.95em; border-top:1px solid var(--line); color:var(--muted);
}
.zmd-slides-page[data-composition="quote"] .zmd-slides-blocks:has(blockquote) {
  border:0; padding-inline:1.5em; gap:1.15em; max-width:none;
}
.zmd-slides-page[data-composition="quote"] blockquote {
  background:none; border:0; padding:0; font-size:1.45em; line-height:1.42; color:var(--heading); text-wrap:balance;
}
.zmd-slides-page[data-composition="quote"] .zmd-slides-blocks::before {
  content:"“"; font:700 5.6em/.64 Georgia,serif; height:.38em; color:var(--accent);
}
.zmd-slides-page[data-composition="quote"] [data-block-type="text"]:last-child:not(:first-child) {
  justify-self:start; font:1.04em/1.4 var(--zmd-slide-body-font,system-ui);
}
.zmd-slides-page:is([data-layout="two-column"],[data-layout="image-left"],[data-layout="image-right"]) .zmd-slides-blocks { grid-template-columns:minmax(0,var(--left-column,1fr)) minmax(0,var(--right-column,1fr)); }
.zmd-slides-page:is([data-layout="image-left"],[data-layout="image-right"]) .zmd-slides-blocks { align-content:stretch; gap:.72em 2.2em; }
.zmd-slides-page:is([data-layout="image-left"],[data-layout="image-right"]) [data-block-type="heading"] { grid-column:1/-1; }
.zmd-slides-figure-column,.zmd-slides-prose-column { display:grid; min-height:0; min-width:0; grid-row:-2; gap:.6em; }
.zmd-slides-figure-column { grid-column:1; grid-auto-rows:minmax(0,1fr); }
.zmd-slides-prose-column { grid-column:2; align-self:safe center; align-content:start; }
.zmd-slides-page[data-layout="image-right"] .zmd-slides-figure-column { grid-column:2; }
.zmd-slides-page[data-layout="image-right"] .zmd-slides-prose-column { grid-column:1; }
.zmd-slides-page[data-positioning="free"] .zmd-slides-block[data-placed] { position:absolute; overflow:visible; box-sizing:border-box; }
.zmd-slides-page[data-positioning="free"] :is(.zmd-slides-blocks,.zmd-slides-cover-content,.zmd-slides-figure-column,.zmd-slides-prose-column) { position:static; }
.zmd-slides-page .zmd-slides-drawing { position:absolute; inset:0; width:100%; height:100%; overflow:visible; pointer-events:none; }
.zmd-slides-drawing g { pointer-events:visiblePainted; }
.zmd-slides-overlay { position:absolute; box-sizing:border-box; overflow-wrap:anywhere; }
.zmd-slides-overlay p,.zmd-slides-overlay blockquote { margin:0; }
.zmd-slides-overlay img { width:100%; height:100%; object-fit:contain; }
.zmd-slides-overlay[data-overlay-type="citation-card"] { padding:.6em .85em; background:var(--wash); border-inline-start:.18em solid var(--accent); border-radius:var(--zmd-slide-radius,6px); }
.zmd-slides-overlay[data-overlay-type="citation-card"] a { color:var(--accent); font-size:.8em; }
.zmd-slides-overlay blockquote { margin-bottom:.45em; }
`;

export const reviewStyle = `
.zmd-slides-workspace { --chrome-line:color-mix(in srgb,CanvasText 17%,Canvas); color:CanvasText; background:Canvas; font:message-box; }
.zmd-slides-workspace [hidden] { display:none!important; }
.zmd-slides-workspace :is(button, select, summary, textarea):focus-visible { outline:2px solid Highlight; outline-offset:2px; }
.zmd-slides-workspace button { cursor:pointer; font:inherit; }
.zmd-slides-workspace button:disabled { cursor:default; }
.zmd-slides-history { width:min(420px,calc(100vw - 32px)); max-height:calc(100vh - 32px); }
.zmd-slides-history h2 { margin:0 0 16px; font-size:15px; }
.zmd-slides-history select { display:block; margin:0; box-sizing:border-box; width:100%; padding:6px; border:1px solid var(--zmd-board-border); border-radius:6px; background:var(--zmd-board-surface); color:inherit; font:inherit; }
.zmd-slides-history button { appearance:none; display:inline-flex; align-items:center; justify-content:center; margin:0; height:auto; min-height:32px; line-height:1.4; }
.zmd-slides-history-actions { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0; }
.zmd-slides-history p:empty { display:none; }
.zmd-slides-history footer { margin-top:16px; }
.zmd-slides-review { width:min(30vw,300px); box-sizing:border-box; flex-shrink:0; min-width:155px; overflow:auto; border-inline-start:1px solid var(--chrome-line); padding:10px; }
.zmd-slides-review article footer { display:flex;gap:6px;align-items:center;flex-wrap:wrap; }
.zmd-slides-review h2, .zmd-slides-review h3 { font-size:1em; margin:0 0 .55em; }
.zmd-slides-review article { margin-block:10px; padding-block-start:10px; border-block-start:1px solid var(--chrome-line); }
.zmd-slides-review :is(p,blockquote) { margin:.45em 0; overflow-wrap:anywhere; white-space:pre-wrap; }
.zmd-slides-review blockquote { padding-inline-start:7px; border-inline-start:2px solid #db9e4d; }
.zmd-slides-review textarea { box-sizing:border-box; width:100%; min-height:5em; resize:vertical; margin-block:6px; font:inherit; }
.zmd-slides-workspace > [role="alert"]:not([hidden]) { position:absolute; inset-inline:0; bottom:0; background:Canvas; padding:8px; }
`;
