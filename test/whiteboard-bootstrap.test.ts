import {
  defaultWhiteboardShortcuts,
  type WhiteboardShortcuts,
} from "../packages/whiteboard/src/model/shortcuts.ts";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import {
  createDeferredLabels,
  forwardAcademicParentMessage,
} from "../packages/whiteboard/src/bootstrapState.ts";
import {
  WHITEBOARD_MESSAGE_SOURCE,
  WHITEBOARD_PROTOCOL_VERSION,
  dispatchWhiteboardParentMessageEvent,
  type AcademicAcquisition,
  type AnnotationCandidate,
  type ParentToWhiteboardMessage,
} from "../packages/whiteboard/src/model/protocol.ts";
import type { WhiteboardLabels } from "../packages/whiteboard/src/model/protocol.ts";
import {
  canvasDocumentToFlow,
  flowToCanvasDocument,
} from "../packages/whiteboard/src/whiteboard/document.ts";
import { createWhiteboardEditor } from "../src/modules/whiteboard/editor.ts";

const bootstrap = readFileSync(
  new URL("../packages/whiteboard/src/bootstrap.tsx", import.meta.url),
  "utf8",
);
const editor = readFileSync(
  new URL("../src/modules/whiteboard/editor.ts", import.meta.url),
  "utf8",
);

test("labels received before runtime readiness are replayed on attachment", () => {
  const initial = { canvas: "Localized canvas" } as WhiteboardLabels;
  const replacement = { canvas: "Updated canvas" } as WhiteboardLabels;
  const received: WhiteboardLabels[] = [];
  const deferred = createDeferredLabels();

  deferred.receive(initial);
  assert.deepEqual(received, []);
  deferred.attach({ setLabels: (labels) => received.push(labels) });
  assert.deepEqual(received, [initial]);

  deferred.receive(replacement);
  assert.deepEqual(received, [initial, replacement]);
});

test("protocol-v2 academic acquisition is forwarded across both bridge sides", () => {
  assert.match(bootstrap, /forwardAcademicParentMessage\(runtime, data\)/);
  assert.match(bootstrap, /type: "pickAcademicSource"/);
  assert.match(bootstrap, /type: "dropAcademicSources"/);

  assert.match(editor, /resolveAcademicAcquisitionBatch\(/);
  assert.match(editor, /type: "academicSourcesAcquired"/);
  assert.match(editor, /rejectAcademicRequest\(/);
  assert.match(editor, /type: "academicRequestFailed"/);
  assert.match(editor, /case "pickAcademicSource"/);
  assert.match(editor, /case "dropAcademicSources"/);
  assert.match(bootstrap, /onResolveAcademicSources/);
  assert.match(
    bootstrap,
    /onResolveAcademicSources=\{\(\s*requestId,\s*generation,\s*priority,\s*sources,?\s*\)/,
  );
  assert.match(
    bootstrap,
    /payload: \{ requestId, generation, priority, sources \}/,
  );
  assert.match(editor, /case "resolveAcademicSources"/);
  assert.match(editor, /data\.payload\.priority/);
  assert.match(editor, /applySourceResolutionBatch/);
  assert.match(editor, /type: "sourceResolutionBatch"/);
  assert.match(bootstrap, /type: "refreshZoteroNote"/);
  assert.match(editor, /case "refreshZoteroNote"/);
  assert.match(editor, /type: "noteRefreshed"/);
  assert.match(bootstrap, /type: "listLiteratureAnnotations"/);
  assert.match(editor, /case "listLiteratureAnnotations"/);
  assert.match(editor, /type: "annotationsListed"/);
  assert.match(editor, /type: "annotationListFailed"/);
  assert.match(editor, /type: "sourceActionFailed"/);
});

test("academic bridge dispatch invokes the correlated runtime methods", () => {
  const acquisition: AcademicAcquisition = {
    kind: "literature",
    source: { library: { type: "user" }, itemKey: "ABCD2345" },
    snapshot: { title: "A paper" },
  };
  const calls: unknown[] = [];
  const runtime = {
    resolveAcademicAcquisitionBatch: (...args: unknown[]) =>
      calls.push(["resolve-batch", ...args]),
    rejectAcademicRequest: (...args: unknown[]) =>
      calls.push(["reject", ...args]),
    rejectSourceAction: (...args: unknown[]) =>
      calls.push(["source-action-failure", ...args]),
    acceptSourceAction: (...args: unknown[]) =>
      calls.push(["source-action-success", ...args]),
    applySourceResolutionBatch: (...args: unknown[]) =>
      calls.push(["resolution", ...args]),
    applyNoteRefresh: (...args: unknown[]) =>
      calls.push(["note-refresh", ...args]),
    applyAnnotationCandidates: (...args: unknown[]) =>
      calls.push(["annotations", ...args]),
    rejectAnnotationList: (...args: unknown[]) =>
      calls.push(["annotation-failure", ...args]),
  };
  const acquired: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "academicSourcesAcquired",
    payload: {
      requestId: "pick-1",
      nodeId: "node-1",
      successes: [{ index: 0, acquisition }],
      failures: [],
    },
  };
  const rejected: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "academicRequestFailed",
    payload: {
      requestId: "pick-2",
      nodeId: "node-2",
      code: "picker-cancelled",
    },
  };
  const acquiredBatch: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "academicSourcesAcquired",
    payload: {
      requestId: "drop-1",
      nodeId: "drop-node",
      successes: [{ index: 0, acquisition }],
      failures: [
        {
          index: 1,
          code: "unsupported-attachment",
          message: "Unsupported attachment",
        },
      ],
    },
  };
  const sourceActionFailed: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "sourceActionFailed",
    payload: {
      requestId: "open-1",
      nodeId: "node-1",
      source: { kind: "literature", source: acquisition.source },
      failure: { code: "open-failed", message: "Could not open" },
    },
  };
  const sourceActionSucceeded: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "sourceActionSucceeded",
    payload: {
      requestId: "open-2",
      nodeId: "node-1",
      action: "open",
      source: { kind: "literature", source: acquisition.source },
    },
  };
  const resolution: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "sourceResolutionBatch",
    payload: {
      requestId: "resolution-1",
      generation: 4,
      results: [
        {
          nodeId: "node-3",
          generation: 4,
          status: "unavailable",
          code: "item-missing",
          message: "Missing",
        },
      ],
    },
  };
  const noteRefresh: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "noteRefreshed",
    payload: {
      requestId: "refresh-1",
      nodeId: "node-4",
      acquisition: {
        kind: "note",
        source: { library: { type: "user" }, noteKey: "NOTE1234" },
        content: "Current Zotero text",
      },
    },
  };
  const annotation: AnnotationCandidate = {
    attachmentTitle: "Paper.pdf",
    sortIndex: "00001",
    acquisition: {
      kind: "quote",
      source: {
        library: { type: "user" },
        itemKey: "ITEM1234",
        attachmentKey: "PDF12345",
        annotationKey: "ANN12345",
      },
      snapshot: { text: "Evidence", pageLabel: "8" },
    },
  };
  const annotationsListed: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "annotationsListed",
    payload: {
      requestId: "annotations-1",
      source: { library: { type: "user" }, itemKey: "ITEM1234" },
      candidates: [annotation],
      failures: [],
    },
  };
  const annotationListFailed: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "annotationListFailed",
    payload: {
      requestId: "annotations-2",
      source: { library: { type: "user" }, itemKey: "ITEM1234" },
      failure: { code: "item-missing", message: "Missing" },
    },
  };

  assert.equal(forwardAcademicParentMessage(runtime, acquired), true);
  assert.equal(forwardAcademicParentMessage(runtime, acquiredBatch), true);
  assert.equal(forwardAcademicParentMessage(runtime, rejected), true);
  assert.equal(forwardAcademicParentMessage(runtime, sourceActionFailed), true);
  assert.equal(
    forwardAcademicParentMessage(runtime, sourceActionSucceeded),
    true,
  );
  assert.equal(forwardAcademicParentMessage(runtime, resolution), true);
  assert.equal(forwardAcademicParentMessage(runtime, noteRefresh), true);
  assert.equal(forwardAcademicParentMessage(runtime, annotationsListed), true);
  assert.equal(
    forwardAcademicParentMessage(runtime, annotationListFailed),
    true,
  );
  assert.deepEqual(calls, [
    ["resolve-batch", "pick-1", "node-1", acquired.payload.successes, []],
    [
      "resolve-batch",
      "drop-1",
      "drop-node",
      acquiredBatch.payload.successes,
      acquiredBatch.payload.failures,
    ],
    ["reject", "pick-2", "node-2", "picker-cancelled"],
    [
      "source-action-failure",
      "open-1",
      "node-1",
      sourceActionFailed.payload.source,
      sourceActionFailed.payload.failure,
    ],
    [
      "source-action-success",
      "open-2",
      "node-1",
      "open",
      sourceActionSucceeded.payload.source,
    ],
    ["resolution", 4, resolution.payload.results],
    ["note-refresh", "refresh-1", "node-4", noteRefresh.payload.acquisition],
    [
      "annotations",
      "annotations-1",
      annotationsListed.payload.source,
      [annotation],
      [],
    ],
    [
      "annotation-failure",
      "annotations-2",
      annotationListFailed.payload.source,
      annotationListFailed.payload.failure,
    ],
  ]);
  assert.equal(JSON.stringify(annotationsListed).includes('"itemID"'), false);
  assert.equal(
    JSON.stringify(annotationsListed).includes('"attachmentID"'),
    false,
  );

  calls.length = 0;
  const attachmentSource = {
    library: { type: "group", groupID: 7 } as const,
    attachmentKey: "WEB12345",
  };
  const attachmentAnnotation: AnnotationCandidate = {
    attachmentTitle: "Webpage snapshot",
    sortIndex: "00001",
    acquisition: {
      kind: "quote",
      source: { ...attachmentSource, annotationKey: "ANN12345" },
      snapshot: {
        text: "",
        comment: "Read again",
        annotationType: "note",
        tags: ["review"],
      },
    },
  };
  const attachmentListed: ParentToWhiteboardMessage = {
    ...annotationsListed,
    payload: {
      ...annotationsListed.payload,
      source: attachmentSource,
      candidates: [attachmentAnnotation],
    },
  };
  const attachmentFailed: ParentToWhiteboardMessage = {
    ...annotationListFailed,
    payload: { ...annotationListFailed.payload, source: attachmentSource },
  };
  assert.equal(forwardAcademicParentMessage(runtime, attachmentListed), true);
  assert.equal(forwardAcademicParentMessage(runtime, attachmentFailed), true);
  assert.deepEqual(calls, [
    [
      "annotations",
      "annotations-1",
      attachmentSource,
      [attachmentAnnotation],
      [],
    ],
    [
      "annotation-failure",
      "annotations-2",
      attachmentSource,
      attachmentFailed.payload.failure,
    ],
  ]);
});

