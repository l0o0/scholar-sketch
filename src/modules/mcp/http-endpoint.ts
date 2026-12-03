import {
  handleMcpHttp,
  type McpHttpAuthorize,
  type McpHttpRequest,
} from "./http-protocol";

export const MCP_HTTP_PATH = "/scholar-sketch/mcp";

export function registerMcpHttpEndpoint(authorize: McpHttpAuthorize) {
  // Zotero starts this server on loopback. Its port getter throws while
  // stopped and its preference can disagree with the socket's actual port.
  const host = Zotero.Server as typeof Zotero.Server & {
    readonly port: number;
  };
  function getPort(): number | undefined {
    if (host.Endpoints[MCP_HTTP_PATH] !== Endpoint) return;
    try {
      return host.port;
    } catch {
      return undefined;
    }
  }

  class Endpoint {
    supportedMethods = ["POST", "GET", "DELETE"];
    supportedDataTypes = ["application/json"];
    permitBookmarklet = false;

    async init(request: McpHttpRequest) {
      const { status, body } = await handleMcpHttp(
        request,
        getPort(),
        authorize,
      );
      return [
        status,
        {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          ...(status === 405 ? { Allow: "POST" } : {}),
        },
        JSON.stringify(body),
      ];
    }
  }
  if (host.Endpoints[MCP_HTTP_PATH])
    throw new Error("The Scholar Sketch HTTP endpoint is already registered");
  host.Endpoints[MCP_HTTP_PATH] = Endpoint;
  return {
    getPort,
    unregister() {
      if (host.Endpoints[MCP_HTTP_PATH] === Endpoint)
        delete host.Endpoints[MCP_HTTP_PATH];
    },
  };
}
