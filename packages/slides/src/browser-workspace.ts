import { sid } from "./editor-state";
import {
  parseSlideDeck,
  SLIDES_LIMITS,
  type SlideDeck,
} from "../../../src/modules/slides/schema";
import {
  defaultSlideStyleSettings,
  isSlideStyleSettings,
  slidePresets,
  selectedSlidePreset,
} from "../../../src/modules/slides/style-settings";
import { lm } from "./locale";
import type {
  SlideDraft,
  SlidesEvent,
  SlidesInitial,
  SlidesOperations,
  SlidesPort,
} from "./protocol";

const deckKey = "scholar-sketch.slides.web.v1";
const draftKey = deckKey + ".draft";
const sample: SlideDeck = {
  schemaVersion: 1,
  title: "Attention Is All You Need",
  slides: [
    {
      id: "title",
      layout: "title",
      blocks: [
        { id: "title", type: "heading", text: "Attention Is All You Need" },
        {
          id: "subtitle",
          type: "text",
          text: "An architecture built on attention",
        },
        { id: "byline", type: "text", text: "Vaswani et al. · NeurIPS 2017" },
      ],
      notes: "Introduce the motivation for replacing recurrence.",
    },
    {
      id: "attention",
      layout: "section",
      blocks: [{ id: "section", type: "heading", text: "Self-attention" }],
    },
    {
      id: "equation",
      layout: "content",
      blocks: [
        {
          id: "heading",
          type: "heading",
          text: "Scaled dot-product attention",
        },
        {
          id: "math",
          type: "text",
          text: "$$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\!\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$",
        },
        {
          id: "description",
          type: "text",
          text: "Each query scores the keys. The resulting weights determine how the values are combined.",
        },
      ],
    },
    {
      id: "result",
      layout: "two-column",
      blocks: [
        {
          id: "comparison",
          type: "heading",
          text: "Path length and per-layer cost",
        },
        {
          id: "table",
          type: "text",
          text: "| Layer | Cost | Path length |\n| --- | ---: | ---: |\n| Self-attention | $O(n^2d)$ | $O(1)$ |\n| Recurrent | $O(nd^2)$ | $O(n)$ |",
        },
        {
          id: "note",
          type: "text",
          text: "Self-attention connects distant tokens within one layer. Its attention matrix grows quadratically with sequence length.",
        },
      ],
    },
  ],
};
interface Snapshot {
  revision: string;
  deck: SlideDeck;
}
function stored(): Snapshot {
  const raw = localStorage.getItem(deckKey);
  if (!raw) return { revision: "sample-v1", deck: sample };
  const value = JSON.parse(raw) as Snapshot;
  if (typeof value.revision !== "string" || !value.revision)
    throw Error("Invalid saved revision");
  return { revision: value.revision, deck: parseSlideDeck(value.deck) };
}
function conflict() {
  return Object.assign(
    new Error("This presentation has changed in another tab."),
    { code: "WRITE_CONFLICT" },
  );
}
function changedPages(oldDeck: SlideDeck, next: SlideDeck) {
  const before = new Map(
    oldDeck.slides.map((s) => [s.id, JSON.stringify(s.blocks)]),
  );
  return next.slides
    .filter(
      (s) =>
        (s.overlays?.length || s.positioning === "free") &&
        before.get(s.id) !== JSON.stringify(s.blocks),
    )
    .map((s) => s.id);
}
async function pickFile() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp";
  return new Promise<File | null>((resolve) => {
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), {
      once: true,
    });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}