test("both bridge listeners validate their envelope before allowing a null Zotero chrome source", () => {
  assert.match(bootstrap, /dispatchWhiteboardParentMessageEvent/);
  assert.match(bootstrap, /window\.parent/);
  assert.match(
    editor,
    /readWhiteboardToParentMessageEvent\(\s*event,\s*iframe\.contentWindow,\s*channel,?\s*\)/,
  );
  assert.match(bootstrap, /reactRoot\?\.unmount\(\)/);
});

test("iframe ingress accepts validated null-source parent messages and rejects forged traffic", () => {
  const messageRealm = new Window({ url: "https://parent.example" });
  const parent = {} as WindowProxy;
  const accepted: ParentToWhiteboardMessage[] = [];
  const init: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "tab-1:canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "init",
    payload: { theme: "dark", snapshot: null },
  };

  assert.equal(
    dispatchWhiteboardParentMessageEvent(
      {
        source: null,
        data: messageRealm.eval(`(${JSON.stringify(init)})`),
      },
      parent,
      "tab-1:canvas-1",
      (message) => accepted.push(message),
    ),
    true,
  );
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].type, "init");
  assert.equal(accepted[0].payload.theme, "dark");

  for (const data of [
    { ...init, source: "forged" },
    { ...init, channel: "other" },
    { ...init, v: 1 },
    { ...init, type: "executeArbitraryCommand" },
    { ...init, payload: { theme: "sepia" } },
    Object.create({ ...init }),
  ]) {
    assert.equal(
      dispatchWhiteboardParentMessageEvent(
        { source: null, data },
        parent,
        "tab-1:canvas-1",
        (message) => accepted.push(message),
      ),
      false,
    );
  }
  assert.equal(
    dispatchWhiteboardParentMessageEvent(
      { source: {} as WindowProxy, data: init },
      parent,
      "tab-1:canvas-1",
      (message) => accepted.push(message),
    ),
    false,
  );
  assert.equal(
    dispatchWhiteboardParentMessageEvent(
      { source: parent, data: init },
      parent,
      "tab-1:canvas-1",
      (message) => accepted.push(message),
    ),
    true,
  );
  assert.equal(accepted.length, 2);
  assert.deepEqual(accepted[1], init);

  const focus: ParentToWhiteboardMessage = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "tab-1:canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "focus",
  };
  let liveDataReads = 0;
  assert.equal(
    dispatchWhiteboardParentMessageEvent(
      {
        source: null,
        get data() {
          liveDataReads += 1;
          return liveDataReads === 1 ? focus : init;
        },
      },
      parent,
      "tab-1:canvas-1",
      (message) => accepted.push(message),
    ),
    true,
  );
  assert.equal(liveDataReads, 1, "ingress must snapshot event.data once");
  assert.equal(
    accepted.at(-1)?.type,
    "focus",
    "validated focus must not mutate into init before dispatch",
  );

  const nativeStructuredClone = globalThis.structuredClone;
  assert.equal(typeof nativeStructuredClone, "function");
  let structuredCloneCalls = 0;
  globalThis.structuredClone = ((value: unknown) => {
    structuredCloneCalls += 1;
    return nativeStructuredClone(value);
  }) as typeof structuredClone;
  try {
    assert.equal(
      dispatchWhiteboardParentMessageEvent(
        { source: null, data: focus },
        parent,
        "tab-1:canvas-1",
        (message) => accepted.push(message),
      ),
      true,
    );
  } finally {
    globalThis.structuredClone = nativeStructuredClone;
  }
  assert.equal(
    structuredCloneCalls,
    1,
    "supported Zotero/Firefox realms must use the platform structured clone",
  );

  const cloneDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "structuredClone",
  );
  assert.ok(cloneDescriptor);
  Object.defineProperty(globalThis, "structuredClone", {
    configurable: true,
    value: undefined,
    writable: true,
  });
  const fallbackInit: ParentToWhiteboardMessage = {
    ...init,
    payload: {
      theme: "dark",
      snapshot: {
        version: 2,
        nodes: [],
        connections: [],
        extensions: { values: [undefined] },
      },
    },
  };
  try {
    assert.equal(
      dispatchWhiteboardParentMessageEvent(
        { source: null, data: fallbackInit },
        parent,
        "tab-1:canvas-1",
        (message) => accepted.push(message),
      ),
      true,
    );
  } finally {
    Object.defineProperty(globalThis, "structuredClone", cloneDescriptor);
  }
  const fallbackAccepted = accepted.at(-1);
  assert.notEqual(fallbackAccepted, fallbackInit);
  assert.equal(fallbackAccepted?.type, "init");
  assert.equal(
    fallbackAccepted?.type === "init" &&
      (fallbackAccepted.payload.snapshot?.extensions?.values as unknown[])[0],
    undefined,
    "fallback cloning must preserve explicit undefined array positions",
  );

  const handlerFailure = new Error("valid runtime handler failure");
  assert.throws(
    () =>
      dispatchWhiteboardParentMessageEvent(
        { source: null, data: focus },
        parent,
        "tab-1:canvas-1",
        () => {
          throw handlerFailure;
        },
      ),
    handlerFailure,
    "valid handler failures must escape the validation boundary",
  );
  messageRealm.close();
});

