import { randomID } from "../artifacts/repository";
import { ArtifactError } from "../artifacts/schema";
import { resolveManuscriptCitations } from "../markdown/paper/citations";
import { slideCitationIds } from "./page-render";
import { saveEditedSlideDeck, slidesService } from "./service";
import { SLIDES_LIMITS } from "./schema";
import { readSlideStyleSettings } from "./style-preferences";
import { BUILTIN_SLIDE_PRESETS, selectedSlidePreset } from "./style-settings";

export const SLIDES_WEB_PATH = "/scholar-sketch/slides";
interface OpenDeck {
  item: Zotero.Item;
  revision: string;
  slideId: string;
  styleCss: string;
  writable: boolean;
}
interface WebRequest {
  method: string;
  headers: Record<string, string | undefined>;
  searchParams: URLSearchParams;
  data: unknown;
}
const sessions = new Map<string, OpenDeck & { lastUsed: number }>();
const pendingSaves = new Set<Promise<unknown>>();
let stopped = false;
const idleLimit = 12 * 60 * 60 * 1000;
const staticTypes = {
  "editor.js": "text/javascript; charset=utf-8",
  "editor.css": "text/css; charset=utf-8",
};
type Reply = [number, Record<string, string>, string];
function reply(status: number, type: string, body: string): Reply {
  return [
    status,
    {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    },
    body,
  ];
}
const json = (status: number, body: unknown) =>
  reply(status, "application/json; charset=utf-8", JSON.stringify(body));

