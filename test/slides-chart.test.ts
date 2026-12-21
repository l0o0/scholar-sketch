import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  CHART_LIMITS,
  chartSvg,
  formatTicks,
  formatValue,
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

test("readable bars show exact measurements, omitting gaps and crowded labels", (t) => {
  const win = new Window();
  t.after(() => win.close());
  const labels = (source: string) => {
    const svg = new win.DOMParser().parseFromString(
      chartSvg(parse(source)),
      "image/svg+xml",
    );
    return [...svg.querySelectorAll("text")].map((e) => e.textContent);
  };
  const values = labels(
    "type: bar\nunit: °C\nShade: 1.25, -, -1.75\nSun: 1.85, 2.45, 3.65",
  );
  for (const value of ["1.25", "-1.75", "1.85", "2.45", "3.65"])
    assert.ok(values.includes(value + "°C"), value);
  const crowded = labels(
    "type: bar\nunit: °C\nSample: " +
      Array.from({ length: 30 }, (_, i) => i + 0.125).join(", "),
  );
  assert.ok(!crowded.includes("0.125°C"));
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

test("small values keep their digits on the axis and in tooltips", (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const doc = win.document;
  doc.body.innerHTML = renderChartFence(
    "type: line\nlabels: A, B\nSamples: 0.001, 0.002",
  );
  const tooltips = [...doc.querySelectorAll("circle title")].map(
    (title) => title.textContent,
  );
  assert.deepEqual(tooltips, ["Samples, A: 0.001", "Samples, B: 0.002"]);
  const axis = [...doc.querySelectorAll('text[text-anchor="end"]')].map(
    (text) => text.textContent,
  );
  assert.equal(new Set(axis).size, axis.length, `ticks differ: ${axis}`);
  assert.ok(axis.includes("0.0010") && axis.includes("0.0020"), `${axis}`);
});

test("tooltips preserve distinct input values beyond twelve significant digits", (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const doc = win.document;
  doc.body.innerHTML = renderChartFence(
    "type: line\nlabels: A, B, C, D\nSamples: 1000000000000, 1000000000001, 0.3, 0.30000000000000004",
  );
  assert.deepEqual(
    [...doc.querySelectorAll("circle title")].map((title) => title.textContent),
    [
      "Samples, A: 1,000,000,000,000",
      "Samples, B: 1,000,000,000,001",
      "Samples, C: 0.3",
      "Samples, D: 0.30000000000000004",
    ],
  );
});

test("tick labels use the decimals of their step, or e-notation", () => {
  assert.deepEqual(formatTicks([0, 0.1, 0.2, 0.1 + 0.2]), [
    "0.0",
    "0.1",
    "0.2",
    "0.3",
  ]);
  assert.deepEqual(formatTicks([0, 0.25, 0.5]), ["0.00", "0.25", "0.50"]);
  assert.deepEqual(formatTicks([-20, 0, 20], " mg")!, [
    "-20 mg",
    "0 mg",
    "20 mg",
  ]);
  assert.deepEqual(formatTicks([0, 5e-6, 1e-5]), ["0", "5.0e-6", "1.0e-5"]);
  assert.deepEqual(formatTicks([0, 1e16, 2e16]), ["0", "1e16", "2e16"]);
  assert.deepEqual(
    [0.001, 0.0015, -0.25, 0, 1234.5678, 1e-7, 0.3].map((v) => formatValue(v)),
    ["0.001", "0.0015", "-0.25", "0", "1,234.5678", "1e-7", "0.3"],
  );
});
