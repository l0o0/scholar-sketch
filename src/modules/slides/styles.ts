export const slideLayout = `
.zmd-slides-page { color: #172239; background: #fbfcff; font-family: system-ui, sans-serif; font-size: 1em; line-height: 1.36; box-sizing: border-box; }
.zmd-slides-blocks { display: grid; gap: .8em; align-content: start; }
.zmd-slides-page[data-layout="title"] .zmd-slides-blocks, .zmd-slides-page[data-layout="section"] .zmd-slides-blocks { align-content: center; min-height: 100%; }
.zmd-slides-page[data-layout="two-column"] .zmd-slides-blocks { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 1.5em; }
.zmd-slides-page[data-layout="two-column"] [data-block-type="heading"] { grid-column: 1 / -1; }
.zmd-slides-block { min-width: 0; overflow-wrap: anywhere; }
.zmd-slides-block h2 { margin: 0; color: #182544; font-size: 1.85em; line-height: 1.16; letter-spacing: -.025em; }
.zmd-slides-page[data-layout="title"] h2 { font-size: 2.65em; }
.zmd-slides-page[data-layout="section"] h2 { font-size: 2.2em; }
.zmd-slides-block :is(p, ul, ol, pre, blockquote) { margin: 0 0 .55em; }
.zmd-slides-block :is(p, ul, ol, pre, blockquote):last-child { margin-bottom: 0; }
.zmd-slides-block :is(ul, ol) { padding-inline-start: 1.3em; }
.zmd-slides-block pre { white-space: pre-wrap; }
.zmd-slides-block blockquote { border-inline-start: .18em solid #98aed1; padding-inline-start: .65em; }
.zmd-slides-block hr { border: 0; border-top: 1px solid #c8d5e7; }
.zmd-slides-block a, .zmd-slides-citation { color: #25549a; text-decoration: underline; }
.zmd-slides-citation { padding: 0; border: 0; background: transparent; font: inherit; }
.zmd-slides-figure { margin: 0; }
.zmd-slides-figure img { max-width: 100%; max-height: var(--slide-image-height, 260px); object-fit: contain; display: block; margin-inline: auto; }
.zmd-slides-figure figcaption { text-align: center; margin-block-start: .35em; font-size: .8em; }
.zmd-slides-missing { color: #ac2933; text-decoration: underline dotted; }
`;

export const viewStyle = `
.zmd-slides-view {
  display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; min-height: 0; height: 100%;
  box-sizing: border-box; padding: 12px 16px; gap: 8px; background: Canvas; color: CanvasText;
  font: message-box;
}
.zmd-slides-toolbar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.zmd-slides-toolbar h1 { flex: 1 1 10em; margin: 0; font-size: 1.2em; overflow-wrap: anywhere; }
.zmd-slides-view button { cursor: pointer; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); color: inherit; border-radius: 5px; background: transparent; font: inherit; padding: 4px 7px; }
.zmd-slides-view button:disabled { opacity: .48; cursor: default; }
.zmd-slides-view button:hover:not(:disabled) { background: color-mix(in srgb, currentColor 8%, transparent); }
.zmd-slides-view button:focus-visible, .zmd-slides-view [tabindex]:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.zmd-slides-view [hidden] { display: none !important; }
.zmd-slides-view [role="status"]:empty { display: none; }
.zmd-slides-view [role="status"] { min-height: 1em; padding: 4px; }
.zmd-slides-view [role="status"] button { margin-inline-start: 8px; }
.zmd-slides-main { display: grid; grid-template-columns: minmax(0, 1fr) auto; min-width: 0; min-height: 0; gap: 12px; }
.zmd-slides-stage { overflow: auto; min-width: 0; min-height: 0; padding: 16px; background: color-mix(in srgb, CanvasText 6%, Canvas); border-radius: 8px; }
.zmd-slides-stage .zmd-slides-page { min-height: min(56.25vw, 420px); max-width: 1080px; margin-inline: auto; padding: clamp(20px, 4vw, 48px); font-size: clamp(15px, 1.8vw, 22px); box-shadow: 0 1px 8px #0002; border-radius: 4px; }
.zmd-slides-stage [data-layout="title"] .zmd-slides-blocks, .zmd-slides-stage [data-layout="section"] .zmd-slides-blocks { min-height: 300px; }
.zmd-slides-view:not(.review-open) .zmd-slides-block-comment { display: none; }
.zmd-slides-stage .zmd-slides-block > button { margin-block-start: 5px; font-size: .65em; color: #25549a; }
.zmd-slides-stage .zmd-slides-citation { padding: 0; border: 0; color: #25549a; }
.zmd-slides-stage .zmd-slides-block[data-reviewed] { box-shadow: -3px 0 0 #db9e4d; padding-inline-start: 7px; }
.zmd-slides-footer, .zmd-slides-review article footer { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.zmd-slides-footer > span { min-width: 6ch; text-align: center; font-variant-numeric: tabular-nums; }
.zmd-slides-footer details { min-width: 0; flex: 1; max-height: 180px; overflow: auto; }
.zmd-slides-footer summary { cursor: pointer; }
.zmd-slides-review { width: min(30vw, 300px); min-width: 155px; overflow: auto; border-inline-start: 1px solid color-mix(in srgb, CanvasText 15%, transparent); padding-inline-start: 12px; }
.zmd-slides-review h2, .zmd-slides-review h3 { font-size: 1em; margin: 0 0 .55em; }
.zmd-slides-review article { margin-block: 10px; padding-block-start: 10px; border-block-start: 1px solid color-mix(in srgb, CanvasText 15%, transparent); }
.zmd-slides-review :is(p, blockquote) { margin: .45em 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.zmd-slides-review blockquote { padding-inline-start: 7px; border-inline-start: 2px solid #db9e4d; }
.zmd-slides-review textarea { box-sizing: border-box; width: 100%; min-height: 5em; resize: vertical; margin-block: 6px; font: inherit; }
.zmd-slides-review [role="status"] { color: inherit; }

.zmd-slides-view:fullscreen {
  grid-template-rows: minmax(0, 1fr) auto; color: #edf0f5; background: #131821;
}
.zmd-slides-view:fullscreen > :is(header, [role="status"]), .zmd-slides-view:fullscreen :is(.zmd-slides-review, .zmd-slides-block-comment) { display: none; }
.zmd-slides-view:fullscreen .zmd-slides-main { grid-template-columns: minmax(0, 1fr); }
.zmd-slides-view:fullscreen .zmd-slides-stage { container-type: size; display: grid; align-items: safe center; background: transparent; }
.zmd-slides-view:fullscreen .zmd-slides-page {
  --slide-image-height: min(38cqh, 34cqw);
  width: min(100cqw, 177.78cqh); max-width: none; min-height: min(100cqh, 56.25cqw);
  padding: clamp(20px, 4cqw, 100px); font-size: clamp(15px, min(2.25cqw, 4cqh), 54px);
}
.zmd-slides-view:fullscreen .zmd-slides-blocks { min-height: unset; }
.zmd-slides-view:fullscreen .zmd-slides-footer details { max-height: min(24vh, 180px); }
`;
