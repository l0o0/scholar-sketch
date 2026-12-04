import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { Window } from "happy-dom";
import { mountSlidesWorkspace } from "../../src/modules/slides/workspace.ts";
import type { SlidesSnapshot } from "../../src/modules/slides/service.ts";
import {
  envelope,
  type SlidesEvent,
  type SlidesInitial,
  type SlidesOp,
  type SlidesOperations,
} from "../../packages/slides/src/protocol.ts";

export async function openTestWorkspace(
  t: TestContext,
  win: Window,
  item: Zotero.Item,
  snapshot: SlidesSnapshot,
  onLocation = (_id: string) => {},
) {
  if (typeof addon === "undefined") {
    Object.defineProperty(globalThis, "addon", {
      configurable: true,
      value: { data: { config: { addonRef: "scholar-sketch" } } },
    });
    t.after(() => {
      Reflect.deleteProperty(globalThis, "addon");
    });
  }
  // Happy DOM supplies the iframe element; Node supplies its real message port pair.
  Object.defineProperty(win, "MessageChannel", {
    configurable: true,
    value: MessageChannel,
  });
  const host = win.document.createElement("div") as unknown as HTMLElement;
  win.document.body.append(host);
  const view = mountSlidesWorkspace(
    host,
    item,
    snapshot,
    undefined,
    onLocation,
    () => true,
  );
  const frame = host.querySelector("iframe")!;
  const peer = frame.contentWindow!;
  const session = frame.src.split("#").at(-1)!;
  let initial: SlidesInitial | undefined,
    seq = 0;
  const events: SlidesEvent[] = [];
  const responses = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  let port: MessagePort;
  function send(data: Record<string, unknown>) {
    port.postMessage(envelope(session, data));
  }
  function receive(m: {
    type: string;
    initial?: SlidesInitial;
    event?: SlidesEvent;
    id?: number;
    error?: string;
    code?: string;
    result?: unknown;
  }) {
    if (m.type === "init") initial = m.initial;
    if (m.type === "event") {
      const e = m.event as SlidesEvent;
      events.push(e);
      if (e.type === "snapshot") initial = e.initial;
    }
    if (m.type === "response") {
      const waiter = responses.get(m.id!);
      responses.delete(m.id!);
      if (m.error)
        waiter?.reject(Object.assign(new Error(m.error), { code: m.code }));
      else waiter?.resolve(m.result);
    }
    if (m.type === "flush") send({ type: "flushed", id: m.id });
  }
  peer.postMessage = ((
    message: Record<string, unknown>,
    origin: string,
    transfers: MessagePort[],
  ) => {
    assert.equal(message.type, "connect");
    assert.equal(message.session, session);
    assert.equal(origin, "*");
    port = transfers[0];
    port.onmessage = ({ data }) => receive(data);
    port.start();
    send({ type: "ready" });
  }) as typeof peer.postMessage;
  frame.dispatchEvent(new win.Event("load") as unknown as Event);
  t.after(() => port?.close());
  await t.waitFor(() => assert.ok(initial));
  async function request<K extends SlidesOp>(
    op: K,
    args: SlidesOperations[K]["input"],
  ) {
    const id = ++seq;
    return new Promise<SlidesOperations[K]["output"]>((resolve, reject) => {
      responses.set(id, {
        resolve: resolve as (result: unknown) => void,
        reject,
      });
      send({ type: "request", id, op, args });
    });
  }
  function style() {
    for (const e of [...events].reverse()) {
      if (e.type === "style") return e.css;
      if (e.type === "snapshot") return e.initial.styleCss;
    }
    return initial!.styleCss;
  }
  return { view, host, events, request, style, initial: () => initial! };
}
