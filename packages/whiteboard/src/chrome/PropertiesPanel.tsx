import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from "react";
import type { NoteType } from "../model/academic";
import type { NoteTemplate } from "../model/note-template";
import type { WhiteboardLabels } from "../model/protocol";
import type { CanvasFlowNode } from "../nodes";
import {
  IconCopy,
  IconOpen,
  IconGroup,
  IconLeaveGroup,
  IconTrash,
  IconMore,
  IconFile,
  IconRefresh,
} from "../whiteboard/icons";
import { NodeKindIcon, nodeSummary } from "./NodeSummary";
import type { SourceResolutionState } from "../whiteboard/sourceState";
import { groupMembersLabel, nodeKindLabel } from "./labels";
import { NoteTemplateControls } from "./NoteTemplateControls";

type PanelRect = { x: number; y: number; width: number; height: number };
type PanelPlacement = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  side: "right" | "left" | "bottom" | "top";
};

export function placePropertiesPanel(
  anchor: PanelRect,
  panel: { width: number; height: number },
  viewport: PanelRect,
  expanded: boolean,
  toolbar?: PanelRect,
): PanelPlacement {
  const gap = 12;
  const left = viewport.x + 8;
  const top = viewport.y + 8;
  const right = viewport.x + viewport.width - 8;
  const bottom = viewport.y + viewport.height - 8;
  const width = Math.min(
    expanded ? Math.min(360, panel.width) : panel.width,
    Math.max(1, right - left),
  );
  const maxHeight = Math.min(420, Math.max(1, bottom - top));
  const height = Math.min(panel.height, maxHeight);
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));
  const centeredLeft = clamp(
    anchor.x + anchor.width / 2 - width / 2,
    left,
    right - width,
  );
  const alignedTop = clamp(anchor.y, top, bottom - height);
  const candidates: PanelPlacement[] = [
    {
      side: "right",
      left: anchor.x + anchor.width + gap,
      top: alignedTop,
      width,
      maxHeight,
    },
    {
      side: "left",
      left: anchor.x - gap - width,
      top: alignedTop,
      width,
      maxHeight,
    },
    {
      side: "bottom",
      left: centeredLeft,
      top: anchor.y + anchor.height + gap,
      width,
      maxHeight: Math.min(maxHeight, bottom - anchor.y - anchor.height - gap),
    },
    {
      side: "top",
      left: centeredLeft,
      top: anchor.y - gap - height,
      width,
      maxHeight: Math.min(maxHeight, anchor.y - gap - top),
    },
  ];
  const ordered = expanded
    ? candidates
    : [candidates[3], candidates[2], candidates[0], candidates[1]];
  const overlap = (candidate: PanelPlacement, rect: PanelRect) =>
    Math.max(
      0,
      Math.min(candidate.left + candidate.width, rect.x + rect.width) -
        Math.max(candidate.left, rect.x),
    ) *
    Math.max(
      0,
      Math.min(
        candidate.top + Math.min(height, candidate.maxHeight),
        rect.y + rect.height,
      ) - Math.max(candidate.top, rect.y),
    );
  const clearsToolbar = (candidate: PanelPlacement) =>
    !toolbar || overlap(candidate, toolbar) === 0;
  if (toolbar) {
    for (const candidate of ordered) {
      if (
        candidate.left >= toolbar.x + toolbar.width ||
        candidate.left + width <= toolbar.x
      )
        continue;
      if (candidate.side === "top") {
        const edge = Math.min(anchor.y, toolbar.y) - gap;
        candidate.top = edge - height;
        candidate.maxHeight = Math.min(maxHeight, edge - top);
      } else if (candidate.side === "bottom") {
        candidate.top =
          Math.max(anchor.y + anchor.height, toolbar.y + toolbar.height) + gap;
        candidate.maxHeight = Math.min(maxHeight, bottom - candidate.top);
      } else if (!clearsToolbar(candidate)) {
        const below = toolbar.y + toolbar.height + gap;
        const above = toolbar.y - gap - height;
        if (below + height <= bottom) candidate.top = below;
        else if (above >= top) candidate.top = above;
        else if (bottom - below >= Math.min(height, 160)) {
          candidate.top = below;
          candidate.maxHeight = Math.min(maxHeight, bottom - below);
        } else if (toolbar.y - gap - top >= Math.min(height, 160)) {
          candidate.top = top;
          candidate.maxHeight = Math.min(maxHeight, toolbar.y - gap - top);
        }
      }
    }
  }
  const fits = ordered.find(
    (candidate) =>
      candidate.left >= left &&
      candidate.left + width <= right &&
      candidate.top >= top &&
      candidate.top + height <= bottom &&
      clearsToolbar(candidate),
  );
  if (fits) return fits;

  // Keep the card clear even when the details need a narrower or scrollable panel.
  for (const candidate of ordered) {
    if (candidate.side === "right" || candidate.side === "left") {
      const available =
        candidate.side === "right"
          ? right - anchor.x - anchor.width - gap
          : anchor.x - gap - left;
      if (available >= Math.min(width, 260)) {
        const sizedWidth = Math.min(width, available);
        const sized = {
          ...candidate,
          width: sizedWidth,
          left: clamp(
            candidate.side === "left"
              ? anchor.x - gap - sizedWidth
              : candidate.left,
            left,
            right - sizedWidth,
          ),
        };
        if (clearsToolbar(sized)) return sized;
      }
    } else if (candidate.maxHeight >= Math.min(height, 160)) {
      const sized = {
        ...candidate,
        top: clamp(
          candidate.side === "top" ? top : candidate.top,
          top,
          bottom - Math.min(height, candidate.maxHeight),
        ),
      };
      if (clearsToolbar(sized)) return sized;
    }
  }

  // An oversized card can occupy every side. Keep controls reachable and minimize overlap.
  const obscured = (candidate: PanelPlacement) =>
    overlap(candidate, anchor) + (toolbar ? overlap(candidate, toolbar) : 0);
  return ordered
    .map((candidate) => ({
      ...candidate,
      left: clamp(candidate.left, left, right - width),
      top: clamp(candidate.top, top, bottom - height),
      maxHeight,
    }))
    .reduce((best, candidate) =>
      obscured(candidate) < obscured(best) ? candidate : best,
    );
}

