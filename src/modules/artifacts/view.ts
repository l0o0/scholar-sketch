import { MAX_ARTIFACT_EXCERPT_CHARS } from "../../../packages/whiteboard/src/model/artifact";
import {
  createSessionRecordButton,
  mountSourceHistory,
} from "../source-history";
import { getString } from "../../utils/locale";
import { moveMenuFocus } from "../../utils/menu-keyboard";
import { FeedbackAwaitingAcknowledgment } from "../mcp/feedback-receipts";
import { mountArtifactEditPreview } from "./edit-preview";
import { chooseExcerptTarget, type ExtractAnchor } from "./extract-dialog";
import { mountReclaimDialog } from "./reclaim-dialog";
import {
  bindAttachmentSyncButton,
  requestAttachmentSync,
} from "../attachment-sync";
import { showReviewFileHistory } from "../file-history-ui";
import { artifactString as label } from "./i18n";
import { exportArtifactPackage } from "./package";
import { artifactService } from "./service";
import {
  ASSET_TYPES,
  ArtifactError,
  type ArtifactAsset,
  type ArtifactAnchor,
  type ArtifactFeedback,
  type ArtifactRef,
  type ArtifactRevision,
  type ArtifactSummary,
} from "./schema";
import {
  button,
  element,
  mountArtifactContent,
  transferReadingState,
  type ReadingState,
} from "./ui-content";
import { forgetOpenDocument, rememberDocument } from "../workspace-state";
import { readerStyles } from "./view-styles";

const tabType = "artifact";
type MainWindow = _ZoteroTypes.MainWindow;
type ReaderService = Pick<
  typeof artifactService,
  | "get"
  | "getRevision"
  | "listRevisions"
  | "planReclaim"
  | "commitReclaim"
  | "listReclaimed"
  | "listPendingReclaims"
  | "restoreReclaimed"
  | "getAsset"
  | "listFeedback"
  | "saveDraft"
  | "submitFeedback"
  | "resolveFeedback"
  | "resolveCitation"
  | "openCitation"
  | "subscribe"
>;

interface ReaderPorts {
  service: ReaderService;
  item?: Zotero.Item;
  isSelected?(): boolean;
  onRevisionSelected?(id: string): void;
  onLeave?(): void;
  canReclaim?(): boolean;
  restoreRevision?: typeof artifactService.restoreRevision;
  extract?(
    host: HTMLElement,
    revision: string,
    anchor: ExtractAnchor,
    quote: string,
    onSaved: () => void,
  ): void;
  exportPackage(revisionId: string): Promise<void>;
  exportFeedback(revisionId: string): Promise<void>;
  exportAsset(
    revisionId: string,
    asset: Pick<ArtifactAsset, "id" | "filename" | "mimeType">,
  ): Promise<void>;
  returnToCanvas?: () => boolean;
  mountDiagram?: Parameters<typeof mountArtifactContent>[3]["mountDiagram"];
}

type Composer = {
  feedbackId?: string;
  parentFeedbackId?: string;
  anchor: ArtifactAnchor;
  quote?: string;
  kind: "comment" | "question";
  message: string;
  dirty: boolean;
};

interface RevisionView {
  reading: ReadingState;
  composer?: Composer;
  pending?: Promise<void>;
  reviewOpen: boolean;
}

interface ArtifactViewState {
  revisions: Map<string, RevisionView>;
}

interface OpenOptions {
  workspaceRestore?: boolean;
  win?: MainWindow;
  revisionId?: string;
  anchor?: ArtifactAnchor;
  tabIndex?: number;
  select?: boolean;
  returnToCanvas?: () => boolean;
  shouldOpen?: () => boolean;
}

interface ArtifactTabData {
  itemID: number;
  artifactRevision: string;
}

function identity(ref: ArtifactRef) {
  return ref.library.type === "user"
    ? `user:${ref.key}`
    : `group:${ref.library.groupID}:${ref.key}`;
}

function revisionView(): RevisionView {
  return {
    reading: { scrollTop: 0, tables: new Map(), zoom: new Map() },
    reviewOpen: false,
  };
}

const remembered = new Map<string, ArtifactViewState>();
const closing = new Map<Promise<void>, MainWindow>();
let opening: { win: MainWindow } | undefined;
let active:
  | {
      win: MainWindow;
      id: string;
      ref: string;
      itemID: number;
      view: ReturnType<typeof mountArtifactReader>;
    }
  | undefined;

export function registerArtifactTabHooks(win: MainWindow) {
  const tabs = win.Zotero_Tabs as MainWindow["Zotero_Tabs"] & {
    tabHooks?: {
      getTitle?: Record<string, (tab: { title: string }) => Promise<string>>;
      refocus?: Record<string, (tab: { id: string }) => Promise<void>>;
      focusFirst?: Record<string, (tab: { id: string }) => Promise<void>>;
      undoClose?: Record<
        string,
        (
          tab: { data?: Partial<ArtifactTabData> },
          index: number,
        ) => Promise<boolean>
      >;
    };
  };
  const hooks = tabs?.tabHooks;
  if (!hooks) return () => {};
  hooks.getTitle ??= {};
  hooks.refocus ??= {};
  hooks.focusFirst ??= {};
  hooks.getTitle[tabType] = async (tab) => tab.title;
  const focus = async ({ id }: { id: string }) => {
    if (active?.id === id) active.view.focus();
  };
  hooks.refocus[tabType] = focus;
  hooks.focusFirst[tabType] = focus;
  hooks.undoClose ??= {};
  let registered = true;
  hooks.undoClose[tabType] = async ({ data }, tabIndex) => {
    if (!data?.itemID || !registered) return false;
    try {
      // Zotero selects its last reopened tab after all undo hooks finish.
      return Boolean(
        await openArtifactView(data.itemID, {
          win,
          revisionId: data.artifactRevision,
          tabIndex,
          select: false,
          shouldOpen: () => registered,
        }),
      );
    } catch (error) {
      ztoolkit.log("Reopening an artifact tab failed", error);
      if (registered && !win.closed) notifyArtifact("open-failed");
      return false;
    }
  };
  return () => {
    registered = false;
    delete hooks.getTitle?.[tabType];
    delete hooks.refocus?.[tabType];
    delete hooks.focusFirst?.[tabType];
    delete hooks.undoClose?.[tabType];
  };
}

