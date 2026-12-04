export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;

export const slideLayout = `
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
.zmd-slides-block table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; font-size:.92em; }
.zmd-slides-block :is(th,td) { padding:.38em .75em; border-bottom:1px solid var(--line); text-align:start; }
.zmd-slides-block th { background:var(--wash); color:var(--heading); line-height:1.26; }
.zmd-slides-block [data-numeric] { text-align:end; }
.zmd-slides-block a { color:var(--accent); text-underline-offset:.16em; }
.zmd-slides-block .zmd-slides-citation { display:inline; padding:.08em .38em; color:var(--accent); background:var(--wash); border:0; border-radius:.3em; font:inherit; font-size:.86em; text-decoration:none; }
.zmd-slides-block .zmd-slides-citation:hover { background:color-mix(in srgb,var(--accent) 15%,var(--paper)); text-decoration:underline; }
.zmd-slides-missing { color:#b03f32; text-decoration:underline dotted; }
.zmd-slides-page-footer { display:flex; justify-content:space-between; gap:2em; align-items:end; min-width:0; height:2.3em; font-size:.62em; color:var(--muted); font-variant-numeric:tabular-nums; }
.zmd-slides-page-footer > span:first-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.zmd-slides-page[data-slide-footer="hide"] .zmd-slides-page-footer { display:none; }
.zmd-slides-progress { display:none; position:absolute; inset-inline-start:0; bottom:0; height:2px; background:var(--accent); }
.zmd-slides-page[data-slide-progress="show"] .zmd-slides-progress { display:block; }
`;

