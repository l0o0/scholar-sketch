import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import { mountAgentPanel } from "../src/modules/agent-runner/panel";
import type {
  AgentChoice,
  AgentPanelController,
  AgentRequest,
  AgentState,
} from "../src/modules/agent-runner/types";
import { getString } from "../src/utils/locale";

const note: AgentChoice = {
  uri: "scholar-sketch://markdown/user/NOTE1234",
  title: "Literature notes",
  grantName: "Project",
  grantId: "project",
  writable: true,
};
const deck: AgentChoice = {
  uri: "scholar-sketch://slides/user/DECK1234",
  title: "Review slides",
  grantName: "Shared",
  grantId: "shared",
  writable: false,
};

function setup(t: TestContext) {
  const win = new Window();
  const doc = win.document as unknown as Document;
  let state: AgentState = { phase: "idle" };
  const listeners = new Set<(state: AgentState) => void>();
  const starts: AgentRequest[] = [];
  const set = (next: AgentState) => {
    state = next;
    listeners.forEach((notify) => notify(state));
  };
  const stop = t.mock.fn();
  const controller: AgentPanelController = {
    executorName: "Pi",
    executorNames: ["Pi", "OMP"],
    options: async () => ({ path: "/bin/pi", targets: [deck, note] }),
    subscribe(notify) {
      listeners.add(notify);
      notify(state);
      return () => listeners.delete(notify);
    },
    start(request) {
      starts.push(request);
      set({ phase: "running", request, text: "", canSteer: true });
    },
    stop,
    steer: async () => {},
  };
  let dispose: () => void;
  function open(uri?: string) {
    dispose = mountAgentPanel(doc, controller, uri, () => dispose());
  }
  t.after(async () => {
    dispose();
    await win.happyDOM.close();
  });
  function action(label: Parameters<typeof getString>[0]) {
    const found = [...doc.querySelectorAll("button")].find(
      (el) =>
        el.textContent === getString(label) ||
        el.getAttribute("aria-label") === getString(label),
    );
    assert.ok(found, label);
    return found;
  }
  function input(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    el.value = value;
    el.dispatchEvent(new doc.defaultView!.Event("input"));
  }
  return { doc, stop, controller, starts, open, set, action, input };
}

test("launch binds the selected grant, opts in to edits per target and never defaults to another document", async (t) => {
  const { doc, stop, starts, open, action, input } = setup(t);
  open("scholar-sketch://markdown/user/OTHER001");
  await Promise.resolve();
  const select = doc.querySelector<HTMLSelectElement>(".ss-task-target")!;
  const write = doc.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  const start = action("agent-task-run");
  input(doc.querySelector("textarea")!, "  Summarize  ");
  assert.equal(select.value, "");
  assert.ok(start.disabled && write.disabled);
  const choose = (title: string) => {
    select.value = [...select.options].find((o) =>
      o.textContent.includes(title),
    )!.value;
    select.dispatchEvent(new doc.defaultView!.Event("change"));
  };
  choose(note.title);
  assert.ok(!write.disabled && !write.checked);
  write.click();
  assert.ok(write.checked);
  choose(deck.title);
  assert.ok(write.disabled && !write.checked);
  start.click();
  assert.deepEqual(starts, [
    {
      executorName: "Pi",
      prompt: "Summarize",
      write: false,
      path: "/bin/pi",
      target: deck,
    },
  ]);
  action("modal-close").click();
  assert.equal(doc.querySelector("[role=dialog]"), null);
  open(note.uri);
  assert.equal(
    doc.querySelector("section:not([hidden]) strong")?.textContent,
    "Review slides · Shared",
  );
  assert.equal(stop.mock.callCount(), 0);
  action("agent-task-stop").click();
  assert.equal(stop.mock.callCount(), 1);
});

test("a streaming result preserves unsent instructions and errors never overwrite a later task", async (t) => {
  const { doc, controller, starts, open, set, action, input } = setup(t);
  open(note.uri);
  await Promise.resolve();
  input(doc.querySelector("textarea")!, "Review");
  doc.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
  action("agent-task-run").click();
  const request = starts[0];
  assert.ok(request.write);
  assert.deepEqual(request.target, note);
  const next = doc.querySelector<HTMLTextAreaElement>(
    "section:not([hidden]) textarea",
  )!;
  input(next, "Use bullets");
  const running = {
    request,
    text: "<img src=x>",
    phase: "running",
    canSteer: true,
    tool: "markdown_preview",
  } as const;
  set(running);
  assert.equal(next.value, "Use bullets");
  assert.ok(
    doc.querySelector("[role=dialog]")!.textContent.includes("<img src=x>"),
  );
  assert.equal(doc.querySelector("img"), null);
  controller.steer = async () => {
    throw new Error("private diagnostic");
  };
  action("agent-task-send").click();
  await Promise.resolve();
  assert.equal(next.value, "Use bullets");
  assert.equal(
    doc.querySelector("[role=alert]")?.textContent,
    getString("agent-task-send-failed"),
  );
  const pending = Promise.withResolvers<void>();
  controller.steer = () => pending.promise;
  action("agent-task-send").click();
  assert.ok(action("agent-task-send").disabled);
  set({ ...running, phase: "completed", canSteer: false });
  action("agent-task-new").click();
  await Promise.resolve();
  assert.equal(
    doc.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked,
    false,
  );
  input(doc.querySelector("textarea")!, "Review again");
  action("agent-task-run").click();
  input(next, "Use bullets");
  pending.resolve();
  await pending.promise;
  assert.equal(next.value, "Use bullets");
  assert.ok(!action("agent-task-send").disabled);
});

