import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  CHART_LIMITS,
  chartSvg,
  niceTicks,
  parseChart,
  renderChartFence,
} from "../src/modules/slides/chart";
import { renderWebSlideText } from "../src/modules/slides/page-render";

const parse = (source: string) => {
  const result = parseChart(source);
  assert.ok("chart" in result, JSON.stringify(result));
  return result.chart;
};

test("chart blocks parse type, title, labels and series", () => {
  assert.deepEqual(
    parse(
      "type: Line\ntitle: Rate\nunit: %\nlabels: 2021, 2022, 2023\n# a comment\nA: 1, 2.5, -\nB: 1_000, -3",
    ),
    {
      type: "line",
      title: "Rate",
      unit: "%",
      labels: ["2021", "2022", "2023"],
      series: [
        { name: "A", values: [1, 2.5, null] },
        { name: "B", values: [1000, -3, null] },
      ],
    },
  );
  assert.deepEqual(
    parse("A: 3, 4").labels,
    ["1", "2"],
    "labels default to positions",
  );
  for (const [source, error] of [
    ["", "empty"],
    ["type: radar\nA: 1", "type"],
    ["A: 1, two", "value"],
    ["just text", "value"],
    ["type: pie\nA: 1, -2", "pie-negative"],
    [
      Array.from(
        { length: CHART_LIMITS.series + 1 },
        (_, i) => `S${i}: 1`,
      ).join("\n"),
      "too-many-series",
    ],
    [
      `A: ${Array(CHART_LIMITS.labels + 1)
        .fill(1)
        .join(",")}`,
      "too-many-labels",
    ],
  ])
    assert.deepEqual(parseChart(source), { error }, source);
});

test("tick steps are round and cover the data", () => {
  assert.deepEqual(niceTicks(0, 20), [0, 5, 10, 15, 20]);
  assert.deepEqual(niceTicks(-3, 1000), [-250, 0, 250, 500, 750, 1000]);
  assert.deepEqual(niceTicks(0, 0.7), [0, 0.2, 0.4, 0.6, 0.8]);
  assert.deepEqual(niceTicks(5, 5), [5, 5.2, 5.4, 5.6, 5.8, 6]);
});

test("bars, lines and pies draw one mark per value and escape every label", (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const svg = (source: string) => {
    const doc = new win.DOMParser().parseFromString(
      chartSvg(parse(source)),
      "image/svg+xml",
    );
    assert.equal(doc.querySelector("parsererror"), null);
    return doc.documentElement;
  };
  const evil = '<script>alert(1)</script>" onload="x';
  const bars = svg(
    `title: ${evil}\nlabels: a, ${evil}, c\n${evil}: 1, 2, 3\nB: 4, -, 6`,
  );
  assert.equal(
    bars.querySelectorAll("rect.bar").length,
    5,
    "five bars; a missing value draws none",
  );
  assert.equal(bars.querySelector("script"), null);
  assert.equal(
    bars.getAttribute("aria-label"),
    evil,
    "escaped text reads back as written",
  );
  assert.ok(
    [...bars.querySelectorAll("text")].some(
      (node) => node.textContent === evil,
    ),
  );

  const line = svg("type: line\nA: 1, 2, -, 4, 5");
  assert.equal(
    line.querySelectorAll("polyline").length,
    2,
    "a gap splits the line",
  );
  assert.equal(line.querySelectorAll("circle").length, 4);

  const pie = svg("type: pie\nlabels: x, y, z\nShare: 1, 1, 2");
  assert.equal(pie.querySelectorAll("path").length, 3);
  assert.deepEqual(
    [...pie.querySelectorAll("path title")].map((node) => node.textContent),
    ["x: 1 (25%)", "y: 1 (25%)", "z: 2 (50%)"],
  );
  assert.equal(
    svg("type: pie\nlabels: all\nS: 3").querySelectorAll("circle").length,
    1,
    "a single slice is a circle",
  );
});

test("slides render chart fences and keep invalid ones as source", (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const host = win.document.createElement("div") as unknown as HTMLElement;
  renderWebSlideText(
    host,
    "```chart\ntype: bar\nA: 1, 2\n```\n\n```chart\nA: one\n```",
    new Map(),
    {
      missingCitation: "missing",
    },
  );
  const [ok, bad] = host.querySelectorAll(".zmd-slides-chart");
  assert.equal(
    ok.querySelector("svg")?.namespaceURI,
    "http://www.w3.org/2000/svg",
  );
  assert.equal(ok.querySelectorAll("rect.bar").length, 2);
  assert.equal(bad.getAttribute("data-chart-error"), "value");
  assert.equal(bad.querySelector("code")?.textContent, "A: one\n");
  assert.match(renderChartFence("A: <b>"), /&lt;b&gt;/);
});
