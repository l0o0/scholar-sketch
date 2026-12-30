import { templateSlide, type SlideTemplate } from "./slide-templates";
import React, {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import type {
  Slide,
  SlideBlock,
  SlideOverlay,
} from "../../../src/modules/slides/schema";
import { slideLayout, slidesMathCss } from "../../../src/modules/slides/styles";
import type {
  SlidesInitial,
  SlidesPort,
  SlidePin,
  SlideCommit,
} from "./protocol";
import { slidesWebMessages } from "./locale";
import {
  SlideEditorState,
  committedSlideBlocks,
  replaceSlide,
  sid,
  splitSlide,
} from "./editor-state";
import { InlineInput, PageContext, Stage, type EditField } from "./stage";
import { SlideAgentPresence, type SlidePresence } from "./agent-presence";
import { Navigation, type PageAction } from "./navigation";
import { Presenter, type ShowMode } from "./presenter";
import { FreeEditLayer } from "./free-edit";
import {
  InsertMenu,
  createCanvasElement,
  type CanvasTool,
  type ContentTool,
} from "./insert-menu";
import {
  IconArchive,
  IconCheck,
  IconExport,
  IconFile,
  IconImage,
  IconLayout,
  IconMore,
  IconPalette,
  IconPdf,
  IconProperties,
  IconRedo,
  IconRefresh,
  IconSave,
  IconTextFile,
  IconUndo,
} from "../../whiteboard/src/chrome";
import { MenuItem, SlideMenu } from "./menu";
import { SlideIcon } from "./slide-icons";
import { editorControlThemeCss } from "../../../src/ui/theme";
import "./editor.css";

const slideControlTheme = editorControlThemeCss(":root");

function isInputControl(element: EventTarget | null) {
  return (
    element instanceof Element &&
    !!element.closest("textarea,input,select,[contenteditable=true]")
  );
}

function subscribeViewport(resize: () => void) {
  window.addEventListener("resize", resize);
  return () => window.removeEventListener("resize", resize);
}
function toolbarSize() {
  if (window.innerWidth <= 600) return "tight";
  return window.innerWidth <= 760 ? "compact" : "wide";
}

function Tool({
  ref,
  icon,
  label,
  pressed,
  onClick,
  showLabel,
  disabled,
  className,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  icon: ReactNode;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  showLabel?: boolean;
  className?: string;
}) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      className={`zmd-editor-tool ${className ?? ""}`.trimEnd()}
      onClick={onClick}
    >
      {icon}
      {showLabel && <span className="ss-tool-label">{label}</span>}
    </button>
  );
}
function Pins({
  pins,
  select,
  compose,
  locale,
}: {
  pins: SlidePin[];
  select: (p: SlidePin) => void;
  compose: (point: { x: number; y: number }, blockId?: string) => void;
  locale: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [positions, setPositions] = useState<
      Record<string, { x: number; y: number }>
    >({});
  useEffect(() => {
    const host = ref.current!.parentElement!,
      content = host.querySelector(".ss-page-mount");
    if (!content) return;
    const measure = () => {
      const base = host.getBoundingClientRect(),
        scale = base.width / 1280;
      if (!scale) return;
      const records: Record<string, { x: number; y: number }> = {};
      for (const p of pins)
        if (!p.pin && p.blockId) {
          const row = content.querySelector<HTMLElement>(
            `[data-block-id="${CSS.escape(p.blockId)}"]`,
          );
          if (row) {
            const r = row.getBoundingClientRect();
            records[p.id] = {
              x: Math.max(12, (r.right - base.left) / scale - 12),
              y: Math.max(12, (r.top - base.top) / scale + 12),
            };
          }
        }
      setPositions(records);
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(content, { childList: true, subtree: true });
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    return () => {
      resize.disconnect();
      observer.disconnect();
    };
  }, [pins]);
  return (
    <div
      ref={ref}
      className="ss-pin-layer"
      data-slide-control
      onClick={(e) => {
        if ((e.target as Element).closest("button")) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (!box.width || !box.height) return;
        const point = {
          x: Math.max(
            0,
            Math.min(
              1280,
              Math.round(((e.clientX - box.left) * 1280) / box.width),
            ),
          ),
          y: Math.max(
            0,
            Math.min(
              720,
              Math.round(((e.clientY - box.top) * 720) / box.height),
            ),
          ),
        };
        let nearest: string | undefined,
          min = Infinity;
        for (const row of e.currentTarget.parentElement!.querySelectorAll<HTMLElement>(
          "[data-block-id]",
        )) {
          const r = row.getBoundingClientRect(),
            dist = Math.hypot(
              Math.max(r.left - e.clientX, 0, e.clientX - r.right),
              Math.max(r.top - e.clientY, 0, e.clientY - r.bottom),
            );
          if (dist < min) {
            nearest = row.dataset.blockId;
            min = dist;
          }
        }
        compose(point, nearest);
      }}
    >
      {pins.map((p, i) => {
        const point = p.pin ?? positions[p.id] ?? { x: 36 + 38 * i, y: 26 };
        return (
          <button
            key={p.id}
            style={{
              left: Math.min(1258, Math.max(12, point.x)),
              top: Math.min(696, Math.max(12, point.y)),
            }}
            title={slidesWebMessages(locale).openComment}
            onClick={() => select(p)}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );
}
export function SlidesApp({
  initial,
  port,
  mathCss,
}: {
  initial: SlidesInitial;
  port: SlidesPort;
  mathCss?: string;
}) {
  const layoutCss = useMemo(
    () =>
      !slidesMathCss && mathCss ? `${mathCss}${slideLayout}` : slideLayout,
    [mathCss],
  );
  const [editor] = useState(() => new SlideEditorState(port, initial));
  const size = useSyncExternalStore(subscribeViewport, toolbarSize);
  const compactToolbar = size !== "wide",
    tightToolbar = size === "tight";
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [info, setInfo] = useState(initial),
    [active, setActive] = useState(
      initial.slideId ?? initial.deck.slides[0]?.id,
    );
  const [grid, setGrid] = useState(false),
    [notes, setNotes] = useState(false),
    [adjust, setAdjust] = useState(false),
    [review, setReview] = useState(false);
  const [show, setShow] = useState<ShowMode | null>(null),
    [railExpanded, setRailExpanded] = useState(false),
    [narrow, setNarrow] = useState(false);
  const [dock, setDock] = useState<"bottom" | "left">(
    initial.railDock ?? "bottom",
  );
  const [overflow, setOverflow] = useState(false),
    [error, setError] = useState(""),
    [previewId, setPreview] = useState<string | null>(null);
  const [agentPreview, setAgentPreview] = useState(initial.agentPreview);
  const [agentStatus, setAgentStatus] = useState(initial.agentStatus);
  const [dismissed, setDismissed] = useState<string>();
  const [agentUpdated, setAgentUpdated] = useState<Map<string, string[]>>();
  const [dragging, setDragging] = useState(false);
  const [following, setFollowing] = useState<string | null>(null);
  const [pausedAgent, setPausedAgent] = useState<string | null>(null);
  const [elementSelected, setElementSelected] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const preview = info.themes.find((theme) => theme.id === previewId);
  const [located, setLocated] = useState<{
    slideId: string;
    blockId: string;
    preserveReviewFocus?: boolean;
  } | null>(null);
  const [field, setField] = useState<EditField | null>(null),
    [fieldValue, setFieldValue] = useState("");
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null);
  const insertOverlay = useRef<((overlay: SlideOverlay) => void) | null>(null);
  const [confirm, setConfirm] = useState<{
    prompt: string;
    label: string;
    run: () => void;
  } | null>(null);
  const confirmDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (confirm && !confirmDialog.current?.open)
      confirmDialog.current?.showModal();
  }, [confirm]);
  const root = useRef<HTMLElement>(null),
    workspace = useRef<HTMLDivElement>(null),
    adjustButton = useRef<HTMLButtonElement>(null),
    showButton = useRef<HTMLDivElement>(null),
    images = useRef(new Map<string, Promise<string>>());
  // Diagrams are cached by source for this tab so thumbnails and the stage share one render.
  const diagrams = useRef(new Map<string, Promise<string>>());
  const activeRef = useRef(active);
  activeRef.current = active;
  const msg = slidesWebMessages(info.locale);
  const deck = editor.deck,
    slide = deck.slides.find((s) => s.id === active) ?? deck.slides[0],
    index = deck.slides.indexOf(slide),
    editable = info.editable;
  const activity =
    agentPreview?.expectedRevision === editor.revision &&
    (!agentStatus || agentStatus.sessionId === agentPreview.sessionId)
      ? agentPreview
      : null;
  const status: SlidePresence | null =
    agentStatus ??
    (activity
      ? {
          state: "working",
          agent: activity.agent,
          pointer: activity.pointer,
          sessionId: activity.sessionId,
          target: { slideId: activity.page.id, blockId: activity.blockId },
        }
      : null);
  const terminalKey =
    agentStatus &&
    (agentStatus.state === "done" || agentStatus.state === "error")
      ? JSON.stringify([
          agentStatus.sessionId,
          agentStatus.state,
          agentStatus.sequence,
          agentStatus.updatedAt,
        ])
      : undefined;
  const statusDismissed =
    terminalKey !== undefined && dismissed === terminalKey;
  const target = status?.target;
  const activityPage = target?.slideId
    ? deck.slides.findIndex((s) => s.id === target.slideId) + 1
    : 0;
  const activeAgentPage =
    status?.state === "working" ? target?.slideId : undefined;
  const agentPage = deck.slides[activityPage - 1];
  const interacting = !!(field || elementSelected || inputFocused || dragging);
  const busyViewing = !!(
    interacting ||
    show ||
    confirm ||
    review ||
    notes ||
    adjust ||
    preview
  );
  const canWatch = !busyViewing && !editor.dirty && !editor.locked;
  const live =
    activity &&
    status?.state === "working" &&
    canWatch &&
    editor.status === "saved" &&
    pausedAgent !== activity.sessionId
      ? activity
      : null;
  const liveDeck = useMemo(
    () => (live ? replaceSlide(deck, live.page) : deck),
    [deck, live],
  );
  const livePage = live?.page.id === slide.id ? live : null;
  const canAcceptCommit = useRef(false);
  canAcceptCommit.current =
    !busyViewing &&
    (editor.status === "saved" || editor.status === "external") &&
    (!status || pausedAgent !== status.sessionId);
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of info.pins)
      if (!p.resolved) out.set(p.slideId, (out.get(p.slideId) ?? 0) + 1);
    return out;
  }, [info.pins]);
  const pins = useMemo(
    () => info.pins.filter((p) => p.slideId === slide.id && !p.resolved),
    [info.pins, slide.id],
  );
  const options = useMemo(
    () => ({
      locale: info.locale,
      styleCss: preview?.css ?? info.styleCss,
      citations: new Map(info.citations.map((c) => [c.id, c])),
      thumbnailCache: new Map<Slide, HTMLElement>(),
      supportsLibraryLinks: port.supportsLibraryLinks,
      imageUrl: (asset: string) => {
        let cached = images.current.get(asset);
        if (!cached) {
          cached = port.request("image", { asset }).catch((e) => {
            images.current.delete(asset);
            throw e;
          });
          images.current.set(asset, cached);
        }
        return cached;
      },
      renderDiagram: (source: string) => {
        let cached = diagrams.current.get(source);
        if (!cached) {
          cached = port.request("diagram", { source }).catch((e) => {
            diagrams.current.delete(source);
            throw e;
          });
          diagrams.current.set(source, cached);
        }
        return cached;
      },
      openLink: (href: string) =>
        void port.request("openLink", { href }).catch(fail),
    }),
    [port, info.locale, info.styleCss, info.citations, preview],
  );
  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : String(err));
  }
  function run<T>(value: Promise<T>) {
    void value.catch(fail);
  }
  function end() {
    setField(null);
    editor.endGroup();
  }
  function undoEdit() {
    end();
    const id = editor.undo();
    if (id && id !== active) select(id, !grid);
  }
  function redoEdit() {
    end();
    const id = editor.redo();
    if (id && id !== active) select(id, !grid);
  }
  function toggleGrid() {
    end();
    setFollowing(null);
    setGrid((value) => !value);
  }
  function select(id: string, leaveGrid = true, fromAgent = false) {
    if (!fromAgent) setFollowing(null);
    if (!editor.deck.slides.some((s) => s.id === id)) return;
    end();
    setLocated(null);
    activeRef.current = id;
    setActive(id);
    if (leaveGrid) setGrid(false);
    setOverflow(false);
    run(port.request("select", { slideId: id }));
  }
  function selectIndex(i: number) {
    const page =
      editor.deck.slides[
        Math.max(0, Math.min(i, editor.deck.slides.length - 1))
      ];
    if (page) select(page.id, !grid);
  }
  function next(delta: number) {
    selectIndex(index + delta);
  }
  function saveSlide(nextPage: Slide, key?: string) {
    pauseAgent();
    if (editable && editor.deck.slides.some((s) => s.id === nextPage.id))
      editor.commit(replaceSlide(editor.deck, nextPage), key, {
        before: nextPage.id,
        after: nextPage.id,
      });
  }
  function closeAdjust() {
    setAdjust(false);
    adjustButton.current?.focus({ preventScroll: true });
  }
  function toggleReview(value: boolean) {
    end();
    if (value) {
      setGrid(false);
      setAdjust(false);
    }
    setReview(value);
    run(port.request("review", { open: value, slideId: slide.id }));
  }
  function startShow(mode: ShowMode) {
    setFollowing(null);
    end();
    if (review) toggleReview(false);
    setShow(mode);
    if (mode === "show") {
      void port.request("fullscreen", { open: true }).catch((error) => {
        setShow(null);
        fail(error);
      });
    }
  }
  function exitShow() {
    setShow(null);
    run(port.request("fullscreen", { open: false }));
    requestAnimationFrame(() =>
      showButton.current?.querySelector("button")?.focus(),
    );
  }
  function addTemplate(template: SlideTemplate, id: string) {
    if (!editable) return;
    const current = editor.deck,
      i = current.slides.findIndex((s) => s.id === id);
    if (i < 0) return;
    const fresh = templateSlide(template, msg, sid);
    const slides = [...current.slides];
    slides.splice(i + 1, 0, fresh);
    editor.commit({ ...current, slides }, undefined, {
      before: id,
      after: fresh.id,
    });
    select(fresh.id, !grid);
  }
  function pageOp(action: PageAction, id: string, confirmed = false) {
    if (!editable) return;
    const current = editor.deck,
      i = current.slides.findIndex((s) => s.id === id);
    if (i < 0) return;
    const slides = [...current.slides],
      s = slides[i];
    let chosen = id;
    switch (action) {
      case "new": {
        const fresh: Slide = {
          id: sid(),
          layout: "content",
          blocks: [{ id: sid(), type: "heading", text: msg.newSlide }],
        };
        slides.splice(i + 1, 0, fresh);
        chosen = fresh.id;
        break;
      }
      case "copy": {
        const copy = { ...s, id: sid() };
        slides.splice(i + 1, 0, copy);
        chosen = copy.id;
        break;
      }
      case "split": {
        const pair = splitSlide(s);
        slides.splice(i, 1, ...pair);
        chosen = pair[1].id;
        break;
      }
      case "section":
        slides[i] = { ...s, layout: "section" };
        break;
      case "delete":
        if (slides.length <= 1) return;
        if (!confirmed) {
          setConfirm({
            prompt: msg.removeSlideQuestion,
            label: msg.removeSlide,
            run: () => pageOp("delete", id, true),
          });
          return;
        }
        slides.splice(i, 1);
        chosen = slides[Math.min(i, slides.length - 1)].id;
        break;
      case "earlier":
      case "later": {
        const j = i + (action === "earlier" ? -1 : 1);
        if (j < 0 || j >= slides.length) return;
        [slides[i], slides[j]] = [slides[j], slides[i]];
        break;
      }
    }
    editor.commit({ ...current, slides }, undefined, {
      before: id,
      after: chosen,
    });
    select(chosen, !grid);
  }
  function reorder(from: string, to: string) {
    if (!editable || from === to) return;
    const slides = [...editor.deck.slides],
      i = slides.findIndex((s) => s.id === from),
      j = slides.findIndex((s) => s.id === to);
    if (i < 0 || j < 0) return;
    slides.splice(j, 0, slides.splice(i, 1)[0]);
    editor.commit({ ...editor.deck, slides }, undefined, {
      before: from,
      after: from,
    });
  }
  async function pickImage() {
    const image = await port.request("insertImage", {});
    if (image) images.current.set(image.asset, Promise.resolve(image.url));
    return image;
  }
  function pauseAgent() {
    if (status) setPausedAgent(status.sessionId);
    setFollowing(null);
  }
  function enterEditMode() {
    pauseAgent();
    if (review) toggleReview(false);
    if (grid) setGrid(false);
  }
  async function insertFromSource<T>(
    read: () => Promise<T | null>,
    apply: (source: T) => void,
  ) {
    const owner = workspace.current;
    const layer = insertOverlay.current;
    const ownsView = () =>
      !!owner &&
      owner === workspace.current &&
      activeRef.current === slide.id &&
      layer === insertOverlay.current;
    let source: T | null;
    try {
      source = await read();
    } catch (error) {
      if (ownsView()) throw error;
      return;
    }
    if (source !== null && ownsView() && !editor.locked) apply(source);
  }
  function insertCanvas(tool: CanvasTool) {
    return insertFromSource(
      () =>
        createCanvasElement(
          tool,
          slide.overlays?.length ?? 0,
          msg.plainText,
          pickImage,
          (kind) => port.request("pickCitation", { kind }),
        ),
      (overlay) => {
        // Grid and comment mode mount the edit layer when returning to the canvas.
        if (!insertOverlay.current) flushSync(enterEditMode);
        insertOverlay.current?.(overlay);
      },
    );
  }
  function appendBlock(block: SlideBlock) {
    const target = editor.deck.slides.find((s) => s.id === slide.id);
    if (!target || editor.locked) return;
    enterEditMode();
    saveSlide({ ...target, blocks: [...target.blocks, block] });
  }
  async function insert(kind: ContentTool) {
    if (kind === "image") {
      return insertFromSource(pickImage, (image) =>
        appendBlock({
          id: sid(),
          type: "image",
          asset: image.asset,
          caption: msg.caption,
        }),
      );
    }
    const table = msg.tableExample;
    appendBlock({
      id: sid(),
      type: kind === "heading" ? "heading" : "text",
      text:
        kind === "math"
          ? "$$\nx = y\n$$"
          : kind === "table"
            ? table
            : kind === "heading"
              ? msg.heading
              : msg.bodyPlaceholder,
    });
  }
  function copyDraft() {
    run(port.request("exportDraft", { deck: editor.deck }));
  }
  const followPageId =
    canWatch &&
    editor.status === "saved" &&
    status &&
    following === status.sessionId
      ? (activeAgentPage ??
        (status.state === "done" &&
        agentStatus?.expectedRevision === editor.revision
          ? (status.target?.slideId ??
            (agentUpdated?.size === 1
              ? agentUpdated.keys().next().value
              : undefined))
          : null))
      : null;
  useEffect(() => {
    if (followPageId && followPageId !== active)
      select(followPageId, true, true);
  }, [followPageId, active]);
  useEffect(() => {
    if (busyViewing || editor.dirty) setFollowing(null);
  }, [busyViewing, editor.dirty]);
  const humanEditing = interacting || editor.dirty;
  const previousActivity = useRef({ humanEditing, terminalKey });
  useEffect(() => {
    const previous = previousActivity.current;
    if (
      humanEditing &&
      !previous.humanEditing &&
      terminalKey &&
      previous.terminalKey === terminalKey
    )
      setDismissed(terminalKey);
    previousActivity.current = { humanEditing, terminalKey };
  }, [humanEditing, terminalKey]);
  const clearHighlights =
    busyViewing ||
    editor.dirty ||
    !!activity ||
    statusDismissed ||
    status?.state === "error";
  useEffect(() => {
    if (!agentUpdated) return;
    if (clearHighlights) {
      setAgentUpdated(undefined);
      return;
    }
    const timeout = setTimeout(() => setAgentUpdated(undefined), 1500);
    return () => clearTimeout(timeout);
  }, [agentUpdated, clearHighlights]);
  const hadFullscreen = useRef(false);
  useEffect(() => {
    editor.activate();
    const unsub = editor.subscribe(refresh),
      flush = port.onFlush(editor.flush);
    let queuedCommit: SlideCommit | undefined;
    let reloading = false;
    let subscribed = true;
    async function reloadAgentCommits() {
      if (reloading || editor.locked) return;
      reloading = true;
      try {
        while (subscribed && queuedCommit) {
          const commit = queuedCommit;
          queuedCommit = undefined;
          if (
            !canAcceptCommit.current ||
            editor.dirty ||
            editor.revision !== commit.base ||
            isInputControl(document.activeElement)
          )
            return;
          await editor.revisionAction(
            () => port.request("reload", { agentCommit: commit }),
            false,
          );
        }
      } finally {
        reloading = false;
      }
    }
    const off = port.subscribe((e) => {
      if (e.type === "agentStatus") setAgentStatus(e.status);
      if (e.type === "agentPreview") setAgentPreview(e.preview);
      if (e.type === "agentCommit" && (!editor.locked || reloading)) {
        queuedCommit = { base: e.base, revision: e.revision, target: e.target };
        run(reloadAgentCommits());
      }
      if (e.type === "snapshot") {
        const previousDeck = editor.deck;
        if (!editor.reset(e.initial, e.expectedEditRev)) return;
        setInfo(e.initial);
        setAgentPreview(e.initial.agentPreview);
        setAgentStatus(e.initial.agentStatus);
        setAgentUpdated(
          e.agentCommit
            ? committedSlideBlocks(
                previousDeck,
                e.initial.deck,
                e.agentCommit.target,
              )
            : undefined,
        );
        setDock(e.initial.railDock ?? "bottom");
        end();
        setPreview(null);
        setError("");
        images.current.clear();
        setActive(
          e.initial.slideId ??
            (e.initial.deck.slides.some((s) => s.id === activeRef.current)
              ? activeRef.current
              : e.initial.deck.slides[0].id),
        );
      }
      if (e.type === "reviewClosed") setReview(false);
      if (e.type === "exitShow") {
        setShow(null);
        requestAnimationFrame(() =>
          showButton.current?.querySelector("button")?.focus(),
        );
      }
      if (e.type === "goTo") {
        setFollowing(null);
        setLocated(
          e.blockId
            ? {
                slideId: e.slideId,
                blockId: e.blockId,
                preserveReviewFocus: e.preserveReviewFocus,
              }
            : null,
        );
        end();
        setGrid(false);
        setActive(e.slideId);
      }
      if (e.type === "style") {
        setInfo((v) => ({
          ...v,
          styleCss: e.css,
          defaultThemeId: e.defaultThemeId,
          themes: e.themes,
        }));
      }
      if (e.type === "sync") {
        setInfo((v) => ({ ...v, syncStatus: e.status }));
      }
      if (e.type === "citations") {
        setInfo((v) => ({
          ...v,
          citations: [
            ...new Map(
              [...v.citations, ...e.citations].map((c) => [c.id, c]),
            ).values(),
          ],
        }));
      }
      if (e.type === "pins") {
        setInfo((v) => ({ ...v, pins: e.pins }));
      }
      if (e.type === "external") {
        editor.external(e.revision, e.changedPages);
      }
    });
    return () => {
      subscribed = false;
      unsub();
      flush();
      off();
      editor.dispose();
    };
  }, [editor, port]);
  useEffect(() => {
    const fs = () => {
      if (hadFullscreen.current && !document.fullscreenElement) exitShow();
      hadFullscreen.current = !!document.fullscreenElement;
    };
    document.addEventListener("fullscreenchange", fs);
    return () => {
      document.removeEventListener("fullscreenchange", fs);
    };
  }, []);
  useEffect(() => {
    const node = workspace.current;
    if (!node) return;
    const notesBar = node.querySelector<HTMLElement>(".ss-notes");
    const measure = () => {
      const isNarrow =
        node.clientWidth - (panelHost?.offsetWidth ?? 0) < 700 ||
        node.clientHeight - (notesBar?.offsetHeight ?? 0) < 320;
      setNarrow(isNarrow);
      if (!isNarrow) setRailExpanded(false);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (panelHost) observer.observe(panelHost);
    if (notesBar) observer.observe(notesBar);
    return () => observer.disconnect();
  }, [grid, show, notes, panelHost]);
  useEffect(() => {
    if (!editor.deck.slides.some((s) => s.id === active))
      setActive(editor.deck.slides[0].id);
  }, [deck, active, editor]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (editor.locked || confirm || show || e.defaultPrevented || e.altKey)
        return;
      const target = e.target instanceof Element ? e.target : null;
      const typing = target?.closest(
        "input,textarea,[contenteditable=true],select",
      );
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        run(editor.flush());
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "z" &&
        editable &&
        !typing
      ) {
        e.preventDefault();
        if (e.shiftKey) redoEdit();
        else undoEdit();
        return;
      }
      if (target && panelHost?.contains(target)) {
        if (e.key === "Escape" && !typing) {
          e.preventDefault();
          closeAdjust();
        }
        return;
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        typing ||
        target?.closest(".ss-rail-arrow") ||
        (target?.closest("button,summary,[role=menuitem]") && e.key === " ")
      )
        return;
      if (e.key === "Escape") {
        if (grid) setGrid(false);
        else if (review) toggleReview(false);
        else setAdjust(false);
        return;
      }
      if (e.key.toLowerCase() === "o" || e.key.toLowerCase() === "g") {
        e.preventDefault();
        toggleGrid();
        return;
      }
      if (e.key.toLowerCase() === "n") {
        setNotes((v) => !v);
        return;
      }
      if (["ArrowRight", "PageDown", " ", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        next(1);
      } else if (["ArrowLeft", "PageUp", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        next(-1);
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        selectIndex(e.key === "Home" ? 0 : deck.slides.length - 1);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  useEffect(() => {
    if (!located || grid || show) return;
    const mount = workspace.current?.querySelector(".ss-stage .ss-page-mount");
    if (!mount) return;
    function locate() {
      const row = mount?.querySelector<HTMLElement>(
        `[data-slide-id="${CSS.escape(located!.slideId)}"] [data-block-id="${CSS.escape(located!.blockId)}"]`,
      );
      if (!row) return false;
      if (!located!.preserveReviewFocus) row.focus({ preventScroll: true });
      row.dataset.located = "";
      return true;
    }
    if (locate()) return;
    const observer = new MutationObserver(() => {
      if (locate()) observer.disconnect();
    });
    observer.observe(mount, { subtree: true, childList: true });
    return () => observer.disconnect();
  }, [located, grid, show]);
  const saveStatus: { label: string; icon: ReactNode; issue?: string } =
    editable
      ? {
          saved: { label: msg.saved, icon: <IconCheck /> },
          dirty: { label: msg.pending, icon: <IconSave /> },
          saving: { label: msg.saving, icon: <IconRefresh /> },
          failed: {
            label: msg.saveFailed,
            icon: <SlideIcon name="warning" />,
            issue: msg.saveError,
          },
          external: {
            label: msg.revisionConflict,
            icon: <SlideIcon name="warning" />,
            issue: msg.conflict,
          },
        }[editor.status]
      : { label: msg.readOnly, icon: <IconFile /> };
  const saveStatusLabel = saveStatus.issue ?? saveStatus.label;
  const secondaryMenus = [
    {
      id: "theme",
      label: msg.theme,
      icon: <IconPalette />,
      children: (
        <>
          {info.themes.map((theme) => (
            <MenuItem
              key={theme.id}
              icon={<IconPalette />}
              checked={
                theme.id ===
                  (preview?.id ??
                    (deck.style ? deck.style.presetId : info.defaultThemeId)) &&
                options.styleCss === theme.css
              }
              onClick={() => {
                setPreview(theme.id);
                run(port.request("previewTheme", { css: theme.css }));
              }}
            >
              {theme.name}
            </MenuItem>
          ))}
          <hr />
          <MenuItem
            icon={<SlideIcon name="close" />}
            disabled={previewId === null}
            onClick={() => {
              setPreview(null);
              run(port.request("previewTheme", { css: null }));
            }}
          >
            {msg.endPreview}
          </MenuItem>
          {editable && (
            <>
              <MenuItem
                icon={<IconCheck />}
                disabled={editor.locked || !preview}
                onClick={() => {
                  if (!preview) return;
                  run(
                    editor.revisionAction(async () => {
                      await port.request("theme", {
                        action: "apply",
                        presetId: preview.id,
                      });
                      setPreview(null);
                    }),
                  );
                }}
              >
                {msg.applyToDeck}
              </MenuItem>
              <MenuItem
                icon={<IconRefresh />}
                disabled={editor.locked || !deck.style}
                onClick={() => {
                  run(
                    editor.revisionAction(async () => {
                      await port.request("theme", { action: "unbind" });
                      setPreview(null);
                    }),
                  );
                }}
              >
                {msg.useLocalDefault}
              </MenuItem>
            </>
          )}
          <MenuItem
            icon={<IconSave />}
            disabled={!deck.style}
            onClick={() => run(port.request("theme", { action: "saveLocal" }))}
          >
            {msg.saveAsLocalPreset}
          </MenuItem>
        </>
      ),
    },
    {
      id: "export",
      label: msg.export,
      icon: <IconExport />,
      children: (
        <>
          {(
            [
              ["pdf", "PDF…", <IconPdf />],
              ["png", msg.exportAllPng, <IconImage />],
              ["html", msg.exportHtml, <IconExport />],
              ["pptx", msg.exportPptx, <IconExport />],
              ["package", msg.slidePackage, <IconArchive />],
              ["attachPdf", msg.attachPdf, <IconFile />],
            ] as const
          )
            .filter(([format]) => format !== "attachPdf" || info.canAttachPdf)
            .map(([format, label, icon]) => (
              <MenuItem
                key={format}
                icon={icon}
                onClick={() =>
                  run(
                    editor.flush().then(() =>
                      port.request("export", {
                        format,
                        styleCss: options.styleCss,
                      }),
                    ),
                  )
                }
              >
                {label}
              </MenuItem>
            ))}
        </>
      ),
    },
  ];
  const railVisible = !narrow || railExpanded;
  const currentReview =
    editor.changedPages.includes(slide.id) &&
    (slide.positioning === "free" || !!slide.overlays?.length);
  const otherDock = dock === "bottom" ? "left" : "bottom";
  const targetDock = narrow ? dock : otherDock;
  const dockLabel = narrow
    ? railVisible
      ? msg.hideThumbnails
      : msg.showThumbnails
    : targetDock === "left"
      ? msg.dockSlidesLeft
      : msg.dockSlidesBelow;
  function switchRail() {
    if (narrow) {
      setRailExpanded((expanded) => !expanded);
      return;
    }
    run(
      port
        .request("setRailDock", { dock: targetDock })
        .then(() => setDock(targetDock)),
    );
  }
  const navigation = (
    <Navigation
      dock={dock}
      deck={liveDeck}
      agentPageId={activeAgentPage}
      updatedPages={agentUpdated}
      followPageId={followPageId}
      active={slide.id}
      counts={counts}
      grid={grid}
      locale={info.locale}
      editable={editable}
      onTitleChange={(title) =>
        editor.commit({ ...editor.deck, title }, "deck-title")
      }
      onTitleBlur={() => editor.endGroup()}
      onSelect={(id) => select(id)}
      onReorder={reorder}
      onAction={pageOp}
    />
  );
  return (
    <PageContext.Provider value={options}>
      <main
        className="ss-app"
        ref={root}
        data-dock={dock}
        lang={info.locale}
        aria-busy={editor.locked}
        onDragStartCapture={() => setDragging(true)}
        onDragEndCapture={() => setDragging(false)}
        onDropCapture={() => setDragging(false)}
        onFocusCapture={(e) => setInputFocused(isInputControl(e.target))}
        onBlurCapture={(e) => setInputFocused(isInputControl(e.relatedTarget))}
        onClickCapture={(e) => {
          if (editor.locked) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <style>{slideControlTheme}</style>
        <style>{layoutCss}</style>
        {show ? (
          <Presenter
            mode={show}
            slide={slide}
            deck={deck}
            locale={info.locale}
            next={next}
            select={selectIndex}
            exit={exitShow}
            overview={() => {
              exitShow();
              setGrid(true);
            }}
          />
        ) : (
          <>
            <header className="ss-toolbar" data-size={size}>
              <div
                className="ss-tool-group ss-nav-tools"
                role="group"
                aria-label={msg.pages}
              >
                <Tool
                  label={msg.grid}
                  icon={<IconLayout />}
                  pressed={grid}
                  onClick={toggleGrid}
                />
                <div className="ss-pager">
                  <Tool
                    icon={<SlideIcon name="previous" />}
                    label={msg.previous}
                    disabled={!index}
                    onClick={() => next(-1)}
                  />
                  <span>
                    {String(index + 1).padStart(2, "0")} /{" "}
                    {String(deck.slides.length).padStart(2, "0")}
                  </span>
                  <Tool
                    icon={<SlideIcon name="next" />}
                    label={msg.next}
                    disabled={index === deck.slides.length - 1}
                    onClick={() => next(1)}
                  />
                </div>
              </div>
              <div
                className="ss-tool-group ss-edit-tools"
                role="group"
                aria-label={msg.edit}
              >
                {editable && !tightToolbar && (
                  <>
                    <Tool
                      icon={<IconUndo />}
                      label={msg.undo}
                      disabled={!editor.canUndo}
                      onClick={undoEdit}
                    />
                    <Tool
                      icon={<IconRedo />}
                      label={msg.redo}
                      disabled={!editor.canRedo}
                      onClick={redoEdit}
                    />
                  </>
                )}
                {editable && (
                  <InsertMenu
                    locale={info.locale}
                    content={(kind) => run(insert(kind))}
                    canvas={(kind) => run(insertCanvas(kind))}
                    addSlide={() => pageOp("new", slide.id)}
                    addTemplate={(template) => addTemplate(template, slide.id)}
                  />
                )}
                {!tightToolbar && (
                  <Tool
                    icon={<SlideIcon name="comment" />}
                    label={msg.comments}
                    pressed={review}
                    showLabel
                    onClick={() => toggleReview(!review)}
                  />
                )}
                {editable && (
                  <Tool
                    showLabel
                    ref={adjustButton}
                    icon={<IconProperties />}
                    label={msg.adjustments}
                    pressed={adjust}
                    onClick={() => {
                      if (review) toggleReview(false);
                      setGrid(false);
                      setAdjust((v) => !v);
                    }}
                  />
                )}
              </div>
              <div
                className="ss-tool-group ss-actions"
                role="group"
                aria-label={msg.presentationActions}
              >
                <SlideMenu
                  icon={saveStatus.icon}
                  className={
                    saveStatus.issue
                      ? "ss-save-status ss-status-issue"
                      : "ss-save-status"
                  }
                  label={saveStatus.label}
                >
                  <span role="status">{saveStatusLabel}</span>
                  {info.syncStatus && (
                    <MenuItem
                      icon={<IconRefresh />}
                      onClick={() =>
                        run(editor.flush().then(() => port.request("sync", {})))
                      }
                    >
                      {info.syncStatus === "pending"
                        ? msg.syncPendingSyncNow
                        : msg.syncedSyncNow}
                    </MenuItem>
                  )}
                  {editable && (
                    <MenuItem
                      icon={<IconSave />}
                      onClick={() => run(editor.flush())}
                    >
                      {msg.save}
                    </MenuItem>
                  )}
                </SlideMenu>
                {!compactToolbar &&
                  secondaryMenus.map(({ id, ...menu }) => (
                    <SlideMenu key={id} {...menu} />
                  ))}
                <SlideMenu
                  icon={<IconMore />}
                  iconOnly
                  className="ss-more"
                  label={msg.more}
                  sections={compactToolbar ? secondaryMenus : undefined}
                >
                  {tightToolbar && (
                    <>
                      {editable && (
                        <>
                          <MenuItem
                            icon={<IconUndo />}
                            disabled={!editor.canUndo}
                            onClick={undoEdit}
                          >
                            {msg.undo}
                          </MenuItem>
                          <MenuItem
                            icon={<IconRedo />}
                            disabled={!editor.canRedo}
                            onClick={redoEdit}
                          >
                            {msg.redo}
                          </MenuItem>
                        </>
                      )}
                      <MenuItem
                        icon={<SlideIcon name="comment" />}
                        checkRole="menuitemcheckbox"
                        checked={review}
                        onClick={() => toggleReview(!review)}
                      >
                        {msg.comments}
                      </MenuItem>
                      <hr />
                    </>
                  )}
                  <MenuItem
                    icon={<IconTextFile />}
                    checked={notes}
                    checkRole="menuitemcheckbox"
                    onClick={() => {
                      setGrid(false);
                      setNotes((v) => !v);
                    }}
                  >
                    {msg.notes}
                  </MenuItem>
                  <MenuItem
                    icon={<SlideIcon name="speaker" />}
                    onClick={() => startShow("presenter")}
                  >
                    {msg.presenterView}
                  </MenuItem>
                  <hr />
                  <MenuItem
                    icon={<SlideIcon name="history" />}
                    onClick={() =>
                      run(
                        editor.revisionAction(() =>
                          port.request("history", {}),
                        ),
                      )
                    }
                  >
                    {msg.revisionHistory}
                  </MenuItem>
                </SlideMenu>
                <div ref={showButton}>
                  <Tool
                    icon={<SlideIcon name="present" />}
                    label={msg.present}
                    showLabel
                    className="ss-primary"
                    onClick={() => startShow("show")}
                  />
                </div>
              </div>
            </header>
            {(error ||
              editor.status === "external" ||
              editor.status === "failed" ||
              info.issue ||
              info.styleIssue ||
              currentReview) && (
              <div className="ss-alert" role="status">
                <span>
                  {error &&
                    saveStatus.issue &&
                    error !== saveStatus.issue &&
                    saveStatus.issue + " "}
                  {error ||
                    (editor.status === "external" || editor.status === "failed"
                      ? saveStatusLabel
                      : info.issue
                        ? msg.unavailableContent
                        : info.styleIssue
                          ? msg.themeLoadError
                          : msg.checkPositions)}
                </span>
                {(editor.dirty || editor.status === "external") && (
                  <button onClick={copyDraft}>{msg.copy}</button>
                )}
                {editor.status === "failed" && (
                  <button onClick={() => run(editor.flush())}>
                    {msg.save}
                  </button>
                )}
                {editor.status === "external" && (
                  <button
                    onClick={() => {
                      setConfirm({
                        prompt: msg.reloadQuestion,
                        label: msg.reload,
                        run: () =>
                          run(
                            editor.revisionAction(
                              () => port.request("reload", {}),
                              false,
                            ),
                          ),
                      });
                    }}
                  >
                    {msg.reload}
                  </button>
                )}
                {error && (
                  <button aria-label={msg.close} onClick={() => setError("")}>
                    ×
                  </button>
                )}
              </div>
            )}
            {status && !statusDismissed && (
              <SlideAgentPresence
                status={status}
                pageNumber={activityPage}
                visitPage={
                  agentPage &&
                  (grid || agentPage !== slide) &&
                  canWatch &&
                  editor.status === "saved" &&
                  pausedAgent !== status.sessionId &&
                  (!agentStatus?.expectedRevision ||
                    agentStatus.expectedRevision === editor.revision)
                    ? () => select(agentPage.id)
                    : undefined
                }
                msg={msg}
                following={following === status.sessionId}
                toggleFollow={
                  canWatch && editor.status === "saved"
                    ? () => {
                        if (following === status.sessionId) setFollowing(null);
                        else {
                          setPausedAgent(null);
                          setFollowing(status.sessionId);
                          if (activityPage && activeAgentPage)
                            select(activeAgentPage, true, true);
                        }
                      }
                    : undefined
                }
                previewAction={
                  live
                    ? { paused: false, run: pauseAgent }
                    : canWatch &&
                        editor.status === "saved" &&
                        activity &&
                        pausedAgent === activity.sessionId
                      ? {
                          paused: true,
                          run: () => setPausedAgent(null),
                        }
                      : undefined
                }
                viewQuestion={() => {
                  const id =
                    activityPage && target?.slideId ? target.slideId : slide.id;
                  select(id);
                  setAdjust(false);
                  setReview(true);
                  run(
                    port.request("review", {
                      open: true,
                      slideId: id,
                      blockId: target?.blockId,
                      question: { sessionId: status.sessionId, target },
                    }),
                  );
                }}
                dismiss={() => setDismissed(terminalKey)}
              />
            )}
            <div
              ref={workspace}
              inert={editor.locked}
              className={`ss-workspace ${grid ? "overview" : ""}`}
            >
              <div className="ss-work" hidden={grid}>
                <div className="ss-stage-row">
                  <div
                    className={`ss-stage-area ${overflow && editable && !livePage ? "ss-overflow" : ""}`}
                    onPointerDownCapture={
                      livePage ? () => pauseAgent() : undefined
                    }
                  >
                    <Stage
                      deck={liveDeck}
                      slide={livePage?.page ?? slide}
                      agentHighlight={
                        grid ? undefined : (livePage ?? undefined)
                      }
                      agentPointer={status?.pointer ?? livePage?.pointer}
                      agentUpdated={agentUpdated?.get(slide.id)}
                      interactive={editable && !review && !livePage}
                      onOverflow={setOverflow}
                      onField={(f) => {
                        setField(f);
                        setFieldValue(f.text);
                      }}
                    >
                      {editable && !review && !grid && !livePage && (
                        <FreeEditLayer
                          key={slide.id}
                          locale={info.locale}
                          slide={slide}
                          onChange={saveSlide}
                          onSelectionChange={setElementSelected}
                          panelHost={adjust ? panelHost : null}
                          onClosePanel={closeAdjust}
                          insertOverlayRef={insertOverlay}
                        />
                      )}
                      {field && !review && (
                        <InlineInput
                          field={field}
                          value={fieldValue}
                          close={end}
                          locale={info.locale}
                          onChange={(value) => {
                            setFieldValue(value);
                            const text = field.prefix + value + field.suffix;
                            saveSlide(
                              {
                                ...slide,
                                blocks: slide.blocks.map((b) =>
                                  b.id !== field.block.id
                                    ? b
                                    : b.type === "image"
                                      ? { ...b, caption: text }
                                      : { ...b, text },
                                ),
                              },
                              field.block.id,
                            );
                          }}
                        />
                      )}
                      {review && (
                        <Pins
                          pins={pins}
                          locale={info.locale}
                          select={(p) =>
                            run(
                              port.request("review", {
                                open: true,
                                slideId: slide.id,
                                blockId: p.blockId,
                                pin: p.pin,
                                threadId: p.id,
                              }),
                            )
                          }
                          compose={(pin, blockId) =>
                            run(
                              editor.flush().then(() =>
                                port.request("review", {
                                  open: true,
                                  slideId: slide.id,
                                  blockId,
                                  pin,
                                  compose: editable,
                                }),
                              ),
                            )
                          }
                        />
                      )}
                    </Stage>
                    {overflow && editable && !livePage && (
                      <button
                        className="ss-overflow-note"
                        onClick={() => pageOp("split", slide.id)}
                      >
                        {msg.contentOverflowSplitSlide}
                      </button>
                    )}
                  </div>
                  {adjust && !review && (
                    <aside className="ss-adjust" ref={setPanelHost} />
                  )}
                </div>
                {notes && (
                  <label className="ss-notes">
                    <span>{msg.notes}</span>
                    <textarea
                      aria-label={msg.notes}
                      readOnly={!editable}
                      value={slide.notes ?? ""}
                      onBlur={() => editor.endGroup()}
                      onChange={(e) =>
                        saveSlide(
                          { ...slide, notes: e.target.value },
                          "notes-" + slide.id,
                        )
                      }
                    />
                  </label>
                )}
              </div>
              <div
                className={
                  grid
                    ? "ss-overview-nav"
                    : `ss-rail-dock${railVisible ? "" : " is-collapsed"}`
                }
              >
                <button
                  hidden={grid}
                  type="button"
                  className="ss-dock zmd-editor-tool"
                  onClick={switchRail}
                  title={dockLabel}
                  aria-label={dockLabel}
                  aria-expanded={narrow ? railVisible : undefined}
                >
                  <SlideIcon
                    name={
                      narrow && railVisible
                        ? "close"
                        : targetDock === "left"
                          ? "panel"
                          : "rail"
                    }
                  />
                </button>
                {(grid || railVisible) && navigation}
              </div>
            </div>
          </>
        )}
        {confirm && (
          <dialog
            ref={confirmDialog}
            className="ss-confirm zmd-editor-dialog"
            aria-label={confirm.label}
            onClose={() => setConfirm(null)}
          >
            <p>{confirm.prompt}</p>
            <footer>
              <button autoFocus onClick={() => confirmDialog.current?.close()}>
                {msg.cancel}
              </button>
              <button
                data-primary
                onClick={() => {
                  confirmDialog.current?.close();
                  confirm.run();
                }}
              >
                {confirm.label}
              </button>
            </footer>
          </dialog>
        )}
      </main>
    </PageContext.Provider>
  );
}