test("an empty grant list can be refreshed and the command path can be set manually", async (t) => {
  const { doc, controller, starts, open, action, input } = setup(t);
  controller.options = async () => ({ path: "", targets: [] });
  open(note.uri);
  await Promise.resolve();
  assert.equal(
    doc.querySelector("section [role=status]")?.textContent,
    getString("agent-task-empty"),
  );
  controller.options = async () => ({ path: "", targets: [note] });
  action("agent-task-refresh").click();
  await Promise.resolve();
  input(doc.querySelector("textarea")!, "Review");
  assert.ok(action("agent-task-run").disabled);
  input(
    doc.querySelector<HTMLInputElement>("input[type=text]")!,
    "/opt/My Tools/pi",
  );
  action("agent-task-run").click();
  assert.equal(starts[0].path, "/opt/My Tools/pi");
});

test("opening another target after completion presents a new task without reusing the prior document", async (t) => {
  const { doc, open, set, action, input, starts } = setup(t);
  set({
    phase: "completed",
    request: {
      executorName: "Pi",
      target: note,
      prompt: "Summarize",
      path: "/bin/pi",
      write: true,
    },
    text: "Private findings",
    canSteer: false,
  });
  open(deck.uri);
  await Promise.resolve();
  assert.ok(
    !doc
      .querySelector("[role=dialog]")!
      .textContent.includes("Private findings"),
  );
  input(doc.querySelector("textarea")!, "Identify the conclusion");
  action("agent-task-run").click();
  assert.equal(starts[0].target.uri, deck.uri);
  assert.equal(starts[0].write, false);
});

test("an executor without a local program uses the same task panel and requires no path", async (t) => {
  const { controller, open, doc, input, action, starts } = setup(t);
  controller.executorName = "Test";
  controller.executorNames = ["Test"];
  controller.options = async () => ({ targets: [note] });
  open(note.uri);
  await Promise.resolve();
  assert.equal(doc.querySelector("details")?.hidden, true);
  input(doc.querySelector("textarea")!, "Review");
  action("agent-task-run").click();
  assert.deepEqual(starts, [
    { executorName: "Test", target: note, prompt: "Review", write: false },
  ]);
});

test("switching executors isolates paths, editing permissions, and running task identity", async (t) => {
  const { controller, doc, open, input, action, starts, set } = setup(t);
  controller.options = async (name) => ({
    path: name === "Pi" ? "/bin/pi" : "/bin/omp",
    targets: [note],
  });
  open(note.uri);
  await Promise.resolve();
  const selector = () =>
    doc.querySelector<HTMLSelectElement>(".ss-task-executor")!;
  const program = () =>
    doc.querySelector<HTMLInputElement>("input[type=text]")!;
  const permission = () =>
    doc.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  const choose = (name: string) => {
    selector().value = name;
    selector().dispatchEvent(new doc.defaultView!.Event("change"));
  };
  input(program(), "/custom/pi");
  input(doc.querySelector("textarea")!, "Find the main results");
  permission().click();
  const originalIcon = doc
    .querySelector("header svg")!
    .getAttribute("data-agent-pointer");
  choose("OMP");
  assert.equal(program().value, "");
  assert.equal(permission().checked, false);
  assert.ok(action("agent-task-run").disabled);
  await Promise.resolve();
  const selectedIcon = doc
    .querySelector("header svg")!
    .getAttribute("data-agent-pointer");
  assert.notEqual(originalIcon, selectedIcon);
  assert.equal(program().value, "/bin/omp");
  input(program(), "/custom/omp");
  choose("Pi");
  await Promise.resolve();
  assert.equal(program().value, "/custom/pi");
  choose("OMP");
  await Promise.resolve();
  action("agent-task-run").click();
  const request = starts[0];
  assert.deepEqual(request, {
    executorName: "OMP",
    path: "/custom/omp",
    target: note,
    prompt: "Find the main results",
    write: false,
  });
  action("modal-close").click();
  open(note.uri);
  assert.ok(selector().hidden);
  assert.equal(doc.querySelector("header strong")!.textContent, "OMP");
  assert.equal(
    doc.querySelector("header svg")!.getAttribute("data-agent-pointer"),
    selectedIcon,
  );
  // The CLI remembers the executor and path once it is ready.
  controller.executorName = request.executorName;
  controller.options = async (name) => ({
    path: name === request.executorName ? request.path : "/bin/pi",
    targets: [note],
  });
  set({ phase: "completed", request, canSteer: false, text: "Results" });
  action("agent-task-new").click();
  await Promise.resolve();
  assert.ok(!selector().hidden);
  assert.equal(selector().value, "OMP");
  assert.equal(program().value, "/custom/omp");
  assert.ok(!permission().checked);
});