export const viewStyle = `
.zmd-slides-view {
  --chrome-line:color-mix(in srgb,CanvasText 17%,Canvas); --chrome-wash:color-mix(in srgb,CanvasText 6%,Canvas);
  height:100%; min-height:0; min-width:0; position:relative; box-sizing:border-box;
  display:grid; grid-template: "toolbar" auto "notice" auto "overflow" auto "work" minmax(0,1fr) "notes" auto "footer" auto / minmax(0,1fr);
  color:CanvasText; background:Canvas; font:message-box;
}
.zmd-slides-toolbar { grid-area:toolbar; display:flex; align-items:center; gap:4px; flex-wrap:wrap; padding:8px 12px; border-bottom:1px solid var(--chrome-line); }
.zmd-slides-toolbar h1 { flex:1 1 8em; min-width:0; margin:0 8px; font-size:1.06em; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.zmd-slides-view button, .zmd-slides-tool-menu > summary { cursor:pointer; border:1px solid transparent; color:inherit; border-radius:6px; background:transparent; font:inherit; padding:5px 8px; }
.zmd-slides-view button:disabled { opacity:.48; cursor:default; }
.zmd-slides-view button:hover:not(:disabled), .zmd-slides-tool-menu > summary:hover, .zmd-slides-view button[aria-expanded="true"] { background:var(--chrome-wash); }
.zmd-slides-view :is(a,button,summary,select,[tabindex]):focus-visible { outline:2px solid Highlight; outline-offset:2px; }
.zmd-slides-view [hidden] { display:none !important; }
.zmd-slides-view > [role="status"] { grid-area:notice; margin:0; padding:4px 16px; }
.zmd-slides-view > .zmd-slides-overflow-message { grid-area:overflow; border-inline-start:3px solid #a65e14; }
.zmd-slides-view [role="status"]:empty { display:none; }
.zmd-slides-view [role="status"] button { margin-inline-start:8px; }
.zmd-slides-tool-menu { position:relative; z-index:2; }
.zmd-slides-tool-menu[open] { z-index:5; }
.zmd-slides-tool-menu > summary { list-style:none; }
.zmd-slides-tool-menu > summary::after { content:"⌄"; margin-inline-start:4px; }
.zmd-slides-tool-menu > div, .zmd-slides-history[open] { background:Canvas; color:CanvasText; border:1px solid var(--chrome-line); border-radius:8px; box-shadow:0 6px 22px #0002; }
.zmd-slides-tool-menu > div { position:absolute; right:0; min-width:190px; padding:6px; display:grid; gap:3px; }
.zmd-slides-tool-menu button { text-align:start; }
.zmd-slides-tool-menu select { font:inherit; max-width:100%; }
.zmd-slides-main { --slides-rail-width:152px; grid-area:work; display:flex; min-height:0; min-width:0; overflow:hidden; }
.zmd-slides-stage { display:grid; align-items:safe center; position:relative; flex:1 1 0; min-width:0; min-height:0; overflow:auto; overscroll-behavior:contain; background:color-mix(in srgb,CanvasText 9%,Canvas); }
.zmd-slides-sheet-space { position:relative; margin:auto; overflow:clip; box-shadow:0 2px 10px #0002; }
.zmd-slides-stage .zmd-slides-page { position:absolute; top:0; left:0; transform-origin:top left; }
.zmd-slides-view:not(:fullscreen) .zmd-slides-page-footer { visibility:hidden; }
.zmd-slides-stage .zmd-slides-page[data-overflow] { outline:2px dashed #af762c; outline-offset:-2px; }
.zmd-slides-rail, .zmd-slides-grid { box-sizing:border-box; overflow:auto; padding:10px; }
.zmd-slides-rail { position:relative; flex:0 0 var(--slides-rail-width); width:var(--slides-rail-width); border-inline-end:1px solid var(--chrome-line); }
.zmd-slides-grid { flex:1; display:grid; grid-template-columns:repeat(auto-fill,minmax(min(190px,100%),1fr)); align-content:start; gap:14px; background:var(--chrome-wash); padding:18px; }
.zmd-slides-view .zmd-slides-rail button, .zmd-slides-view .zmd-slides-grid button { background:Canvas; border:1px solid var(--chrome-line); border-radius:5px; aspect-ratio:16/9; width:100%; display:flex; position:relative; flex-direction:column; gap:5px; align-items:start; text-align:start; overflow:hidden; padding:8px 10px; }
.zmd-slides-rail button + button { margin-top:8px; }
.zmd-slides-view :is(.zmd-slides-rail,.zmd-slides-grid) [aria-current="page"] { border-color:Highlight; box-shadow:inset 3px 0 Highlight; }
.zmd-slides-view :is(.zmd-slides-rail,.zmd-slides-grid) button[data-layout="title"] strong { border-inline-start:2px solid currentColor; padding-inline-start:6px; }
.zmd-slides-view :is(.zmd-slides-rail,.zmd-slides-grid) button[data-layout="section"] { background:CanvasText; color:Canvas; }
.zmd-slides-view :is(.zmd-slides-rail,.zmd-slides-grid) button[data-layout="two-column"]::before { content:""; position:absolute; inset-inline-end:10px; bottom:8px; width:5px; height:7px; border-inline:2px solid currentColor; opacity:.45; }
.zmd-slides-nav-number { font-size:.8em; opacity:.75; font-variant-numeric:tabular-nums; }
.zmd-slides-nav-excerpt, .zmd-slides-rail strong { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.zmd-slides-nav-count { position:absolute; inset-block-start:5px; inset-inline-end:6px; background:#f6dc96; color:#563813; border-radius:12px; padding:0 4px; font-size:.78em; }
.zmd-slides-main.overview-open .zmd-slides-rail { display:none; }
.zmd-slides-view:not(.review-open) .zmd-slides-block-comment { display:none; }
.zmd-slides-stage .zmd-slides-block[data-reviewed] { box-shadow:-3px 0 #bd8434; }
.zmd-slides-view .zmd-slides-stage .zmd-slides-block-comment { position:absolute; top:min(0px,calc(100% - 27px)); inset-inline-start:calc(100% + 5px + var(--slide-review-extra-width,0px)); opacity:.28; font-size:0; padding:0; height:27px; width:27px; border:1px solid var(--line); border-radius:50%; background:var(--paper); color:var(--accent); }
.zmd-slides-view .zmd-slides-stage .zmd-slides-block-comment[data-review-before] { inset-inline-start:auto; inset-inline-end:calc(100% + 5px); }
.zmd-slides-block-comment::before { content:"+"; font:600 19px/1 system-ui; }
.zmd-slides-view .zmd-slides-block:is(:hover,:focus-within,[data-reviewed]) .zmd-slides-block-comment { opacity:1; }
.zmd-slides-footer { grid-area:footer; justify-self:center; display:flex; align-items:center; gap:4px; padding:3px; margin:5px; border:1px solid var(--chrome-line); border-radius:18px; background:Canvas; color:CanvasText; }
.zmd-slides-footer > span { min-width:6ch; text-align:center; font-variant-numeric:tabular-nums; }
.zmd-slides-footer button[aria-expanded]::after { content:""; display:inline-block; vertical-align:super; width:4px; height:4px; margin-inline-start:3px; background:Highlight; border-radius:50%; }
.zmd-slides-notes { grid-area:notes; overflow:auto; max-height:25vh; padding:10px 24px; border-block:1px solid var(--chrome-line); }
.zmd-slides-notes p { margin:.25em 0; }
.zmd-slides-review { width:min(30vw,300px); box-sizing:border-box; flex-shrink:0; min-width:155px; overflow:auto; border-inline-start:1px solid var(--chrome-line); padding:10px; }
.zmd-slides-review article footer { display:flex;gap:6px;align-items:center;flex-wrap:wrap; }
.zmd-slides-review h2, .zmd-slides-review h3 { font-size:1em; margin:0 0 .55em; }
.zmd-slides-review article { margin-block:10px; padding-block-start:10px; border-block-start:1px solid var(--chrome-line); }
.zmd-slides-review :is(p,blockquote) { margin:.45em 0; overflow-wrap:anywhere; white-space:pre-wrap; }
.zmd-slides-review blockquote { padding-inline-start:7px; border-inline-start:2px solid #db9e4d; }
.zmd-slides-review textarea { box-sizing:border-box; width:100%; min-height:5em; resize:vertical; margin-block:6px; font:inherit; }
.zmd-slides-view:fullscreen { background:#11151b; }
.zmd-slides-view:fullscreen > [role="status"] { display:none; }
.zmd-slides-view:fullscreen .zmd-slides-page[data-overflow] { outline:0; }
.zmd-slides-view:fullscreen > .zmd-slides-toolbar, .zmd-slides-view:fullscreen :is(.zmd-slides-review,.zmd-slides-rail,.zmd-slides-block-comment) { display:none; }
.zmd-slides-view:fullscreen .zmd-slides-stage { background:#11151b; }
.zmd-slides-view:fullscreen .zmd-slides-footer { position:absolute; z-index:3; bottom:12px; justify-self:center; transition:opacity .16s; }
.zmd-slides-view:fullscreen .zmd-slides-notes { z-index:2; color:CanvasText; background:Canvas; padding-bottom:52px; }
.zmd-slides-view:fullscreen.controls-idle .zmd-slides-footer:not(:focus-within):not(:hover) { opacity:0; pointer-events:none; }
@media (prefers-reduced-motion:no-preference) {
  .zmd-slides-view:fullscreen .zmd-slides-sheet-space { animation:zmd-slide-appear .12s ease-out; }
  @keyframes zmd-slide-appear { from {opacity:.65} to {opacity:1} }
}
@media (prefers-reduced-motion:reduce) { .zmd-slides-view:fullscreen .zmd-slides-footer { transition:none; } }
`;
