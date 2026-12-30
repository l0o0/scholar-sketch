import {
  currentAgentEdit,
  currentAgentStatus,
  subscribeAgentStatus,
  subscribeAgentEdit,
  subscribeAgentEditCommit,
  type AgentActivityStatus,
} from "../agent-edit-activity";
import {
  agentPointerFor,
  subscribeAgentPointers,
} from "../agent-pointer-settings";
import { getPref, setPref } from "../../utils/prefs";
import {
  getAttachmentSyncStatus,
  observeAttachmentSync,
  requestAttachmentSync,
} from "../attachment-sync";
import { writeExclusive } from "../research-package/repository";
import {
  envelope,
  inSession,
  type SlideAgentPreview,
  type SlideCommit,
  type SlideDraft,
  type SlidesEvent,
  type SlidesInitial,
  type SlidesOperations,
  type SlidesOp,
} from "../../../packages/slides/src/protocol";
import { getString } from "../../utils/locale";
import { ArtifactError, invalid } from "../research-package/schema";
import { element, button } from "../research-package/ui-content";
import { preserveFileDraft, readFileVersions } from "../file-safety";
import { navigateDocumentLink } from "../markdown/document-links";
import { isZoteroDocumentLink } from "../markdown/document-link-shared";
import { slideBlockLabel } from "./block-text";
import { resolveManuscriptCitations } from "../markdown/paper/citations";
import type { SlideReviewThread } from "./review";
import { mountSlidesReview } from "./review-panel";
import { slideCitationIds } from "./page-render";
import { slidesService, type SlidesSnapshot } from "./service";
import { parseSlideDeck, patchSlideDeck } from "./schema";
import { canonicalSlideStyleCss } from "./style-css";
import {
  readSlideStyleSettings,
  saveLocalSlidePreset,
  watchSlideStyleSettings,
} from "./style-preferences";
import {
  BUILTIN_SLIDE_PRESETS,
  selectedSlidePreset,
  slidePresetName,
  slidePresets,
} from "./style-settings";
import {
  WorkspaceSlideImages,
  selectSlideCitation,
  selectSlideExcerpt,
  selectSlideImage,
} from "./workspace-assets";
import { exportSlidesPdf } from "./pdf";
import { exportSlidesPng } from "./png";
import { exportSlidesHtml } from "./html";
import { reviewStyle, slidesMathCss } from "./styles";
import { renderMermaid } from "../markdown/mermaid";
import { editorControlThemeCss } from "../../ui/theme";

const historyTheme = editorControlThemeCss(".zmd-slides-history");

type Handler<K extends SlidesOp> = (
  args: SlidesOperations[K]["input"],
) => SlidesOperations[K]["output"] | Promise<SlidesOperations[K]["output"]>;
type Handlers = { [K in SlidesOp]: Handler<K> };