test("host-owned iframe drop capture emits native refs and cleans up listeners", async () => {
  const module =
    (await import("../src/modules/whiteboard/editor.ts")) as typeof import("../src/modules/whiteboard/editor.ts") & {
      attachNativeAcademicDropListeners?: (
        target: {
          addEventListener(
            type: string,
            listener: (event: DragEvent) => void,
          ): void;
          removeEventListener(
            type: string,
            listener: (event: DragEvent) => void,
          ): void;
        },
        resolve: () => {
          status: "accepted";
          sources: Array<{
            library: { type: "user" };
            itemKey: string;
          }>;
        },
        emit: (drop: unknown) => void,
      ) => () => void;
    };
  assert.equal(typeof module.attachNativeAcademicDropListeners, "function");
  const listeners = new Map<string, (event: DragEvent) => void>();
  const removed: string[] = [];
  const target = {
    addEventListener(type: string, listener: (event: DragEvent) => void) {
      listeners.set(type, listener);
    },
    removeEventListener(type: string) {
      removed.push(type);
      listeners.delete(type);
    },
  };
  const emitted: unknown[] = [];
  const sources = [{ library: { type: "user" as const }, itemKey: "ITEM1234" }];
  const cleanup = module.attachNativeAcademicDropListeners!(
    target,
    () => ({ status: "accepted", sources }),
    (drop) => emitted.push(drop),
  );
  let prevented = 0;
  let stopped = 0;
  const event = {
    dataTransfer: { types: ["zotero/item"], dropEffect: "none" },
    clientX: 40,
    clientY: 70,
    preventDefault: () => prevented++,
    stopPropagation: () => stopped++,
  } as unknown as DragEvent;
  listeners.get("dragover")?.(event);
  listeners.get("drop")?.(event);
  assert.deepEqual(emitted, [{ position: { x: 40, y: 70 }, sources }]);
  assert.equal(prevented, 2);
  assert.equal(stopped, 2);
  cleanup();
  assert.deepEqual(removed.sort(), ["dragenter", "dragover", "drop"]);
});

test("native drop capture converts resolver exceptions into typed diagnostics", async () => {
  const module = await import("../src/modules/whiteboard/editor.ts");
  const listeners = new Map<string, (event: DragEvent) => void>();
  const emitted: unknown[] = [];
  const cleanup = module.attachNativeAcademicDropListeners(
    {
      addEventListener(type, listener) {
        listeners.set(type, listener);
      },
      removeEventListener(type) {
        listeners.delete(type);
      },
    },
    () => {
      throw new Error("native resolver exploded");
    },
    (drop) => emitted.push(drop),
  );
  listeners.get("drop")?.({
    dataTransfer: { types: ["zotero/item"] },
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as DragEvent);
  assert.deepEqual(emitted, [
    {
      code: "drop-malformed",
      diagnostic: "native resolver exploded",
    },
  ]);
  cleanup();
});

interface PasteController {
  supportsCommand(command: string): boolean;
  isCommandEnabled(command: string): boolean;
  doCommand(command: string): void;
}

/** Native Gecko command routing is the only replaced boundary. */
class NativePasteControllers {
  readonly native: PasteController;
  private readonly controllers: PasteController[];
  executions = 0;

  constructor(private readonly frame: Window) {
    this.native = {
      supportsCommand: (command) => command === "cmd_paste",
      isCommandEnabled: () => false,
      doCommand: () => {
        this.executions++;
        const event = new this.frame.Event("paste", {
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(event, "clipboardData", {
          value: {
            types: ["zotero/annotation", "text/plain"],
            getData: (type: string) =>
              type === "zotero/annotation"
                ? '[{"id":"ANNOT123","attachmentItemID":21}]'
                : "Copied annotation",
          },
        });
        (
          this.frame.document.activeElement ?? this.frame.document.body
        ).dispatchEvent(event);
      },
    };
    this.controllers = [this.native];
  }

  getControllerForCommand(command: string) {
    return (
      this.controllers.find((controller) =>
        controller.supportsCommand(command),
      ) ?? null
    );
  }

  insertControllerAt(index: number, controller: PasteController) {
    this.controllers.splice(index, 0, controller);
  }

  removeController(controller: PasteController) {
    const index = this.controllers.indexOf(controller);
    assert.ok(index >= 0, "only installed controllers may be removed");
    this.controllers.splice(index, 1);
  }

  get count() {
    return this.controllers.length;
  }

  dispatch(command: string) {
    const controller = this.getControllerForCommand(command);
    if (!controller?.isCommandEnabled(command)) return false;
    controller.doCommand(command);
    return true;
  }
}

const nativePasteHosts = new WeakMap<object, NativePasteControllers>();

function installProductionEditorWindow(t: {
  after(callback: () => void): void;
}) {
  const window = new Window({ url: "https://example.test" });
  const globalKeys = [
    "addon",
    "ztoolkit",
    "ChromeUtils",
    "__zoteroMarkdownDOMGlobalsInjected",
    "window",
    "self",
    "document",
    "HTMLElement",
    "HTMLDivElement",
    "HTMLSpanElement",
    "HTMLButtonElement",
    "HTMLInputElement",
    "Element",
    "Node",
    "Text",
    "DocumentFragment",
    "DOMParser",
    "Range",
    "Selection",
    "NodeFilter",
    "MutationObserver",
    "ResizeObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getSelection",
    "CSS",
    "CSSStyleSheet",
    "CustomEvent",
    "Event",
    "KeyboardEvent",
    "MouseEvent",
    "FocusEvent",
    "InputEvent",
  ];
  const previous = new Map(
    globalKeys.map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  Object.defineProperty(globalThis, "addon", {
    configurable: true,
    value: { data: { config: { addonRef: "bamboo" } } },
  });
  Object.defineProperty(globalThis, "ztoolkit", {
    configurable: true,
    value: { log: () => undefined },
  });
  Object.defineProperty(globalThis, "ChromeUtils", {
    configurable: true,
    value: {
      generateQI: () =>
        function (this: unknown) {
          return this;
        },
    },
  });
  const prototype = window.HTMLIFrameElement.prototype;
  const contentWindow = Object.getOwnPropertyDescriptor(
    prototype,
    "contentWindow",
  )!;
  Object.defineProperty(prototype, "contentWindow", {
    ...contentWindow,
    get() {
      const frame = contentWindow.get!.call(this) as Window | null;
      if (frame && !nativePasteHosts.has(frame)) {
        const controllers = new NativePasteControllers(frame);
        nativePasteHosts.set(frame, controllers);
        Object.defineProperty(frame, "controllers", {
          value: controllers,
          configurable: true,
        });
      }
      return frame;
    },
  });
  t.after(() => {
    Object.defineProperty(prototype, "contentWindow", contentWindow);
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    window.close();
  });
  return window;
}

test("production editor rebinds native drop ownership on iframe reload and releases it on destroy", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  let resolveCount = 0;
  const rejected: Array<[string, string, string | undefined]> = [];
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "tab-1:canvas-1",
    resolveNativeAcademicDrop: () => {
      resolveCount += 1;
      return resolveCount === 1
        ? {
            status: "accepted" as const,
            sources: [
              { library: { type: "user" as const }, itemKey: "ITEM1234" },
            ],
          }
        : {
            status: "rejected" as const,
            code: "drop-malformed" as const,
            diagnostic: "native transfer exception",
          };
    },
    onNativeAcademicDropRejected: (requestId, code, diagnostic) =>
      rejected.push([requestId, code, diagnostic]),
  });
  const iframe = parent.querySelector("iframe")!;
  const contentDocument = iframe.contentDocument!;
  const dispatchDrop = () => {
    const event = new window.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      dataTransfer: {
        value: { types: ["zotero/item"], dropEffect: "none" },
      },
      clientX: { value: 20 },
      clientY: { value: 30 },
    });
    contentDocument.dispatchEvent(event);
  };

  const ready = () =>
    window.dispatchEvent(
      new window.MessageEvent("message", {
        source: null,
        data: {
          source: WHITEBOARD_MESSAGE_SOURCE,
          v: WHITEBOARD_PROTOCOL_VERSION,
          channel: "tab-1:canvas-1",
          type: "ready",
        },
      }),
    );
  ready();
  dispatchDrop();
  assert.equal(resolveCount, 1);
  iframe.dispatchEvent(new window.Event("load"));
  ready();
  dispatchDrop();
  assert.equal(resolveCount, 2, "reload must not duplicate drop listeners");
  assert.equal(rejected.length, 1);
  assert.match(rejected[0][0], /^drop-/);
  assert.deepEqual(rejected[0].slice(1), [
    "drop-malformed",
    "native transfer exception",
  ]);

  handle.destroy();
  dispatchDrop();
  assert.equal(resolveCount, 2, "destroy must detach the active document");
  assert.equal(parent.childElementCount, 0);
});

