import {
  MARKDOWN_COMMAND_ACTIONS,
  defaultMarkdownCommandShortcuts,
} from "../src/modules/markdown/markdown-command-shortcuts.ts";
import { writeMarkdownCommandShortcuts } from "../src/modules/markdown/command-shortcut-preferences.ts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { Window } from "happy-dom";
import {
  imageInsertTemplate,
  tableInsertTemplate,
} from "../src/modules/markdown/insert-template.ts";
import { iconH2, iconH3 } from "../src/modules/markdown/icons.ts";
import * as icons from "../src/modules/markdown/icons.ts";
import * as shortcuts from "../src/modules/markdown/shortcut.ts";
import {
  applyMarkdownToolbarPreferences,
  bindTablePicker,
  toggleTablePicker,
} from "../src/modules/markdown/tab.ts";
import { sessionRegistry } from "../src/modules/markdown/session-registry.ts";
import { setPref } from "../src/utils/prefs.ts";
import { mountModeMenu } from "../src/modules/markdown/mode-menu.ts";
import {
  responsiveToolbarSizingCSS,
  toolbarWidthAlignmentCSS,
  injectMarkdownStyles,
} from "../src/modules/markdown/styles.ts";

describe("toolbar insert templates", () => {
  it("applies toolbar visibility across open tabs and windows without changing mode", async (t) => {
    const stored = new Map<string, unknown>();
    const previous = new Map<string, PropertyDescriptor | undefined>();
    for (const [key, value] of Object.entries({
      addon: { data: { config: { addonRef: "bamboo" } } },
      Zotero: {
        Prefs: {
          get: (key: string) => stored.get(key),
          set: (key: string, value: unknown) => stored.set(key, value),
        },
      },
    })) {
      previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    const fixtures: {
      win: Window;
      session: any;
      root: ReturnType<Window["document"]["createElement"]>;
    }[] = [];
    t.after(async () => {
      for (const { session, win } of fixtures) {
        sessionRegistry.unregister(session.tabID);
        await win.happyDOM.close();
      }
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    });
    for (const [surface, mode] of [
      ["tab", "live"],
      ["window", "preview"],
    ] as const) {
      const win = new Window();
      const root = win.document.createElement("main");
      root.className = `zotero-markdown-root mode-${mode}`;
      root.innerHTML = `
        <div class="zotero-markdown-toolbar">
          <button data-action="more" aria-expanded="true">More</button>
          ${[...shortcuts.MARKDOWN_INSERT_COMMANDS, ...MARKDOWN_COMMAND_ACTIONS].map((command) => `<button data-action="${command}" aria-label="${command}"></button>`).join("")}
          <div class="zotero-markdown-more-menu">
            <button aria-haspopup="menu" aria-expanded="true">Export</button>
            <div class="zotero-markdown-export-submenu"></div>
          </div>
        </div>
        <div class="zotero-markdown-statusbar">
          <button class="zotero-markdown-toolbar-restore" data-action="show-toolbar" hidden>Show toolbar</button>
        </div>`;
      win.document.body.append(root);
      injectMarkdownStyles(win as unknown as globalThis.Window);
      const session: any = {
        tabID: `toolbar-visibility-${surface}`,
        surface,
        mode,
        win,
        itemID: fixtures.length + 1,
        view: { root },
        editor: { view: { requestMeasure() {} } },
      };
      fixtures.push({ win, root, session });
      sessionRegistry.register(session);
    }
    const toolbar = (f: (typeof fixtures)[number]) =>
      f.root.querySelector<HTMLElement>(".zotero-markdown-toolbar")!;
    const restore = (f: (typeof fixtures)[number]) =>
      f.root.querySelector<HTMLButtonElement>('[data-action="show-toolbar"]')!;
    const more = (f: (typeof fixtures)[number]) =>
      f.root.querySelector<HTMLButtonElement>('[data-action="more"]')!;
    applyMarkdownToolbarPreferences();
    for (const f of fixtures) {
      assert.notEqual(
        f.win.getComputedStyle(toolbar(f)).display,
        "none",
        "an unset preference keeps existing toolbars visible",
      );
      assert.equal(f.win.getComputedStyle(restore(f)).display, "none");
      more(f).focus();
    }
    setPref("shortcutInsertTask", "accel,alt,shift,J");
    setPref("shortcutInsertImage", "");
    writeMarkdownCommandShortcuts({
      ...defaultMarkdownCommandShortcuts(),
      bold: "accel,alt,B",
      redo: "",
    });
    applyMarkdownToolbarPreferences();
    for (const f of fixtures) {
      const task = f.root.querySelector<HTMLButtonElement>(
        '[data-action="task"]',
      )!;
      assert.equal(
        task.dataset.shortcut,
        shortcuts.markdownShortcutLabel(
          "accel,alt,shift,J",
          f.win.navigator.platform,
        ),
      );
      const image = f.root.querySelector<HTMLButtonElement>(
        '[data-action="image"]',
      )!;
      assert.equal(image.dataset.shortcut, "");
      assert.equal(image.title, "image");
      const bold = f.root.querySelector<HTMLButtonElement>(
        '[data-action="bold"]',
      )!;
      assert.equal(
        bold.dataset.shortcut,
        shortcuts.markdownShortcutLabel(
          "accel,alt,B",
          f.win.navigator.platform,
        ),
      );
      const redo = f.root.querySelector<HTMLButtonElement>(
        '[data-action="redo"]',
      )!;
      assert.equal(redo.dataset.shortcut, "");
      assert.equal(redo.title, "redo");
    }
    setPref("markdownToolbarVisible", false);
    applyMarkdownToolbarPreferences();
    for (const f of fixtures) {
      assert.equal(f.win.getComputedStyle(toolbar(f)).display, "none");
      assert.notEqual(f.win.getComputedStyle(restore(f)).display, "none");
      assert.equal(f.win.document.activeElement, restore(f));
      for (const selector of [
        ".zotero-markdown-more-menu",
        ".zotero-markdown-export-submenu",
      ])
        assert.equal(f.root.querySelector<HTMLElement>(selector)!.hidden, true);
      assert.equal(more(f).getAttribute("aria-expanded"), "false");
      assert.equal(
        f.root
          .querySelector('[aria-haspopup="menu"]')!
          .getAttribute("aria-expanded"),
        "false",
      );
    }
    setPref("markdownToolbarVisible", true);
    applyMarkdownToolbarPreferences();
    for (const f of fixtures) {
      assert.notEqual(f.win.getComputedStyle(toolbar(f)).display, "none");
      assert.equal(f.win.getComputedStyle(restore(f)).display, "none");
      assert.equal(f.win.document.activeElement, more(f));
    }
    assert.deepEqual(
      fixtures.map((f) => f.session.mode),
      ["live", "preview"],
    );
  });

  it("inserts a default 3 by 3 editable table template", () => {
    assert.deepEqual(tableInsertTemplate(), {
      text:
        "|  |  |  |\n" +
        "| --- | --- | --- |\n" +
        "|  |  |  |\n" +
        "|  |  |  |",
      selectionFrom: 2,
      selectionTo: 2,
    });
  });

  it("builds a table from picker dimensions", () => {
    assert.deepEqual(tableInsertTemplate(2, 4), {
      text: "|  |  |  |  |\n" + "| --- | --- | --- | --- |\n" + "|  |  |  |  |",
      selectionFrom: 2,
      selectionTo: 2,
    });
  });

  it("allows a one-row table without adding an unwanted body row", () => {
    assert.equal(tableInsertTemplate(1, 2).text, "|  |  |\n| --- | --- |");
  });

  it("selects image alt text after insertion", () => {
    assert.deepEqual(imageInsertTemplate(), {
      text: "![alt](url)",
      selectionFrom: 2,
      selectionTo: 5,
    });
  });

  it("renders heading 3 with distinct upper and lower strokes", () => {
    const icon = iconH3();
    assert.match(icon, /content\/icons\/markdown\/h3\.svg/);
  });

  it("draws heading 2 with a clear lower horizontal stroke", () => {
    const icon = iconH2();
    const source = readFileSync(
      new URL("../addon/content/icons/markdown/h2.svg", import.meta.url),
      "utf8",
    );

    assert.match(icon, /content\/icons\/markdown\/h2\.svg/);
    assert.match(
      source,
      /M17 10\.5c\.4-1\.2 1\.3-2 2\.5-2 1\.4 0 2\.5\.9 2\.5 2\.2 0 1-\.5 1\.8-1\.5 2\.7L17 18h5/,
    );
  });

  it("uses the shared toolbar density at every window width", () => {
    const css = responsiveToolbarSizingCSS();
    assert.match(css, /--zmd-toolbar-icon-size: 16px/);
    assert.match(css, /--zmd-toolbar-control-size: 32px/);
    assert.doesNotMatch(css, /44px|40px/);
    assert.match(css, /flex-wrap: nowrap/);
    assert.doesNotMatch(css, /flex-wrap: wrap|display: contents/);
    assert.match(css, /data-toolbar-layout="compact"/);
    assert.doesNotMatch(css, /order:|flex-basis: 100%/);
  });

  it("renders a compact floating toolbar bounded by the editor width", () => {
    const css = toolbarWidthAlignmentCSS();
    assert.match(css, /padding: 12px/);
    assert.match(css, /width: max-content/);
    assert.match(css, /max-width: 100%/);
    assert.match(css, /border-radius: 12px/);
  });

  it("declares a mode toggle before the more menu", () => {
    const source = readFileSync(
      new URL("../src/modules/markdown/tab.ts", import.meta.url),
      "utf8",
    );
    assert.match(source, /zotero-markdown-mode-toggle/);
    assert.match(source, /data-action.*mode-toggle/);
    assert.match(source, /mountModeMenu\(/);
    assert.match(source, /updateModeToggle\(session\)/);
  });

  it("keeps current mode text bounded and trailing sidebar controls icon-only", async () => {
    const source = ts.createSourceFile(
      "tab.ts",
      readFileSync(
        new URL("../src/modules/markdown/tab.ts", import.meta.url),
        "utf8",
      ),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    let toolbar: ts.ObjectLiteralExpression | undefined;
    const visit = (node: ts.Node) => {
      if (
        ts.isObjectLiteralExpression(node) &&
        node.properties.some(
          (property) =>
            ts.isPropertyAssignment(property) &&
            property.name.getText(source) === "classList" &&
            ts.isArrayLiteralExpression(property.initializer) &&
            property.initializer.elements.some(
              (value) =>
                ts.isStringLiteral(value) &&
                value.text === "zotero-markdown-toolbar",
            ),
        )
      )
        toolbar = node;
      ts.forEachChild(node, visit);
    };
    visit(source);
    assert.ok(toolbar);
    type ElementSpec = {
      tag: string;
      classList?: string[];
      properties?: Record<string, string>;
      attributes?: Record<string, string>;
      children?: ElementSpec[];
    };
    const window = new Window();
    const previousAddon = Object.getOwnPropertyDescriptor(globalThis, "addon");
    Object.defineProperty(globalThis, "addon", {
      configurable: true,
      value: { data: { config: { addonRef: "bamboo" } } },
    });
    const render = (spec: ElementSpec) => {
      const element = window.document.createElement(spec.tag);
      if (spec.classList) element.classList.add(...spec.classList);
      Object.assign(element, spec.properties);
      for (const [key, value] of Object.entries(spec.attributes ?? {}))
        element.setAttribute(key, value);
      for (const child of spec.children ?? []) element.append(render(child));
      return element;
    };
    try {
      injectMarkdownStyles(window as unknown as globalThis.Window);
      for (const [label, platform] of [
        ["右侧边栏", "Win32"],
        ["显示与当前文档相关的所有引用和反向链接侧边栏", "MacIntel"],
      ]) {
        Object.defineProperty(window.navigator, "platform", {
          configurable: true,
          value: platform,
        });
        const spec = runInNewContext(`(${toolbar.getText(source)})`, {
          ...icons,
          ...shortcuts,
          win: window,
          getString: (_: string, options?: { args: { shortcut: string } }) =>
            options ? `${label} (${options.args.shortcut})` : label,
        }) as ElementSpec;
        const root = window.document.createElement("main");
        root.append(render(spec));
        window.document.body.append(root);
        const inner = root.querySelector(".zotero-markdown-toolbar-inner")!;
        const actions = root.querySelector(".zotero-markdown-toolbar-actions")!;
        const toolbarIcon = (selector: string) =>
          root
            .querySelector<HTMLElement>(`${selector} .zmd-icon`)!
            .style.getPropertyValue("--zmd-icon-url");
        const reviewIcon = toolbarIcon(".zotero-markdown-review-toggle");
        const annotationIcon = toolbarIcon('[data-action="annotation"]');
        assert.ok(reviewIcon && annotationIcon);
        assert.notEqual(reviewIcon, annotationIcon);
        const modeLabels = {
          live: "实时预览",
          source: "Source",
          preview: "Read-only preview",
        };
        const modeMenu = mountModeMenu({
          root: root as unknown as HTMLElement,
          button: root.querySelector<HTMLButtonElement>(
            '[data-action="mode-toggle"]',
          )! as unknown as HTMLButtonElement,
          mode: "live",
          labels: modeLabels,
          menuLabel: "Mode",
          onSelect() {},
          closeOtherMenus() {},
          isComposing: () => false,
        });
        for (const [action, shortcut] of [
          [
            "h1",
            platform === "MacIntel" ? "Cmd + Option + 1" : "Ctrl + Alt + 1",
          ],
          [
            "h2",
            platform === "MacIntel" ? "Cmd + Option + 2" : "Ctrl + Alt + 2",
          ],
          [
            "h3",
            platform === "MacIntel" ? "Cmd + Option + 3" : "Ctrl + Alt + 3",
          ],
          ["redo", platform === "MacIntel" ? "Cmd + Shift + Z" : "Ctrl + Y"],
          [
            "annotation",
            platform === "MacIntel" ? "Cmd + Option + A" : "Ctrl + Alt + A",
          ],
          [
            "image",
            platform === "MacIntel" ? "Cmd + Option + I" : "Ctrl + Alt + I",
          ],
        ]) {
          assert.equal(
            root
              .querySelector(`[data-action="${action}"]`)
              ?.getAttribute("title"),
            `${label} (${shortcut})`,
          );
          if (action === "image" || action === "annotation")
            assert.equal(
              root
                .querySelector(`[data-action="${action}"]`)
                ?.getAttribute("data-shortcut"),
              shortcut,
            );
        }
        assert.equal(actions.parentElement, inner);
        assert.deepEqual(
          [...actions.children].map((button) => button.className),
          [
            "zotero-markdown-btn zotero-markdown-mode-toggle",
            "zotero-markdown-btn zotero-markdown-backlinks-toggle",
            "zotero-markdown-btn zotero-markdown-review-toggle",
            "zotero-markdown-btn zotero-markdown-more",
          ],
        );
        assert.equal(
          inner.firstElementChild?.getAttribute("data-action"),
          "outline-toggle",
        );
        assert.equal(
          root.querySelector(".zotero-markdown-toolbar-spacer"),
          null,
        );
        for (const mode of ["live", "source", "preview"] as const)
          for (const collapsed of [false, true]) {
            modeMenu.sync(mode);
            root.className = `zotero-markdown-root mode-${mode}${collapsed ? " is-outline-collapsed" : ""}`;
            assert.equal(window.getComputedStyle(actions).flexWrap, "nowrap");
            assert.equal(
              window.getComputedStyle(actions).marginInlineStart,
              "auto",
            );
            for (const button of actions.children) {
              if (button.classList.contains("zotero-markdown-mode-toggle")) {
                assert.equal(
                  button.querySelector(".zotero-markdown-mode-label")!
                    .textContent,
                  modeLabels[mode],
                );
                assert.equal(
                  button.getAttribute("aria-label"),
                  modeLabels[mode],
                );
                assert.equal(window.getComputedStyle(button).flexShrink, "1");
                assert.equal(window.getComputedStyle(button).maxWidth, "144px");
                assert.equal(
                  window.getComputedStyle(
                    button.querySelector(".zotero-markdown-mode-label")!,
                  ).textOverflow,
                  "ellipsis",
                );
                continue;
              }
              button.setAttribute("aria-expanded", String(!collapsed));
              assert.equal(
                button.textContent,
                "",
                "localized labels do not enlarge icon buttons",
              );
              assert.equal(button.getAttribute("aria-label"), label);
              assert.equal(window.getComputedStyle(button).width, "32px");
              assert.notEqual(
                window.getComputedStyle(button).pointerEvents,
                "none",
              );
            }
          }
        // Drive the real picker binding on the production toolbar DOM.
        const session: any = {
          win: window,
          view: { root },
          editor: { isComposing: () => false },
        };
        bindTablePicker(session);
        const picker = root.querySelector<HTMLElement>(
          ".zotero-markdown-table-picker",
        )!;
        const tableTrigger = root.querySelector<HTMLElement>(
          '[data-action="table"]',
        )!;
        const key = (value: string, ctrlKey = false) => {
          const event = new window.KeyboardEvent("keydown", {
            key: value,
            ctrlKey,
            bubbles: true,
            cancelable: true,
          });
          window.document.activeElement!.dispatchEvent(event);
          return event;
        };
        const selectedCell = () => {
          const active = window.document.activeElement as HTMLElement;
          return [
            Number(active.dataset.tableRows),
            Number(active.dataset.tableColumns),
          ];
        };
        toggleTablePicker(session);
        assert.deepEqual(selectedCell(), [3, 3]);
        assert.equal(picker.querySelectorAll('[tabindex="0"]').length, 1);
        key("ArrowUp");
        key("ArrowRight");
        assert.deepEqual(selectedCell(), [2, 4]);
        assert.equal(
          picker.querySelector(".zotero-markdown-table-size")!.textContent,
          "4 × 2",
        );
        assert.equal(picker.querySelectorAll(".is-selected").length, 8);
        key("Home");
        assert.deepEqual(selectedCell(), [2, 1]);
        key("ArrowLeft");
        assert.deepEqual(selectedCell(), [2, 1]);
        key("End");
        assert.deepEqual(selectedCell(), [2, 8]);
        key("End", true);
        key("ArrowDown");
        assert.deepEqual(selectedCell(), [8, 8]);
        key("Home", true);
        assert.deepEqual(selectedCell(), [1, 1]);
        assert.equal(picker.querySelectorAll('[tabindex="0"]').length, 1);
        assert.equal(key("Escape").defaultPrevented, true);
        assert.equal(picker.hidden, true);
        assert.equal(window.document.activeElement, tableTrigger);
        toggleTablePicker(session);
        tableTrigger.focus();
        toggleTablePicker(session);
        assert.equal(
          picker.hidden,
          true,
          "pointer focus before toggle must not reopen the picker",
        );
        toggleTablePicker(session);
        assert.equal(key("Tab").defaultPrevented, false);
        assert.equal(picker.hidden, true);
        assert.equal(window.document.activeElement, tableTrigger);
        toggleTablePicker(session);
        root.querySelector<HTMLElement>('[data-action="more"]')!.focus();
        assert.equal(
          picker.hidden,
          true,
          "focus entering another control closes the picker",
        );
        toggleTablePicker(session);
        window.dispatchEvent(new window.Event("blur"));
        assert.equal(picker.hidden, true);
        bindTablePicker(session);
        toggleTablePicker(session);
        key("ArrowDown");
        assert.deepEqual(
          selectedCell(),
          [4, 3],
          "rebinding must remove previous key handlers",
        );
        session.unbindTablePicker();
        picker.hidden = false;
        picker.querySelector<HTMLElement>('[tabindex="0"]')!.focus();
        key("ArrowDown");
        assert.deepEqual(selectedCell(), [4, 3]);
        modeMenu.destroy();
        root.remove();
      }
    } finally {
      await window.happyDOM.close();
      if (previousAddon)
        Object.defineProperty(globalThis, "addon", previousAddon);
      else Reflect.deleteProperty(globalThis, "addon");
    }
  });
});