export async function openArtifactView(
  target: ArtifactRef | number,
  options: OpenOptions = {},
): Promise<string | undefined> {
  const win = options.win ?? Zotero.getMainWindow();
  if (!win || win.closed || options.shouldOpen?.() === false) return undefined;
  // The reader is shared across windows, including while a report is loading.
  if (options.workspaceRestore && (active || opening)) return undefined;
  const request = { win };
  opening = request;
  const current = () =>
    opening === request && !win.closed && options.shouldOpen?.() !== false;
  try {
    const summary = await artifactService.get(target);
    if (!current()) return undefined;
    const ref = identity(summary.ref);
    if (
      options.tabIndex === undefined &&
      active?.win === win &&
      active.ref === ref
    ) {
      const entry = active;
      const selected = await entry.view.selectRevision(
        options.revisionId ?? entry.view.revisionId(),
      );
      if (!current() || active !== entry || !selected) return undefined;
      entry.view.setReturn(options.returnToCanvas);
      if (options.select !== false) win.Zotero_Tabs.select(entry.id);
      if (options.anchor) entry.view.showAnchor(options.anchor);
      return entry.id;
    }
    const revision = await artifactService
      .getRevision(summary.ref, options.revisionId ?? summary.currentRevision)
      .catch((error) => {
        if (
          options.workspaceRestore &&
          options.revisionId &&
          options.revisionId !== summary.currentRevision &&
          error instanceof ArtifactError &&
          error.code === "REVISION_NOT_FOUND"
        )
          return artifactService.getRevision(
            summary.ref,
            summary.currentRevision,
          );
        throw error;
      });
    if (!current()) return undefined;
    // Close the old native tab before mounting the next full renderer.
    if (active) await closeActive();
    if (!current()) return undefined;
    const state = remembered.get(ref) ?? { revisions: new Map() };
    remembered.set(ref, state);
    const data: ArtifactTabData = {
      itemID: summary.itemID,
      artifactRevision: revision.revisionId,
    };
    const tab = win.Zotero_Tabs.add({
      type: tabType,
      title: summary.title,
      data,
      index: options.tabIndex,
      select: false,
      onClose: () => {
        if (active?.id !== tab.id) return;
        const entry = active;
        forgetOpenDocument(entry.itemID);
        active = undefined;
        void disposeView(entry);
      },
    });
    let view: ReturnType<typeof mountArtifactReader>;
    try {
      view = mountArtifactReader(
        tab.container as unknown as HTMLElement,
        summary,
        revision,
        state,
        {
          service: artifactService,
          restoreRevision: artifactService.restoreRevision,
          item: Zotero.Items.get(summary.itemID) || undefined,
          isSelected: () => win.Zotero_Tabs.selectedID === tab.id,
          extract: (host, revisionId, anchor, quote, onSaved) => {
            const item = Zotero.Items.get(summary.itemID);
            if (!item || item.deleted)
              return notifyArtifact("extract-failed", "fail");
            chooseExcerptTarget(
              host,
              {
                target: summary.ref,
                title: String(item.getField("title") || summary.title),
                libraryID: item.libraryID,
                revisionId,
                anchor,
                quote,
              },
              onSaved,
            );
          },
          canReclaim: () => {
            const item = Zotero.Items.get(summary.itemID);
            if (!item || item.deleted || !item.isEditable()) return false;
            const library = Zotero.Libraries.get(item.libraryID);
            return !!(library && library.editable && library.filesEditable);
          },
          onLeave: () => {
            const item = Zotero.Items.get(summary.itemID);
            if (item) requestAttachmentSync(item);
          },
          onRevisionSelected: (artifactRevision) => {
            data.artifactRevision = artifactRevision;
            rememberDocument(summary.itemID, { artifactRevision });
          },
          exportPackage: async (revisionId) => {
            const path = await new ztoolkit.FilePicker(
              label("export"),
              "folder",
              [],
              undefined,
              win,
            ).open();
            if (!path || win.closed || active?.id !== tab.id) return;
            await exportArtifactPackage(summary.ref, path, revisionId);
            if (!win.closed) notifyArtifact("exported", "success");
          },
          exportFeedback: async (revisionId) => {
            const path = await new ztoolkit.FilePicker(
              label("feedback-export"),
              "save",
              [],
              `artifact-feedback-${revisionId.slice(0, 10)}.json`,
              win,
            ).open();
            if (!path || win.closed || active?.id !== tab.id) return;
            await artifactService.exportFeedback(summary.ref, revisionId, path);
            if (!win.closed) notifyArtifact("feedback-exported", "success");
          },
          exportAsset: async (revisionId, asset) => {
            const extension = ASSET_TYPES[asset.mimeType].extension;
            const filename = asset.filename ?? asset.id;
            // Preserve the native picker’s explicit overwrite result. The toolkit
            // helper returns the same path for both a new and a replaced file.
            const { FilePicker } = ChromeUtils.importESModule(
              "chrome://zotero/content/modules/filePicker.mjs",
            );
            const picker = new FilePicker();
            picker.init(win, label("save-file"), picker.modeSave);
            picker.defaultString = /.+\.[^.]+$/.test(filename)
              ? filename
              : `${filename}.${extension}`;
            const choice = await picker.show();
            const replace = choice === picker.returnReplace;
            if (
              (!replace && choice !== picker.returnOK) ||
              win.closed ||
              active?.id !== tab.id
            )
              return;
            await artifactService.exportAsset(
              summary.ref,
              asset.id,
              picker.file,
              revisionId,
              replace,
            );
            if (!win.closed) notifyArtifact("exported", "success");
          },
          returnToCanvas: options.returnToCanvas,
        },
        (title) => win.Zotero_Tabs.rename(tab.id, title),
        () => closeActive(),
      );
    } catch (error) {
      closeWithoutHistory(win, tab.id);
      throw error;
    }
    active = { win, id: tab.id, view, ref, itemID: summary.itemID };
    rememberDocument(summary.itemID, {
      kind: "artifact",
      surface: "tab",
      open: true,
      artifactRevision: revision.revisionId,
    });
    if (options.select !== false) win.Zotero_Tabs.select(tab.id);
    if (options.anchor) view.showAnchor(options.anchor);
    return tab.id;
  } finally {
    if (opening === request) opening = undefined;
  }
}

