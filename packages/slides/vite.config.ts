import { defineConfig } from "vite";
import { slidesMathCss } from "../../scripts/slides-math-css.mjs";
export default defineConfig({
  define: { __SLIDES_MATH_CSS__: JSON.stringify(slidesMathCss) },
  esbuild: { jsx: "automatic" },
  build: { outDir: "build" },
  base: "./",
});
