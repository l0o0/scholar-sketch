import type { FluentMessageId } from "../../../typings/i10n";
import { getString } from "../../utils/locale";
import {
  compileSlideStyleCss,
  getSlideStyleCssReference,
  slideTextContrast,
} from "./style-css";
import { slideStylePreview } from "./style-preview";
import {
  BUILTIN_SLIDE_PRESETS,
  selectedSlidePreset,
  slidePresets,
  slidePresetName,
  type SlideStyleSettings,
} from "./style-settings";

export function createSlideStyleSettingsUI(
  doc: Document,
  settings: SlideStyleSettings,
) {
  const root = doc.createElement("section");
  root.className = "zmd-style-settings";
  const makeButton = (key: FluentMessageId, handler: () => void) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "zotero-markdown-modal-button";
    button.textContent = getString(key);
    button.addEventListener("click", handler);
    return button;
  };
  const title = doc.createElement("h4");
  title.textContent = getString("slides-style-default");
  const picker = doc.createElement("select");
  picker.name = "slideStylePreset";
  picker.className = "zotero-markdown-settings-select";
  picker.setAttribute("aria-label", title.textContent);
  const toolbar = doc.createElement("div");
  toolbar.className = "zmd-style-toolbar";
  const current = () => selectedSlidePreset(settings);
  const custom = () =>
    settings.presets.find((p) => p.id === settings.selectedId);
  const create = (copy: boolean) => {
    const base = copy ? current() : BUILTIN_SLIDE_PRESETS[0];
    const prefix = copy
      ? getString("settings-style-copy-name", {
          args: { name: slidePresetName(base) },
        })
      : getString("slides-style-new-name");
    let unique = prefix.slice(0, 75);
    for (
      let n = 2;
      slidePresets(settings).some((p) => slidePresetName(p) === unique);
      n++
    )
      unique = prefix.slice(0, 75) + " " + n;
    const id = "custom-" + doc.defaultView!.crypto.randomUUID();
    settings.presets.push({ id, name: unique, css: base.css });
    settings.selectedId = id;
    sync();
    nameInput.focus();
    nameInput.select();
  };
  const add = makeButton("slides-style-new", () => create(false));
  const copy = makeButton("settings-style-save-as", () => create(true));
  const remove = makeButton("settings-style-delete", () => {
    settings.presets = settings.presets.filter(
      (p) => p.id !== settings.selectedId,
    );
    settings.selectedId = BUILTIN_SLIDE_PRESETS[0].id;
    sync();
  });
  toolbar.append(picker, add, copy, remove);
  const nameRow = doc.createElement("label");
  nameRow.className = "zotero-markdown-settings-row";
  nameRow.append(getString("settings-style-name"));
  const nameInput = doc.createElement("input");
  nameInput.name = "slideStyleName";
  nameInput.className = "zotero-markdown-modal-input";
  nameInput.maxLength = 80;
  nameRow.append(nameInput);
  const tools = doc.createElement("div");
  tools.className = "zmd-style-css-tools";
  const cssLabel = doc.createElement("label");
  cssLabel.htmlFor = "zmd-slide-css-" + doc.defaultView!.crypto.randomUUID();
  cssLabel.textContent = "CSS";
  const editor = doc.createElement("textarea");
  editor.id = cssLabel.htmlFor;
  editor.name = "slideStyleCss";
  editor.spellcheck = false;
  editor.className = "zmd-style-css";
  const feedback = doc.createElement("p");
  feedback.className = "zmd-style-copy-status";
  feedback.setAttribute("role", "status");
  const prompt = makeButton("settings-style-copy-prompt", () => {
    try {
      const text = [
        getString("slides-style-prompt"),
        getString("settings-style-prompt-request"),
        getSlideStyleCssReference(),
        getString("settings-style-prompt-current"),
        editor.value,
      ].join("\n\n");
      new ztoolkit.Clipboard().addText(text, "text/unicode").copy();
      feedback.textContent = getString("settings-style-prompt-copied");
    } catch {
      feedback.textContent = getString("settings-style-prompt-copy-failed");
    }
  });
  tools.append(cssLabel, prompt);
  const diagnostics = doc.createElement("div");
  diagnostics.id = editor.id + "-errors";
  diagnostics.className = "zmd-style-css-diagnostics";
  diagnostics.setAttribute("role", "status");
  editor.setAttribute("aria-describedby", diagnostics.id);
  const contrast = doc.createElement("p");
  contrast.className = "zotero-markdown-settings-description";
  contrast.textContent = getString("slides-style-contrast");
  const preview = slideStylePreview(doc, BUILTIN_SLIDE_PRESETS[0].css);
  function validate() {
    const result = compileSlideStyleCss(editor.value);
    editor.setAttribute("aria-invalid", String(!result.ok));
    diagnostics.replaceChildren();
    contrast.hidden = true;
    diagnostics.hidden = result.ok;
    if (result.ok) {
      preview.update(editor.value);
      contrast.hidden = slideTextContrast(result.style) >= 7;
    } else {
      for (const issue of result.issues) {
        const message =
          getString(("settings-style-css-" + issue.code) as FluentMessageId) +
          (issue.detail ? " · " + issue.detail : "");
        const line = doc.createElement("p");
        line.textContent = getString("settings-style-css-diagnostic", {
          args: { line: issue.line, message },
        });
        diagnostics.append(line);
      }
    }
  }
  function sync() {
    picker.replaceChildren();
    for (const p of slidePresets(settings)) {
      const option = doc.createElement("option");
      option.value = p.id;
      option.textContent = slidePresetName(p);
      picker.append(option);
    }
    picker.value = settings.selectedId;
    editor.value = current().css;
    editor.readOnly = !custom();
    if (custom()) toolbar.after(nameRow);
    else nameRow.remove();
    nameInput.value = current().name;
    remove.disabled = !custom();
    add.disabled = copy.disabled = settings.presets.length >= 32;
    feedback.textContent = "";
    validate();
  }
  editor.addEventListener("input", () => {
    const p = custom();
    if (p) {
      p.css = editor.value;
      validate();
    }
  });
  nameInput.addEventListener("input", () => {
    const p = custom();
    if (!p) return;
    p.name = nameInput.value;
    picker.selectedOptions[0].textContent = p.name;
  });
  picker.addEventListener("change", () => {
    settings.selectedId = picker.value;
    sync();
  });
  root.append(
    title,
    toolbar,
    nameRow,
    preview.container,
    contrast,
    tools,
    editor,
    diagnostics,
    feedback,
  );
  sync();
  return root;
}