function disposeView(entry: NonNullable<typeof active>) {
  const disposal = entry.view.dispose();
  closing.set(disposal, entry.win);
  void disposal.then(
    () => closing.delete(disposal),
    () => closing.delete(disposal),
  );
  return disposal;
}

export function artifactTabSave(win: Window, id: string) {
  const entry = active;
  if (entry?.win === win && entry.id === id && entry.view.needsSave())
    return () => entry.view.flushBeforeClose();
  return undefined;
}

function closeWithoutHistory(win: MainWindow, tabID: string) {
  const tabs = win.Zotero_Tabs;
  Reflect.apply(tabs.close, tabs, [
    tabID,
    { skipHistory: true, skipWindowClose: true },
  ]);
}

async function closeActive(teardown = false, closeTab = true) {
  const entry = active;
  if (!entry) return;
  if (!teardown && entry.view.needsSave()) await entry.view.flushBeforeClose();
  if (active !== entry) return;
  forgetOpenDocument(entry.itemID);
  active = undefined;
  const disposing = disposeView(entry);
  if (closeTab && !entry.win.closed) closeWithoutHistory(entry.win, entry.id);
  await disposing;
}

export async function closeArtifactViews(
  win?: Window,
  { closeTabs = true }: { closeTabs?: boolean } = {},
) {
  if (!win || opening?.win === win) opening = undefined;
  // Window/unload is already committed. Dispose also attempts to preserve the draft.
  if (!win || active?.win === win) await closeActive(true, closeTabs);
  await Promise.all(
    [...closing]
      .filter(([, owner]) => !win || owner === win)
      .map(([disposal]) => disposal),
  );
  if (!win) remembered.clear();
}

export function notifyArtifact(
  text: Parameters<typeof label>[0],
  type: "success" | "fail" = "fail",
) {
  new ztoolkit.ProgressWindow(addon.data.config.addonName)
    .createLine({ text: label(text), type })
    .show();
}

function mountReportCommands(
  tools: HTMLElement,
  commands: HTMLButtonElement[],
) {
  const doc = tools.ownerDocument;
  const more = element(doc, "div");
  more.className = "sketch-artifact-more";
  const moreLabel = getString("tab-more");
  const moreTrigger = button(doc, "⋯", () => setMoreOpen(!!morePanel.hidden));
  moreTrigger.className = "sketch-artifact-more-trigger";
  moreTrigger.title = moreLabel;
  moreTrigger.setAttribute("aria-label", moreLabel);
  moreTrigger.setAttribute("aria-haspopup", "menu");
  moreTrigger.setAttribute("aria-expanded", "false");
  const morePanel = element(doc, "div");
  morePanel.className = "sketch-artifact-more-panel";
  morePanel.id = "sketch-artifact-more-actions";
  morePanel.hidden = true;
  morePanel.setAttribute("role", "menu");
  morePanel.setAttribute("aria-label", moreLabel);
  moreTrigger.setAttribute("aria-controls", morePanel.id);
  for (const command of commands) {
    command.setAttribute("role", "menuitem");
    command.tabIndex = -1;
  }
  morePanel.append(...commands);
  more.append(moreTrigger, morePanel);
  tools.append(more);

  const enabled = () =>
    commands.filter((command) => !command.hidden && !command.disabled);
  function setMoreOpen(open: boolean, last = false) {
    morePanel.hidden = !open;
    moreTrigger.setAttribute("aria-expanded", String(open));
    if (open)
      enabled()
        .at(last ? -1 : 0)
        ?.focus();
  }
  more.addEventListener("keydown", (event) => {
    if (
      event.target === moreTrigger &&
      ["ArrowDown", "ArrowUp"].includes(event.key)
    ) {
      event.preventDefault();
      setMoreOpen(true, event.key === "ArrowUp");
    } else if (!morePanel.hidden) {
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
        }
        setMoreOpen(false);
        moreTrigger.focus();
      } else {
        moveMenuFocus(event, enabled());
      }
    }
  });
  morePanel.addEventListener(
    "click",
    (event) => {
      if (!(event.target as Element).closest("button")) return;
      // Restore the menu anchor before an action opens its native dialog or picker.
      setMoreOpen(false);
      moreTrigger.focus();
    },
    true,
  );
  more.addEventListener("focusout", (event) => {
    if (!more.contains(event.relatedTarget as Node | null)) setMoreOpen(false);
  });
  const dismissMore = (event: PointerEvent) => {
    if (!morePanel.hidden && !more.contains(event.target as Node))
      setMoreOpen(false);
  };
  doc.addEventListener("pointerdown", dismissMore, true);
  return () => doc.removeEventListener("pointerdown", dismissMore, true);
}

