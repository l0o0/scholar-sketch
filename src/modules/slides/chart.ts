/**
 * Charts written as a fenced `chart` block:
 *
 *     ```chart
 *     type: bar
 *     title: Response rate
 *     labels: 2021, 2022, 2023
 *     Group A: 12, 15, 20
 *     Group B: 8, 11, 14
 *     ```
 *
 * `type` is bar (default), line or pie; `unit` is appended to values. Every
 * other line is a series. The result is a static SVG, so it looks the same
 * in the editor, playback and every export.
 */

export const CHART_TYPES = ["bar", "line", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const CHART_LIMITS = { series: 8, labels: 40 } as const;

export interface ChartSpec {
  type: ChartType;
  title?: string;
  unit?: string;
  labels: string[];
  series: { name: string; values: (number | null)[] }[];
}

export type ChartError =
  | "empty"
  | "type"
  | "value"
  | "too-many-series"
  | "too-many-labels"
  | "pie-negative";

const split = (value: string) =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter((part, index, parts) => part || parts.length > 1);

export function parseChart(
  source: string,
): { chart: ChartSpec } | { error: ChartError } {
  let type: ChartType = "bar";
  let title: string | undefined;
  let unit: string | undefined;
  let labels: string[] | undefined;
  const series: ChartSpec["series"] = [];
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) return { error: "value" };
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    switch (key.toLowerCase()) {
      case "type": {
        const found = CHART_TYPES.find((name) => name === value.toLowerCase());
        if (!found) return { error: "type" };
        type = found;
        continue;
      }
      case "title":
        title = value || undefined;
        continue;
      case "unit":
        unit = value || undefined;
        continue;
      case "labels":
        labels = split(value);
        continue;
    }
    const values = split(value).map((part) => {
      if (!part || part === "-") return null;
      const number = Number(part.replace(/[\s_]/g, ""));
      return Number.isFinite(number) ? number : NaN;
    });
    if (values.some((v) => v !== null && Number.isNaN(v)))
      return { error: "value" };
    series.push({ name: key, values });
  }
  if (!series.length) return { error: "empty" };
  if (series.length > CHART_LIMITS.series) return { error: "too-many-series" };
  const count = Math.max(
    labels?.length ?? 0,
    ...series.map((s) => s.values.length),
  );
  if (count > CHART_LIMITS.labels) return { error: "too-many-labels" };
  const allLabels = Array.from(
    { length: count },
    (_, i) => labels?.[i] ?? String(i + 1),
  );
  for (const s of series)
    s.values = allLabels.map((_, i) => s.values[i] ?? null);
  if (type === "pie" && series[0].values.some((v) => v !== null && v < 0))
    return { error: "pie-negative" };
  return {
    chart: {
      type,
      ...(title ? { title } : {}),
      ...(unit ? { unit } : {}),
      labels: allLabels,
      series,
    },
  };
}

/** Keep labels legible on filled slices as well as on light and dark paper. */
const palette = [
  { fill: "#316caa", label: "#fff" },
  { fill: "#ca6b36", label: "#0b0f17" },
  { fill: "#199f57", label: "#0b0f17" },
  { fill: "#db2777", label: "#fff" },
  { fill: "#7c3aed", label: "#fff" },
  { fill: "#0891b2", label: "#0b0f17" },
  { fill: "#a58a14", label: "#0b0f17" },
  { fill: "#64748b", label: "#fff" },
];
export const CHART_COLORS = palette.map((swatch) => swatch.fill);

const escapeXml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const fixed = (value: number) => String(Math.round(value * 10) / 10);

/** Round tick steps (1, 2, 2.5 or 5 times a power of ten). */
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (min === max) max = min + 1;
  const rough = (max - min) / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ??
    10 * power;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-9; v += step)
    ticks.push(Math.round(v / step) * step);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks.map((v) => Number(v.toPrecision(12)));
}

/** Remove floating-point noise from calculated ticks and percentages only. */
const clean = (value: number) => Number(value.toPrecision(12));

/**
 * A data value as written, for tooltips: digits are never rounded away, so
 * 0.001 and 0.002 stay apart. Very small or large values use e-notation.
 */
export function formatValue(value: number, unit = ""): string {
  const size = Math.abs(value);
  const text =
    value !== 0 && (size < 1e-4 || size >= 1e15)
      ? value.toExponential().replace("e+", "e")
      : value.toLocaleString("en-US", { maximumFractionDigits: 20 });
  return `${text}${unit}`;
}

