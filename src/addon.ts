import { config } from "../package.json";
import hooks from "./hooks";
import { createZToolkit } from "./utils/ztoolkit";
import { getString } from "./utils/locale";
import type { MarkdownApi } from "./modules/markdown/api";

import type { CanvasApi } from "./modules/whiteboard/api";
import type {
  artifactApi,
  getArtifactCapabilities,
} from "./modules/artifacts/api";

class Addon {
  public data: {
    alive: boolean;
    config: typeof config;
    env: "development" | "production";
    initialized?: boolean;
    ztoolkit: ZToolkit;
    locale?: {
      current: any;
    };
  };
  public hooks: typeof hooks;
  public api: {
    version: number;
    openMarkdown?: typeof import("./modules/markdown").openMarkdownAttachment;
    createMarkdown?: typeof import("./modules/markdown").createMarkdownAttachment;
    /** Populated on startup (see hooks.ts). */
    markdown?: MarkdownApi;
    canvas?: CanvasApi;
    artifacts?: typeof artifactApi;
    capabilities?: {
      get: () => Promise<ReturnType<typeof getArtifactCapabilities>>;
    };
    /** Public localization helper for runtime/manual integration checks. */
    getString: typeof getString;
  };

  constructor() {
    this.data = {
      alive: true,
      config,
      env: __env__,
      initialized: false,
      ztoolkit: createZToolkit(),
    };
    this.hooks = hooks;
    this.api = { version: 1, getString };
  }
}

export default Addon;