type FileDetails = {
  contentType?: string;
  size?: number;
  fileData?: string;
  fileAsset?: string;
  imageWidth?: number;
  imageHeight?: number;
  pageCount?: number;
};

function fileLabel(
  labels: WhiteboardLabels,
  key: keyof Pick<
    WhiteboardLabels,
    | "fileOpen"
    | "fileDetails"
    | "fileUnavailable"
    | "fileDimensions"
    | "filePages"
  >,
  fallback: string,
): string {
  return labels[key] || fallback;
}

function fileDetailsForNode(node: CanvasFlowNode): FileDetails | null {
  const model = node.data.model;
  if (model.kind !== "attachment" && model.kind !== "pdf") return null;
  const data = model.data as Record<string, unknown>;
  return {
    ...(typeof data.contentType === "string"
      ? { contentType: data.contentType }
      : {}),
    ...(typeof data.size === "number" ? { size: data.size } : {}),
    ...(typeof data.fileAsset === "string"
      ? { fileAsset: data.fileAsset }
      : {}),
    ...(typeof data.fileData === "string" ? { fileData: data.fileData } : {}),
    ...(typeof data.imageWidth === "number"
      ? { imageWidth: data.imageWidth }
      : {}),
    ...(typeof data.imageHeight === "number"
      ? { imageHeight: data.imageHeight }
      : {}),
    ...(typeof data.pageCount === "number"
      ? { pageCount: data.pageCount }
      : {}),
  };
}