test("the file import bridge waits for the originating editor's decision and releases delivered files on close", async (t) => {
  const win = installProductionEditorWindow(t);
  const parent = win.document.createElement("div");
  win.document.body.append(parent);
  Object.defineProperties(win, {
    File: { value: File, configurable: true },
    Blob: { value: Blob, configurable: true },
  });
  const decisions: boolean[] = [];
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: win as unknown as globalThis.Window,
    channel: "board-files",
    importFile: async (_files, accept) => {
      decisions.push(
        await accept([{ fileAsset: "assets/f-" + "1".repeat(64) + ".txt" }]),
      );
    },
  });
  t.after(() => handle.destroy());
  const frame = parent.querySelector("iframe")!;
  const posted: unknown[] = [];
  frame.contentWindow!.postMessage = ((message: unknown) => {
    posted.push(message);
  }) as typeof frame.contentWindow.postMessage;
  const send = (type: string, payload: object) =>
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: frame.contentWindow!,
        data: {
          source: WHITEBOARD_MESSAGE_SOURCE,
          v: WHITEBOARD_PROTOCOL_VERSION,
          channel: "board-files",
          type,
          payload,
        },
      }),
    );
  const start = (requestId: string) =>
    send("importCanvasFile", {
      requestId,
      files: [
        { file: new win.File(["text"], "a.txt", { type: "text/plain" }) },
      ],
    });
  // Simulate an unusually slow frame without sleeping. A duration cannot establish acceptance.
  const scheduled: Array<() => void> = [];
  t.mock.method(win, "setTimeout", (callback: () => void) => {
    scheduled.push(callback);
    return scheduled.length;
  });
  start("file-one");
  assert.equal(posted.length, 1);
  for (const callback of scheduled) callback();
  await Promise.resolve();
  assert.deepEqual(decisions, []);
  send("canvasFilesAccepted", { requestId: "file-one", accepted: false });
  await Promise.resolve();
  assert.deepEqual(decisions, [false]);
  start("file-two");
  assert.equal(posted.length, 2);
  handle.releaseFileImports();
  await Promise.resolve();
  assert.deepEqual(decisions, [false, true]);
});

test("production editor accepts strictly validated null-source Zotero messages", (t) => {
  const window = installProductionEditorWindow(t);
  const wrongWindow = new Window({ url: "https://forged.example" });
  t.after(() => {
    wrongWindow.close();
  });

  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  const resolved: string[] = [];
  const opened: unknown[] = [];
  const savedTemplates: unknown[] = [];
  const deletedTemplates: string[] = [];
  const template = {
    id: "custom-template",
    name: "Review",
    style: { fill: "#fff7d6" },
    updatedAt: "2026-09-06T01:00:00.000Z",
  };
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "tab-1:canvas-1",
    templates: [template],
    onSaveNoteTemplate: (value) => savedTemplates.push(value),
    onDeleteNoteTemplate: (templateId) => deletedTemplates.push(templateId),
    onResolveAcademicSources: (requestId) => resolved.push(requestId),
    onOpenItem: (payload) => opened.push(payload),
  });
  const iframe = parent.querySelector("iframe")!;
  const posted: unknown[] = [];
  iframe.contentWindow!.postMessage = ((message: unknown) => {
    posted.push(message);
  }) as typeof iframe.contentWindow.postMessage;
  const ready = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "tab-1:canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "ready",
  };
  const resolve = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "tab-1:canvas-1",
    v: WHITEBOARD_PROTOCOL_VERSION,
    type: "resolveAcademicSources",
    payload: {
      requestId: "resolve-null",
      generation: 3,
      priority: "selected",
      sources: [
        {
          nodeId: "node-1",
          source: {
            kind: "literature",
            source: {
              library: { type: "user" },
              itemKey: "ITEM1234",
            },
          },
        },
      ],
    },
  };
  const crossRealmReady = wrongWindow.eval(
    `(${JSON.stringify(ready)})`,
  ) as unknown;
  const crossRealmResolve = wrongWindow.eval(
    `(${JSON.stringify(resolve)})`,
  ) as unknown;
  const dispatch = (data: unknown, source: WindowProxy | null) =>
    window.dispatchEvent(new window.MessageEvent("message", { data, source }));

  dispatch(crossRealmReady, null);
  assert.equal(
    (posted[0] as { type?: string } | undefined)?.type,
    "init",
    "null-source ready must initialize the production iframe bridge",
  );
  assert.equal(
    Object.hasOwn(
      (posted[0] as { payload: Record<string, unknown> }).payload,
      "labels",
    ),
    false,
    "optional undefined init fields must not cross the protocol boundary",
  );
  assert.deepEqual(
    (posted[0] as { payload: { templates: unknown[] } }).payload.templates,
    [template],
  );
  handle.setTemplates([]);
  assert.equal(
    (posted.at(-1) as { type: string }).type,
    "noteTemplatesChanged",
  );

  dispatch(
    {
      source: WHITEBOARD_MESSAGE_SOURCE,
      channel: "tab-1:canvas-1",
      v: WHITEBOARD_PROTOCOL_VERSION,
      type: "saveNoteTemplate",
      payload: { template },
    },
    null,
  );
  dispatch(
    {
      source: WHITEBOARD_MESSAGE_SOURCE,
      channel: "tab-1:canvas-1",
      v: WHITEBOARD_PROTOCOL_VERSION,
      type: "deleteNoteTemplate",
      payload: { templateId: template.id },
    },
    null,
  );
  assert.deepEqual(savedTemplates, [template]);
  assert.deepEqual(deletedTemplates, [template.id]);
  dispatch(crossRealmResolve, null);
  assert.deepEqual(resolved, ["resolve-null"]);

  let typeReads = 0;
  const mutableReady = { ...ready, payload: { itemID: 77 } };
  const statefulHostileMessage = new Proxy(mutableReady, {
    get(target, key, receiver) {
      if (key === "type") return ++typeReads <= 2 ? "ready" : "openItem";
      return Reflect.get(target, key, receiver);
    },
    getOwnPropertyDescriptor(target, key) {
      if (key === "payload" && typeReads <= 2) return undefined;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    has(target, key) {
      if (key === "payload" && typeReads <= 2) return false;
      return Reflect.has(target, key);
    },
    ownKeys(target) {
      return Reflect.ownKeys(target).filter(
        (key) => key !== "payload" || typeReads > 2,
      );
    },
  });
  assert.doesNotThrow(() => dispatch(statefulHostileMessage, null));
  assert.deepEqual(
    opened,
    [],
    "validated ready must not mutate into openItem before consumption",
  );
  assert.deepEqual(resolved, ["resolve-null"]);

  for (const data of [
    { ...resolve, source: "forged" },
    { ...resolve, channel: "other" },
    { ...resolve, v: 1 },
    { ...resolve, type: "executeArbitraryCommand" },
    { ...resolve, payload: { ...resolve.payload, sources: "forged" } },
    Object.create(resolve),
    Object.assign(Object.create({ forged: true }), resolve),
    { ...resolve, payload: window.document.body },
  ]) {
    dispatch(data, null);
  }
  dispatch(resolve, wrongWindow as unknown as WindowProxy);
  assert.deepEqual(resolved, ["resolve-null"]);

  dispatch(
    {
      ...resolve,
      payload: { ...resolve.payload, requestId: "resolve-exact" },
    },
    iframe.contentWindow,
  );
  assert.deepEqual(resolved, ["resolve-null", "resolve-exact"]);

  handle.destroy();
  dispatch(
    {
      ...resolve,
      payload: { ...resolve.payload, requestId: "resolve-after-destroy" },
    },
    null,
  );
  assert.deepEqual(resolved, ["resolve-null", "resolve-exact"]);
});

