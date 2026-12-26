import type { ArtifactTarget } from "../research-package/target";

export const MCP_MAX_REQUEST_BYTES = 24 * 1024 * 1024;
export const MCP_HTTP_VERSION = "2026-07-28";

export type McpScope = "read" | "review" | "write";

export interface McpGrant {
  id: string;
  name: string;
  scopes: McpScope[];
  targets: ArtifactTarget[];
  workspaceRoots?: string[];
  workspaceAliases?: Record<string, string>;
  httpActivated?: boolean;
}
