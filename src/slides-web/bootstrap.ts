import { mountSlidesWeb, type SlidesWebInitial } from "./editor";
import "./editor.css";

const root = document.getElementById("slides-web")!;
const token = location.hash.slice(1);

async function request<T>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(location.pathname, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({ action, ...payload }),
    credentials: "omit",
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) {
    const code =
      "code" in result && typeof result.code === "string"
        ? result.code
        : "UNAVAILABLE";
    throw Object.assign(new Error(code), { code });
  }
  return result as T;
}
async function open() {
  const initial = await request<SlidesWebInitial>("open");
  const images = new Map<string, Promise<string>>();
  const assetRevision = initial.revision;
  mountSlidesWeb(root, initial, {
    save: (deck, expectedRevision) =>
      request("save", { deck, expectedRevision }),
    loadCitations: (revision) => request("citations", { revision }),
    imageUrl(path) {
      let url = images.get(path);
      if (!url) {
        url = request<{ mimeType: string; base64: string }>("image", {
          path,
          revision: assetRevision,
        })
          .then((asset) => "data:" + asset.mimeType + ";base64," + asset.base64)
          .catch((error) => {
            images.delete(path);
            throw error;
          });
        images.set(path, url);
      }
      return url;
    },
  });
}
void open().catch(() => {
  root.setAttribute("role", "alert");
  root.textContent = navigator.language.startsWith("zh")
    ? "无法打开演示稿。请在 Zotero 的演示稿中再次点击「在浏览器中打开」。"
    : navigator.language.startsWith("ru")
      ? "Не удалось открыть презентацию. Нажмите «Открыть в браузере» в Zotero ещё раз."
      : "Could not open this presentation. Choose “Open in browser” again in Zotero.";
});
