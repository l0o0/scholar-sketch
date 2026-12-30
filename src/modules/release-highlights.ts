import { version } from "../../package.json";
import type { FluentMessageId } from "../../typings/i10n";

export interface ReleaseHighlights {
  version: string;
  /** The first introduction includes useful features from earlier releases. */
  overview?: boolean;
  migration?: boolean;
  features: Array<{ title: FluentMessageId; body: FluentMessageId }>;
}

/**
 * Add the release being published here when changing package.json's version.
 * Keep these concise; the complete release notes live on GitHub. The release
 * coverage test prevents a version bump from silently reusing old highlights.
 */
export const RELEASE_HIGHLIGHTS: readonly ReleaseHighlights[] = [
  {
    version: "0.3.0",
    features: [
      {
        title: "feature-updates-id-fixed-title",
        body: "feature-updates-id-fixed-body",
      },
    ],
  },
  {
    version: "0.2.38",
    migration: true,
    features: [
      {
        title: "feature-updates-id-change-title",
        body: "feature-updates-id-change-body",
      },
      {
        title: "feature-updates-reinstall-title",
        body: "feature-updates-reinstall-body",
      },
    ],
  },
  {
    version: "0.2.37",
    features: [
      {
        title: "feature-updates-inline-math-title",
        body: "feature-updates-inline-math-body",
      },
      {
        title: "feature-updates-unified-settings-title",
        body: "feature-updates-unified-settings-body",
      },
      {
        title: "feature-updates-mcp-setup-title",
        body: "feature-updates-mcp-setup-body",
      },
    ],
  },
  {
    version: "0.2.36",
    features: [
      {
        title: "feature-updates-agent-task-title",
        body: "feature-updates-agent-task-body",
      },
      {
        title: "feature-updates-reference-location-title",
        body: "feature-updates-reference-location-body",
      },
      {
        title: "feature-updates-frame-details-title",
        body: "feature-updates-frame-details-body",
      },
    ],
  },
  {
    version: "0.2.35",
    features: [
      {
        title: "feature-updates-note-slides-title",
        body: "feature-updates-note-slides-body",
      },
      {
        title: "feature-updates-present-frame-title",
        body: "feature-updates-present-frame-body",
      },
      {
        title: "feature-updates-live-agent-title",
        body: "feature-updates-live-agent-body",
      },
    ],
  },
  {
    version: "0.2.34",
    features: [
      {
        title: "feature-updates-reader-notes-title",
        body: "feature-updates-reader-notes-body",
      },
      {
        title: "feature-updates-save-pdf-title",
        body: "feature-updates-save-pdf-body",
      },
    ],
  },
  {
    version: "0.2.33",
    features: [
      {
        title: "feature-updates-canvas-asset-migration-title",
        body: "feature-updates-canvas-asset-migration-body",
      },
      {
        title: "feature-updates-manuscript-collaboration-title",
        body: "feature-updates-manuscript-collaboration-body",
      },
      {
        title: "feature-updates-slide-decks-title",
        body: "feature-updates-slide-decks-body",
      },
      {
        title: "feature-updates-local-mcp-title",
        body: "feature-updates-local-mcp-body",
      },
    ],
  },
  {
    version: "0.2.32",
    features: [
      {
        title: "feature-updates-canvas-asset-migration-title",
        body: "feature-updates-canvas-asset-migration-body",
      },
    ],
  },
  {
    version: "0.2.31",
    features: [
      {
        title: "feature-updates-canvas-compatibility-title",
        body: "feature-updates-canvas-compatibility-body",
      },
      {
        title: "feature-updates-markdown-review-title",
        body: "feature-updates-markdown-review-body",
      },
      {
        title: "feature-updates-slide-decks-title",
        body: "feature-updates-slide-decks-body",
      },
      {
        title: "feature-updates-local-mcp-title",
        body: "feature-updates-local-mcp-body",
      },
    ],
  },
  {
    version: "0.2.30",
    features: [
      {
        title: "feature-updates-russian-locale-title",
        body: "feature-updates-russian-locale-body",
      },
    ],
  },
  {
    version: "0.2.29",
    features: [
      {
        title: "feature-updates-pdf-excerpts-title",
        body: "feature-updates-pdf-excerpts-body",
      },
      {
        title: "feature-updates-annotation-insert-title",
        body: "feature-updates-annotation-insert-body",
      },
      {
        title: "feature-updates-annotation-hover-title",
        body: "feature-updates-annotation-hover-body",
      },
      {
        title: "feature-updates-custom-shortcuts-title",
        body: "feature-updates-custom-shortcuts-body",
      },
    ],
  },
  {
    version: "0.2.28",
    features: [
      {
        title: "feature-updates-style-presets-title",
        body: "feature-updates-style-presets-body",
      },
      {
        title: "feature-updates-garden-feedback-title",
        body: "feature-updates-garden-feedback-body",
      },
      {
        title: "feature-updates-storage-rename-title",
        body: "feature-updates-storage-rename-body",
      },
    ],
  },
  {
    version: "0.2.27",
    features: [
      {
        title: "feature-updates-selection-translate-title",
        body: "feature-updates-selection-translate-body",
      },
      {
        title: "feature-updates-selection-services-title",
        body: "feature-updates-selection-services-body",
      },
    ],
  },
  {
    version: "0.2.26",
    features: [
      {
        title: "feature-updates-inline-html-title",
        body: "feature-updates-inline-html-body",
      },
      {
        title: "feature-updates-html-table-math-title",
        body: "feature-updates-html-table-math-body",
      },
      {
        title: "feature-updates-link-preview-title",
        body: "feature-updates-link-preview-body",
      },
    ],
  },
  {
    version: "0.2.25",
    features: [
      {
        title: "feature-updates-canvas-image-resize-title",
        body: "feature-updates-canvas-image-resize-body",
      },
    ],
  },
  {
    version: "0.2.24",
    features: [
      {
        title: "feature-updates-paper-export-title",
        body: "feature-updates-paper-export-body",
      },
      {
        title: "feature-updates-annotation-notes-title",
        body: "feature-updates-annotation-notes-body",
      },
      {
        title: "feature-updates-sidebar-toolbar-title",
        body: "feature-updates-sidebar-toolbar-body",
      },
      {
        title: "feature-updates-transfer-fixes-title",
        body: "feature-updates-transfer-fixes-body",
      },
    ],
  },
  {
    version: "0.2.23",
    features: [
      {
        title: "feature-updates-canvas-annotation-filter-title",
        body: "feature-updates-canvas-annotation-filter-body",
      },
      {
        title: "feature-updates-canvas-search-title",
        body: "feature-updates-canvas-search-body",
      },
      {
        title: "feature-updates-canvas-export-title",
        body: "feature-updates-canvas-export-body",
      },
    ],
  },
  {
    version: "0.2.22",
    features: [
      {
        title: "feature-updates-floating-toolbar-title",
        body: "feature-updates-floating-toolbar-body",
      },
      {
        title: "feature-updates-toolbar-autohide-title",
        body: "feature-updates-toolbar-autohide-body",
      },
    ],
  },
  {
    version: "0.2.21",
    features: [
      {
        title: "feature-updates-toolbar-choice-title",
        body: "feature-updates-toolbar-choice-body",
      },
      {
        title: "feature-updates-reference-keys-title",
        body: "feature-updates-reference-keys-body",
      },
      {
        title: "feature-updates-unified-pane-title",
        body: "feature-updates-unified-pane-body",
      },
    ],
  },
  {
    version: "0.2.20",
    features: [
      {
        title: "feature-updates-image-delete-title",
        body: "feature-updates-image-delete-body",
      },
      {
        title: "feature-updates-local-examples-title",
        body: "feature-updates-local-examples-body",
      },
    ],
  },
  {
    version: "0.2.19",
    features: [
      {
        title: "feature-updates-md-formatting-title",
        body: "feature-updates-md-formatting-body",
      },
      {
        title: "feature-updates-md-navigation-title",
        body: "feature-updates-md-navigation-body",
      },
      {
        title: "feature-updates-md-feedback-title",
        body: "feature-updates-md-feedback-body",
      },
    ],
  },
  {
    version: "0.2.18",
    features: [
      {
        title: "feature-updates-reference-sidebar-title",
        body: "feature-updates-reference-sidebar-body",
      },
      {
        title: "feature-updates-reference-download-title",
        body: "feature-updates-reference-download-body",
      },
    ],
  },
  {
    version: "0.2.17",
    features: [
      {
        title: "feature-updates-about-settings-title",
        body: "feature-updates-about-settings-body",
      },
      {
        title: "feature-updates-guide-language-title",
        body: "feature-updates-guide-language-body",
      },
    ],
  },
  {
    version: "0.2.16",
    features: [
      {
        title: "feature-updates-note-conversion-fix-title",
        body: "feature-updates-note-conversion-fix-body",
      },
    ],
  },
  {
    version: "0.2.15",
    features: [
      {
        title: "feature-updates-annotation-preview-title",
        body: "feature-updates-annotation-preview-body",
      },
      {
        title: "feature-updates-quote-details-title",
        body: "feature-updates-quote-details-body",
      },
    ],
  },
  {
    version: "0.2.14",
    features: [
      {
        title: "feature-updates-slash-menu-title",
        body: "feature-updates-slash-menu-body",
      },
      {
        title: "feature-updates-note-conversion-title",
        body: "feature-updates-note-conversion-body",
      },
    ],
  },
  {
    version: "0.2.13",
    features: [
      {
        title: "feature-updates-attachment-annotations-title",
        body: "feature-updates-attachment-annotations-body",
      },
      {
        title: "feature-updates-local-image-shortcut-title",
        body: "feature-updates-local-image-shortcut-body",
      },
      {
        title: "feature-updates-canvas-notices-title",
        body: "feature-updates-canvas-notices-body",
      },
      {
        title: "feature-updates-example-reuse-title",
        body: "feature-updates-example-reuse-body",
      },
    ],
  },
  {
    version: "0.2.12",
    features: [
      {
        title: "feature-updates-shortcuts-title",
        body: "feature-updates-shortcuts-body",
      },
      {
        title: "feature-updates-status-title",
        body: "feature-updates-status-body",
      },
      {
        title: "feature-updates-image-download-title",
        body: "feature-updates-image-download-body",
      },
    ],
  },
  {
    version: "0.2.11",
    overview: true,
    features: [
      {
        title: "feature-updates-image-repair-title",
        body: "feature-updates-image-repair-body",
      },
      {
        title: "feature-updates-mermaid-title",
        body: "feature-updates-mermaid-body",
      },
      {
        title: "feature-updates-links-title",
        body: "feature-updates-links-body",
      },
      {
        title: "feature-updates-guide-title",
        body: "feature-updates-guide-body",
      },
    ],
  },
];

export function featureUpdateVersion(): string {
  return typeof __buildVersion__ === "string" ? __buildVersion__ : version;
}

export function releaseHighlights(release = featureUpdateVersion()) {
  return RELEASE_HIGHLIGHTS.find((entry) => entry.version === release);
}