test("flow snapshots with ordinary unlabeled edges resolve host snapshot requests and save", async (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  let saves = 0;
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "tab-1:canvas-1",
    onSave: () => {
      saves += 1;
    },
  });
  t.after(() => handle.destroy());
  const iframe = parent.querySelector("iframe")!;
  const posted: unknown[] = [];
  const clearedSnapshotTimers: number[] = [];
  const nativeClearTimeout = window.clearTimeout.bind(window);
  window.clearTimeout = ((timeoutId: number) => {
    clearedSnapshotTimers.push(timeoutId);
    nativeClearTimeout(timeoutId);
  }) as typeof window.clearTimeout;
  iframe.contentWindow!.postMessage = ((message: unknown) => {
    posted.push(message);
  }) as typeof iframe.contentWindow.postMessage;
  const initial = {
    version: 2,
    nodes: [
      {
        id: "note-1",
        kind: "note",
        position: { x: 0, y: 0 },
        width: 240,
        height: 120,
        content: "Claim one",
      },
      {
        id: "note-2",
        kind: "note",
        position: { x: 320, y: 0 },
        width: 240,
        height: 120,
        content: "Claim two",
      },
    ],
    connections: [
      {
        id: "edge-1",
        kind: "basic",
        source: "note-1",
        target: "note-2",
      },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
  } as const;
  const flow = canvasDocumentToFlow(initial);
  flow.nodes[0] = {
    ...flow.nodes[0],
    data: {
      ...flow.nodes[0].data,
      model: {
        ...flow.nodes[0].data.model,
        style: undefined,
        extensions: undefined,
      },
    },
  };
  flow.edges[0] = {
    ...flow.edges[0],
    data: {
      ...flow.edges[0].data!,
      connection: {
        ...flow.edges[0].data!.connection,
        extensions: undefined,
      },
    },
  };
  const snapshot = flowToCanvasDocument(flow.nodes, flow.edges, {
    x: 0,
    y: 0,
    zoom: 1,
  });
  assert.equal(Object.hasOwn(snapshot.nodes[0], "style"), false);
  assert.equal(Object.hasOwn(snapshot.nodes[0], "extensions"), false);
  assert.equal(Object.hasOwn(snapshot.connections[0], "label"), false);
  assert.equal(Object.hasOwn(snapshot.connections[0], "extensions"), false);

  const requested = handle.requestSnapshot();
  const request = posted.at(-1) as Extract<
    ParentToWhiteboardMessage,
    { type: "requestSnapshot" }
  >;
  assert.equal(request.type, "requestSnapshot");
  window.dispatchEvent(
    new window.MessageEvent("message", {
      source: null,
      data: {
        source: WHITEBOARD_MESSAGE_SOURCE,
        channel: "tab-1:canvas-1",
        v: WHITEBOARD_PROTOCOL_VERSION,
        type: "snapshot",
        payload: { requestId: request.payload.requestId, rev: 3, snapshot },
      },
    }),
  );
  const resolved = await Promise.race([
    requested,
    new Promise<"pending">((resolve) =>
      window.setTimeout(() => resolve("pending"), 20),
    ),
  ]);
  assert.notEqual(
    resolved,
    "pending",
    "valid snapshots must not wait for timeout",
  );
  assert.deepEqual(resolved, { rev: 3, snapshot });
  assert.equal(
    clearedSnapshotTimers.length,
    1,
    "a resolved snapshot must release its pending timeout",
  );

  window.dispatchEvent(
    new window.MessageEvent("message", {
      source: null,
      data: {
        source: WHITEBOARD_MESSAGE_SOURCE,
        channel: "tab-1:canvas-1",
        v: WHITEBOARD_PROTOCOL_VERSION,
        type: "save",
      },
    }),
  );
  assert.equal(saves, 1);
});

test("palette preferences initialize the bridge and queued changes keep the latest choice", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  let settingsOpened = 0;
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "palette-test",
    colorScheme: "classic",
    onOpenSettings: () => settingsOpened++,
  });
  const iframe = parent.querySelector("iframe")!;
  const posted: Array<{ type: string; payload?: { colorScheme?: string } }> =
    [];
  iframe.contentWindow!.postMessage = ((message: unknown) =>
    posted.push(
      message as (typeof posted)[number],
    )) as typeof iframe.contentWindow.postMessage;
  handle.setColorScheme("classic");
  handle.setColorScheme("traditional");
  const dispatch = (type: string) =>
    window.dispatchEvent(
      new window.MessageEvent("message", {
        source: null,
        data: {
          source: WHITEBOARD_MESSAGE_SOURCE,
          channel: "palette-test",
          v: WHITEBOARD_PROTOCOL_VERSION,
          type,
        },
      }),
    );
  dispatch("ready");
  assert.equal(posted[0].payload?.colorScheme, "classic");
  assert.equal(
    posted.filter((message) => message.type === "setColorScheme").length,
    1,
  );
  assert.equal(posted[1].payload?.colorScheme, "traditional");
  handle.setColorScheme("classic");
  assert.equal(posted.at(-1)?.payload?.colorScheme, "classic");
  dispatch("openSettings");
  assert.equal(settingsOpened, 1);
  handle.destroy();
});

