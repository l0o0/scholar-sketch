// @ts-check Let TS check this config file

import zotero from "@zotero-plugin/eslint-config";

// Iframe packages run without Zotero. test/iframe-bundle-isolation.test.ts
// checks the built output; these rules stop direct imports earlier.
const hostRuntime = {
  regex: "(^|/)src/(addon|hooks|index|utils/(locale|ztoolkit|prefs|shutdown))$",
  message: "Iframe packages must not import Zotero host runtime modules.",
};
const whiteboardInternals = {
  regex: "(^|/)whiteboard/src/(?!chrome$|chrome/controls\\.css$)",
  message:
    "Slides may reuse whiteboard controls only through whiteboard/src/chrome.",
};

export default zotero({
  overrides: [
    {
      files: ["**/*.ts"],
      rules: {
        // We disable this rule here because the template
        // contains some unused examples and variables
        "@typescript-eslint/no-unused-vars": "off",
      },
    },
    {
      files: ["packages/*/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-imports": ["error", { patterns: [hostRuntime] }],
      },
    },
    {
      files: ["packages/slides/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-imports": [
          "error",
          { patterns: [hostRuntime, whiteboardInternals] },
        ],
      },
    },
  ],
});