function currentPort() {
  return (Zotero.Server as typeof Zotero.Server & { readonly port: number })
    .port;
}
function canWrite(item: Zotero.Item) {
  const library = Zotero.Libraries.get(item.libraryID);
  return (
    !item.deleted &&
    item.isEditable() &&
    !!library &&
    library.editable &&
    library.filesEditable
  );
}
class SlidesWebEndpoint {
  supportedMethods = ["GET", "POST"];
  supportedDataTypes = ["application/json"];
  permitBookmarklet = false;
  // The host opts only this route into browser requests. Data also requires the deck session.
  allowRequestsFromUnsafeWebContent = true;
  async init({
    method,
    headers,
    searchParams,
    data,
  }: WebRequest): Promise<Reply> {
    const address = "127.0.0.1:" + currentPort();
    if (headers.host !== address) return json(403, { code: "FORBIDDEN" });
    if (method === "GET") {
      const file = searchParams.get("asset");
      if (file === null)
        return reply(
          200,
          "text/html; charset=utf-8",
          '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Scholar Sketch Slides</title><link rel="stylesheet" href="?asset=editor.css"><script defer src="?asset=editor.js"></script></head><body><main id="slides-web"></main></body></html>',
        );
      if (file !== "editor.js" && file !== "editor.css")
        return json(404, { code: "NOT_FOUND" });
      const resource = await Zotero.File.getContentsFromURLAsync(
        `chrome://${addon.data.config.addonRef}/content/slides-web/${file}`,
      );
      if (typeof resource !== "string" || !resource)
        return json(503, { code: "UNAVAILABLE" });
      return reply(200, staticTypes[file], resource);
    }
    if (
      method !== "POST" ||
      headers.origin !== "http://" + address ||
      headers["content-type"]?.split(";")[0].trim() !== "application/json"
    )
      return json(403, { code: "FORBIDDEN" });
    const token = headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1];
    const session = token && sessions.get(token);
    if (!session || Date.now() - session.lastUsed >= idleLimit) {
      if (token) sessions.delete(token);
      return json(403, { code: "SESSION_EXPIRED" });
    }
    session.lastUsed = Date.now();
    if (!data || typeof data !== "object" || !("action" in data))
      return json(400, { code: "INVALID_ARGUMENT" });
    try {
      const { item } = session;
      if (data.action === "open" || data.action === "citations") {
        let revision = session.writable ? undefined : session.revision;
        if (data.action === "citations") {
          if (!("revision" in data) || typeof data.revision !== "string")
            return json(400, { code: "INVALID_ARGUMENT" });
          if (!session.writable && data.revision !== session.revision)
            return json(403, { code: "READ_ONLY" });
          revision = data.revision;
        }
        const snapshot = await slidesService.read(item.id, revision);
        const citations = await resolveManuscriptCitations(
          snapshot.deck.slides.flatMap(slideCitationIds),
          item.libraryID,
        );
        if (data.action === "citations") return json(200, citations);
        return json(200, {
          deck: snapshot.deck,
          revision: snapshot.revision,
          slideId: session.slideId,
          styleCss:
            snapshot.revision === session.revision
              ? session.styleCss
              : (snapshot.deck.style?.css ??
                (snapshot.styleIssue
                  ? BUILTIN_SLIDE_PRESETS[0]
                  : selectedSlidePreset(readSlideStyleSettings())
                ).css),
          editable: session.writable && !snapshot.issue && canWrite(item),
          citations,
          locale: Zotero.locale,
        });
      }
      if (
        data.action === "image" &&
        "path" in data &&
        typeof data.path === "string" &&
        "revision" in data &&
        typeof data.revision === "string"
      ) {
        if (!session.writable && data.revision !== session.revision)
          return json(403, { code: "READ_ONLY" });
        const asset = await slidesService.getAsset(
          item.id,
          data.path,
          data.revision,
        );
        return json(200, { mimeType: asset.mimeType, base64: asset.base64 });
      }
      if (
        data.action === "save" &&
        "expectedRevision" in data &&
        typeof data.expectedRevision === "string" &&
        "deck" in data
      ) {
        const assertWritable = () => {
          if (
            sessions.get(token) !== session ||
            !session.writable ||
            !canWrite(item)
          )
            throw new ArtifactError("READ_ONLY", "Slides are read-only");
        };
        assertWritable();
        if (Number(headers["content-length"]) > SLIDES_LIMITS.jsonBytes + 1024)
          return json(400, { code: "LIMIT_EXCEEDED" });
        const save = saveEditedSlideDeck(
          item,
          data.expectedRevision,
          data.deck,
          assertWritable,
        );
        pendingSaves.add(save);
        try {
          const saved = await save;
          return json(200, { revision: saved.revision });
        } finally {
          pendingSaves.delete(save);
        }
      }
      return json(400, { code: "INVALID_ARGUMENT" });
    } catch (error) {
      if (error instanceof ArtifactError) {
        const status =
          error.code === "WRITE_CONFLICT"
            ? 409
            : error.code === "READ_ONLY"
              ? 403
              : 400;
        return json(status, { code: error.code });
      }
      ztoolkit.log("Slide web editor request failed", error);
      return json(500, { code: "UNAVAILABLE" });
    }
  }
}
export function launchSlidesWebEditor(deck: OpenDeck) {
  if (stopped) throw new Error("Slide web editor is shutting down");
  const port = currentPort();
  const registry = Zotero.Server.Endpoints;
  if (
    registry[SLIDES_WEB_PATH] &&
    registry[SLIDES_WEB_PATH] !== SlidesWebEndpoint
  )
    throw new Error("Slide editor address is already in use");
  registry[SLIDES_WEB_PATH] = SlidesWebEndpoint;
  const now = Date.now();
  for (const [key, session] of sessions)
    if (now - session.lastUsed >= idleLimit) sessions.delete(key);
  const token = randomID();
  sessions.set(token, { ...deck, lastUsed: now });
  try {
    Zotero.launchURL(`http://127.0.0.1:${port}${SLIDES_WEB_PATH}#${token}`);
  } catch (error) {
    sessions.delete(token);
    throw error;
  }
}
export async function closeSlidesWebAccess() {
  stopped = true;
  sessions.clear();
  const registry = Zotero.Server?.Endpoints;
  if (registry?.[SLIDES_WEB_PATH] === SlidesWebEndpoint)
    delete registry[SLIDES_WEB_PATH];
  await Promise.allSettled(pendingSaves);
}
