import { element } from "../../ui/element";
import { artifactString as label } from "./i18n";
import type { ArtifactAnchor, ArtifactRevision, ArtifactAsset } from "./schema";

const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const textTypes = new Set(["text/csv", "application/json"]);
const maxPreviewBytes = 256 * 1024;
const maxPreviewRows = 100;
const maxPreviewColumns = 20;

export { element };

export function button(doc: Document, text: string, action: () => void) {
  const node = element(doc, "button", text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export interface ReadingState {
  scrollTop: number;
  zoom: number;
  location?: ArtifactAnchor;
}

type Region = Extract<ArtifactAnchor, { type: "region" }>;
type Asset = {
  id: string;
  mimeType: string;
  size: number;
  base64: string;
};

interface ContentActions {
  addFeedback(anchor: ArtifactAnchor, quote?: string): void;
  fetchAsset(id: string): Promise<Asset>;
  exportAsset(id: string, filename?: string): void;
}

function image(
  container: HTMLElement,
  assetId: string,
  caption: string | undefined,
  state: ReadingState,
  actions: ContentActions,
  isMounted: () => boolean,
) {
  const doc = container.ownerDocument;
  const figure = element(doc, "figure");
  const scroller = element(doc, "div");
  scroller.className = "sketch-artifact-image-scroll";
  const frame = element(doc, "div");
  frame.className = "sketch-artifact-image-frame";
  frame.tabIndex = -1;
  const img = element(doc, "img");
  img.alt = caption || label("image");
  img.draggable = false;
  const marker = element(doc, "div");
  marker.className = "sketch-artifact-region";
  marker.hidden = true;
  frame.append(img, marker);
  scroller.append(frame);

  const tools = element(doc, "div");
  tools.className = "sketch-artifact-controls";
  const zoomLabel = element(doc, "label", label("zoom"));
  const zoom = element(doc, "input");
  zoom.type = "range";
  zoom.min = "50";
  zoom.max = "300";
  zoom.step = "25";
  zoom.value = String(state.zoom);
  const applyZoom = () => {
    state.zoom = zoom.valueAsNumber;
    scroller.style.setProperty("--image-zoom", `${zoom.value}%`);
  };
  zoom.addEventListener("input", applyZoom);
  applyZoom();
  zoomLabel.append(zoom);
  tools.append(zoomLabel);
  figure.append(tools, scroller);
  if (caption) figure.append(element(doc, "figcaption", caption));
  container.append(figure);
  tools.hidden = true;
  const broken = () => {
    if (isMounted() && figure.isConnected)
      figure.replaceChildren(element(doc, "p", label("image-failed")));
  };
  img.addEventListener("error", broken, { once: true });
  img.addEventListener(
    "load",
    () => {
      tools.hidden = false;
    },
    { once: true },
  );
  void actions.fetchAsset(assetId).then((asset) => {
    if (!isMounted()) return;
    if (!imageTypes.has(asset.mimeType)) {
      broken();
      return;
    }
    img.src = `data:${asset.mimeType};base64,${asset.base64}`;
  }, broken);

  const mark = (region: Region) => {
    marker.style.left = `${region.x * 100}%`;
    marker.style.top = `${region.y * 100}%`;
    marker.style.width = `${region.width * 100}%`;
    marker.style.height = `${region.height * 100}%`;
    marker.hidden = false;
  };

  {
    const controls = element(doc, "div");
    controls.className = "sketch-artifact-controls";
    controls.hidden = true;
    const values = [
      ["region-x", 25],
      ["region-y", 25],
      ["region-width", 50],
      ["region-height", 50],
    ] as const;
    const [x, y, width, height] = values.map(([key, value]) => {
      const field = element(doc, "label", label(key));
      const input = element(doc, "input");
      input.type = "number";
      input.min = "0";
      input.max = "100";
      input.step = "0.1";
      input.value = String(value);
      field.append(input);
      controls.append(field);
      return input;
    });
    const status = element(doc, "span");
    status.setAttribute("role", "status");
    const use = (region: Region) => {
      mark(region);
      controls.hidden = true;
      status.textContent = "";
      choose.textContent = label("region");
      choose.setAttribute("aria-expanded", "false");
      actions.addFeedback(region, caption);
    };
    const choose = button(doc, label("region"), () => {
      controls.hidden = !controls.hidden;
      status.textContent = controls.hidden ? "" : label("region-hint");
      choose.textContent = label(controls.hidden ? "region" : "region-cancel");
      choose.setAttribute("aria-expanded", String(!controls.hidden));
      if (!controls.hidden) x.focus();
    });
    choose.setAttribute("aria-expanded", "false");
    controls.append(
      button(doc, label("region-use"), () => {
        const region: Region = {
          type: "region",
          x: x.valueAsNumber / 100,
          y: y.valueAsNumber / 100,
          width: width.valueAsNumber / 100,
          height: height.valueAsNumber / 100,
        };
        if (
          ![x, y, width, height].every(
            (input) =>
              input.validity.valid && Number.isFinite(input.valueAsNumber),
          ) ||
          region.width <= 0 ||
          region.height <= 0 ||
          region.x + region.width > 1 ||
          region.y + region.height > 1
        ) {
          status.textContent = label("region-invalid");
          return;
        }
        use(region);
      }),
    );
    tools.append(choose, status);
    scroller.before(controls);

    const point = (event: PointerEvent) => {
      const bounds = img.getBoundingClientRect();
      const clamp = (value: number) => Math.max(0, Math.min(1, value));
      return {
        x: clamp((event.clientX - bounds.left) / bounds.width),
        y: clamp((event.clientY - bounds.top) / bounds.height),
      };
    };
    let start: ReturnType<typeof point> | undefined;
    img.addEventListener("pointerdown", (event) => {
      if (controls.hidden || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      start = point(event);
      img.setPointerCapture(event.pointerId);
    });
    img.addEventListener("pointercancel", () => {
      start = undefined;
    });
    img.addEventListener("pointerup", (event) => {
      if (!start || !event.isPrimary) return;
      const end = point(event);
      const first = start;
      start = undefined;
      const width = Math.abs(end.x - first.x);
      const height = Math.abs(end.y - first.y);
      if (width > 0 && height > 0)
        use({
          type: "region",
          x: Math.min(first.x, end.x),
          y: Math.min(first.y, end.y),
          width,
          height,
        });
    });
  }
  return (region: Region) => {
    mark(region);
    return frame;
  };
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  const finishCell = () => {
    if (row.length <= maxPreviewColumns) row.push(value);
    value = "";
  };
  for (let i = 0; i < text.length && rows.length <= maxPreviewRows + 1; i++) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') {
      value += '"';
      i++;
    } else if (char === '"' && (quoted || !value)) quoted = !quoted;
    else if (!quoted && char === ",") finishCell();
    else if (!quoted && (char === "\r" || char === "\n")) {
      finishCell();
      rows.push(row);
      row = [];
      if (char === "\r" && text[i + 1] === "\n") i++;
    } else value += char;
  }
  if (value || row.length) {
    finishCell();
    rows.push(row);
  }
  return rows;
}

function dataPreview(container: HTMLElement, asset: Asset) {
  const doc = container.ownerDocument;
  if (!textTypes.has(asset.mimeType) || asset.size > maxPreviewBytes) return;
  const bytes = Uint8Array.from(atob(asset.base64), (char) =>
    char.charCodeAt(0),
  );
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  let rows: unknown[][];
  if (asset.mimeType === "text/csv") {
    rows = csvRows(text);
  } else {
    const value: unknown = JSON.parse(text);
    const list = Array.isArray(value) ? value : [value];
    const records = list.filter(
      (entry): entry is Record<string, unknown> =>
        entry !== null && typeof entry === "object" && !Array.isArray(entry),
    );
    if (records.length > 0 && records.length === list.length) {
      const columns = [
        ...new Set(records.slice(0, maxPreviewRows).flatMap(Object.keys)),
      ].slice(0, maxPreviewColumns + 1);
      rows = [
        columns,
        ...records
          .slice(0, maxPreviewRows)
          .map((record) => columns.map((column) => record[column])),
      ];
      if (list.length > maxPreviewRows) rows.push([]);
    } else {
      const values = list
        .slice(0, maxPreviewRows + 1)
        .map((entry) => (Array.isArray(entry) ? entry : [entry]));
      const columns = Math.max(1, ...values.map((row) => row.length));
      rows = [
        Array.from(
          { length: Math.min(columns, maxPreviewColumns + 1) },
          (_, index) => String(index + 1),
        ),
        ...values,
      ];
    }
  }
  const [header, ...body] = rows;
  if (!header?.length) return;
  const scroller = element(doc, "div");
  scroller.className = "sketch-artifact-table";
  const table = element(doc, "table");
  const thead = element(doc, "thead");
  const heading = element(doc, "tr");
  for (const value of header.slice(0, maxPreviewColumns)) {
    const th = element(doc, "th", String(value ?? ""));
    th.scope = "col";
    heading.append(th);
  }
  thead.append(heading);
  const tbody = element(doc, "tbody");
  for (const values of body.slice(0, maxPreviewRows)) {
    const tr = element(doc, "tr");
    for (const value of values.slice(0, maxPreviewColumns)) {
      tr.append(
        element(
          doc,
          "td",
          typeof value === "object" && value !== null
            ? JSON.stringify(value)
            : String(value ?? ""),
        ),
      );
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  scroller.append(table);
  if (
    body.length > maxPreviewRows ||
    rows.some((row) => row.length > maxPreviewColumns)
  )
    scroller.append(element(doc, "p", label("data-preview-limited")));
  container.replaceChildren(scroller);
}

function fileView(
  asset: ArtifactAsset,
  doc: Document,
  actions: ContentActions,
  isMounted: () => boolean,
) {
  const section = element(doc, "section");
  const meta = element(
    doc,
    "p",
    [asset.filename, asset.mimeType, `${Math.ceil(asset.size / 1024)} KiB`]
      .filter(Boolean)
      .join(" · "),
  );
  const exportButton = button(doc, label("save-file"), () =>
    actions.exportAsset(asset.id, asset.filename),
  );
  section.append(meta, exportButton);
  if (textTypes.has(asset.mimeType) && asset.size <= maxPreviewBytes) {
    const output = element(doc, "div");
    section.append(output);
    void actions
      .fetchAsset(asset.id)
      .then((value) => {
        if (isMounted()) dataPreview(output, value);
      })
      .catch(() => {
        if (isMounted()) output.textContent = label("data-preview-failed");
      });
  }
  return section;
}

export function mountArtifactContent(
  article: HTMLElement,
  revision: ArtifactRevision,
  state: ReadingState,
  actions: ContentActions,
) {
  const doc = article.ownerDocument;
  let mounted = true;
  const isMounted = () => mounted;
  let showRegion: ReturnType<typeof image> | undefined;
  if (revision.kind === "image") {
    showRegion = image(
      article,
      revision.content.assetId,
      revision.content.caption,
      state,
      actions,
      isMounted,
    );
  } else {
    const assetId = revision.content.assetId;
    const asset = revision.assets.find((entry) => entry.id === assetId);
    if (revision.content.caption)
      article.append(element(doc, "p", revision.content.caption));
    if (asset) article.append(fileView(asset, doc, actions, isMounted));
  }

  return {
    locate(anchor: ArtifactAnchor, focus: boolean) {
      const target = anchor.type === "region" ? showRegion?.(anchor) : article;
      if (!target) return false;
      if (focus) {
        target.scrollIntoView({ block: "center" });
        target.focus({ preventScroll: true });
      }
      return true;
    },
    dispose() {
      mounted = false;
      article.replaceChildren();
    },
  };
}
