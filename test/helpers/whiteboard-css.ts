import { readFileSync } from "node:fs";

// The DOM fixtures inject a style element, so resolve the same local imports as the bundle.
function readStylesheet(url: URL): string {
  return readFileSync(url, "utf8").replace(
    /@import "([^"]+)";/g,
    (_, path: string) => readStylesheet(new URL(path, url)),
  );
}

export const whiteboardCss = readStylesheet(
  new URL(
    "../../packages/whiteboard/src/whiteboard/board.css",
    import.meta.url,
  ),
);