export function mountSlidesWorkspace(
  host: HTMLElement,
  item: Zotero.Item,
  initial: SlidesSnapshot,
  preferred: string | undefined,
  onLocation: (id: string, title: string) => void,
  isSelected: () => boolean,
) {
  const doc = host.ownerDocument,
    win = doc.defaultView!;
  const session = win.crypto.randomUUID();
  const root = element(doc, "main");
  root.className = "zmd-slides-workspace";
  root.style.cssText =
    "display:flex;flex:1;align-self:stretch;min-width:0;min-height:0;width:100%;height:100%;position:relative;overflow:hidden";
  const frame = element(doc, "iframe");
  frame.title = getString("slides-view-preview");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("allow", "fullscreen");
  frame.allowFullscreen = true;
  frame.style.cssText =
    "flex:1 1 0%;border:0;min-width:0;height:100%;width:100%;";
  const aside = element(doc, "aside");
  aside.className = "zmd-slides-review";
  aside.hidden = true;
  const status = element(doc, "div");
  status.setAttribute("role", "alert");
  status.hidden = true;
  const dialogs = element(doc, "link");
  dialogs.rel = "stylesheet";
  const contentRoot = "chrome://" + addon.data.config.addonRef + "/content/";
  dialogs.href = contentRoot + "editor-control-dialog.css";
  root.append(
    dialogs,
    element(doc, "style", reviewStyle + historyTheme),
    frame,
    aside,
    status,
  );
  let snapshot = initial,
    slideId =
      initial.deck.slides.find((s) => s.id === preferred)?.id ??
      initial.deck.slides[0].id;
  let closed = false,
    ready = false,
    writes = 0,
    delivered = 0,
    saved = 0,
    latestRequest = 0,
    lastExternal = "";
  let draft: SlideDraft | undefined,
    writing: Promise<unknown> = Promise.resolve();
  let settings = readSlideStyleSettings(),
    previewCss: string | undefined;
  const controller = new win.AbortController();
  const assets = new WorkspaceSlideImages(item.id);
  assets.remember(initial);
  let pins: SlidesInitial["pins"] = [];
  let reviewThreads: SlideReviewThread[] = [];
  let flushId = 0;
  let waiting:
    { id: number; resolve(): void; reject(e: Error): void } | undefined;
  let flushing: Promise<void> | undefined;
  let history: HTMLDialogElement | undefined;
  let channel: MessagePort | undefined;
  const send = (fields: Record<string, unknown>) => {
    if (!closed) channel?.postMessage(envelope(session, fields));
  };
  const emit = (event: SlidesEvent) => {
    if (ready) send({ type: "event", event });
  };
  let pendingAgentCommit: SlideCommit | undefined;
  let historical = false,
    loadGeneration = 0;
  function writableLibrary() {
    const lib = Zotero.Libraries.get(item.libraryID);
    return (
      !item.deleted &&
      item.isEditable() &&
      !!lib &&
      lib.editable &&
      lib.filesEditable
    );
  }
  const editable = () => !historical && !snapshot.issue && writableLibrary();
  let canReceiveEdits = editable();
  const assertWritable = () => {
    if (!editable())
      throw new ArtifactError(
        "READ_ONLY",
        getString("whiteboard-sidebar-readonly"),
      );
  };
  const themes = () =>
    slidePresets(settings).map((p) => ({ ...p, name: slidePresetName(p) }));
  const defaultTheme = (source: SlidesSnapshot) =>
    source.styleIssue
      ? BUILTIN_SLIDE_PRESETS[0]
      : selectedSlidePreset(settings);
  const css = (source = snapshot, preview = previewCss) =>
    preview ?? source.deck.style?.css ?? defaultTheme(source).css;
  const themeState = (source: SlidesSnapshot) => ({
    defaultThemeId: defaultTheme(source).id,
    themes: themes(),
  });
  const review = mountSlidesReview(aside, {
    item,
    editable,
    isSelected,
    getSnapshot: () => snapshot,
    getSlideId: () => slideId,
    locate: (location) => goTo(location.slideId, location.blockId),
    onClose: () => emit({ type: "reviewClosed" }),
    onChanged(threads) {
      reviewThreads = threads;
      pins = threads.map((t) => ({
        id: t.id,
        slideId: t.anchor.slideId,
        blockId: t.anchor.blockId,
        pin: t.anchor.pin,
        resolved: t.resolved,
      }));
      emit({ type: "pins", pins });
    },
  });
  function goTo(id: string, blockId?: string, preserveReviewFocus = false) {
    if (!snapshot.deck.slides.some((s) => s.id === id)) return;
    slideId = id;
    onLocation(id, snapshot.deck.title);
    emit({ type: "goTo", slideId: id, blockId, preserveReviewFocus });
  }
  function agentStatus(activity: AgentActivityStatus | null) {
    return (
      activity && { ...activity, pointer: agentPointerFor(activity.agent) }
    );
  }
  function agentPreview(
    source: SlidesSnapshot,
    old: boolean,
  ): SlideAgentPreview | null {
    const activity = currentAgentEdit(item.id);
    if (
      old ||
      activity?.kind !== "slides" ||
      activity.expectedRevision !== source.revision
    )
      return null;
    const { agent, sessionId, expectedRevision, patch } = activity;
    const projected = patchSlideDeck(source.deck, patch);
    return {
      agent,
      pointer: agentPointerFor(agent),
      sessionId,
      expectedRevision,
      page: projected.slides.find((page) => page.id === patch.slideId)!,
      blockId: patch.blockId,
    };
  }
  async function initialState(
    source = snapshot,
    old = historical,
    preview = true,
  ): Promise<SlidesInitial> {
    const writable = !old && !source.issue && writableLibrary();
    const citations = await resolveManuscriptCitations(
      source.deck.slides.flatMap(slideCitationIds),
      item.libraryID,
      () => !closed,
    );
    return {
      deck: source.deck,
      revision: source.revision,
      editable: writable,
      railDock: getPref("slidesRailDock") === "left" ? "left" : "bottom",
      locale: Zotero.locale || "en-US",
      slideId:
        source.deck.slides.find((s) => s.id === slideId)?.id ??
        source.deck.slides[0].id,
      styleCss: preview
        ? css(source)
        : (source.deck.style?.css ?? defaultTheme(source).css),
      ...themeState(source),
      citations,
      pins,
      issue: source.issue,
      styleIssue: source.styleIssue,
      visualReviewSlideIds: source.visualReviewSlideIds,
      syncStatus: getAttachmentSyncStatus(item),
      canAttachPdf:
        writable &&
        !!item.parentItem &&
        Zotero.ItemTypes.getName(item.parentItem.itemTypeID) === "presentation",
    };
  }
  async function load(
    next: SlidesSnapshot,
    old = false,
    expectedEditRev = delivered,
    canAdopt = () => true,
    agentCommit?: SlideCommit,
  ) {
    const generation = ++loadGeneration;
    const initial = await initialState(next, old, false);
    if (closed || generation !== loadGeneration || !canAdopt()) return;
    if (expectedEditRev !== delivered) {
      lastExternal = next.revision;
      emit({
        type: "external",
        revision: next.revision,
        changedPages: next.visualReviewSlideIds ?? [],
      });
      throw new ArtifactError(
        "WRITE_CONFLICT",
        getString("revision-history-stale"),
      );
    }
    historical = old;
    pendingAgentCommit = undefined;
    snapshot = next;
    assets.remember(next);
    canReceiveEdits = editable();
    previewCss = undefined;
    lastExternal = "";
    draft = undefined;
    slideId = initial.slideId!;
    onLocation(slideId, next.deck.title);
    emit({
      type: "snapshot",
      initial: {
        ...initial,
        agentPreview: agentPreview(snapshot, old),
        agentStatus: old ? null : agentStatus(currentAgentStatus(item.id)),
      },
      agentCommit,
      expectedEditRev,
    });
    void review.refresh();
  }
  async function checkExternal() {
    if (closed || !ready || writes) return;
    const request = ++latestRequest;
    try {
      const next = await slidesService.read(item.id);
      if (
        closed ||
        request !== latestRequest ||
        writes ||
        !ready ||
        next.revision === snapshot.revision ||
        next.revision === lastExternal
      )
        return;
      lastExternal = next.revision;
      emit({
        type: "external",
        revision: next.revision,
        changedPages: next.visualReviewSlideIds ?? [],
      });
    } catch (error) {
      if (!closed) ztoolkit.log("Could not check slide revision", error);
    }
  }
  function record(value: SlideDraft) {
    // An already-editing window may lose library write rights before its next save.
    if (!canReceiveEdits)
      throw new ArtifactError(
        "READ_ONLY",
        getString("whiteboard-sidebar-readonly"),
      );
    if (
      !Number.isSafeInteger(value.editRev) ||
      value.editRev <= 0 ||
      typeof value.expectedRevision !== "string" ||
      !value.deck ||
      !Array.isArray(value.deck.slides)
    )
      invalid("slide draft");
    if (value.editRev < delivered) return;
    delivered = value.editRev;
    if (value.editRev > saved) draft = value;
  }
  async function preserve(value: SlideDraft) {
    const recovery = {
      deck: value.deck,
      assets: await assets.forDeck(value.deck, true),
      expectedRevision: value.expectedRevision,
    };
    await preserveFileDraft(item, JSON.stringify(recovery, null, 2));
  }
  function enqueueWrite<T>(operation: () => Promise<T>) {
    ++writes;
    const task = writing.then(operation).finally(() => {
      writes--;
      if (!writes && !closed) void checkExternal();
    });
    writing = task.catch(() => {});
    return task;
  }
  function saveResult() {
    return {
      revision: snapshot.revision,
      visualReviewSlideIds: snapshot.visualReviewSlideIds,
    };
  }
  function save(value: SlideDraft) {
    record(value);
    return enqueueWrite(async () => {
      if (value.editRev < saved)
        throw new ArtifactError(
          "WRITE_CONFLICT",
          getString("revision-history-stale"),
        );
      if (value.editRev === saved && saved > 0) return saveResult();
      try {
        assertWritable();
        const next = await slidesService.saveEdits(
          item.id,
          {
            deck: parseSlideDeck(value.deck),
            expectedRevision: value.expectedRevision,
            assets: await assets.forDeck(value.deck),
            source: {
              agent: "Scholar Sketch",
              sessionId: session,
              at: new Date().toISOString(),
            },
          },
          assertWritable,
        );
        saved = value.editRev;
        snapshot = next;
        assets.remember(next);
        if (draft && draft.editRev <= saved) draft = undefined;
        else if (draft?.expectedRevision === value.expectedRevision)
          draft = { ...draft, expectedRevision: next.revision };
        if (!closed) onLocation(slideId, next.deck.title);
        return saveResult();
      } catch (error) {
        try {
          await preserve(draft ?? value);
        } catch (backupError) {
          ztoolkit.log(
            "Could not preserve the slide draft after saving failed",
            backupError,
          );
          throw new ArtifactError(
            error instanceof ArtifactError ? error.code : "OPERATION_FAILED",
            (error instanceof Error ? error.message : String(error)) +
              " " +
              getString("slides-workspace-draft-backup-failed"),
            error instanceof ArtifactError && error.retryable,
            error instanceof ArtifactError ? error.currentRevision : undefined,
          );
        }
        throw error;
      }
    });
  }
  async function showHistory() {
    if (history?.open) return;
    await flush();
    const entries = snapshot.issue
      ? []
      : await slidesService.listSourceRevisions(item.id);
    const drafts = (await readFileVersions(item)).filter(
      (v) => v.kind === "draft",
    );
    if (closed) return;
    const dialog = element(doc, "dialog");
    history = dialog;
    dialog.className = "zmd-editor-dialog zmd-slides-history";
    const title = getString("revision-history-title");
    dialog.setAttribute("aria-label", title);
    dialog.append(element(doc, "h2", title));
    const select = element(doc, "select");
    select.setAttribute("aria-label", getString("revision-history-title"));
    for (const entry of entries) {
      const opt = element(
        doc,
        "option",
        new Date(entry.createdAt).toLocaleString() +
          " · " +
          entry.revision.slice(0, 8),
      );
      opt.value = entry.revision;
      select.append(opt);
    }
    select.value = snapshot.revision;
    const restore = button(
      doc,
      getString("revision-history-restore"),
      () => void enter(true),
    );
    const peek = button(
      doc,
      getString("slides-view-preview"),
      () => void enter(false),
    );
    const note = element(doc, "p");
    note.setAttribute("role", "status");
    const selectRevision = () => {
      restore.disabled =
        !select.value ||
        !writableLibrary() ||
        select.value === entries[0]?.revision;
      peek.disabled = !select.value;
    };
    select.onchange = selectRevision;
    selectRevision();
    const active = () => !closed && dialog.isConnected;
    async function enter(restore: boolean) {
      try {
        if (restore && !win.confirm(getString("revision-history-confirm")))
          return;
        const expectedEditRev = delivered;
        const revisionId = select.value;
        if (restore) {
          await enqueueWrite(async () => {
            const next = await slidesService.restoreRevision(item.id, {
              revisionId,
              expectedRevision: entries[0].revision,
            });
            if (active()) await load(next, false, expectedEditRev);
          });
        } else {
          const next = await slidesService.readSourceRevision(
            item.id,
            revisionId,
          );
          if (active())
            await load(
              next,
              next.revision !== entries[0]?.revision,
              expectedEditRev,
            );
        }
        if (!active()) return;
        if (historical) void checkExternal();
        dialog.close();
      } catch (error) {
        note.textContent = String(error);
      }
    }
    const actions = element(doc, "div");
    actions.className = "zmd-slides-history-actions";
    actions.append(peek, restore);
    dialog.append(select, actions);
    if (entries.at(-1)?.parentRevision) {
      const truncated = element(
        doc,
        "p",
        getString("revision-history-truncated"),
      );
      truncated.className = "zmd-slides-history-truncated";
      dialog.append(truncated);
    }
    for (const d of drafts) {
      const node = button(
        doc,
        getString("file-history-review") +
          " · " +
          new Date(d.created).toLocaleString(),
        async () => {
          try {
            assertWritable();
            if (!win.confirm(getString("revision-history-confirm"))) return;
            const value = JSON.parse(d.content);
            const expectedEditRev = delivered;
            const expectedRevision = snapshot.revision;
            await enqueueWrite(async () => {
              const next = await slidesService.saveEdits(
                item.id,
                {
                  expectedRevision,
                  deck: parseSlideDeck(value.deck),
                  assets: value.assets,
                  source: {
                    agent: "Scholar Sketch",
                    sessionId: session,
                    at: new Date().toISOString(),
                  },
                },
                assertWritable,
              );
              if (active()) await load(next, false, expectedEditRev);
            });
            if (active()) dialog.close();
          } catch (error) {
            note.textContent = String(error);
          }
        },
      );
      node.disabled = !editable();
      dialog.append(node);
    }
    const footer = element(doc, "footer");
    footer.append(button(doc, getString("modal-close"), () => dialog.close()));
    dialog.append(note, footer);
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        if (history === dialog) history = undefined;
      },
      { once: true },
    );
    root.append(dialog);
    dialog.showModal();
  }
  const handlers: Handlers = {
    setRailDock({ dock }) {
      if (dock !== "left" && dock !== "bottom") invalid("slide thumbnail dock");
      setPref("slidesRailDock", dock);
    },
    draft: record,
    save,
    image: async ({ asset }) => {
      const value = await assets.read(asset);
      return "data:" + value.mimeType + ";base64," + value.base64;
    },
    diagram: async ({ source }) => {
      if (typeof source !== "string") invalid("diagram source");
      const result = await renderMermaid(source, {
        document: win.document,
        theme: "light",
        signal: controller.signal,
      });
      return result.dataUrl;
    },
    insertImage: async () => {
      assertWritable();
      const value = await selectSlideImage(win);
      if (!value || closed) return null;
      assets.stage(value.asset, value.input);
      return { asset: value.asset, url: value.url };
    },
    pickCitation: async ({ kind }) => {
      assertWritable();
      const result =
        kind === "excerpt-card"
          ? await selectSlideExcerpt(win, item, controller.signal)
          : selectSlideCitation(win, item);
      if (result && !closed)
        emit({
          type: "citations",
          citations: await resolveManuscriptCitations(
            [result.citationKey],
            item.libraryID,
            () => !closed,
          ),
        });
      return closed ? null : result;
    },
    openLink: ({ href }) => {
      if (typeof href !== "string") invalid("slide link");
      if (/^https?:\/\//i.test(href)) Zotero.launchURL(href);
      else if (isZoteroDocumentLink(href))
        navigateDocumentLink(item, win, href);
      else invalid("slide link");
    },
    select: ({ slideId: id }) => {
      if (
        snapshot.deck.slides.some((s) => s.id === id) ||
        draft?.deck.slides.some((s) => s.id === id)
      ) {
        slideId = id;
        onLocation(id, snapshot.deck.title);
        review.locationChanged();
      }
    },
    review: async (args) => {
      aside.hidden = !args.open;
      if (!args.open) return;
      await review.refresh();
      if (args.compose) {
        assertWritable();
        const page = snapshot.deck.slides.find((s) => s.id === args.slideId);
        if (!page) invalid("slide review page");
        const block = page.blocks.find((b) => b.id === args.blockId);
        review.start(
          { anchor: { slideId: page.id, blockId: block?.id, pin: args.pin } },
          block ? slideBlockLabel(page, block) : snapshot.deck.title,
        );
      } else if (args.threadId || args.question) {
        const query = args.question;
        const question =
          query &&
          reviewThreads.findLast(
            (thread) =>
              thread.kind === "question" &&
              !thread.resolved &&
              thread.messages[0].source.sessionId === query.sessionId &&
              (!query.target?.slideId ||
                thread.anchor.slideId === query.target.slideId) &&
              (!query.target?.blockId ||
                thread.anchor.blockId === query.target.blockId),
          );
        if (question)
          goTo(question.anchor.slideId, question.anchor.blockId, true);
        const threadId = args.threadId ?? question?.id;
        const row = Array.from(
          aside.querySelectorAll<HTMLElement>("[data-thread-id]"),
        ).find((el) => el.dataset.threadId === threadId);
        if (row) {
          row.scrollIntoView({ block: "nearest" });
          row.tabIndex = -1;
          row.focus();
        }
      }
    },
    previewTheme: ({ css: value }) => {
      previewCss = value === null ? undefined : canonicalSlideStyleCss(value);
      emit({ type: "style", css: css(), ...themeState(snapshot) });
    },
    theme: async ({ action, presetId }) => {
      if (action === "saveLocal") {
        const bound = snapshot.deck.style;
        if (!bound) return;
        const name = win.prompt(
          getString("slides-reader-preset-name"),
          (bound.name || snapshot.deck.title).slice(0, 80),
        );
        if (name) saveLocalSlidePreset(name, bound.css);
        return;
      }
      assertWritable();
      const preset = slidePresets(settings).find((p) => p.id === presetId);
      if (action !== "apply" && action !== "unbind") invalid("slide theme");
      if (action === "apply" && !preset) invalid("slide preset");
      const expectedEditRev = delivered;
      const expectedRevision = snapshot.revision;
      return enqueueWrite(async () => {
        assertWritable();
        const next = await slidesService.setStyle(item.id, {
          expectedRevision,
          style:
            action === "unbind"
              ? null
              : {
                  name: slidePresetName(preset!),
                  css: preset!.css,
                  presetId: preset!.id,
                },
        });
        await load(next, false, expectedEditRev);
      });
    },
    fullscreen: async ({ open }) => {
      if (open) {
        if (!isSelected())
          throw new Error(getString("slides-view-present-failed"));
        await root.requestFullscreen();
      } else if (doc.fullscreenElement === root) await doc.exitFullscreen();
    },
    sync: async () => {
      await requestAttachmentSync(item);
    },
    exportDraft: async ({ deck }) => {
      const target = await new ztoolkit.FilePicker(
        getString("file-history-review"),
        "save",
        [["JSON", "*.json"]],
        "slides-draft.json",
        win,
      ).open();
      if (!target || closed) return;
      const linked = await assets.forDeck(deck, true);
      await writeExclusive(
        target,
        new TextEncoder().encode(
          JSON.stringify(
            { deck, assets: linked, expectedRevision: snapshot.revision },
            null,
            2,
          ),
        ),
      );
    },
    history: showHistory,
    reload: async ({ agentCommit }) => {
      if (agentCommit) {
        const observed = pendingAgentCommit;
        if (
          !observed ||
          agentCommit.base !== observed.base ||
          agentCommit.revision !== observed.revision
        )
          return;
        const canAdopt = () =>
          !closed &&
          pendingAgentCommit === observed &&
          !historical &&
          !history?.open &&
          !draft &&
          !writes &&
          !review.needsSave() &&
          snapshot.revision === agentCommit.base;
        if (!canAdopt()) return;
        const expectedEditRev = delivered;
        const next = await slidesService.read(item.id);
        if (next.revision === agentCommit.revision && canAdopt())
          await load(next, false, expectedEditRev, canAdopt, observed);
        return;
      }
      const expectedEditRev = delivered;
      if (draft) await preserve(draft);
      await review.flush();
      const next = await slidesService.read(item.id);
      await load(next, false, expectedEditRev);
    },
    export: async ({ format, styleCss }) => {
      const current = snapshot,
        style = canonicalSlideStyleCss(styleCss);
      const active = () => !closed && snapshot === current && isSelected();
      if (format === "pdf" || format === "attachPdf")
        await exportSlidesPdf(
          win,
          current,
          active,
          format === "attachPdf",
          style,
        );
      else if (format === "png")
        await exportSlidesPng(win, current, active, style);
      else if (format === "html")
        await exportSlidesHtml(win, current, active, style);
      else if (format === "pptx") {
        const { exportSlidesPptx } = await import("./pptx");
        await exportSlidesPptx(win, current, active, style);
      } else if (format === "package") {
        const directory = await new ztoolkit.FilePicker(
          getString("slides-view-export"),
          "folder",
          [],
          undefined,
          win,
        ).open();
        if (directory && active())
          await slidesService.exportPackage(
            item.id,
            directory,
            current.revision,
          );
      } else invalid("slide export");
    },
  };
  async function receive(e: MessageEvent) {
    if (closed || !inSession(e.data, session)) return;
    const d = e.data;
    try {
      if (d.type === "ready" && !ready) {
        const initial = await initialState();
        if (closed) return;
        ready = true;
        send({
          type: "init",
          ...(slidesMathCss ? { mathCss: slidesMathCss } : {}),
          initial: {
            ...initial,
            agentPreview: agentPreview(snapshot, historical),
            agentStatus: historical
              ? null
              : agentStatus(currentAgentStatus(item.id)),
          },
        });
        if (pendingAgentCommit)
          emit({ type: "agentCommit", ...pendingAgentCommit });
        onLocation(slideId, snapshot.deck.title);
        return;
      }
      if (d.type === "flushed" && waiting && d.id === waiting.id) {
        if (d.error) waiting.reject(new Error(String(d.error)));
        else waiting.resolve();
        return;
      }
      if (
        !ready ||
        d.type !== "request" ||
        !Number.isSafeInteger(d.id) ||
        typeof d.op !== "string" ||
        !Object.hasOwn(handlers, d.op) ||
        !d.args ||
        typeof d.args !== "object"
      )
        return;
      if (
        historical &&
        ["save", "draft", "insertImage", "pickCitation", "theme"].includes(
          d.op,
        ) &&
        !(d.op === "theme" && Reflect.get(d.args, "action") === "saveLocal")
      )
        throw new ArtifactError(
          "READ_ONLY",
          getString("revision-history-stale"),
        );
      const call = handlers[d.op as SlidesOp];
      const result = await call(d.args as never);
      send({ type: "response", id: d.id, result });
    } catch (error) {
      if (d.type === "ready") {
        status.hidden = false;
        status.textContent = String(error);
      } else
        send({
          type: "response",
          id: d.id,
          error: error instanceof Error ? error.message : String(error),
          code: error instanceof ArtifactError ? error.code : undefined,
        });
    }
  }
  let presenting = false;
  doc.addEventListener(
    "fullscreenchange",
    () => {
      const next = doc.fullscreenElement === root;
      if (presenting && !next) emit({ type: "exitShow" });
      presenting = next;
    },
    { signal: controller.signal },
  );
  const stopSync = observeAttachmentSync(item, () =>
    emit({ type: "sync", status: getAttachmentSyncStatus(item) }),
  );
  const stopTheme = watchSlideStyleSettings((next) => {
    settings = next;
    emit({ type: "style", css: css(), ...themeState(snapshot) });
  });
  const stopPreview = subscribeAgentEdit(item.id, () => {
    if (ready)
      emit({
        type: "agentPreview",
        preview: agentPreview(snapshot, historical),
      });
  });
  function refreshStatus(activity: AgentActivityStatus | null) {
    if (ready && !historical)
      emit({ type: "agentStatus", status: agentStatus(activity) });
  }
  const stopStatus = subscribeAgentStatus(item.id, refreshStatus);
  const stopPointers = subscribeAgentPointers(() => {
    // The status owns the active icon. Avoid rendering the page again just
    // because the user changed its agent's appearance.
    const activity = currentAgentStatus(item.id);
    if (activity?.state === "working") refreshStatus(activity);
  });
  const stopCommit = subscribeAgentEditCommit(
    item.id,
    (revision, base, target) => {
      if (historical) return;
      if (snapshot.revision === base) {
        pendingAgentCommit = { revision, base, target };
      } else if (
        pendingAgentCommit?.base === snapshot.revision &&
        pendingAgentCommit.revision === base
      ) {
        // The frame may still be loading the previous write. Coalesce only
        // consecutive agent commits rooted at the version this window displays.
        pendingAgentCommit = { revision, base: snapshot.revision };
      } else return;
      emit({ type: "agentCommit", ...pendingAgentCommit });
    },
  );
  const stop = slidesService.subscribe(item.id, () => void checkExternal());
  const observer = Zotero.Notifier?.registerObserver(
    {
      notify(event, _type, ids) {
        if (event === "modify" && ids.some((id) => Number(id) === item.id))
          void checkExternal();
      },
    },
    ["item"],
    "scholar-slides-workspace",
  );
  win.addEventListener("focus", checkExternal);
  frame.addEventListener(
    "load",
    () => {
      if (closed || !frame.contentWindow) return;
      const connection = new win.MessageChannel();
      channel = connection.port1;
      channel.onmessage = (e) => void receive(e as MessageEvent);
      channel.start();
      frame.contentWindow.postMessage(
        envelope(session, { type: "connect" }),
        "*",
        [connection.port2],
      );
    },
    { capture: true, once: true, signal: controller.signal },
  );
  frame.src = contentRoot + "slides/index.html#" + session;
  host.append(root);
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      if (ready && !closed) {
        const id = ++flushId;
        await new Promise<void>((resolve, reject) => {
          const timeout = win.setTimeout(
            () =>
              reject(new Error(getString("slides-workspace-draft-recovery"))),
            30000,
          );
          waiting = {
            id,
            resolve: () => {
              win.clearTimeout(timeout);
              resolve();
            },
            reject: (e) => {
              win.clearTimeout(timeout);
              reject(e);
            },
          };
          send({ type: "flush", id });
        }).finally(() => {
          waiting = undefined;
        });
      }
      await writing;
      await review.flush();
      if (draft) await save(draft);
    })().finally(() => {
      flushing = undefined;
    });
    return flushing;
  }
  return {
    goTo,
    focus: () => frame.focus(),
    documentState: () => ({
      revision: snapshot.revision,
      slideId,
      dirty: !!draft || writes > 0,
    }),
    needsSave: () => ready || review.needsSave(),
    flush,
    async dispose() {
      if (closed) return;
      closed = true;
      controller.abort();
      stop();
      stopPreview();
      stopStatus();
      stopPointers();
      stopCommit();
      stopTheme();
      stopSync();
      if (observer) Zotero.Notifier.unregisterObserver(observer);
      win.removeEventListener("focus", checkExternal);
      channel?.close();
      waiting?.reject(new Error(getString("slides-view-export-cancelled")));
      history?.close();
      root.remove();
      try {
        await writing;
        if (draft) await save(draft);
      } finally {
        await review.dispose();
      }
    },
  };
}