/** Decimal places a tick step needs: 0.25 needs two, 50 needs none. */
function stepDecimals(step: number): number {
  const [mantissa, exponent] = clean(step).toExponential().split("e");
  const fraction = mantissa.split(".")[1]?.length ?? 0;
  return Math.max(0, fraction - Number(exponent));
}

/**
 * Axis labels for evenly spaced ticks: just enough decimals to tell each
 * tick apart; tiny or huge scales switch to e-notation.
 */
export function formatTicks(ticks: readonly number[], unit = ""): string[] {
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1;
  const largest = Math.max(...ticks.map(Math.abs));
  const decimals = stepDecimals(step);
  if (decimals > 4 || largest >= 1e15) {
    const digits = Math.min(
      12,
      Math.max(
        0,
        stepDecimals(step / 10 ** Math.floor(Math.log10(largest || 1))),
      ),
    );
    return ticks.map((tick) =>
      tick === 0
        ? `0${unit}`
        : `${clean(tick).toExponential(digits).replace("e+", "e")}${unit}`,
    );
  }
  return ticks.map(
    (tick) =>
      `${clean(tick).toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}${unit}`,
  );
}

/** Shares of a pie: whole percents, with a decimal for small slices. */
const percent = (share: number) => {
  const value = share * 100;
  return value > 0 && value < 10
    ? `${clean(Math.round(value * 10) / 10)}%`
    : `${Math.round(value)}%`;
};

const W = 640,
  H = 360;

