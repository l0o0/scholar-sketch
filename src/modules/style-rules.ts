export type StyleCssIssueCode =
  | "syntax"
  | "selector"
  | "property"
  | "value"
  | "variable"
  | "at-rule"
  | "limit";
export interface StyleCssIssue {
  line: number;
  code: StyleCssIssueCode;
  detail?: string;
  message: string;
}
export type CssDeclaration = { property: string; value: string; line: number };

/** This grammar consumes the entire input; unsupported CSS is never silently dropped. */
export function parseStyleRules<T extends object>(
  css: string,
  resolve: (selector: string) => T | undefined,
  limit: number,
): (T & { declarations: CssDeclaration[] })[] {
  let pos = 0;
  let line = 1;
  const rules: (T & { declarations: CssDeclaration[] })[] = [];
  const fail = (code: StyleCssIssueCode, detail: string, at = line): never => {
    throw {
      line: at,
      code,
      detail: detail.slice(0, 120),
      message: `${code}: ${detail}`,
    } satisfies StyleCssIssue;
  };
  const advance = () => {
    if (css[pos++] === "\n") line++;
  };
  const trivia = () => {
    while (pos < css.length) {
      if (/\s/.test(css[pos])) {
        advance();
        continue;
      }
      if (css.slice(pos, pos + 2) !== "/*") break;
      const start = line;
      advance();
      advance();
      while (pos < css.length && css.slice(pos, pos + 2) !== "*/") advance();
      if (pos === css.length) fail("syntax", "/*", start);
      advance();
      advance();
    }
  };
  while (pos < css.length) {
    trivia();
    if (pos === css.length) break;
    if (css[pos] === "@")
      fail("at-rule", css.slice(pos).match(/^@[-\w]+/)?.[0] ?? "@");
    const selectorLine = line;
    let selector = "";
    while (pos < css.length && css[pos] !== "{") {
      if (css[pos] === "}" || css[pos] === ";" || css[pos] === "\0")
        fail("syntax", css[pos]);
      if (css.slice(pos, pos + 2) === "/*") {
        trivia();
        selector += " ";
      } else {
        selector += css[pos];
        advance();
      }
    }
    if (pos === css.length) fail("syntax", selector.trim(), selectorLine);
    advance();
    const selectors = selector.split(",").map((part) => {
      const scope = resolve(part.trim());
      if (!scope) return fail("selector", part.trim(), selectorLine);
      return scope;
    });
    const declarations: CssDeclaration[] = [];
    let closed = false;
    while (pos < css.length) {
      trivia();
      if (css[pos] === "}") {
        advance();
        closed = true;
        break;
      }
      const declarationLine = line;
      const propertyStart = pos;
      while (pos < css.length && /[-a-zA-Z0-9]/.test(css[pos])) advance();
      const property = css.slice(propertyStart, pos);
      trivia();
      if (!property || css[pos] !== ":")
        fail("syntax", property || css[pos] || "}", declarationLine);
      advance();
      let value = "";
      let quote = "";
      let parentheses = 0;
      while (pos < css.length) {
        const char = css[pos];
        if (quote) {
          if (char === "\\") fail("value", "\\", declarationLine);
          value += char;
          advance();
          if (char === quote) quote = "";
          continue;
        }
        if (char === '"' || char === "'") {
          quote = char;
          value += char;
          advance();
          continue;
        }
        if (css.slice(pos, pos + 2) === "/*") {
          trivia();
          value += " ";
          continue;
        }
        if (char === "{") fail("syntax", "{", declarationLine);
        if (char === "(") parentheses++;
        if (char === ")" && --parentheses < 0)
          fail("syntax", ")", declarationLine);
        if (char === ";" || char === "}") {
          if (parentheses) fail("syntax", "(", declarationLine);
          break;
        }
        value += char;
        advance();
      }
      if (quote || parentheses || !value.trim())
        fail("syntax", value.trim(), declarationLine);
      declarations.push({
        property,
        value: value.trim(),
        line: declarationLine,
      });
      if (css[pos] === ";") advance();
    }
    if (!closed) fail("syntax", "{", selectorLine);
    for (const scope of selectors) rules.push({ ...scope, declarations });
    if (rules.length > limit) fail("limit", String(limit));
  }
  return rules;
}
