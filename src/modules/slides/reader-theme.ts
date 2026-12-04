import { button, element } from "../research-package/ui-content";
import { getString } from "../../utils/locale";
import type { SlideDeckStyle } from "./schema";
import type { SlidesSnapshot } from "./service";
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

export function mountReaderTheme(
  doc: Document,
  options: {
    snapshot(): SlidesSnapshot;
    writable(): boolean;
    busy(): boolean;
    commit(style: SlideDeckStyle | null): void;
    repaint(css: string): void;
    report(message: string): void;
  },
) {
  const menu = element(doc, "details");
  menu.className = "zmd-slides-tool-menu";
  menu.append(element(doc, "summary", getString("slides-reader-theme")));
  const panel = element(doc, "div");
  const select = element(doc, "select");
  select.setAttribute("aria-label", getString("slides-reader-theme"));
  let badSettings = false;
  let settings = readSlideStyleSettings(() => {
    badSettings = true;
  });
  let preview: SlideDeckStyle | undefined;
  const fallbackPreset = () =>
    options.snapshot().styleIssue
      ? BUILTIN_SLIDE_PRESETS[0]
      : selectedSlidePreset(settings);
  function current(): SlideDeckStyle {
    if (preview) return preview;
    const bound = options.snapshot().deck.style;
    if (bound) return bound;
    const preset = fallbackPreset();
    return {
      css: preset.css,
      name: slidePresetName(preset),
      presetId: preset.id,
    };
  }
  const apply = button(doc, getString("slides-reader-apply"), () =>
    options.commit(current()),
  );
  const unbind = button(doc, getString("slides-reader-follow-default"), () =>
    options.commit(null),
  );
  const save = button(doc, getString("slides-reader-save-preset"), () => {
    const bound = options.snapshot().deck.style;
    if (!bound) return;
    const name = doc.defaultView!.prompt(
      getString("slides-reader-preset-name"),
      (bound.name || options.snapshot().deck.title).slice(0, 80),
    );
    if (!name) return;
    try {
      saveLocalSlidePreset(name, bound.css);
      options.report(getString("slides-reader-preset-saved"));
    } catch (error) {
      options.report(
        error instanceof Error
          ? error.message
          : getString("slides-style-invalid"),
      );
    }
  });
  panel.append(select, apply, unbind, save);
  menu.append(panel);
  function refresh() {
    const { deck } = options.snapshot();
    const status = deck.style
      ? getString("slides-reader-bound", {
          args: { name: deck.style.name || deck.title },
        })
      : getString("slides-reader-default", {
          args: { name: slidePresetName(fallbackPreset()) },
        });
    const option = (value: string, label: string) => {
      const node = element(doc, "option", label);
      node.value = value;
      return node;
    };
    select.replaceChildren(
      option("", status),
      ...slidePresets(settings).map((p) => option(p.id, slidePresetName(p))),
    );
    if (
      preview &&
      !slidePresets(settings).some((p) => p.id === preview!.presetId)
    ) {
      select.append(option(preview.presetId!, preview.name!));
    }
    select.value = preview?.presetId || "";
    apply.hidden = unbind.hidden = !options.writable();
    apply.disabled = options.busy() || deck.style?.css === current().css;
    unbind.disabled = options.busy() || !deck.style;
    save.hidden = !deck.style;
  }
  select.addEventListener("change", () => {
    const preset = slidePresets(settings).find((p) => p.id === select.value);
    preview = preset
      ? { presetId: preset.id, name: slidePresetName(preset), css: preset.css }
      : undefined;
    options.repaint(current().css);
    refresh();
  });
  const stop = watchSlideStyleSettings((next) => {
    settings = next;
    if (!options.snapshot().deck.style && !preview)
      options.repaint(current().css);
    refresh();
  });
  return {
    menu,
    current,
    refresh,
    reset() {
      preview = undefined;
      refresh();
    },
    warnIfInvalid() {
      if (badSettings) options.report(getString("slides-style-fallback"));
      badSettings = false;
    },
    dispose: stop,
  };
}