function formatFileSize(size: number | undefined): string | undefined {
  if (!Number.isFinite(size) || size === undefined || size < 0)
    return undefined;
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB"];
  let value = size;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || Number.isInteger(value) ? 0 : 1)} ${units[unit]}`;
}

type PropertiesPanelProps = {
  labels: WhiteboardLabels;
  node: CanvasFlowNode | null;
  sourceState?: SourceResolutionState;
  position?: { x: number; y: number; width?: number; height?: number };
  onClose?: () => void;
  onOpen: (node: CanvasFlowNode) => void;
  onRefreshSource: (node: CanvasFlowNode) => void;
  onRemoveFromGroup?: (nodeId: string) => void;
  onCopy: (nodeId: string) => void;
  onJoinGroup?: (nodeId: string) => void;
  groupTitle?: string;
  frameMembers?: number;
  onDelete: (nodeId: string) => void;
  noteTemplates?: NoteTemplate[];
  onBadgeChange?: (nodeId: string, badge: string) => void;
  onTypeChange?: (nodeId: string, type: NoteType) => void;
  onApplyTemplate?: (nodeId: string, templateId: string) => void;
  onSaveTemplate?: (
    nodeId: string,
    name: string,
    includeContent: boolean,
  ) => void;
  onRenameTemplate?: (templateId: string, name: string) => void;
  onDuplicateTemplate?: (templateId: string) => void;
  onDeleteTemplate?: (templateId: string) => void;
};

function QuoteProperties(
  props: PropertiesPanelProps & { node: CanvasFlowNode },
) {
  const { node, labels } = props;
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const textRef = useRef<HTMLQuoteElement>(null);
  useLayoutEffect(() => {
    const text = textRef.current;
    if (!text || expanded) return;
    const measure = () =>
      setOverflows(text.scrollHeight > text.clientHeight + 1);
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(text);
    return () => observer?.disconnect();
  }, [expanded, node]);
  const model = node.data.model;
  if (model.kind !== "quote") return null;
  const { snapshot } = model;
  const status = props.sourceState?.status ?? "idle";
  const statusLabel = {
    idle: labels.sourceIdle,
    loading: labels.sourceLoading,
    resolved: labels.sourceAvailable,
    unavailable: labels.sourceMissing,
  }[status];
  return (
    <>
      <header className="zmd-board-properties-head">
        <div className="zmd-board-quote-heading">
          <h2>{labels.quoteProperties ?? "Quote properties"}</h2>
          {snapshot.annotationType ? (
            <span className="zmd-board-quote-type">
              {labels.annotationTypeLabels?.[snapshot.annotationType] ??
                snapshot.annotationType}
            </span>
          ) : null}
        </div>
        <div className="zmd-board-quote-head-actions">
          <details
            className="zmd-board-quote-more"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary aria-label={labels.more} title={labels.more}>
              <IconMore />
            </summary>
            <div>
              <button type="button" onClick={() => props.onDelete(node.id)}>
                <IconTrash />
                {labels.delete}
              </button>
            </div>
          </details>
          {props.onClose ? (
            <button
              type="button"
              className="zmd-board-properties-close"
              aria-label={labels.close}
              title={labels.close}
              onClick={props.onClose}
            >
              ×
            </button>
          ) : null}
        </div>
      </header>
      <div className="zmd-board-properties-details-body">
        <section className="zmd-board-quote-source">
          <div className="zmd-board-quote-section-heading">
            <h3>{labels.quoteSource ?? "Source"}</h3>
            <span
              className="zmd-board-source-status"
              data-source-status={status}
            >
              {statusLabel}
            </span>
          </div>
          <div className="zmd-board-quote-source-card">
            <IconFile />
            <div>
              <span className="zmd-board-quote-source-title">
                {snapshot.attachmentTitle ||
                  snapshot.citation ||
                  model.source.attachmentKey}
              </span>
              {snapshot.pageLabel ? (
                <span className="zmd-board-quote-location">
                  {labels.annotationPage}: {snapshot.pageLabel}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={labels.refreshSource}
              title={labels.refreshSource}
              disabled={status === "loading"}
              onClick={() => props.onRefreshSource(node)}
            >
              <IconRefresh />
            </button>
          </div>
        </section>
        <section className="zmd-board-quote-content">
          <div className="zmd-board-quote-section-heading">
            <h3>{labels.quoteContent ?? "Quote"}</h3>
            <button type="button" onClick={() => props.onCopy(node.id)}>
              <IconCopy />
              {labels.copy}
            </button>
          </div>
          {snapshot.image ? (
            <img
              className="zmd-board-annotation-preview"
              src={snapshot.image}
              alt={
                snapshot.annotationType
                  ? (labels.annotationTypeLabels?.[snapshot.annotationType] ??
                    labels.kindQuote)
                  : labels.kindQuote
              }
              draggable={false}
            />
          ) : null}
          {!snapshot.image || snapshot.text || snapshot.comment ? (
            <blockquote
              ref={textRef}
              className={expanded ? "is-expanded" : "is-clamped"}
            >
              {snapshot.text || snapshot.comment || labels.annotationNoText}
            </blockquote>
          ) : null}
          {expanded || overflows ? (
            <button
              type="button"
              className="zmd-board-quote-expand"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded
                ? (labels.collapseQuote ?? "Collapse")
                : (labels.expandQuote ?? "Show full quote")}{" "}
              <span aria-hidden="true">{expanded ? "⌃" : "⌄"}</span>
            </button>
          ) : null}
          {snapshot.text && snapshot.comment ? (
            <p className="zmd-board-quote-comment">{snapshot.comment}</p>
          ) : null}
          {snapshot.tags?.length ? (
            <div className="zmd-board-card-tags">
              {snapshot.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          ) : null}
          {props.groupTitle ? (
            <p className="zmd-board-quote-comment">
              {labels.groupLabel}: {props.groupTitle}
            </p>
          ) : null}
        </section>
      </div>
      <footer className="zmd-board-quote-footer">
        <button
          type="button"
          className="is-primary"
          onClick={() => props.onOpen(node)}
        >
          <IconOpen />
          {labels.openSource}
        </button>
        {props.onJoinGroup ? (
          <button type="button" onClick={() => props.onJoinGroup?.(node.id)}>
            <span aria-hidden="true">＋</span>
            {labels.joinGroup ?? "Join group"}
          </button>
        ) : null}
        {model.frameId !== undefined && props.onRemoveFromGroup ? (
          <button
            type="button"
            onClick={() => props.onRemoveFromGroup?.(node.id)}
          >
            {labels.removeFromGroup}
          </button>
        ) : null}
      </footer>
    </>
  );
}

function PropertiesPanelView(
  props: PropertiesPanelProps & {
    panelRef?: Ref<HTMLElement>;
    placement?: PanelPlacement | null;
  },
) {
  const { node, labels } = props;
  if (!node) return null;
  const model = node.data.model;
  const hasSource =
    model.kind === "literature" ||
    model.kind === "quote" ||
    (model.kind === "note" && !!model.source) ||
    ("data" in model && "source" in model.data && !!model.data.source);
  const kindLabel = nodeKindLabel(labels, model.kind);
  const data = "data" in model ? model.data : undefined;
  const fileDetails = fileDetailsForNode(node);
  const fileSize = formatFileSize(fileDetails?.size);
  const showFileDetails =
    fileDetails &&
    (fileDetails.contentType ||
      fileSize ||
      (fileDetails.imageWidth && fileDetails.imageHeight) ||
      fileDetails.pageCount);
  const hasEmbeddedFile = Boolean(
    fileDetails?.fileData || fileDetails?.fileAsset,
  );
  const canOpen = !!(
    data &&
    (hasEmbeddedFile ||
      ("source" in data && data.source) ||
      ("itemID" in data && data.itemID) ||
      ("attachmentID" in data && data.attachmentID))
  );
  const { title: name, summary } = nodeSummary(model);
  const title = name.trim() || kindLabel;
  const canvasSize = [node.width ?? model.width, node.height ?? model.height]
    .map(Math.round)
    .join(" × ");
  const dimensions =
    model.kind === "frame"
      ? [
          props.frameMembers === undefined
            ? undefined
            : groupMembersLabel(labels, props.frameMembers),
          canvasSize,
        ]
          .filter(Boolean)
          .join(" · ")
      : ["rect", "ellipse", "line", "arrow", "text"].includes(model.kind)
        ? canvasSize
        : undefined;
  const subtitle =
    model.kind === "note" || model.kind === "literature"
      ? summary
      : model.kind === "item" ||
          model.kind === "pdf" ||
          model.kind === "attachment"
        ? model.data.subtitle
        : undefined;
  const sourceTitle =
    model.kind === "note" ? model.sourceSnapshot?.title : undefined;
  const sourceStatus =
    props.sourceState?.status === "unavailable"
      ? labels.sourceMissing
      : props.sourceState?.status === "loading"
        ? labels.sourceLoading
        : props.sourceState?.status === "resolved"
          ? labels.sourceAvailable
          : labels.sourceIdle;
  const frameId = "frameId" in model ? model.frameId : undefined;
  const positionStyle = props.position
    ? ({
        "--zmd-properties-left": `${props.placement?.left ?? props.position.x}px`,
        "--zmd-properties-top": `${props.placement?.top ?? props.position.y}px`,
        ...(props.placement
          ? {
              "--zmd-properties-width": `${props.placement.width}px`,
              "--zmd-properties-max-height": `${props.placement.maxHeight}px`,
            }
          : {}),
      } as CSSProperties)
    : undefined;

  return (
    <aside
      ref={props.panelRef}
      key={node.id}
      className={`zmd-board-properties is-expanded${model.kind === "quote" ? " is-quote" : ""}${props.position ? " is-positioned" : ""}`}
      data-placement={props.placement?.side}
      aria-label={labels.selection}
      style={positionStyle}
    >
      {model.kind === "quote" ? (
        <QuoteProperties key={node.id} {...props} node={node} />
      ) : (
        <>
          <header className="zmd-board-properties-head">
            <span className="zmd-board-properties-icon" title={kindLabel}>
              <NodeKindIcon node={model} />
            </span>
            <div className="zmd-board-properties-heading">
              <h2 title={title}>{title}</h2>
              {dimensions ? <p>{dimensions}</p> : null}
            </div>
            {props.onClose ? (
              <button
                type="button"
                className="zmd-board-properties-close"
                aria-label={labels.close}
                title={labels.close}
                onClick={() => props.onClose?.()}
              >
                ×
              </button>
            ) : null}
          </header>
          <div className="zmd-board-properties-details-body">
            <div className="zmd-board-properties-details-meta">
              {subtitle && subtitle !== title ? (
                <p className="zmd-board-properties-excerpt" title={subtitle}>
                  {subtitle}
                </p>
              ) : null}
              {sourceTitle && sourceTitle !== title ? (
                <p className="zmd-board-properties-context" title={sourceTitle}>
                  {sourceTitle}
                </p>
              ) : null}
              {props.groupTitle ? (
                <p
                  className="zmd-board-properties-context"
                  title={props.groupTitle}
                >
                  {labels.groupLabel ?? "Group"}: {props.groupTitle}
                </p>
              ) : null}
              {hasSource ? (
                <p
                  className="zmd-board-source-status"
                  data-source-status={props.sourceState?.status ?? "idle"}
                >
                  {labels.sourceStatus}: {sourceStatus}
                </p>
              ) : null}
            </div>
            <div
              className="zmd-board-properties-actions"
              aria-label={labels.selection}
            >
              {hasSource || canOpen ? (
                <button type="button" onClick={() => props.onOpen(node)}>
                  <IconOpen />
                  <span>
                    {hasEmbeddedFile
                      ? fileLabel(labels, "fileOpen", "Open file")
                      : hasSource
                        ? labels.openSource
                        : labels.openItem}
                  </span>
                </button>
              ) : null}
              {(model.kind === "note" && model.source) ||
              model.kind === "literature" ? (
                <button
                  type="button"
                  onClick={() => props.onRefreshSource(node)}
                >
                  <IconRefresh />
                  <span>
                    {model.kind === "note"
                      ? labels.refreshNote
                      : labels.refreshSource}
                  </span>
                </button>
              ) : null}
              {model.kind !== "frame" && props.onJoinGroup ? (
                <button
                  type="button"
                  onClick={() => props.onJoinGroup?.(node.id)}
                >
                  <IconGroup />
                  <span>{labels.joinGroup ?? "Join group"}</span>
                </button>
              ) : null}
              {frameId !== undefined && props.onRemoveFromGroup ? (
                <button
                  type="button"
                  onClick={() => props.onRemoveFromGroup?.(node.id)}
                >
                  <IconLeaveGroup />
                  <span>{labels.removeFromGroup}</span>
                </button>
              ) : null}
            </div>
            {showFileDetails ? (
              <section
                className="zmd-board-file-details"
                aria-label={fileLabel(labels, "fileDetails", "File details")}
              >
                <h3>{fileLabel(labels, "fileDetails", "File details")}</h3>
                <dl>
                  {fileDetails.contentType ? (
                    <>
                      <dt>MIME</dt>
                      <dd>{fileDetails.contentType}</dd>
                    </>
                  ) : null}
                  {fileSize ? (
                    <>
                      <dt>{labels.size}</dt>
                      <dd>{fileSize}</dd>
                    </>
                  ) : null}
                  {fileDetails.imageWidth && fileDetails.imageHeight ? (
                    <>
                      <dt>
                        {fileLabel(labels, "fileDimensions", "Dimensions")}
                      </dt>
                      <dd>
                        {fileDetails.imageWidth} × {fileDetails.imageHeight}
                      </dd>
                    </>
                  ) : null}
                  {fileDetails.pageCount ? (
                    <>
                      <dt>{fileLabel(labels, "filePages", "Pages")}</dt>
                      <dd>{fileDetails.pageCount}</dd>
                    </>
                  ) : null}
                </dl>
              </section>
            ) : null}
            {model.kind === "note" && props.noteTemplates ? (
              <NoteTemplateControls
                labels={labels}
                note={model}
                templates={props.noteTemplates}
                onTypeChange={(type) => props.onTypeChange?.(node.id, type)}
                onBadgeChange={(badge) => props.onBadgeChange?.(node.id, badge)}
                onApply={(templateId) =>
                  props.onApplyTemplate?.(node.id, templateId)
                }
                onSave={(name, includeContent) =>
                  props.onSaveTemplate?.(node.id, name, includeContent)
                }
                onRename={(templateId, name) =>
                  props.onRenameTemplate?.(templateId, name)
                }
                onDuplicate={(templateId) =>
                  props.onDuplicateTemplate?.(templateId)
                }
                onDelete={(templateId) => props.onDeleteTemplate?.(templateId)}
              />
            ) : null}
          </div>
          <footer className="zmd-board-properties-advanced-actions">
            <button type="button" onClick={() => props.onCopy(node.id)}>
              <IconCopy />
              <span>{labels.copy}</span>
            </button>
            <button
              className="is-destructive"
              type="button"
              onClick={() => props.onDelete(node.id)}
            >
              <IconTrash />
              <span>{labels.delete}</span>
            </button>
          </footer>
        </>
      )}
    </aside>
  );
}

function PropertiesPanelContent(
  props: PropertiesPanelProps & { node: CanvasFlowNode },
) {
  const panelRef = useRef<HTMLElement | null>(null);
  const [placement, setPlacement] = useState<PanelPlacement | null>(null);
  useLayoutEffect(() => {
    panelRef.current
      ?.querySelector<HTMLButtonElement>(".zmd-board-properties-close")
      ?.focus({ preventScroll: true });
  }, []);
  const positionX = props.position?.x;
  const positionY = props.position?.y;
  const anchorWidth = props.position?.width ?? 0;
  const anchorHeight = props.position?.height ?? 0;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || positionX === undefined || positionY === undefined) {
      setPlacement(null);
      return;
    }

    const host = panel.offsetParent ?? panel.parentElement;
    const toolbar = host?.querySelector(".zmd-board-style-bar.is-selection");
    const measure = () => {
      const hostRect = host?.getBoundingClientRect();
      const hostLeft = hostRect?.left ?? 0;
      const hostTop = hostRect?.top ?? 0;
      const hostWidth =
        hostRect?.width || host?.clientWidth || window.innerWidth || 1024;
      const hostHeight =
        hostRect?.height || host?.clientHeight || window.innerHeight || 768;
      const hostRight = hostRect?.right || hostLeft + hostWidth;
      const hostBottom = hostRect?.bottom || hostTop + hostHeight;
      const viewportLeft = Math.max(0, hostLeft);
      const viewportTop = Math.max(0, hostTop);
      const viewportRight = Math.min(window.innerWidth || hostRight, hostRight);
      const viewportBottom = Math.min(
        window.innerHeight || hostBottom,
        hostBottom,
      );
      // Measure the entire content, including the part scrolled under the fixed
      // footer. Measuring only the constrained panel can alternate between two
      // heights as it makes room for the selection toolbar.
      const body = panel.querySelector(".zmd-board-properties-details-body");
      const overflow = body ? body.scrollHeight - body.clientHeight : 0;
      const toolbarRect = toolbar?.getBoundingClientRect();
      const next = placePropertiesPanel(
        {
          x: positionX - hostLeft,
          y: positionY - hostTop,
          width: anchorWidth,
          height: anchorHeight,
        },
        {
          width:
            props.node.data.model.kind === "quote"
              ? 360
              : props.node.data.model.kind === "frame"
                ? 248
                : 320,
          height: panel.scrollHeight
            ? panel.scrollHeight + 2 + overflow
            : panel.getBoundingClientRect().height || 40,
        },
        {
          x: viewportLeft - hostLeft,
          y: viewportTop - hostTop,
          width: viewportRight - viewportLeft,
          height: viewportBottom - viewportTop,
        },
        true,
        toolbarRect
          ? {
              x: toolbarRect.left - hostLeft,
              y: toolbarRect.top - hostTop,
              width: toolbarRect.width,
              height: toolbarRect.height,
            }
          : undefined,
      );
      setPlacement((current) =>
        current?.left === next.left &&
        current.top === next.top &&
        current.width === next.width &&
        current.maxHeight === next.maxHeight &&
        current.side === next.side
          ? current
          : next,
      );
    };
    measure();
    // The sibling toolbar may reposition in its own layout effect.
    let frame = window.requestAnimationFrame(measure);
    const scheduleMeasure = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    };
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleMeasure);
    resizeObserver?.observe(panel);
    if (toolbar) resizeObserver?.observe(toolbar);
    if (host) resizeObserver?.observe(host);
    window.addEventListener("resize", scheduleMeasure);
    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [props.node.id, positionX, positionY, anchorWidth, anchorHeight]);
  return (
    <PropertiesPanelView {...props} panelRef={panelRef} placement={placement} />
  );
}

export function PropertiesPanel(props: PropertiesPanelProps) {
  if (!props.node) return null;
  if (!props.position) return PropertiesPanelView(props);
  return (
    <PropertiesPanelContent key={props.node.id} {...props} node={props.node} />
  );
}
