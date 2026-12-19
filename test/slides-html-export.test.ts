import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  SLIDES_PLAYER_SCRIPT,
  buildSlidesHtml,
} from "../src/modules/slides/html";

const pages = [
  '<section class="zmd-slides-page"><h2>One</h2></section>',
  '<section class="zmd-slides-page"><p data-step="1">a</p><p data-step="2">b</p></section>',
  '<section class="zmd-slides-page"><h2>Three</h2></section>',
];

test("the exported file is one document with escaped title and the slide CSS", () => {
  const html = buildSlidesHtml(
    "Talk </title><script>x</script>",
    pages,
    "zh-CN",
  );
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(
    html,
    /<title>Talk &lt;\/title&gt;&lt;script&gt;x&lt;\/script&gt;<\/title>/,
  );
  assert.match(html, /\.zmd-slides-page \{/);
  assert.equal(html.match(/<script>/g)?.length, 1);
  assert.ok(
    !/https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org[^"]*/g, "")),
  );
});

function player(hash = "") {
  const win = new Window({ url: `https://deck.test/talk.html${hash}` });
  const doc = win.document;
  doc.body.innerHTML = `<main class="zmd-slides-deck">${pages.join("")}</main><div class="zmd-slides-counter"></div>`;
  win.eval(SLIDES_PLAYER_SCRIPT);
  const key = (name: string) =>
    win.dispatchEvent(
      new win.KeyboardEvent("keydown", { key: name, cancelable: true }),
    );
  const current = () =>
    [...doc.querySelectorAll(".zmd-slides-page")].findIndex((page) =>
      page.classList.contains("is-current"),
    );
  const pending = () =>
    [...doc.querySelectorAll("[data-step].is-pending")].map((node) =>
      node.getAttribute("data-step"),
    );
  const counter = () => doc.querySelector(".zmd-slides-counter")!.textContent;
  return { win, key, current, pending, counter };
}

test("the player steps through builds and slides and remembers the page in the URL", (t) => {
  const p = player();
  t.after(() => p.win.happyDOM.close());
  assert.equal(p.current(), 0);
  assert.equal(p.counter(), "1 / 3");
  p.key("ArrowRight");
  assert.equal(p.current(), 1);
  assert.deepEqual(p.pending(), ["1", "2"]);
  assert.equal(p.counter(), "2 / 3 · 0/2");
  p.key(" ");
  assert.deepEqual(p.pending(), ["2"]);
  p.key("PageDown");
  assert.deepEqual(p.pending(), []);
  p.key("ArrowRight");
  assert.equal(p.current(), 2);
  assert.equal(p.win.location.hash, "#3");
  p.key("ArrowLeft");
  assert.equal(p.current(), 1);
  assert.deepEqual(p.pending(), [], "going back shows the finished slide");
  p.key("Home");
  assert.equal(p.current(), 0);
  p.key("End");
  assert.equal(p.current(), 2);
});

test("a #page link opens at that slide; out-of-range pages are clamped", (t) => {
  const a = player("#2");
  t.after(() => a.win.happyDOM.close());
  assert.equal(a.current(), 1);
  const b = player("#99");
  t.after(() => b.win.happyDOM.close());
  assert.equal(b.current(), 2);
});