test("sidebar bridge preserves the latest focus before ready and routes host actions until destroyed", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  const actions: string[] = [];
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "sidebar-test",
    sidebar: true,
    sidebarFocused: false,
    onOpenTab: () => actions.push("tab"),
    onToggleSidebarFocus: () => actions.push("focus"),
  });
  const iframe = parent.querySelector("iframe")!;
  const posted: Array<{ type: string; payload?: Record<string, unknown> }> = [];
  iframe.contentWindow!.postMessage = ((message: (typeof posted)[number]) => {
    posted.push(message);
  }) as typeof iframe.contentWindow.postMessage;
  const dispatch = (type: string, extra = {}) =>
    window.dispatchEvent(
      new window.MessageEvent("message", {
        source: null,
        data: {
          source: WHITEBOARD_MESSAGE_SOURCE,
          channel: "sidebar-test",
          v: WHITEBOARD_PROTOCOL_VERSION,
          type,
          ...extra,
        },
      }),
    );
  handle.setSidebarFocus(false);
  handle.setSidebarFocus(true);
  dispatch("ready");
  assert.equal(posted[0].payload?.sidebar, true);
  assert.equal(posted[0].payload?.sidebarFocused, false);
  assert.deepEqual(
    posted
      .filter((message) => message.type === "setSidebarFocus")
      .map((message) => message.payload),
    [{ focused: true }],
  );
  handle.setSidebarFocus(false);
  assert.deepEqual(posted.at(-1)?.payload, { focused: false });
  dispatch("openTab", { channel: "different-session" });
  dispatch("toggleSidebarFocus", { payload: { focused: true } });
  assert.deepEqual(actions, []);
  dispatch("openTab");
  dispatch("toggleSidebarFocus");
  assert.deepEqual(actions, ["tab", "focus"]);
  handle.destroy();
  dispatch("openTab");
  dispatch("toggleSidebarFocus");
  assert.deepEqual(actions, ["tab", "focus"]);
});

test("outer-window drops reach the iframe once with local coordinates and detach on destroy", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  let resolutions = 0;
  const sources = [{ library: { type: "user" as const }, itemKey: "ITEM1234" }];
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "window-1:canvas-1",
    resolveNativeAcademicDrop: () => {
      resolutions++;
      return { status: "accepted", sources };
    },
  });
  const iframe = parent.querySelector("iframe")!;
  iframe.getBoundingClientRect = () => ({ left: 15, top: 25 }) as DOMRect;
  const posted: any[] = [];
  iframe.contentWindow!.postMessage = ((message: unknown) =>
    posted.push(message)) as typeof iframe.contentWindow.postMessage;
  window.dispatchEvent(
    new window.MessageEvent("message", {
      data: {
        source: WHITEBOARD_MESSAGE_SOURCE,
        channel: "window-1:canvas-1",
        v: WHITEBOARD_PROTOCOL_VERSION,
        type: "ready",
      },
      source: null,
    }),
  );
  const dispatch = (
    type: string,
    types = ["zotero/item"],
    originTarget?: Element,
  ) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    const transfer = { types, dropEffect: "none" };
    Object.defineProperties(event, {
      dataTransfer: { value: transfer },
      clientX: { value: 115 },
      clientY: { value: 225 },
    });
    if (originTarget)
      Object.defineProperty(event, "target", { value: originTarget });
    iframe.dispatchEvent(event);
    return { event, transfer };
  };
  for (const type of ["dragenter", "dragover"]) {
    const { event, transfer } = dispatch(type);
    assert.equal(event.defaultPrevented, true);
    assert.equal(transfer.dropEffect, "copy");
    assert.equal(dispatch(type, ["Files"]).event.defaultPrevented, false);
  }
  dispatch("drop");
  assert.equal(resolutions, 1);
  const drops = posted.filter(
    (message) => message.type === "academicDropStarted",
  );
  assert.equal(drops.length, 1);
  assert.deepEqual(drops[0].payload.position, { x: 100, y: 200 });
  assert.deepEqual(drops[0].payload.sources, sources);
  const innerTarget = iframe.contentDocument!.createElement("div");
  iframe.contentDocument!.body.append(innerTarget);
  // Gecko's ancestor capture can retain the inner target and its local client coordinates.
  dispatch("drop", ["zotero/item"], innerTarget);
  assert.equal(resolutions, 2);
  const innerDrops = posted.filter(
    (message) => message.type === "academicDropStarted",
  );
  assert.equal(innerDrops.length, 2);
  assert.deepEqual(
    innerDrops[1].payload.position,
    { x: 115, y: 225 },
    "inner-document coordinates must not lose the iframe offset twice",
  );
  handle.destroy();
  dispatch("drop");
  assert.equal(resolutions, 2);
});

test("whiteboard page loads styles and bundle with the current editor mount cache key", () => {
  const html = readFileSync("addon/content/whiteboard/index.html", "utf8");
  const loader = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1])
    .join("\n");
  const cases = [
    ["?channel=test&v=first-mount", "first-mount"],
    ["?channel=test&v=after-hot-reload", "after-hot-reload"],
    ["?v=mount%20%26%3F", "mount%20%26%3F"],
    ["?channel=test", "__buildTime__"],
    ["?channel=test&v=", "__buildTime__"],
  ];
  for (const [search, encodedVersion] of cases) {
    const stylesheet = { href: "" };
    const expectedStyle = `chrome://bamboo/content/whiteboard/whiteboard.css?v=${encodedVersion}`;
    const urls: string[] = [];
    runInNewContext(loader, {
      URLSearchParams,
      encodeURIComponent,
      location: { search },
      document: {
        getElementById: (id: string) => {
          assert.equal(id, "whiteboard-stylesheet");
          return stylesheet;
        },
        createElement: () => ({}),
        body: {
          appendChild: (script: { src: string }) => {
            assert.equal(
              stylesheet.href,
              expectedStyle,
              "stylesheet URL must be ready before starting the bundle",
            );
            urls.push(script.src);
          },
        },
      },
    });
    assert.deepEqual(urls, [
      `chrome://bamboo/content/whiteboard/whiteboard.js?v=${encodedVersion}`,
    ]);
  }
});

