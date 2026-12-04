import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const renderer = createRequire(require.resolve("@mdit/plugin-katex"));
const dist = dirname(renderer.resolve("katex"));
const css = readFileSync(join(dist, "katex.min.css"), "utf8");
// One stylesheet works inside an isolated iframe, a Zotero print browser and
// exported page images, including when the host has no network or font cache.
const license = readFileSync(join(dist, "..", "LICENSE"), "utf8");
export const slidesMathCss =
  "/*!" +
  license +
  "*/\n" +
  css
    .replace(
      /src:url\((fonts\/[\w-]+\.woff2)\) format\(["']?woff2["']?\)/g,
      (_match, filename) =>
        `src:url(data:font/woff2;base64,${readFileSync(join(dist, filename)).toString("base64")}) format("woff2")`,
    )
    .replace(/,url\(fonts\/[^)]+\) format\([^)]+\)/g, "");
