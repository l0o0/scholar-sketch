import type {
  AgentActivityStatus,
  AgentActivityTarget,
} from "../../../src/modules/agent-edit-activity";
import type { AgentPointer } from "../../../src/agent-pointer";
import type { Slide, SlideDeck } from "../../../src/modules/slides/schema";
import type { ManuscriptCitation } from "../../../src/modules/markdown/paper/citations";

export interface SlideCommit {
  revision: string;
  base: string;
  target?: AgentActivityTarget;
}
export interface SlidePin {
  id: string;
  slideId: string;
  blockId?: string;
  pin?: { x: number; y: number };
  resolved: boolean;
}
export interface SlideAgentStatus extends AgentActivityStatus {
  pointer?: AgentPointer;
}
export interface SlideAgentPreview {
  pointer?: AgentPointer;
  agent: string;
  sessionId: string;
  expectedRevision: string;
  page: Slide;
  blockId?: string;
}
export interface SlidesInitial {
  agentStatus?: SlideAgentStatus | null;
  agentPreview?: SlideAgentPreview | null;
  deck: SlideDeck;
  revision: string;
  editable: boolean;
  styleCss: string;
  locale: string;
  slideId?: string;
  defaultThemeId: string;
  themes: Array<{ id: string; name: string; css: string }>;
  canAttachPdf: boolean;
  syncStatus?: "pending" | "synced";
  railDock?: "bottom" | "left";
  citations: ManuscriptCitation[];
  pins: SlidePin[];
  visualReviewSlideIds?: string[];
  issue?: "portable" | "damaged";
  styleIssue?: boolean;
}
export type SlideDraft = {
  deck: SlideDeck;
  expectedRevision: string;
  editRev: number;
};
export type CitationSelection = {
  citationKey: string;
  excerpt?: string;
  href?: string;
};
type Operation<I, O = void> = { input: I; output: O };
export interface SlidesOperations {
  draft: Operation<SlideDraft>;
  save: Operation<
    SlideDraft,
    { revision: string; visualReviewSlideIds?: string[] }
  >;
  image: Operation<{ asset: string }, string>;
  diagram: Operation<{ source: string }, string>;
  insertImage: Operation<
    Record<string, never>,
    { asset: string; url: string } | null
  >;
  pickCitation: Operation<
    { kind?: "citation-card" | "excerpt-card" },
    CitationSelection | null
  >;
  openLink: Operation<{ href: string }>;
  select: Operation<{ slideId: string }>;
  review: Operation<{
    open: boolean;
    slideId: string;
    blockId?: string;
    pin?: { x: number; y: number };
    threadId?: string;
    question?: { sessionId: string; target?: AgentActivityTarget };
    compose?: boolean;
  }>;
  theme: Operation<{
    action: "apply" | "unbind" | "saveLocal";
    presetId?: string;
  }>;
  previewTheme: Operation<{ css: string | null }>;
  fullscreen: Operation<{ open: boolean }>;
  sync: Operation<Record<string, never>>;
  setRailDock: Operation<{ dock: "bottom" | "left" }>;
  exportDraft: Operation<{ deck: SlideDeck }>;
  history: Operation<Record<string, never>>;
  reload: Operation<{ agentCommit?: SlideCommit }>;
  export: Operation<{
    format: "pdf" | "attachPdf" | "png" | "html" | "pptx" | "package";
    styleCss: string;
  }>;
}
export type SlidesOp = keyof SlidesOperations;
export type SlidesEvent =
  | { type: "agentStatus"; status: SlideAgentStatus | null }
  | { type: "agentPreview"; preview: SlideAgentPreview | null }
  | ({ type: "agentCommit" } & SlideCommit)
  | { type: "exitShow" }
  | { type: "reviewClosed" }
  | { type: "citations"; citations: ManuscriptCitation[] }
  | {
      type: "goTo";
      slideId: string;
      blockId?: string;
      preserveReviewFocus?: boolean;
    }
  | { type: "sync"; status?: "pending" | "synced" }
  | {
      type: "snapshot";
      expectedEditRev?: number;
      initial: SlidesInitial;
      agentCommit?: SlideCommit;
    }
  | {
      type: "style";
      css: string;
      defaultThemeId: string;
      themes: SlidesInitial["themes"];
    }
  | { type: "pins"; pins: SlidePin[] }
  | { type: "external"; revision: string; changedPages: string[] };
export interface SlidesPort {
  readonly supportsLibraryLinks?: boolean;
  request<K extends SlidesOp>(
    op: K,
    args: SlidesOperations[K]["input"],
  ): Promise<SlidesOperations[K]["output"]>;
  subscribe(listener: (event: SlidesEvent) => void): () => void;
  onFlush(callback: () => Promise<void>): () => void;
}
export const slidesChannel = "scholar-sketch-slides";
export function envelope(session: string, fields: Record<string, unknown>) {
  return { channel: slidesChannel, version: 1, session, ...fields };
}
export function inSession(
  value: unknown,
  session: string,
): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  return (
    data.channel === slidesChannel &&
    data.version === 1 &&
    data.session === session
  );
}
