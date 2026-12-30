import { createRoot } from "react-dom/client";
import { SlidesApp } from "./app";
import {
  envelope,
  inSession,
  type SlidesEvent,
  type SlidesInitial,
  type SlidesPort,
} from "./protocol";

const session = location.hash.slice(1);
const waiters = new Map<
  number,
  { resolve(value: unknown): void; reject(error: Error): void }
>();
const listeners = new Set<(event: SlidesEvent) => void>();
let pendingEvents: SlidesEvent[] | undefined = [];
let flush: (() => Promise<void>) | undefined;
let nextId = 0;
let connection: MessagePort | undefined;
const send = (data: Record<string, unknown>) =>
  connection?.postMessage(envelope(session, data));
const port: SlidesPort = {
  supportsLibraryLinks: true,
  request(op, args) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      waiters.set(id, { resolve: resolve as (value: unknown) => void, reject });
      send({ type: "request", id, op, args });
    });
  },
  subscribe(listener) {
    listeners.add(listener);
    const pending = pendingEvents;
    pendingEvents = undefined;
    pending?.forEach(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  onFlush(callback) {
    flush = callback;
    return () => {
      if (flush === callback) flush = undefined;
    };
  },
};
const root = createRoot(document.getElementById("root")!);
async function receive(event: MessageEvent) {
  if (!inSession(event.data, session)) return;
  const data = event.data;
  if (data.type === "init") {
    root.render(
      <SlidesApp
        initial={data.initial as SlidesInitial}
        port={port}
        mathCss={typeof data.mathCss === "string" ? data.mathCss : undefined}
      />,
    );
  } else if (data.type === "event") {
    const message = data.event as SlidesEvent;
    if (pendingEvents) pendingEvents.push(message);
    else for (const listener of listeners) listener(message);
  } else if (data.type === "flush") {
    try {
      await flush?.();
      send({ type: "flushed", id: data.id });
    } catch (error) {
      send({ type: "flushed", id: data.id, error: String(error) });
    }
  } else if (data.type === "response" && typeof data.id === "number") {
    const waiter = waiters.get(data.id);
    waiters.delete(data.id);
    if (data.error)
      waiter?.reject(
        Object.assign(new Error(String(data.error)), { code: data.code }),
      );
    else waiter?.resolve(data.result);
  }
}
window.addEventListener("message", (event) => {
  if (
    connection ||
    (event.source !== parent &&
      !(event.source === null && location.protocol === "chrome:")) ||
    !inSession(event.data, session) ||
    event.data.type !== "connect" ||
    !event.ports[0]
  )
    return;
  connection = event.ports[0];
  connection.onmessage = (e) => void receive(e as MessageEvent);
  connection.start();
  send({ type: "ready" });
});