export function mountArtifactReader(
  host: HTMLElement,
  summary: ArtifactSummary,
  initialRevision: ArtifactRevision,
  state: ArtifactViewState,
  ports: ReaderPorts,
  rename: (title: string) => void,
  close: () => Promise<void>,
) {
  const doc = host.ownerDocument;
  host.setAttribute("flex", "1");
  const root = element(doc, "div");
  root.className = "sketch-artifact";
  const style = element(doc, "style", readerStyles);
  const header = element(doc, "header");
  header.className = "sketch-artifact-toolbar";
  const title = element(doc, "h1", summary.title);
  title.className = "sketch-artifact-title";
  title.tabIndex = -1;
  const tools = element(doc, "div");
  tools.className = "sketch-artifact-controls";
  const revisionLabel = element(doc, "label", label("revision"));
  revisionLabel.className = "sketch-artifact-revision";
  const revisionSelect = element(doc, "select");
  revisionLabel.append(revisionSelect);
  const status = element(doc, "div");
  status.className = "sketch-artifact-status";
  status.setAttribute("role", "status");
  const layout = element(doc, "div");
  layout.className = "sketch-artifact-layout";
  const scroller = element(doc, "main");
  scroller.className = "sketch-artifact-scroll";
  const article = element(doc, "article");
  article.tabIndex = -1;
  const review = element(doc, "aside");
  review.className = "sketch-artifact-review";
  review.id = "sketch-artifact-feedback";
  review.setAttribute("aria-label", label("feedback"));
  const reviewTools = element(doc, "div");
  reviewTools.className = "sketch-artifact-controls";
  const reviewHeading = element(doc, "h2", label("feedback"));
  const reviewStatus = element(doc, "div");
  reviewStatus.setAttribute("role", "status");
  const editor = element(doc, "div");
  const feedback = element(doc, "div");
  reviewTools.append(
    reviewHeading,
    button(doc, label("feedback-add"), () =>
      startComposer({ type: "artifact" }),
    ),
    button(doc, label("feedback-export"), () => {
      void ports
        .exportFeedback(revision.revisionId)
        .catch((error) =>
          reportError(
            error instanceof ArtifactError &&
              error.code === "DESTINATION_EXISTS"
              ? "feedback-export-exists"
              : "feedback-export-failed",
            error,
          ),
        );
    }),
  );
  let closeFileHistory: (() => void) | undefined;
  let openingFileHistory = false;
  const reviewItem = ports.item;
  if (reviewItem) {
    reviewTools.append(
      button(doc, getString("file-history-review"), async () => {
        if (openingFileHistory) return;
        openingFileHistory = true;
        try {
          closeFileHistory?.();
          closeFileHistory = await showReviewFileHistory(
            doc.defaultView!,
            reviewItem,
            "artifact",
            () => !disposed && ports.isSelected?.() !== false,
          );
        } catch (error) {
          reportError("feedback-load-failed", error);
        } finally {
          openingFileHistory = false;
        }
      }),
    );
  }
  review.append(reviewTools, reviewStatus, editor, feedback);
  const sourceHistory = mountSourceHistory(review, reviewStatus);
  scroller.append(title, article);
  layout.append(scroller, review);
  const syncButton = element(doc, "button");
  syncButton.className = "sketch-artifact-sync";
  const unbindSync = reviewItem
    ? bindAttachmentSyncButton(syncButton, reviewItem, { showSaved: true })
    : undefined;
  header.append(tools, status);
  root.append(style, header, layout);
  host.append(root);

  const service = ports.service;
  const ref = summary.ref;
  const reportError = (
    message: Parameters<typeof label>[0],
    error: unknown,
  ) => {
    if (!disposed) status.textContent = label(message);
    if (typeof ztoolkit !== "undefined") ztoolkit.log(label(message), error);
  };
  const getView = (id: string) => {
    const view = state.revisions.get(id) ?? revisionView();
    state.revisions.set(id, view);
    return view;
  };
  let revision = initialRevision;
  let latestRevision = summary.currentRevision;
  let view = getView(revision.revisionId);
  let goBack = ports.returnToCanvas;
  let content: ReturnType<typeof mountArtifactContent> | undefined;
  let disposed = false;
  // Zotero may invoke its tab refocus hook after the source anchor received focus.
  let sourceFocus: HTMLElement | undefined;
  const releaseSourceFocus = () => {
    sourceFocus = undefined;
  };
  root.addEventListener("pointerdown", releaseSourceFocus, true);
  root.addEventListener("keydown", releaseSourceFocus, true);
  let revisionRequest = 0;
  let summaryRequest = 0;
  let revisionListRequest = 0;
  let feedbackRequest = 0;
  let disposal: Promise<void> | undefined;
  let actionPending: Promise<void> | undefined;
  let focusComposer = false;
  let revisionEntries: Awaited<ReturnType<ReaderService["listRevisions"]>> = [];
  let feedbackEntries: ArtifactFeedback[] = [];
  let busy = false;
  const editPreview = mountArtifactEditPreview(
    header,
    article,
    ref,
    () => revision.revisionId,
    () => latestRevision,
    (id) => content?.getBlockElement(id),
  );

  const back = button(doc, label("return"), () => {
    const callback = goBack;
    if (!callback) return;
    void flushBeforeClose()
      .then(async () => {
        try {
          if (!disposed && callback()) await close();
        } finally {
          if (!disposed) root.inert = false;
        }
      })
      .catch((error) => {
        if (typeof ztoolkit !== "undefined")
          ztoolkit.log("Returning to the artifact's canvas failed", error);
      });
  });
  back.hidden = !goBack;
  const update = button(doc, label("new-revision"), () => {
    void selectRevision(latestRevision);
  });
  const restoreAsNew = button(
    doc,
    getString("revision-history-restore"),
    () => {
      void restoreViewedRevision();
    },
  );
  const feedbackButton = button(doc, label("feedback"), () =>
    setReviewOpen(!view.reviewOpen),
  );
  const exportButton = button(doc, label("export"), () => {
    void ports
      .exportPackage(revision.revisionId)
      .catch((error) => reportError("export-failed", error));
  });
  const reclaim = ports.canReclaim
    ? mountReclaimDialog({
        host: root,
        ref,
        service,
        viewedRevision: () => revision.revisionId,
        currentRevision: () => latestRevision,
        onChanged: refreshRevisions,
      })
    : undefined;
  feedbackButton.setAttribute("aria-controls", review.id);
  feedbackButton.className = "sketch-artifact-feedback-toggle";
  tools.append(back, revisionLabel, update);
  if (unbindSync) tools.append(syncButton);
  tools.append(feedbackButton);

  const attachSession =
    reviewItem &&
    createSessionRecordButton(
      doc,
      reviewItem,
      status,
      () => !disposed && ports.isSelected?.() !== false,
    );
  const commands = [exportButton];
  if (attachSession) commands.push(attachSession);
  if (ports.restoreRevision) commands.push(restoreAsNew);
  if (reclaim) commands.push(reclaim.trigger);
  const disposeCommands = mountReportCommands(tools, commands);

  function renderSourceHistory() {
    sourceHistory.render([
      ...new Map(
        [...revisionEntries, revision].map((entry) => [
          entry.revisionId,
          {
            source: entry.source,
            revision: entry.revisionId,
            createdAt: entry.createdAt,
          },
        ]),
      ).values(),
      ...feedbackEntries.flatMap((entry) => {
        if (entry.state === "draft") return [];
        const locateReview = () => {
          void selectRevision(entry.baseRevision).then((selected) => {
            if (selected && !disposed) locate(entry);
          });
        };
        return [
          { source: entry.source, review: entry.message, locate: locateReview },
          ...entry.replies.map((reply) => ({
            source: reply.source,
            review: reply.message,
            locate: locateReview,
          })),
        ];
      }),
    ]);
  }

  function refreshControls() {
    update.hidden = revision.revisionId === latestRevision;
    revisionSelect.disabled = busy;
    if (reclaim) {
      reclaim.trigger.hidden = !ports.canReclaim?.();
      reclaim.trigger.disabled = busy;
    }
    update.disabled = busy;
    restoreAsNew.hidden =
      !ports.canReclaim?.() || revision.revisionId === latestRevision;
    restoreAsNew.disabled = busy;
    revisionSelect.value = revision.revisionId;
  }

  async function refreshRevisions() {
    const request = ++revisionListRequest;
    try {
      const entries = await service.listRevisions(ref);
      if (disposed || request !== revisionListRequest) return;
      revisionEntries = entries;
      renderRevisions();
    } catch (error) {
      if (!disposed && request === revisionListRequest)
        reportError("revision-failed", error);
    }
  }

  function renderRevisions() {
    const entries = new Map(
      revisionEntries.map((entry) => [entry.revisionId, entry]),
    );
    entries.set(revision.revisionId, revision);
    const sessions = new Map<string, HTMLOptGroupElement>();
    for (const entry of entries.values()) {
      const { agent, sessionId } = entry.source;
      const key = JSON.stringify([agent, sessionId]);
      let group = sessions.get(key);
      if (!group) {
        group = element(doc, "optgroup");
        group.label = label("revision-session", { agent, session: sessionId });
        sessions.set(key, group);
      }
      const option = element(
        doc,
        "option",
        label("revision-entry", {
          revision: entry.revisionId.slice(0, 10),
          date: new Date(entry.createdAt).toLocaleString(),
        }),
      );
      option.value = entry.revisionId;
      group.append(option);
    }
    revisionSelect.replaceChildren(...sessions.values());
    renderSourceHistory();
    refreshControls();
  }

  function setReviewOpen(open: boolean) {
    view.reviewOpen = open;
    review.hidden = !open;
    feedbackButton.setAttribute("aria-expanded", String(open));
    if (open) void refreshFeedback();
  }

  function renderContent() {
    content?.dispose();
    content = mountArtifactContent(article, revision, view.reading, {
      fetchAsset: (id) => service.getAsset(ref, id, revision.revisionId),
      exportAsset: (id) => {
        const asset = revision.assets.find((entry) => entry.id === id);
        if (!asset) return;
        void ports
          .exportAsset(revision.revisionId, asset)
          .catch((error) => reportError("export-failed", error));
      },
      canOpenSource: (citation) => service.resolveCitation(citation, ref),
      openSource: (citation) => {
        void service
          .openCitation(citation, ref)
          .catch((error) => reportError("source-failed", error));
      },
      extract:
        ports.extract &&
        ((anchor, quote) => {
          if (!quote?.trim() || quote.length > MAX_ARTIFACT_EXCERPT_CHARS) {
            status.textContent = label("extract-length");
            return;
          }
          if (
            anchor.type !== "block" &&
            anchor.type !== "row" &&
            anchor.type !== "point"
          )
            return;
          ports.extract!(root, revision.revisionId, anchor, quote, () => {
            if (!disposed) status.textContent = label("extract-saved");
          });
        }),
      addFeedback: startComposer,
      mountDiagram: ports.mountDiagram,
    });
    editPreview.refresh();
    if (view.reading.location) content.locate(view.reading.location, false);
    scroller.scrollTop = view.reading.scrollTop;
  }

  async function saveComposer(
    target: RevisionView,
    revisionId: string,
  ): Promise<void> {
    const composer = target.composer;
    if (!composer) return;
    while (composer.dirty || target.pending) {
      if (target.pending) {
        await target.pending;
        continue;
      }
      if (!composer.feedbackId && !composer.message.trim()) return;
      const { message, kind } = composer;
      const write = service
        .saveDraft(ref, {
          feedbackId: composer.feedbackId,
          parentFeedbackId: composer.parentFeedbackId,
          baseRevision: revisionId,
          anchor: composer.anchor,
          message,
          quote: composer.quote,
          kind,
        })
        .then((entry) => {
          composer.feedbackId = entry.feedbackId;
          composer.dirty =
            composer.message !== message || composer.kind !== kind;
        });
      target.pending = write;
      try {
        await write;
      } finally {
        if (target.pending === write) target.pending = undefined;
      }
    }
  }

  function runAction(action: () => Promise<void>) {
    if (disposed || busy) return;
    busy = true;
    review.inert = true;
    refreshControls();
    reviewStatus.textContent = "";
    actionPending = Promise.resolve().then(action);
    return actionPending
      .catch((error) => {
        if (!disposed) {
          reviewStatus.textContent =
            error instanceof FeedbackAwaitingAcknowledgment
              ? getString("review-awaiting-acknowledgment")
              : label("feedback-failed");
          if (typeof ztoolkit !== "undefined")
            ztoolkit.log("Artifact feedback", error);
        }
      })
      .finally(() => {
        busy = false;
        actionPending = undefined;
        if (!disposed) {
          review.inert = false;
          refreshControls();
          renderComposer();
          if (focusComposer) editor.querySelector("textarea")?.focus();
          focusComposer = false;
          void refreshFeedback();
        }
      });
  }

  async function restoreViewedRevision() {
    const restore = ports.restoreRevision;
    if (
      !restore ||
      !ports.canReclaim?.() ||
      busy ||
      disposed ||
      reclaim?.isOpen()
    )
      return;
    const revisionId = revision.revisionId;
    const expectedRevision = latestRevision;
    if (
      revisionId === expectedRevision ||
      !doc.defaultView?.confirm(getString("revision-history-confirm"))
    )
      return;
    let published: ArtifactSummary | undefined;
    await runAction(async () => {
      await saveComposer(view, revisionId);
      if (disposed) return;
      try {
        published = await restore(ref, { revisionId, expectedRevision });
      } catch (error) {
        if (disposed) return;
        status.textContent =
          error instanceof ArtifactError && error.code === "WRITE_CONFLICT"
            ? getString("revision-history-stale")
            : getString("revision-history-failed");
        void refreshRevisions();
        refreshSummary();
      }
    });
    if (published && !disposed) await selectRevision(published.currentRevision);
  }

  function startComposer(
    anchor: ArtifactAnchor,
    quote?: string,
    entry?: ArtifactFeedback,
    parentFeedbackId?: string,
  ) {
    if (busy || disposed) return;
    if (entry && view.composer?.feedbackId === entry.feedbackId) {
      setReviewOpen(true);
      editor.querySelector("textarea")?.focus();
      return;
    }
    runAction(async () => {
      await saveComposer(view, revision.revisionId);
      if (disposed) return;
      view.composer = {
        feedbackId: entry?.feedbackId,
        parentFeedbackId: parentFeedbackId ?? entry?.parentFeedbackId,
        anchor,
        quote: quote?.slice(0, 4000).trim() || undefined,
        kind: entry?.kind ?? "comment",
        message: entry?.message ?? "",
        dirty: false,
      };
      setReviewOpen(true);
      renderComposer();
      focusComposer = true;
    });
  }

  function renderComposer() {
    const composer = view.composer;
    if (!composer) {
      editor.replaceChildren();
      return;
    }
    // Keep the editor DOM when subscriptions refresh the list during typing.
    if (renderedComposer === composer && editor.firstChild) return;
    renderedComposer = composer;
    const card = element(doc, "div");
    card.className = "sketch-artifact-composer";
    if (composer.quote) card.append(element(doc, "blockquote", composer.quote));
    const kind = element(doc, "select");
    kind.setAttribute("aria-label", label("feedback-kind"));
    for (const value of ["comment", "question"] as const) {
      const option = element(doc, "option", label(`feedback-${value}`));
      option.value = value;
      kind.append(option);
    }
    kind.value = composer.kind;
    const input = element(doc, "textarea");
    input.setAttribute("aria-label", label("feedback-message"));
    input.value = composer.message;
    input.rows = 4;
    input.maxLength = 10_000;
    const controls = element(doc, "div");
    controls.className = "sketch-artifact-controls";
    const save = button(doc, label("feedback-save"), () => {
      void runAction(async () => {
        await saveComposer(view, revision.revisionId);
      });
    });
    const submit = button(doc, label("feedback-submit"), () => {
      void runAction(async () => {
        await saveComposer(view, revision.revisionId);
        if (composer.feedbackId) {
          await service.submitFeedback(ref, composer.feedbackId);
          view.composer = undefined;
        }
      });
    });
    const changed = () => {
      composer.message = input.value;
      composer.kind = kind.value === "question" ? "question" : "comment";
      composer.dirty = true;
      save.disabled = submit.disabled = !input.value.trim();
    };
    input.addEventListener("input", changed);
    kind.addEventListener("change", changed);
    save.disabled = submit.disabled = !input.value.trim();
    const cancel = button(doc, label("feedback-cancel-edit"), () => {
      void runAction(async () => {
        view.composer = undefined;
      });
    });
    controls.append(save, submit, cancel);
    card.append(kind, input, controls);
    editor.replaceChildren(card);
  }
  let renderedComposer: Composer | undefined;

  function locate(entry: ArtifactFeedback) {
    if (content?.locate(entry.anchor, true)) {
      view.reading.location = entry.anchor;
      reviewStatus.textContent = "";
    } else reviewStatus.textContent = label("feedback-location-gone");
  }

  function renderFeedback() {
    const visible = feedbackEntries.filter(
      (entry) => entry.baseRevision === revision.revisionId,
    );
    if (!visible.length) {
      feedback.replaceChildren(element(doc, "p", label("feedback-empty")));
      return;
    }
    const list = element(doc, "ul");
    list.className = "sketch-artifact-feedback-list";
    const states = {
      draft: "feedback-draft",
      submitted: "feedback-submitted",
      replied: "feedback-replied",
      resolved: "feedback-resolved",
    } as const;
    const items = new Map<string, HTMLLIElement>();
    for (const entry of visible) {
      const li = element(doc, "li");
      items.set(entry.feedbackId, li);
      li.append(
        element(
          doc,
          "strong",
          `${label(`feedback-${entry.kind}`)} · ${label(states[entry.state])}`,
        ),
        element(doc, "p", entry.message),
      );
      if (entry.quote) li.append(element(doc, "blockquote", entry.quote));
      const controls = element(doc, "div");
      controls.className = "sketch-artifact-controls";
      controls.append(
        button(doc, label("feedback-locate"), () => locate(entry)),
      );
      if (entry.state === "draft") {
        controls.append(
          button(doc, label("feedback-edit"), () =>
            startComposer(entry.anchor, entry.quote, entry),
          ),
        );
      } else if (entry.state !== "resolved") {
        const parent = entry.parentFeedbackId
          ? visible.find(
              (candidate) => candidate.feedbackId === entry.parentFeedbackId,
            )
          : entry;
        if (parent && parent.state !== "resolved")
          controls.append(
            button(doc, label("feedback-append"), () =>
              startComposer(
                entry.anchor,
                entry.quote,
                undefined,
                entry.parentFeedbackId ?? entry.feedbackId,
              ),
            ),
          );
        controls.append(
          button(doc, label("feedback-resolve"), () => {
            void runAction(async () => {
              await service.resolveFeedback(ref, entry.feedbackId);
            });
          }),
        );
      }
      for (const reply of entry.replies) {
        const response = element(doc, "div");
        response.className = "sketch-artifact-reply";
        response.append(
          element(
            doc,
            "strong",
            `${reply.source.agent} / ${reply.source.sessionId}`,
          ),
          element(doc, "p", reply.message),
        );
        if (reply.suggestedRevision)
          response.append(
            button(doc, label("new-revision"), () => {
              void selectRevision(reply.suggestedRevision!);
            }),
          );
        li.append(response);
      }
      li.append(controls);
    }
    for (const entry of visible) {
      const item = items.get(entry.feedbackId)!;
      const parent =
        entry.parentFeedbackId && items.get(entry.parentFeedbackId);
      if (!parent || parent === item || item.contains(parent))
        list.append(item);
      else {
        let children = parent.querySelector(":scope > ul");
        if (!children) {
          children = element(doc, "ul");
          parent.append(children);
        }
        children.append(item);
      }
    }
    feedback.replaceChildren(list);
  }

  async function refreshFeedback() {
    if (!view.reviewOpen) return;
    const request = ++feedbackRequest;
    try {
      const entries = await service.listFeedback(ref);
      if (disposed || request !== feedbackRequest) return;
      feedbackEntries = entries;
      renderFeedback();
      renderSourceHistory();
    } catch (error) {
      if (disposed || request !== feedbackRequest) return;
      feedback.replaceChildren(
        element(doc, "p", label("feedback-load-failed")),
        button(doc, label("retry"), () => {
          void refreshFeedback();
        }),
      );
      if (typeof ztoolkit !== "undefined")
        ztoolkit.log("Artifact feedback", error);
    }
  }

  async function selectRevision(id: string): Promise<boolean> {
    if (disposed || busy || reclaim?.isOpen()) return false;
    const request = ++revisionRequest;
    if (id === revision.revisionId) return true;
    const isCurrent = () => !disposed && request === revisionRequest;
    status.textContent = "";
    try {
      const next = await service.getRevision(ref, id);
      if (!isCurrent() || busy || reclaim?.isOpen()) return false;
      // While this write is outstanding, newly typed text remains attached to
      // the old composer. Save the latest text before committing a switch.
      await saveComposer(view, revision.revisionId);
      if (!isCurrent() || busy || reclaim?.isOpen()) return false;
      ports.onLeave?.();
      view.reading.scrollTop = scroller.scrollTop;
      const previous = view;
      const seen = state.revisions.has(next.revisionId);
      view = getView(next.revisionId);
      if (!seen) view.reviewOpen = previous.reviewOpen;
      if (
        !seen &&
        transferReadingState(revision, next, previous.reading, view.reading)
      )
        status.textContent = label("view-changed");
      revision = next;
      ports.onRevisionSelected?.(revision.revisionId);
      reviewStatus.textContent = "";
      renderRevisions();
      renderContent();
      setReviewOpen(view.reviewOpen);
      renderComposer();
      renderFeedback();
      return true;
    } catch (error) {
      if (isCurrent()) reportError("revision-failed", error);
      return false;
    } finally {
      if (isCurrent()) refreshControls();
    }
  }

  revisionSelect.addEventListener("change", () => {
    void selectRevision(revisionSelect.value);
    revisionSelect.value = revision.revisionId;
  });

  function applySummary(next: ArtifactSummary) {
    if (next.title !== title.textContent) {
      title.textContent = next.title;
      rename(next.title);
    }
    const revisionChanged = latestRevision !== next.currentRevision;
    latestRevision = next.currentRevision;
    refreshControls();
    if (revisionChanged) {
      editPreview.refresh();
      void refreshRevisions();
    }
    void refreshFeedback();
  }

  const unsubscribe = service.subscribe((next) => {
    if (disposed || identity(next.ref) !== identity(ref)) return;
    summaryRequest++;
    applySummary(next);
  });

  function refreshSummary() {
    const request = ++summaryRequest;
    void service
      .get(ref)
      .then((next) => {
        if (!disposed && request === summaryRequest) applySummary(next);
      })
      .catch((error) => {
        if (typeof ztoolkit !== "undefined")
          ztoolkit.log("Refreshing artifact status", error);
      });
  }

  renderRevisions();
  renderContent();
  setReviewOpen(view.reviewOpen);
  renderComposer();
  void refreshRevisions();
  refreshSummary();

  const observer =
    ports.item &&
    Zotero.Notifier?.registerObserver(
      {
        notify(event, _type, ids) {
          if (
            (event === "delete" || event === "trash") &&
            ids.some((id) => Number(id) === ports.item?.id)
          )
            void close().catch((error) =>
              ztoolkit.log(
                "Artifact item was removed with an unsaved draft",
                error,
              ),
            );
        },
      },
      ["item"],
      "scholar-sketch-artifact-view",
    );

  async function flushBeforeClose() {
    root.inert = true;
    try {
      await reclaim?.pending();
      await actionPending;
      await saveComposer(view, revision.revisionId);
    } catch (error) {
      root.inert = false;
      reviewStatus.textContent = label("feedback-failed");
      setReviewOpen(true);
      throw error;
    }
  }

  return {
    focus() {
      if (sourceFocus?.isConnected) sourceFocus.focus({ preventScroll: true });
      else title.focus({ preventScroll: true });
      refreshSummary();
    },
    showAnchor(anchor: ArtifactAnchor) {
      if (content?.locate(anchor, true)) {
        view.reading.location = anchor;
        const focused = doc.activeElement as HTMLElement | null;
        sourceFocus =
          focused && article.contains(focused) ? focused : undefined;
      } else status.textContent = label("feedback-location-gone");
    },
    revisionId: () => revision.revisionId,
    selectRevision,
    setReturn(callback: (() => boolean) | undefined) {
      goBack = callback;
      back.hidden = !callback;
    },
    needsSave() {
      return !!(
        actionPending ||
        view.pending ||
        view.composer?.dirty ||
        reclaim?.pending()
      );
    },
    flushBeforeClose,
    dispose() {
      if (disposal) return disposal;
      disposed = true;
      disposeCommands();
      unsubscribe();
      editPreview.dispose();
      if (observer !== undefined) Zotero.Notifier.unregisterObserver(observer);
      unbindSync?.();
      closeFileHistory?.();
      view.reading.scrollTop = scroller.scrollTop;
      content?.dispose();
      const reclaimPending = reclaim?.pending();
      reclaim?.dispose();
      root.remove();
      const target = view;
      const revisionId = revision.revisionId;
      disposal = (async () => {
        try {
          await Promise.allSettled([reclaimPending, actionPending]);
          await saveComposer(target, revisionId);
          ports.onLeave?.();
        } catch (error) {
          // The revision owns its unsaved composer until the user can reopen and retry.
          if (typeof ztoolkit !== "undefined") {
            ztoolkit.log("Artifact draft remains unsaved", error);
            notifyArtifact("feedback-failed");
          }
        }
      })();
      return disposal;
    },
  };
}