test("Gecko paste commands reach only the owning editable canvas and release their controller", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  const sources = [
    {
      library: { type: "user" as const },
      attachmentKey: "PDF12345",
      annotationKey: "ANNOT123",
    },
  ];
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "paste:canvas",
    resolveNativeAcademicDrop: (transfer) => {
      assert.equal(
        transfer.getData("zotero/annotation"),
        '[{"id":"ANNOT123","attachmentItemID":21}]',
      );
      return { status: "accepted", sources };
    },
  });
  t.after(() => handle.destroy());
  const iframe = parent.querySelector("iframe")!;
  const initialFrame = iframe.contentWindow!;
  // The chrome document can replace about:blank without the host observing its
  // load event. Model that browser boundary before delivering the real ready.
  const loadedFrame = window.document.createElement("iframe");
  window.document.body.append(loadedFrame);
  const frame = loadedFrame.contentWindow!;
  const doc = loadedFrame.contentDocument!;
  Object.defineProperties(iframe, {
    contentWindow: { configurable: true, value: frame },
    contentDocument: { configurable: true, value: doc },
  });
  t.after(() => loadedFrame.remove());
  let focused = true;
  doc.hasFocus = () => focused;
  doc.documentElement.getBoundingClientRect = () =>
    ({ width: 800, height: 600 }) as DOMRect;
  const canvas = doc.createElement("div");
  canvas.tabIndex = 0;
  doc.body.append(canvas);
  canvas.focus();
  const posted: Array<{
    type: string;
    payload?: {
      sources?: unknown;
      interaction?: string;
      position?: { x: number; y: number };
    };
  }> = [];
  frame.postMessage = ((message: (typeof posted)[number]) =>
    posted.push(message)) as typeof frame.postMessage;
  const ready = (channel = "paste:canvas") =>
    window.dispatchEvent(
      new window.MessageEvent("message", {
        source: null,
        data: {
          source: WHITEBOARD_MESSAGE_SOURCE,
          v: WHITEBOARD_PROTOCOL_VERSION,
          channel,
          type: "ready",
        },
      }),
    );
  ready();
  const controllers = nativePasteHosts.get(frame)!;
  const paste = (
    target: Element,
    types = ["zotero/annotation", "text/plain", "image/png"],
  ) => {
    const event = new window.Event("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "clipboardData", {
      value: { types, getData: () => "[]" },
    });
    target.dispatchEvent(event);
    return event;
  };
  assert.equal(paste(window.document.body).defaultPrevented, false);
  assert.equal(paste(canvas, ["text/plain"]).defaultPrevented, false);
  assert.equal(controllers.dispatch("cmd_copy"), false);
  focused = false;
  assert.equal(
    controllers.getControllerForCommand("cmd_paste"),
    controllers.native,
  );
  assert.equal(controllers.dispatch("cmd_paste"), false);
  focused = true;
  for (const selector of [
    "input",
    "textarea",
    "select",
    "contenteditable",
    "textbox",
  ]) {
    const input = doc.createElement(
      ["contenteditable", "textbox"].includes(selector) ? "div" : selector,
    );
    if (selector === "contenteditable")
      input.setAttribute("contenteditable", "true");
    if (selector === "textbox") input.setAttribute("role", "textbox");
    input.tabIndex = 0;
    doc.body.append(input);
    input.focus();
    assert.equal(
      controllers.getControllerForCommand("cmd_paste"),
      controllers.native,
      `${selector} keeps its native command handling`,
    );
    assert.equal(paste(input).defaultPrevented, false);
    input.remove();
  }
  const dialog = doc.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  const confirm = doc.createElement("button");
  dialog.append(confirm);
  doc.body.append(dialog);
  confirm.focus();
  assert.equal(controllers.dispatch("cmd_paste"), false);
  assert.equal(paste(confirm).defaultPrevented, false);
  canvas.focus();
  assert.equal(
    controllers.dispatch("cmd_paste"),
    false,
    "an open modal blocks canvas paste even before focus moves into it",
  );
  dialog.remove();
  canvas.focus();
  assert.equal(controllers.native.isCommandEnabled("cmd_paste"), false);
  assert.equal(
    controllers.dispatch("cmd_paste"),
    true,
    "the canvas must enable native paste even though it is not an editor",
  );
  assert.equal(controllers.executions, 1);
  assert.equal(
    nativePasteHosts.get(initialFrame)!.count,
    1,
    "the replaced document cannot retain a canvas paste controller",
  );
  const imported = posted.filter(
    (message) => message.type === "academicDropStarted",
  );
  assert.equal(imported.length, 1);
  assert.deepEqual(imported[0].payload?.sources, sources);
  assert.equal(imported[0].payload?.interaction, "paste");
  assert.deepEqual(imported[0].payload?.position, { x: 400, y: 300 });
  iframe.dispatchEvent(new window.Event("load"));
  ready();
  assert.equal(
    controllers.count,
    2,
    "reload must replace, not accumulate, the canvas controller",
  );
  assert.equal(controllers.dispatch("cmd_paste"), true);
  assert.equal(controllers.executions, 2);
  assert.equal(
    posted.filter((message) => message.type === "academicDropStarted").length,
    2,
  );
  const detached = controllers.getControllerForCommand("cmd_paste")!;
  handle.destroy();
  assert.equal(controllers.count, 1);
  assert.equal(
    controllers.getControllerForCommand("cmd_paste"),
    controllers.native,
  );
  detached.doCommand("cmd_paste");
  assert.equal(
    controllers.executions,
    2,
    "a detached controller cannot dispatch paste into its old canvas",
  );
  assert.equal(paste(doc.body).defaultPrevented, false);
  const readonly = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "paste:readonly",
    editable: false,
    resolveNativeAcademicDrop: () =>
      assert.fail("readonly canvas cannot acquire annotations"),
  });
  const readonlyFrame = parent.querySelector("iframe")!;
  ready("paste:readonly");
  assert.equal(nativePasteHosts.get(readonlyFrame.contentWindow!)!.count, 1);
  assert.equal(
    paste(readonlyFrame.contentDocument!.body).defaultPrevented,
    false,
  );
  readonly.destroy();
});

test("PDF selection transfers reach canvas and note drafts through the owning ready document", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  const markdown =
    "> Selected PDF passage\n\n[Source](zotero://open-pdf/library/items/PDF12345?page=2&position=%7B%22pageIndex%22%3A1%2C%22rects%22%3A%5B%5B10%2C20%2C30%2C40%5D%5D%7D)";
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "pdf:canvas",
    resolveNativeAcademicDrop: () => ({ status: "ignored" }),
    resolvePdfSelectionTransfer: (transfer, document) => {
      assert.equal(document, iframe.contentDocument);
      return transfer.getData("zotero/annotation") ? markdown : null;
    },
  });
  t.after(() => handle.destroy());
  const iframe = parent.querySelector("iframe")!;
  const frame = iframe.contentWindow!;
  const doc = iframe.contentDocument!;
  doc.hasFocus = () => true;
  doc.documentElement.getBoundingClientRect = () =>
    ({ width: 800, height: 600 }) as DOMRect;
  iframe.getBoundingClientRect = () => ({ left: 15, top: 25 }) as DOMRect;
  const posted: ParentToWhiteboardMessage[] = [];
  frame.postMessage = ((message: ParentToWhiteboardMessage) =>
    posted.push(message)) as typeof frame.postMessage;
  window.dispatchEvent(
    new window.MessageEvent("message", {
      source: null,
      data: {
        source: WHITEBOARD_MESSAGE_SOURCE,
        channel: "pdf:canvas",
        v: WHITEBOARD_PROTOCOL_VERSION,
        type: "ready",
      },
    }),
  );
  const dispatch = (type: "paste" | "drop", target: Element) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    const transfer = {
      types: ["zotero/annotation", "text/plain"],
      getData: (type: string) =>
        type === "zotero/annotation"
          ? '[{"attachmentItemID":21,"text":"Selected PDF passage"}]'
          : "Selected PDF passage",
    };
    Object.defineProperties(event, {
      [type === "paste" ? "clipboardData" : "dataTransfer"]: {
        value: transfer,
      },
      clientX: { value: 115 },
      clientY: { value: 225 },
    });
    target.dispatchEvent(event);
    return event;
  };
  assert.equal(dispatch("paste", doc.body).defaultPrevented, true);
  const pasted = posted.at(-1)!;
  assert.equal(pasted.type, "pdfSelectionTransferred");
  if (pasted.type !== "pdfSelectionTransferred") return;
  assert.equal(pasted.payload.markdown, markdown);
  assert.deepEqual(pasted.payload.position, { x: 400, y: 300 });
  assert.equal(pasted.payload.interaction, "paste");
  const calls: unknown[] = [];
  assert.equal(
    forwardAcademicParentMessage(
      { insertPdfSelection: (payload) => calls.push(payload) } as Parameters<
        typeof forwardAcademicParentMessage
      >[0],
      pasted,
    ),
    true,
  );
  assert.deepEqual(calls, [pasted.payload]);
  assert.equal(dispatch("drop", iframe).defaultPrevented, true);
  const dropped = posted.at(-1)!;
  assert.equal(dropped.type, "pdfSelectionTransferred");
  if (dropped.type === "pdfSelectionTransferred")
    assert.deepEqual(dropped.payload.position, { x: 100, y: 200 });
  const textarea = doc.createElement("textarea");
  textarea.value = "A draft";
  textarea.dataset.pdfSelectionNote = "note-1";
  textarea.dataset.pdfSelectionRevision = "3";
  doc.body.append(textarea);
  textarea.focus();
  textarea.setSelectionRange(2, 7);
  assert.equal(dispatch("paste", textarea).defaultPrevented, true);
  const editing = posted.at(-1)!;
  assert.equal(editing.type, "pdfSelectionTransferred");
  if (editing.type === "pdfSelectionTransferred")
    assert.deepEqual(editing.payload.editing, {
      nodeId: "note-1",
      revision: 3,
      value: "A draft",
      from: 2,
      to: 7,
    });
  const dropPoints: Array<{ x: number; y: number }> = [];
  Object.defineProperty(doc, "caretPositionFromPoint", {
    configurable: true,
    value: (x: number, y: number) => {
      dropPoints.push({ x, y });
      return { offsetNode: textarea, offset: 1 };
    },
  });
  assert.equal(dispatch("drop", textarea).defaultPrevented, true);
  const editingDrop = posted.at(-1)!;
  assert.equal(editingDrop.type, "pdfSelectionTransferred");
  if (editingDrop.type === "pdfSelectionTransferred") {
    assert.equal(editingDrop.payload.editing?.from, 1);
    assert.equal(editingDrop.payload.editing?.to, 1);
  }
  assert.deepEqual(dropPoints, [{ x: 115, y: 225 }]);
  assert.equal(textarea.selectionStart, 1);
  assert.equal(textarea.selectionEnd, 1);
  textarea.setSelectionRange(2, 7);
  for (const caret of [null, { offsetNode: doc.body, offset: 0 }]) {
    Object.defineProperty(doc, "caretPositionFromPoint", {
      configurable: true,
      value: () => caret,
    });
    const count = posted.length;
    assert.equal(dispatch("drop", textarea).defaultPrevented, false);
    assert.equal(
      posted.length,
      count,
      "an unresolved drop keeps native ownership",
    );
    assert.equal(textarea.selectionStart, 2);
    assert.equal(textarea.selectionEnd, 7);
  }
  Object.defineProperty(doc, "caretPositionFromPoint", {
    configurable: true,
    value: undefined,
  });
  assert.equal(dispatch("drop", textarea).defaultPrevented, false);
  const input = doc.createElement("input");
  doc.body.append(input);
  assert.equal(dispatch("paste", input).defaultPrevented, false);
  handle.destroy();
  const count = posted.length;
  assert.equal(dispatch("paste", textarea).defaultPrevented, false);
  assert.equal(posted.length, count);
});

