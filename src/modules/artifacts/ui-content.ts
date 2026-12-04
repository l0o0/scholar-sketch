import MarkdownIt from "markdown-it";
import { getString } from "../../utils/locale";
import { mountMermaidBlock } from "../markdown/mermaid-view";
import { mountRenderedMarkdown } from "../markdown/preview-dom";
import { chartGeometry, chartPointText } from "./chart";
import { artifactString as label } from "./i18n";
import type {
  ArtifactAnchor,
  ArtifactCitation,
  ArtifactRevision,
  ArtifactAsset,
  ChartBlock,
  ReportBlock,
} from "./schema";

const markdown = new MarkdownIt({ html: false });
markdown.disable("image");
markdown.validateLink = (url) => /^(https?:|mailto:)/i.test(url);
markdown.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  tokens[index].attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, index, options);
};

const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const textTypes = new Set(["text/csv", "application/json"]);
const maxPreviewBytes = 256 * 1024;
const maxPreviewRows = 100;
const maxPreviewColumns = 20;
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  if (text !== undefined) node.textContent = text;
  return node as HTMLElementTagNameMap[K];
}

export function button(doc: Document, text: string, action: () => void) {
  const node = element(doc, "button", text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export interface TableView {
  query: string;
  sort?: { column: string; descending: boolean };
}

interface ChartView {
  zoom: number;
  pointId?: string;
}

export interface ReadingState {
  scrollTop: number;
  tables: Map<string, TableView>;
  zoom: Map<string, number>;
  charts?: Map<string, ChartView>;
  location?: ArtifactAnchor;
}

type TableBlock = Extract<ReportBlock, { type: "table" }>;
type Region = Extract<ArtifactAnchor, { type: "region" }>;
type Asset = {
  id: string;
  mimeType: string;
  size: number;
  base64: string;
};

interface ContentActions {
  addFeedback(anchor: ArtifactAnchor, quote?: string): void;
  extract?(anchor: ArtifactAnchor, quote?: string): void;
  fetchAsset(id: string): Promise<Asset>;
  exportAsset(id: string, filename?: string): void;
  canOpenSource(citation: ArtifactCitation): Promise<boolean>;
  openSource(citation: ArtifactCitation): void;
  mountDiagram?: typeof mountMermaidBlock;
}

function tableRows(block: TableBlock, state: TableView) {
  const query = state.query.trim().toLocaleLowerCase();
  const rows = query
    ? block.rows.filter((row) =>
        block.columns.some((column) =>
          String(row.cells[column.id] ?? "")
            .toLocaleLowerCase()
            .includes(query),
        ),
      )
    : block.rows.slice();
  const sort = state.sort;
  if (sort) {
    const direction = sort.descending ? -1 : 1;
    rows.sort((a, b) => {
      const first = a.cells[sort.column];
      const second = b.cells[sort.column];
      const numbers = typeof first === "number";
      if (numbers && typeof second === "number")
        return direction * (first - second);
      if (numbers !== (typeof second === "number"))
        return direction * (numbers ? -1 : 1);
      return (
        direction * collator.compare(String(first ?? ""), String(second ?? ""))
      );
    });
  }
  return rows;
}

function reportTable(
  parent: HTMLElement,
  block: TableBlock,
  state: TableView,
  actions: ContentActions,
  sourceLinks: (ids?: string[]) => HTMLElement | undefined,
) {
  const doc = parent.ownerDocument;
  const search = element(doc, "input");
  search.type = "search";
  search.value = state.query;
  search.placeholder = label("filter");
  search.setAttribute("aria-label", label("filter"));
  const table = element(doc, "table");
  const heading = element(doc, "tr");
  const body = element(doc, "tbody");
  const status = element(doc, "p", label("no-rows"));
  status.setAttribute("role", "status");
  const head = element(doc, "thead");
  const sortHeaders = new Map<string, HTMLTableCellElement>();
  const rowNodes = new Map<string, HTMLTableRowElement>();
  for (const column of block.columns) {
    const th = element(doc, "th");
    th.scope = "col";
    th.append(
      button(doc, column.label, () => {
        state.sort = {
          column: column.id,
          descending:
            state.sort?.column === column.id && !state.sort.descending,
        };
        render();
      }),
    );
    sortHeaders.set(column.id, th);
    heading.append(th);
  }
  const reviewHeading = element(doc, "th");
  reviewHeading.scope = "col";
  reviewHeading.setAttribute("aria-label", label("feedback"));
  heading.append(reviewHeading);
  head.append(heading);
  table.append(head, body);
  const scroller = element(doc, "div");
  scroller.className = "sketch-artifact-table";
  scroller.append(table);
  parent.append(search, scroller, status);

  function render() {
    const sort = state.sort;
    for (const [key, th] of sortHeaders) {
      if (sort?.column === key)
        th.setAttribute(
          "aria-sort",
          sort.descending ? "descending" : "ascending",
        );
      else th.removeAttribute("aria-sort");
    }
    const rows = tableRows(block, state);
    const fragment = doc.createDocumentFragment();
    rowNodes.clear();
    for (const row of rows) {
      const values = block.columns.map((column) =>
        String(row.cells[column.id] ?? ""),
      );
      const tr = element(doc, "tr");
      tr.tabIndex = -1;
      values.forEach((value) => tr.append(element(doc, "td", value)));
      const annotate = button(doc, "+", () =>
        actions.addFeedback(
          { type: "row", blockId: block.id, rowId: row.id },
          values.join(" · "),
        ),
      );
      const rowLabel = label("feedback-row", { row: row.id });
      annotate.setAttribute("aria-label", rowLabel);
      annotate.title = rowLabel;
      const controls = element(doc, "td");
      controls.append(annotate);
      if (actions.extract)
        controls.append(
          button(doc, label("extract-note"), () =>
            actions.extract?.(
              { type: "row", blockId: block.id, rowId: row.id },
              block.columns
                .map((column, index) => column.label + ": " + values[index])
                .join(" · "),
            ),
          ),
        );
      const sourceList = sourceLinks(row.sourceIds);
      if (sourceList) controls.append(sourceList);
      tr.append(controls);
      fragment.append(tr);
      rowNodes.set(row.id, tr);
    }
    body.replaceChildren(fragment);
    status.hidden = rows.length > 0;
  }

  search.addEventListener("input", () => {
    state.query = search.value;
    render();
  });
  render();
  return (id: string, reveal: boolean) => {
    if (
      reveal &&
      !rowNodes.has(id) &&
      block.rows.some((row) => row.id === id)
    ) {
      state.query = search.value = "";
      render();
    }
    return rowNodes.get(id);
  };
}

function reportChart(
  parent: HTMLElement,
  block: ChartBlock,
  state: ReadingState,
  { addFeedback, extract }: Pick<ContentActions, "addFeedback" | "extract">,
) {
  const doc = parent.ownerDocument;
  const charts = (state.charts ??= new Map());
  const view = charts.get(block.id) ?? { zoom: 1 };
  charts.set(block.id, view);
  const geometry = chartGeometry(block);
  const percent = (value: number) => `${100 * value}%`;
  const format = new Intl.NumberFormat(undefined, {
    maximumSignificantDigits: 4,
  });
  const figure = element(doc, "figure");
  if (block.caption) figure.append(element(doc, "figcaption", block.caption));
  const tools = element(doc, "div");
  tools.className = "sketch-artifact-controls";
  const plot = element(doc, "div");
  plot.className = "sketch-artifact-chart";
  plot.setAttribute("role", "group");
  plot.setAttribute(
    "aria-label",
    label(block.chartType === "bar" ? "chart-bar" : "chart-scatter"),
  );
  const horizontal = element(doc, "div");
  horizontal.className = "sketch-artifact-chart-x";
  const vertical = element(doc, "div");
  vertical.className = "sketch-artifact-chart-y";
  horizontal.setAttribute("aria-hidden", "true");
  vertical.setAttribute("aria-hidden", "true");
  const marksLayer = element(doc, "div");
  marksLayer.className = "sketch-artifact-chart-marks";
  const baseline = element(doc, "div");
  baseline.className = "sketch-artifact-chart-baseline";
  plot.append(horizontal, vertical, baseline, marksLayer);
  const output = element(doc, "output");
  output.setAttribute("aria-live", "polite");
  const indexByID = new Map(block.points.map(({ id }, i) => [id, i]));
  const zoomIn = button(doc, label("chart-zoom-in"), () => {
    view.zoom *= 2;
    render();
  });
  const zoomOut = button(doc, label("chart-zoom-out"), () => {
    view.zoom /= 2;
    render();
  });
  const reset = button(doc, label("chart-reset"), () => {
    view.zoom = 1;
    render();
  });
  function actOnPoint(action: ContentActions["addFeedback"]) {
    const index =
      view.pointId === undefined ? undefined : indexByID.get(view.pointId);
    if (index === undefined) return;
    const point = block.points[index];
    action(
      { type: "point", blockId: block.id, pointId: point.id },
      chartPointText(block, point),
    );
  }
  const annotate = button(doc, label("feedback-point"), () =>
    actOnPoint(addFeedback),
  );
  tools.append(zoomIn, zoomOut, reset, annotate);
  const extractButton = extract
    ? button(doc, label("extract-note"), () => actOnPoint(extract))
    : undefined;
  if (extractButton) tools.append(extractButton);
  function select(index: number) {
    const { id } = block.points[index];
    view.pointId = id;
    state.location = { type: "point", blockId: block.id, pointId: id };
    render();
    return marks[index];
  }
  const marks = block.points.map((point, index) => {
    const name = chartPointText(block, point);
    const mark = button(doc, "", () => select(index));
    mark.title = name;
    mark.setAttribute("aria-label", name);
    mark.className = "sketch-artifact-chart-mark";
    mark.dataset.shape = block.chartType;
    mark.addEventListener("keydown", (event) => {
      const next =
        event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? index - 1
          : event.key === "ArrowRight" || event.key === "ArrowDown"
            ? index + 1
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? marks.length - 1
                : undefined;
      if (next === undefined) return;
      event.preventDefault();
      select(Math.max(0, Math.min(marks.length - 1, next))).focus();
    });
    marksLayer.append(mark);
    return mark;
  });

  const details = element(doc, "details");
  details.append(element(doc, "summary", label("chart-data")));
  const scroller = element(doc, "div");
  scroller.className = "sketch-artifact-table";
  const table = element(doc, "table");
  const head = element(doc, "thead");
  const header = element(doc, "tr");
  const scatter = block.chartType === "scatter";
  for (const name of [
    label("chart-point"),
    ...(scatter ? [block.xLabel ?? "X"] : []),
    block.yLabel ?? "Y",
  ]) {
    const th = element(doc, "th", name);
    th.scope = "col";
    header.append(th);
  }
  head.append(header);
  const body = element(doc, "tbody");
  for (const [index, point] of block.points.entries()) {
    const row = element(doc, "tr");
    const name = element(doc, "th");
    name.scope = "row";
    name.append(button(doc, point.label ?? point.id, () => select(index)));
    row.append(name);
    if (scatter) row.append(element(doc, "td", String(point.x)));
    row.append(element(doc, "td", String(point.y)));
    body.append(row);
  }
  table.append(head, body);
  scroller.append(table);
  details.append(scroller);
  figure.append(tools, plot, output, details);
  parent.append(figure);

  function ticks(
    layer: HTMLElement,
    read: (position: number) => number,
    offset: number,
    width: number,
    axis: "x" | "y",
    title: string | undefined,
  ) {
    const positions =
      read(offset) === read(offset + width) ? [0.5] : [0, 0.25, 0.5, 0.75, 1];
    layer.replaceChildren(
      ...positions.map((position) => {
        const value = read(offset + width * position);
        const magnitude = Math.abs(value);
        const tick = element(
          doc,
          "span",
          magnitude >= 1_000_000 || (magnitude !== 0 && magnitude < 0.001)
            ? value.toExponential(2)
            : format.format(value),
        );
        tick.style.setProperty(
          axis === "x" ? "left" : "top",
          percent(position),
        );
        return tick;
      }),
    );
    if (title) layer.dataset.axis = title;
  }

  function render() {
    const selected =
      view.pointId === undefined ? undefined : indexByID.get(view.pointId);
    const pivot = geometry.points[selected ?? 0];
    const width = 1 / view.zoom;
    const start = (center: number) =>
      Math.max(0, Math.min(1 - width, center - width / 2));
    const left = start(pivot.x);
    const top = start(pivot.y);
    const project = (value: number, offset: number) =>
      Math.max(0, Math.min(1, (value - offset) * view.zoom));
    const zero = project(geometry.baseline, top);
    baseline.hidden =
      block.chartType !== "bar" ||
      geometry.baseline < top ||
      geometry.baseline > top + width;
    baseline.style.top = percent(zero);
    if (geometry.xAt)
      ticks(horizontal, geometry.xAt, left, width, "x", block.xLabel);
    ticks(vertical, geometry.yAt, top, width, "y", block.yLabel);
    let firstVisible: HTMLButtonElement | undefined;
    for (const [index, { x, y }] of geometry.points.entries()) {
      const mark = marks[index];
      const bar = block.chartType === "bar";
      const yEnd = project(y, top);
      mark.hidden =
        x < left || x > left + width || (!bar && (y < top || y > top + width));
      mark.style.left = percent(project(x, left));
      mark.style.top = bar
        ? `clamp(0px, ${percent(Math.min(yEnd, zero))}, calc(100% - 5px))`
        : percent(yEnd);
      if (bar) {
        mark.style.width = percent((0.72 * view.zoom) / marks.length);
        mark.style.height = percent(Math.abs(yEnd - zero));
        if (yEnd === zero && (y !== geometry.baseline || baseline.hidden))
          mark.hidden = true;
      }
      if (!mark.hidden) firstVisible ??= mark;
      mark.tabIndex = -1;
      mark.setAttribute("aria-pressed", String(index === selected));
    }
    if (!geometry.xAt) {
      const visible = geometry.points.filter(
        ({ x }) => x >= left && x <= left + width,
      );
      const categories =
        visible.length <= 8
          ? visible.map(({ point, x }) => {
              const tick = element(doc, "span", point.label ?? point.id);
              tick.className = "sketch-artifact-chart-category";
              tick.style.left = percent(project(x, left));
              return tick;
            })
          : [];
      horizontal.replaceChildren(...categories);
      if (block.xLabel) horizontal.dataset.axis = block.xLabel;
    }
    const entry = selected === undefined ? firstVisible : marks[selected];
    if (entry) entry.tabIndex = 0;
    output.textContent =
      selected === undefined
        ? ""
        : chartPointText(block, block.points[selected]);
    annotate.disabled = selected === undefined;
    if (extractButton) extractButton.disabled = annotate.disabled;
    zoomIn.disabled = view.zoom >= 8;
    zoomOut.disabled = reset.disabled = view.zoom === 1;
  }
  render();

  return (id: string) => {
    const index = indexByID.get(id);
    return index === undefined ? undefined : select(index);
  };
}

function image(
  container: HTMLElement,
  assetId: string,
  caption: string | undefined,
  key: string,
  state: ReadingState,
  actions: ContentActions,
  isMounted: () => boolean,
  blockId?: string,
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
  zoom.value = String(state.zoom.get(key) ?? 100);
  const applyZoom = () => {
    state.zoom.set(key, zoom.valueAsNumber);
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
          ...(blockId ? { blockId } : {}),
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
          ...(blockId ? { blockId } : {}),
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

interface ReaderCitation {
  citation: ArtifactCitation;
  facts: string;
  labels: string[];
}

function describeCitation(
  citation: ArtifactCitation,
  index: number,
): ReaderCitation {
  // A display page can differ from the physical PDF index and can include
  // a figure/table note. Keep the complete locator in the bibliography.
  const page = citation.page?.trim();
  const locator =
    page?.replace(/\s*[（(][^()（）]*[)）]\s*$/u, "").trim() || page;
  const pageNumber =
    locator ??
    (citation.pageIndex !== undefined
      ? String(citation.pageIndex + 1)
      : undefined);
  const shortPage =
    pageNumber && /^\d+(?:\s*[-–—]\s*\d+)?$/u.test(pageNumber)
      ? getString("markdown-annotation-citation-page", {
          args: { page: pageNumber },
        })
      : pageNumber;
  const fullPage = page && page !== locator ? page : shortPage;
  const facts = [citation.title, citation.authors, citation.year, fullPage]
    .filter(Boolean)
    .join(" · ");
  const byline = [citation.authors || citation.title, citation.year]
    .filter(Boolean)
    .join(" · ");
  const short = shortPage || byline;
  return {
    citation,
    facts,
    labels: [
      short,
      fullPage || byline,
      fullPage ? `${byline} · ${fullPage}` : facts,
      facts,
      `[${index + 1}] ${short}`,
    ],
  };
}

/** Use more detail only where adjacent source links would have identical labels. */
function distinctCitationLabels(group: ReaderCitation[]) {
  let labels = group.map((source) => source.labels[0]);
  for (let detail = 1; detail < group[0].labels.length; detail++) {
    const counts = new Map<string, number>();
    for (const text of labels) counts.set(text, (counts.get(text) ?? 0) + 1);
    if (counts.size === labels.length) break;
    labels = labels.map((text, i) =>
      counts.get(text)! > 1 ? group[i].labels[detail] : text,
    );
  }
  return labels;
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
  const cleanups: Array<() => void> = [];
  const blocks = new Map<string, HTMLElement>();
  const tables = new Map<
    string,
    (rowId: string, reveal: boolean) => HTMLElement | undefined
  >();
  const charts = new Map<
    string,
    (pointId: string) => HTMLElement | undefined
  >();
  const images = new Map<string | undefined, (region: Region) => HTMLElement>();

  if (revision.kind === "report") {
    const sources = new Map(
      (revision.content.sources ?? []).map((citation, index) => [
        citation.id,
        describeCitation(citation, index),
      ]),
    );
    const availability = new Map<string, Promise<boolean>>();
    function sourceControl(
      { citation, facts }: ReaderCitation,
      short?: string,
    ) {
      const text = short ?? facts;
      const span = element(doc, "span", text);
      span.className = "sketch-artifact-citation";
      if (short) span.title = facts;
      let available = availability.get(citation.id);
      if (!available) {
        available = actions.canOpenSource(citation).catch(() => false);
        availability.set(citation.id, available);
      }
      void available.then((resolved) => {
        if (!isMounted()) return;
        if (resolved) {
          const open = button(doc, text, () => actions.openSource(citation));
          if (short)
            open.setAttribute(
              "aria-label",
              facts.includes(short) ? facts : `${short} · ${facts}`,
            );
          span.replaceChildren(open);
        } else {
          const missing = label("source-missing");
          span.textContent = `${text} · ${missing}`;
          if (short) span.title = `${facts} · ${missing}`;
        }
      });
      return span;
    }
    const sourceLinks = (ids?: string[]) => {
      if (!ids?.length) return undefined;
      const links = element(doc, "div");
      links.className = "sketch-artifact-source-refs";
      // Report validation resolves each ID against this revision's sources.
      const group = ids.map((id) => sources.get(id)!);
      const texts = distinctCitationLabels(group);
      group.forEach((source, i) =>
        links.append(sourceControl(source, texts[i])),
      );
      return links;
    };
    for (const block of revision.content.blocks) {
      const section = element(doc, "section");
      section.className = "sketch-artifact-block";
      section.dataset.kind = block.type;
      section.tabIndex = -1;
      const body = element(doc, "div");
      section.append(body);
      if (block.type === "markdown") {
        body.className = "sketch-artifact-prose";
        mountRenderedMarkdown(body, markdown.render(block.markdown));
        const openLink = (event: MouseEvent) => {
          if (event.defaultPrevented) return;
          const anchor = (event.target as Element | null)?.closest?.("a[href]");
          const href = anchor?.getAttribute("href");
          if (!href) return;
          event.preventDefault();
          if (
            event.button < 2 &&
            /^(https?:|mailto:)/i.test(href) &&
            typeof Zotero !== "undefined"
          )
            Zotero.launchURL(href);
        };
        body.addEventListener("click", openLink);
        body.addEventListener("auxclick", openLink);
      } else if (block.type === "table") {
        const table = state.tables.get(block.id) ?? { query: "" };
        state.tables.set(block.id, table);
        tables.set(
          block.id,
          reportTable(body, block, table, actions, sourceLinks),
        );
      } else if (block.type === "chart") {
        charts.set(block.id, reportChart(body, block, state, actions));
      } else if (block.type === "image") {
        images.set(
          block.id,
          image(
            body,
            block.assetId,
            block.caption,
            block.id,
            state,
            actions,
            isMounted,
            block.id,
          ),
        );
      } else {
        const diagram = element(doc, "div");
        body.append(diagram);
        if (block.caption) body.append(element(doc, "p", block.caption));
        cleanups.push(
          (actions.mountDiagram ?? mountMermaidBlock)(diagram, block.text, {
            theme: doc.defaultView?.matchMedia("(prefers-color-scheme: dark)")
              ?.matches
              ? "dark"
              : "light",
            labels: {
              loading: label("diagram-loading"),
              error: label("diagram-failed"),
              edit: "",
            },
          }),
        );
      }
      const controls = element(doc, "div");
      controls.className =
        "sketch-artifact-controls sketch-artifact-block-actions";
      const annotate = button(doc, label("feedback-add"), () =>
        actions.addFeedback(
          { type: "block", blockId: block.id },
          block.type === "markdown"
            ? block.markdown
            : block.type === "table"
              ? block.columns.map((column) => column.label).join(" · ")
              : block.caption,
        ),
      );
      annotate.setAttribute("aria-label", label("feedback-block"));
      controls.append(annotate);
      if (block.type === "markdown" && actions.extract) {
        const excerpt = button(doc, label("extract-note"), () => {
          const selection = doc.getSelection();
          const quote =
            selection &&
            !selection.isCollapsed &&
            body.contains(selection.anchorNode) &&
            body.contains(selection.focusNode)
              ? selection.toString()
              : block.markdown;
          actions.extract?.({ type: "block", blockId: block.id }, quote);
        });
        excerpt.addEventListener("mousedown", (event) =>
          event.preventDefault(),
        );
        controls.append(excerpt);
      }
      const footer = element(doc, "div");
      footer.className = "sketch-artifact-block-footer";
      const links = sourceLinks(block.sourceIds);
      if (links) footer.append(links);
      footer.append(controls);
      section.append(footer);
      blocks.set(block.id, section);
      article.append(section);
    }
    for (const issue of revision.issues) {
      const block = blocks.get(issue.blockId) ?? article;
      block.append(element(doc, "p", label("block-unavailable")));
    }
    if (sources.size) {
      const section = element(doc, "details");
      section.className = "sketch-artifact-sources";
      section.append(element(doc, "summary", label("sources")));
      const list = element(doc, "ol");
      for (const source of sources.values()) {
        const item = element(doc, "li");
        item.append(sourceControl(source));
        list.append(item);
      }
      section.append(list);
      article.append(section);
    }
    const inlineImages = new Set(
      revision.content.blocks.flatMap((block) =>
        block.type === "image" ? [block.assetId] : [],
      ),
    );
    const files = revision.assets.filter(
      (asset) => !inlineImages.has(asset.id),
    );
    if (files.length) {
      const section = element(doc, "section");
      section.append(element(doc, "h2", label("files")));
      for (const asset of files)
        section.append(fileView(asset, doc, actions, isMounted));
      article.append(section);
    }
  } else if (revision.kind === "image") {
    images.set(
      undefined,
      image(
        article,
        revision.content.assetId,
        revision.content.caption,
        "image",
        state,
        actions,
        isMounted,
      ),
    );
  } else {
    const assetId = revision.content.assetId;
    const asset = revision.assets.find((entry) => entry.id === assetId);
    if (revision.content.caption)
      article.append(element(doc, "p", revision.content.caption));
    if (asset) article.append(fileView(asset, doc, actions, isMounted));
  }

  return {
    getBlockElement: (id: string) => blocks.get(id),
    locate(anchor: ArtifactAnchor, focus: boolean) {
      const target =
        anchor.type === "row"
          ? tables.get(anchor.blockId)?.(anchor.rowId, focus)
          : anchor.type === "point"
            ? charts.get(anchor.blockId)?.(anchor.pointId)
            : anchor.type === "block"
              ? blocks.get(anchor.blockId)
              : anchor.type === "region"
                ? images.get(anchor.blockId)?.(anchor)
                : article;
      if (!target) return false;
      if (focus) {
        target.scrollIntoView({ block: "center" });
        target.focus({ preventScroll: true });
      }
      return true;
    },
    dispose() {
      mounted = false;
      cleanups.forEach((cleanup) => cleanup());
      article.replaceChildren();
    },
  };
}

export function transferReadingState(
  previous: ArtifactRevision,
  next: ArtifactRevision,
  current: ReadingState,
  target: ReadingState,
): boolean {
  target.scrollTop = current.scrollTop;
  target.zoom = new Map(current.zoom);
  const reportTables = new Map(
    next.kind === "report"
      ? next.content.blocks
          .filter((block) => block.type === "table")
          .map((block) => [block.id, block])
      : [],
  );
  const oldTables = new Map(
    previous.kind === "report"
      ? previous.content.blocks
          .filter((block) => block.type === "table")
          .map((block) => [block.id, block])
      : [],
  );
  const nextCharts = new Map(
    next.kind === "report"
      ? next.content.blocks
          .filter((block) => block.type === "chart")
          .map((block) => [block.id, block])
      : [],
  );
  let changed = false;
  if (current.charts) {
    target.charts = new Map();
    for (const [id, view] of current.charts) {
      const chart = nextCharts.get(id);
      const point =
        view.pointId === undefined ||
        chart?.points.some(({ id }) => id === view.pointId);
      if (chart)
        target.charts.set(id, {
          zoom: view.zoom,
          ...(point && view.pointId ? { pointId: view.pointId } : {}),
        });
      if (!point) changed = true;
    }
  }
  for (const [id, view] of current.tables) {
    if (!view.query && !view.sort) continue;
    const table = reportTables.get(id);
    if (!table) {
      changed = true;
      continue;
    }
    const columnIDs = new Set(table.columns.map((column) => column.id));
    let sort = view.sort;
    let query = view.query;
    if (sort && !columnIDs.has(sort.column)) {
      sort = undefined;
      changed = true;
    }
    const old = oldTables.get(id);
    if (
      query &&
      old &&
      old.columns.some((column) => !columnIDs.has(column.id))
    ) {
      query = "";
      changed = true;
    }
    const nextView = { query, sort };
    if (
      query &&
      old &&
      tableRows(old, view).length > 0 &&
      !tableRows(table, nextView).length
    )
      changed = true;
    target.tables.set(id, nextView);
  }
  if (current.location && current.location.type !== "artifact") {
    const anchor = current.location;
    if (
      (anchor.type === "region" && !anchor.blockId && next.kind === "image") ||
      (next.kind === "report" &&
        ((anchor.type === "block" &&
          next.content.blocks.some((block) => block.id === anchor.blockId)) ||
          (anchor.type === "row" &&
            reportTables
              .get(anchor.blockId)
              ?.rows.some((row) => row.id === anchor.rowId)) ||
          (anchor.type === "point" &&
            nextCharts
              .get(anchor.blockId)
              ?.points.some((point) => point.id === anchor.pointId)) ||
          (anchor.type === "region" &&
            next.content.blocks.some(
              (block) => block.id === anchor.blockId && block.type === "image",
            ))))
    ) {
      target.location = anchor;
    } else changed = true;
  }
  return changed;
}
