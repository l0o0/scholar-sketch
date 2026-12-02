import type { CanvasArtifactPreview } from "../model/artifact";
import type { Node } from "@xyflow/react";
import type { CanvasNode, CanvasNodeKind } from "../model/academic";

export interface CanvasFlowData extends Record<string, unknown> {
  model: CanvasNode;
  openArtifactExcerpt?: { title: string; open: () => void };
  artifact?: {
    preview: CanvasArtifactPreview;
    newRevision: boolean;
    open: () => void;
  };
}

export type CanvasFlowNode = Node<CanvasFlowData, CanvasNodeKind>;

export type NodeGroup = "library" | "academic" | "draw";