test("a new task reads the agent and paths saved since the previous task", async (t) => {
  const { controller, doc, open, input, action, starts, set } = setup(t);
  open(note.uri);
  await Promise.resolve();
  const program = () =>
    doc.querySelector<HTMLInputElement>("input[type=text]")!;
  input(program(), "/previous/pi");
  input(doc.querySelector("textarea")!, "Review");
  action("agent-task-run").click();
  set({
    phase: "completed",
    request: starts[0],
    canSteer: false,
    text: "Done",
  });
  controller.executorName = "OMP";
  controller.options = async (name) => ({
    path: name === "Pi" ? "/updated/pi" : "/updated/omp",
    targets: [note],
  });
  action("agent-task-new").click();
  await Promise.resolve();
  const selector = doc.querySelector<HTMLSelectElement>(".ss-task-executor")!;
  assert.equal(selector.value, "OMP");
  assert.equal(program().value, "/updated/omp");
  selector.value = "Pi";
  selector.dispatchEvent(new doc.defaultView!.Event("change"));
  await Promise.resolve();
  assert.equal(program().value, "/updated/pi");
});

test("late discovery for Pi never replaces the selected executor's path or documents", async (t) => {
  const { controller, doc, open, input, action, starts } = setup(t);
  const pi = Promise.withResolvers<{ path: string; targets: AgentChoice[] }>();
  controller.options = (name) =>
    name === "Pi"
      ? pi.promise
      : Promise.resolve({ path: "/bin/omp", targets: [note] });
  open(note.uri);
  const selector = doc.querySelector<HTMLSelectElement>(".ss-task-executor")!;
  selector.value = "OMP";
  selector.dispatchEvent(new doc.defaultView!.Event("change"));
  await Promise.resolve();
  pi.resolve({ path: "/bin/pi", targets: [deck] });
  await pi.promise;
  input(doc.querySelector("textarea")!, "Review");
  action("agent-task-run").click();
  assert.deepEqual(starts, [
    {
      executorName: "OMP",
      path: "/bin/omp",
      target: note,
      prompt: "Review",
      write: false,
    },
  ]);
});

test("the panel restores acknowledged instructions and copies the original inert Markdown answer", async (t) => {
  const { doc, open, set, action, input, starts } = setup(t);
  open(note.uri);
  await Promise.resolve();
  input(doc.querySelector("textarea")!, "Review this note");
  action("agent-task-run").click();
  const running = {
    request: starts[0],
    phase: "running",
    text: "**Reading**",
    canSteer: true,
    followups: ["Check the dates", "Keep source citations"],
  } as const;
  set(running);
  assert.equal(
    doc.querySelector(".ss-task-output strong")?.textContent,
    "Reading",
  );
  assert.ok(action("agent-task-copy").hidden);
  action("modal-close").click();
  open(note.uri);
  const request = doc.querySelector(".ss-task-request")!;
  for (const text of [running.request.prompt, ...running.followups])
    assert.ok(request.textContent.includes(text));

  set({ ...running, text: "intermediate progress" });
  const markdown = [
    "## Findings",
    "- **Confirmed**",
    "- `data`",
    "",
    "![preview](https://example.org/image) [source](https://example.org)",
    "<img src=x><script>test()</script>",
  ].join("\n");
  set({ ...running, phase: "completed", text: markdown, canSteer: false });
  const output = doc.querySelector(".ss-task-output")!;
  assert.equal(output.querySelector("h2")?.textContent, "Findings");
  assert.equal(output.querySelector("li strong")?.textContent, "Confirmed");
  assert.equal(output.querySelector("li code")?.textContent, "data");
  assert.ok(output.textContent.includes("<img src=x>"));
  assert.equal(output.querySelector("img, a, script"), null);
  assert.ok(!output.textContent.includes("intermediate progress"));

  let copied = "";
  let blocked = true;
  class Clipboard {
    addText(value: string) {
      return {
        copy() {
          if (blocked) throw new Error("no clipboard");
          copied = value;
        },
      };
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "ztoolkit");
  Object.defineProperty(globalThis, "ztoolkit", {
    value: { Clipboard },
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "ztoolkit", previous);
    else Reflect.deleteProperty(globalThis, "ztoolkit");
  });
  const copy = action("agent-task-copy");
  assert.equal(copy.hidden, false);
  copy.click();
  const alert = doc.querySelector<HTMLElement>("[role=alert]")!;
  assert.equal(alert.hidden, false);
  assert.equal(alert.textContent, getString("mcp-prefs-copy-failed"));
  blocked = false;
  copy.click();
  assert.equal(copied, markdown);
  assert.equal(alert.hidden, true);
  assert.equal(copy.textContent, getString("agent-task-copied"));
  action("agent-task-new").click();
  assert.equal(output.textContent, "");
  assert.equal(request.textContent, "");
});