export function chartSvg(chart: ChartSpec): string {
  const parts: string[] = [];
  const text = (x: number, y: number, value: string, extra = "", size = 13) =>
    parts.push(
      `<text x="${fixed(x)}" y="${fixed(y)}" font-size="${size}" fill="currentColor"${extra}>${escapeXml(value)}</text>`,
    );
  let top = 16;
  if (chart.title) {
    text(W / 2, 26, chart.title, ' text-anchor="middle" font-weight="700"', 17);
    top = 44;
  }
  const legendItems =
    chart.type === "pie"
      ? chart.labels
      : chart.series.length > 1
        ? chart.series.map((s) => s.name)
        : [];
  const legendRows = legendItems.length ? Math.ceil(legendItems.length / 4) : 0;
  const bottom = H - 14 - legendRows * 20;
  // Legend: up to four entries per row, centred.
  legendItems.forEach((name, i) => {
    const row = Math.floor(i / 4),
      column = i % 4;
    const inRow = Math.min(4, legendItems.length - row * 4);
    const x = W / 2 - (inRow * 150) / 2 + column * 150;
    const y = bottom + 16 + row * 20;
    parts.push(
      `<rect x="${fixed(x)}" y="${fixed(y - 10)}" width="12" height="12" rx="2" fill="${CHART_COLORS[i % CHART_COLORS.length]}"/>`,
    );
    const label = name.length > 18 ? `${name.slice(0, 17)}…` : name;
    text(x + 18, y, label);
  });

  if (chart.type === "pie") {
    const values = chart.series[0].values.map((v) => v ?? 0);
    const total = values.reduce((sum, v) => sum + v, 0);
    const cx = W / 2,
      cy = (top + bottom) / 2,
      r = Math.max(20, (bottom - top) / 2 - 8);
    let angle = -Math.PI / 2;
    values.forEach((value, i) => {
      if (!total || value <= 0) return;
      const sweep = (value / total) * Math.PI * 2;
      const swatch = palette[i % palette.length];
      const color = swatch.fill;
      const title = `<title>${escapeXml(`${chart.labels[i]}: ${formatValue(value, chart.unit)} (${percent(value / total)})`)}</title>`;
      if (sweep >= Math.PI * 2 - 1e-9) {
        parts.push(
          `<circle cx="${fixed(cx)}" cy="${fixed(cy)}" r="${fixed(r)}" fill="${color}">${title}</circle>`,
        );
      } else {
        const end = angle + sweep;
        const point = (a: number) =>
          `${fixed(cx + r * Math.cos(a))} ${fixed(cy + r * Math.sin(a))}`;
        parts.push(
          `<path d="M ${fixed(cx)} ${fixed(cy)} L ${point(angle)} A ${fixed(r)} ${fixed(r)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${point(end)} Z" fill="${color}" stroke="#fff" stroke-width="1.5">${title}</path>`,
        );
        const mid = angle + sweep / 2;
        if (sweep > 0.3)
          parts.push(
            `<text x="${fixed(cx + r * 0.62 * Math.cos(mid))}" y="${fixed(cy + r * 0.62 * Math.sin(mid) + 5)}" font-size="13" text-anchor="middle" fill="${swatch.label}" font-weight="700">${percent(value / total)}</text>`,
          );
        angle = end;
      }
    });
  } else {
    const all = chart.series.flatMap((s) =>
      s.values.filter((v): v is number => v !== null),
    );
    const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
    const low = ticks[0],
      high = ticks[ticks.length - 1];
    const tickLabels = formatTicks(ticks, chart.unit);
    const left = 16 + Math.max(...tickLabels.map((t) => t.length)) * 7.5;
    const right = W - 16;
    const band = (right - left) / chart.labels.length;
    const width = Math.min(72, (band * 0.8) / chart.series.length);
    // Reserve space for the entire series or leave values to the tooltips.
    // In particular a missing observation must never appear as a zero.
    const showValues =
      chart.type === "bar" &&
      all.every((value) => {
        const label = formatValue(value, chart.unit);
        return (
          label.replace(/[^\u0020-\u00ff]/gu, "xx").length * 9 + 6 <= width
        );
      });
    if (showValues) top += 14;
    const plotBottom = bottom - 26 - (showValues && low < 0 ? 18 : 0);
    const y = (v: number) =>
      plotBottom - ((v - low) / (high - low)) * (plotBottom - top);
    ticks.forEach((tick, i) => {
      parts.push(
        `<line x1="${fixed(left)}" x2="${fixed(right)}" y1="${fixed(y(tick))}" y2="${fixed(y(tick))}" stroke="currentColor" stroke-opacity="${tick === 0 ? 0.5 : 0.15}"/>`,
      );
      text(left - 6, y(tick) + 4, tickLabels[i], ' text-anchor="end"', 12);
    });
    const every = Math.ceil(chart.labels.length / 12);
    chart.labels.forEach((label, i) => {
      if (i % every) return;
      const short = label.length > 12 ? `${label.slice(0, 11)}…` : label;
      text(
        left + band * (i + 0.5),
        plotBottom + 18,
        short,
        ' text-anchor="middle"',
        12,
      );
    });
    if (chart.type === "bar") {
      const inset = (band - width * chart.series.length) / 2;
      chart.series.forEach((s, si) =>
        s.values.forEach((value, i) => {
          if (value === null) return;
          const x = left + band * i + inset + width * si + 1;
          const y0 = y(Math.max(0, value)),
            y1 = y(Math.min(0, value));
          parts.push(
            `<rect class="bar" x="${fixed(x)}" y="${fixed(y0)}" width="${fixed(Math.max(1, width - 2))}" height="${fixed(Math.max(0.5, y1 - y0))}" rx="2" fill="${CHART_COLORS[si % CHART_COLORS.length]}"><title>${escapeXml(`${s.name}, ${chart.labels[i]}: ${formatValue(value, chart.unit)}`)}</title></rect>`,
          );
          if (showValues)
            text(
              x + width / 2 - 1,
              value < 0 ? y1 + 15 : y0 - 6,
              formatValue(value, chart.unit),
              ' text-anchor="middle" font-weight="600" paint-order="stroke" stroke="var(--paper, white)" stroke-width="3" stroke-linejoin="round"',
            );
        }),
      );
    } else {
      chart.series.forEach((s, si) => {
        const color = CHART_COLORS[si % CHART_COLORS.length];
        // A gap (missing value) starts a new segment.
        const segments: string[][] = [[]];
        s.values.forEach((value, i) => {
          if (value === null) {
            if (segments[segments.length - 1].length) segments.push([]);
            return;
          }
          segments[segments.length - 1].push(
            `${fixed(left + band * (i + 0.5))},${fixed(y(value))}`,
          );
        });
        for (const points of segments)
          if (points.length > 1)
            parts.push(
              `<polyline points="${points.join(" ")}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`,
            );
        s.values.forEach((value, i) => {
          if (value === null) return;
          parts.push(
            `<circle cx="${fixed(left + band * (i + 0.5))}" cy="${fixed(y(value))}" r="4" fill="${color}"><title>${escapeXml(`${s.name}, ${chart.labels[i]}: ${formatValue(value, chart.unit)}`)}</title></circle>`,
          );
        });
      });
    }
  }
  const label = chart.title ?? chart.series.map((s) => s.name).join(", ");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeXml(label)}" font-family="inherit">${parts.join("")}</svg>`;
}

/** The fence output: a chart, or the source marked as invalid. */
export function renderChartFence(source: string): string {
  const parsed = parseChart(source);
  if ("error" in parsed)
    return `<figure class="zmd-slides-chart" data-chart-error="${parsed.error}"><pre><code>${escapeXml(source)}</code></pre></figure>\n`;
  return `<figure class="zmd-slides-chart">${chartSvg(parsed.chart)}</figure>\n`;
}
