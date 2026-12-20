import { calloutCss } from "./callout-syntax";
import { noteEmbedCss } from "./note-embeds";
import { tagCss } from "./tag-syntax";
import { CODE_FONT_FAMILY } from "../../ui/theme";
import { DEFAULT_MARKDOWN_STYLE } from "./style-presets";

/** Text rules for rendered Markdown. */
export function markdownProseCss(scope: string): string {
  return `
${scope} h1,
${scope} h2,
${scope} h3,
${scope} h4,
${scope} h5,
${scope} h6 {
  margin-top: 1.4em;
  margin-bottom: 0.45em;
  line-height: 1.3;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--zmd-style-heading, var(--zmd-text));
}
${DEFAULT_MARKDOWN_STYLE.headings
  .map((heading, index) => {
    const level = index + 1;
    return `
${scope} h${level} {
  font-size: var(--zmd-style-h${level}-size, ${heading.size}em);
  font-weight: var(--zmd-style-h${level}-weight, ${heading.weight});
  margin-top: var(--zmd-style-h${level}-before, ${heading.before}em);
  margin-bottom: var(--zmd-style-h${level}-after, ${heading.after}em);
}`;
  })
  .join("\n")}
${scope} p { margin: 0 0 var(--zmd-style-paragraph-spacing, 1em); }
${scope} a,
${scope} .zmd-wikilink {
  color: var(--zmd-style-link, var(--zmd-accent));
  text-decoration-line: underline;
  text-decoration-color: color-mix(in srgb, currentColor 42%, transparent);
  text-decoration-thickness: 1px;
  text-underline-offset: 0.18em;
}
${scope} a:hover { text-decoration-color: currentColor; }
${scope} ul,
${scope} ol {
  padding-inline-start: 1.55em;
  margin: 0 0 var(--zmd-style-paragraph-spacing, 1em);
}
${scope} :is(ul, ol) :is(ul, ol) { margin-block: 0.25em; }
${scope} li { margin: 0.25em 0; }
${scope} li::marker { color: color-mix(in srgb, currentColor 68%, transparent); }
${scope} li > p:last-child { margin-block-end: 0; }
${scope} pre {
  color: var(--zmd-style-code-text, inherit);
  background: var(--zmd-style-code-background, var(--zmd-surface-2));
  border: 1px solid var(--zmd-style-code-border, var(--zmd-border));
  margin-block: var(--zmd-style-paragraph-spacing, 1em);
  padding: 0.85em 1.1em;
  border-radius: 6px;
  overflow: auto;
  font-size: max(13px, 0.94em);
  line-height: 1.65;
  tab-size: 4;
  font-variant-ligatures: none;
}
${scope} code {
  font-family: ${CODE_FONT_FAMILY};
  font-size: 0.9em;
}
${scope} pre > code {
  font-size: inherit;
}
${scope} :not(pre) > code {
  background: var(--zmd-style-code-background, var(--zmd-accent-soft));
  color: var(--zmd-style-code-text, var(--zmd-accent-hover));
  padding: 0.1em 0.32em;
  border-radius: 4px;
}
${scope} sup,
${scope} sub {
  font-size: 0.75em;
  line-height: 0;
}
${scope} mark {
  background: color-mix(in srgb, var(--zmd-style-accent, #facc15) 30%, transparent);
  color: inherit;
}
${scope} kbd {
  font-family: ${CODE_FONT_FAMILY};
  font-size: 0.85em;
  border: 1px solid currentColor;
  border-radius: 3px;
  padding: 0.05em 0.3em;
}
${scope} .hljs-comment,
${scope} .hljs-quote {
  color: var(--zmd-code-comment);
}
${scope} .hljs-keyword,
${scope} .hljs-selector-tag,
${scope} .hljs-operator {
  color: var(--zmd-code-keyword);
}
${scope} .hljs-string,
${scope} .hljs-regexp,
${scope} .hljs-addition {
  color: var(--zmd-code-string);
}
${scope} .hljs-number,
${scope} .hljs-literal {
  color: var(--zmd-code-number);
}
${scope} .hljs-title,
${scope} .hljs-section {
  color: var(--zmd-code-function);
}
${scope} .hljs-variable,
${scope} .hljs-property,
${scope} .hljs-attr {
  color: var(--zmd-code-variable);
}
${scope} .hljs-name,
${scope} .hljs-tag {
  color: var(--zmd-code-tag);
}
${scope} .hljs-punctuation {
  color: var(--zmd-code-punctuation);
}
${scope} .hljs-deletion {
  color: var(--zmd-code-invalid);
}
${scope} blockquote {
  margin: var(--zmd-style-paragraph-spacing, 1em) 0;
  padding: 0.5em 1em;
  border-inline-start: 2px solid var(--zmd-style-quote-border, var(--zmd-accent));
  color: var(--zmd-style-text, var(--zmd-text-muted));
  background: var(--zmd-style-quote-background, var(--zmd-accent-soft));
  border-start-end-radius: 5px;
  border-end-end-radius: 5px;
}
${scope} blockquote > :first-child { margin-block-start: 0; }
${scope} blockquote > :last-child { margin-block-end: 0; }
${scope} hr.footnotes-sep {
  margin: 2em 0 0.85em;
  width: 4em;
}
${scope} .footnotes {
  font-size: 0.9em;
  line-height: 1.6;
}
${scope} .footnotes li + li { margin-block-start: 0.55em; }
${scope} .footnote-ref a, ${scope} .footnote-backref { text-decoration: none; }
${scope} a:focus-visible {
  outline: 2px solid var(--zmd-style-accent, var(--zmd-accent));
  outline-offset: 2px;
}
${scope} hr {
  border: none;
  border-top: 1px solid var(--zmd-border);
  margin: 1.6em 0;
}
${scope} .zmd-reading-table {
  margin-block: 1.35em;
}
@media screen {
  ${scope} .zmd-reading-table {
    max-inline-size: 100%;
    overflow-x: auto;
  }
  ${scope} p.katex-block { overflow-x: auto; padding-block: 0.25em; }
  ${scope} p.katex-block > .katex {
    display: block;
    inline-size: max-content;
    min-inline-size: 100%;
  }
  ${scope} .zmd-reading-table :is(th, td) {
    min-inline-size: 4em;
    overflow-wrap: break-word;
  }
}
${scope} table {
  border-collapse: collapse;
  width: 100%;
  font-size: 0.94em;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
}
${scope} caption {
  padding-block-end: 0.55em;
  text-align: start;
  font-weight: 600;
}
${scope} th,
${scope} td {
  border: 0;
  border-bottom: 1px solid var(--zmd-style-table-border, var(--zmd-border));
  padding: 0.55em 0;
  padding-inline-end: 1.2em;
  vertical-align: top;
}
${scope} th {
  text-align: start;
  background: var(--zmd-style-table-header, var(--zmd-surface-2));
  font-weight: 600;
}
@media print {
  ${scope} :is(th, td) { padding-inline-end: 0.55em; }
}
${scope} img {
  max-width: 100%;
  height: auto;
  object-fit: contain;
  border-radius: 8px;
}
${scope} > :first-child { margin-block-start: 0; }
${scope} > :last-child { margin-block-end: 0; }
${noteEmbedCss(scope)}
${calloutCss(scope)}
${tagCss(scope)}
`.trim();
}