test("configured shortcuts initialize and update the running canvas through the validated bridge", (t) => {
  const window = installProductionEditorWindow(t);
  const parent = window.document.createElement("div");
  window.document.body.append(parent);
  const initial = defaultWhiteboardShortcuts("MacIntel");
  const latest = {
    ...initial,
    rect: "P",
    pan: "F6",
    constrain: "X",
    delete: "",
  };
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: window as unknown as globalThis.Window,
    channel: "shortcut-test",
    shortcuts: initial,
  });
  const iframe = parent.querySelector("iframe")!;
  const posted: Array<{
    type: string;
    payload?: { shortcuts?: WhiteboardShortcuts };
  }> = [];
  iframe.contentWindow!.postMessage = ((message: unknown) =>
    posted.push(
      message as (typeof posted)[number],
    )) as typeof iframe.contentWindow.postMessage;
  handle.setShortcuts({ ...initial, rect: "F7" });
  handle.setShortcuts(latest);
  window.dispatchEvent(
    new window.MessageEvent("message", {
      source: null,
      data: {
        source: WHITEBOARD_MESSAGE_SOURCE,
        channel: "shortcut-test",
        v: WHITEBOARD_PROTOCOL_VERSION,
        type: "ready",
      },
    }),
  );
  assert.deepEqual(posted[0].payload?.shortcuts, initial);
  assert.equal(
    posted.filter((message) => message.type === "setShortcuts").length,
    1,
  );
  assert.deepEqual(posted.at(-1)?.payload?.shortcuts, latest);
  const accepted: ParentToWhiteboardMessage[] = [];
  const message = {
    ...posted.at(-1)!,
    source: WHITEBOARD_MESSAGE_SOURCE,
    channel: "shortcut-test",
    v: WHITEBOARD_PROTOCOL_VERSION,
  };
  assert.equal(
    dispatchWhiteboardParentMessageEvent(
      { source: null, data: message } as MessageEvent,
      iframe.contentWindow as unknown as WindowProxy,
      "shortcut-test",
      (message) => accepted.push(message),
    ),
    true,
  );
  assert.equal(accepted.length, 1);
  assert.equal(
    dispatchWhiteboardParentMessageEvent(
      {
        source: null,
        data: {
          ...message,
          payload: { shortcuts: { ...latest, rect: "unknown key" } },
        },
      } as MessageEvent,
      iframe.contentWindow as unknown as WindowProxy,
      "shortcut-test",
      (message) => accepted.push(message),
    ),
    false,
  );
  handle.setShortcuts(initial);
  assert.deepEqual(posted.at(-1)?.payload?.shortcuts, initial);
  handle.destroy();
  const count = posted.length;
  handle.setShortcuts(latest);
  assert.equal(posted.length, count);
});

test("an unacknowledged agent reservation times out and the open editor can answer subsequent requests", async (t) => {
  const w = installProductionEditorWindow(t),
    parent = w.document.createElement("div");
  w.document.body.append(parent);
  const channel = "agent-timeout";
  const handle = createWhiteboardEditor(parent as unknown as HTMLElement, {
    win: w as unknown as globalThis.Window,
    channel,
  });
  t.after(() => handle.destroy());
  const frame = parent.querySelector("iframe")!;
  let requestId = "";
  frame.contentWindow!.postMessage = ((m: {
    type: string;
    payload: { requestId: string };
  }) => {
    if (m.type === "canvasCardCommand") requestId = m.payload.requestId;
  }) as typeof frame.contentWindow.postMessage;
  const deliver = (type: string, payload: unknown) =>
    w.dispatchEvent(
      new w.MessageEvent("message", {
        source: frame.contentWindow!,
        data: {
          v: WHITEBOARD_PROTOCOL_VERSION,
          source: WHITEBOARD_MESSAGE_SOURCE,
          channel,
          type,
          ...(payload === undefined ? {} : { payload }),
        },
      }),
    );
  deliver("ready", undefined);
  const actualTimeout = w.setTimeout.bind(w);
  w.setTimeout = ((fn: () => void, delay: number) =>
    actualTimeout(fn, delay === 8000 ? 1 : delay)) as typeof w.setTimeout;
  const batch = {
    command: "agentBatch" as const,
    batchId: "one",
    expectedRev: 0,
    expiresAt: Date.now() + 5000,
    operations: [
      { op: "addNote" as const, id: "test", x: 0, y: 0, content: "Test" },
    ],
  };
  const timedOut = handle.requestCardCommand(1, batch);
  assert.ok(requestId);
  deliver("canvasCardReply", {
    requestId,
    result: {
      status: "placed",
      nodeIds: ["test"],
      transaction: { rev: 1, document: { nodes: "invalid" } },
    },
  });
  await assert.rejects(timedOut, /timeout/);
  const resumed = handle.requestCardCommand(1, {
    command: "finishAgentBatch",
    batchId: "one",
    commit: false,
  });
  deliver("canvasCardReply", {
    requestId,
    result: { status: "placed", nodeIds: ["test"] },
  });
  assert.equal((await resumed).status, "placed");
});