function imageURL(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}
async function saveImage() {
  const file = await pickFile();
  if (!file) return null;
  const ext = (
    { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<
      string,
      string
    >
  )[file.type];
  if (!ext || file.size > SLIDES_LIMITS.imageBytes)
    throw Error("Choose a PNG, JPEG or WebP image up to 15 MiB.");
  const hash = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const asset = `assets/${hash}.${ext}`;
  const url = await imageURL(file);
  localStorage.setItem(deckKey + "." + asset, url);
  return { asset, url };
}

export async function browserWorkspace(
  locale: string,
): Promise<{ initial: SlidesInitial; port: SlidesPort }> {
  const t = (en: string, zh: string, ru: string) => lm(locale, en, zh, ru);
  const unavailable = () => {
    throw Error(
      t(
        "Open this presentation in Zotero to use this command.",
        "请在 Zotero 中打开演示文稿以使用此功能。",
        "Эта команда доступна в Zotero.",
      ),
    );
  };
  const themeKey = deckKey + ".themes";
  function localStyles() {
    const text = localStorage.getItem(themeKey);
    if (text === null) return defaultSlideStyleSettings();
    const value: unknown = JSON.parse(text);
    if (!isSlideStyleSettings(value))
      throw Error(
        t(
          "Invalid browser theme settings.",
          "浏览器主题设置无效。",
          "Некорректные настройки тем.",
        ),
      );
    return value;
  }
  let opened = stored();
  let selected = opened.deck.slides[0].id;
  let pending: SlideDraft | undefined;
  let flush: (() => Promise<void>) | undefined;
  const listeners = new Set<(e: SlidesEvent) => void>();
  function emit(e: SlidesEvent) {
    for (const listener of listeners) listener(e);
  }
  async function save(value: SlideDraft) {
    const deck = parseSlideDeck(value.deck);
    return navigator.locks.request(deckKey, () => {
      const previous = stored();
      if (previous.revision !== value.expectedRevision) throw conflict();
      const revision = sid();
      localStorage.setItem(deckKey, JSON.stringify({ deck, revision }));
      opened = { deck, revision };
      if (pending && pending.editRev > value.editRev) {
        pending = { ...pending, expectedRevision: revision };
        sessionStorage.setItem(draftKey, JSON.stringify(pending));
      } else {
        pending = undefined;
        sessionStorage.removeItem(draftKey);
      }
      return { revision };
    });
  }
  let recoveryConflict = false;
  const recovered = sessionStorage.getItem(draftKey);
  if (recovered) {
    const value = JSON.parse(recovered) as SlideDraft;
    pending = { ...value, deck: parseSlideDeck(value.deck) };
    if (value.expectedRevision === opened.revision) await save(pending);
    else {
      recoveryConflict = true;
      opened = { deck: pending.deck, revision: value.expectedRevision };
    }
  }
  function initial(): SlidesInitial {
    const styles = localStyles();
    return {
      deck: opened.deck,
      revision: opened.revision,
      slideId: selected,
      railDock:
        localStorage.getItem("scholar-sketch-slides-rail") === "left"
          ? "left"
          : "bottom",
      editable: true,
      styleCss: opened.deck.style?.css ?? selectedSlidePreset(styles).css,
      locale,
      defaultThemeId: selectedSlidePreset(styles).id,
      themes: slidePresets(styles),
      canAttachPdf: false,
      citations: [],
      pins: [],
    };
  }
  const handlers: {
    [K in keyof SlidesOperations]: (
      args: SlidesOperations[K]["input"],
    ) => SlidesOperations[K]["output"] | Promise<SlidesOperations[K]["output"]>;
  } = {
    draft(value) {
      pending = value;
      sessionStorage.setItem(draftKey, JSON.stringify(value));
    },
    save,
    setRailDock({ dock }) {
      localStorage.setItem("scholar-sketch-slides-rail", dock);
    },
    select({ slideId }) {
      selected = slideId;
    },
    image({ asset }) {
      const value = localStorage.getItem(deckKey + "." + asset);
      if (!value)
        throw Error(
          t("Image unavailable", "图片不可用", "Изображение недоступно"),
        );
      return value;
    },
    insertImage: saveImage,
    pickCitation: unavailable,
    openLink({ href }) {
      const url = new URL(href);
      if (!["http:", "https:"].includes(url.protocol)) return unavailable();
      window.open(url.href, "_blank", "noopener,noreferrer");
    },
    review(request) {
      if (request.compose || request.threadId) return unavailable();
    },
    async theme({ action, presetId }) {
      if (action === "saveLocal") {
        const bound = opened.deck.style;
        if (!bound) return;
        const name = window
          .prompt(
            t("Preset name", "预设名称", "Название темы"),
            bound.name ?? "",
          )
          ?.trim();
        if (!name) return;
        await navigator.locks.request(themeKey, () => {
          const settings = localStyles();
          const updated = {
            ...settings,
            presets: [...settings.presets, { id: sid(), name, css: bound.css }],
          };
          if (!isSlideStyleSettings(updated))
            throw Error(
              t(
                "Use a name up to 80 characters and keep up to 32 presets.",
                "名称最多 80 字，可保留最多 32 个预设。",
                "Не более 80 символов и 32 тем.",
              ),
            );
          localStorage.setItem(themeKey, JSON.stringify(updated));
        });
        const data = initial();
        emit({
          type: "style",
          css: data.styleCss,
          defaultThemeId: data.defaultThemeId,
          themes: data.themes,
        });
        return;
      }
      const { style: _style, ...deck } = opened.deck;
      const match = slidePresets(localStyles()).find((s) => s.id === presetId);
      if (action === "apply" && !match)
        throw Error(t("Theme unavailable", "主题不可用", "Тема недоступна"));
      const next =
        match && action === "apply"
          ? {
              ...deck,
              style: { presetId: match.id, name: match.name, css: match.css },
            }
          : deck;
      await save({ deck: next, expectedRevision: opened.revision, editRev: 0 });
      emit({ type: "snapshot", initial: initial() });
    },
    async fullscreen({ open }) {
      if (open) await document.documentElement.requestFullscreen();
      else if (document.fullscreenElement) await document.exitFullscreen();
    },
    previewTheme() {},
    history: unavailable,
    export: unavailable,
    exportDraft({ deck }) {
      const file = new Blob([JSON.stringify(deck, null, 2) + "\n"], {
        type: "application/json",
      });
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        deck.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) + ".slides.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    sync: unavailable,
    reload() {
      opened = stored();
      pending = undefined;
      sessionStorage.removeItem(draftKey);
      emit({ type: "snapshot", initial: initial() });
    },
  };
  window.addEventListener("storage", (e) => {
    if (e.storageArea !== localStorage || e.key !== deckKey) return;
    const next = stored();
    emit({
      type: "external",
      revision: next.revision,
      changedPages: changedPages(opened.deck, next.deck),
    });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && flush) void flush().catch(() => {});
  });
  const port: SlidesPort = {
    async request(op, args) {
      return handlers[op](args);
    },
    subscribe(fn) {
      listeners.add(fn);
      if (recoveryConflict) {
        recoveryConflict = false;
        queueMicrotask(() => {
          if (listeners.has(fn))
            fn({
              type: "external",
              revision: stored().revision,
              changedPages: [],
            });
        });
      }
      return () => listeners.delete(fn);
    },
    onFlush(callback) {
      flush = callback;
      return () => {
        if (flush === callback) flush = undefined;
      };
    },
  };
  return { port, initial: initial() };
}
