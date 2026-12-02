import type { ChartBlock, ChartPoint } from "./schema";

export function chartPointText(block: ChartBlock, point: ChartPoint): string {
  return [
    point.label ?? point.id,
    ...(point.x === undefined ? [] : [`${block.xLabel ?? "X"}: ${point.x}`]),
    `${block.yLabel ?? "Y"}: ${point.y}`,
  ].join(" · ");
}

function axis(values: number[], includeZero: boolean) {
  const low = Math.min(...values, ...(includeZero ? [0] : []));
  const high = Math.max(...values, ...(includeZero ? [0] : []));
  if (low === high) {
    return {
      project: (value: number) => (value === low ? 0.5 : 0),
      at: () => low,
    };
  }
  // Scale before subtracting so even opposite finite extrema keep a finite span.
  const scale = Math.max(Math.abs(low), Math.abs(high));
  const min = low / scale;
  const max = high / scale;
  const span = max - min;
  return {
    project: (value: number) => (value / scale - min) / span,
    at: (position: number) => (min * (1 - position) + max * position) * scale,
  };
}

export function chartGeometry(block: ChartBlock) {
  const bars = block.chartType === "bar";
  const horizontal = axis(
    block.points.map(({ x }) => x ?? 0),
    false,
  );
  const vertical = axis(
    block.points.map(({ y }) => y),
    bars,
  );
  return {
    points: block.points.map((point, index) => ({
      point,
      x: bars
        ? (index + 0.5) / block.points.length
        : horizontal.project(point.x!),
      y: 1 - vertical.project(point.y),
    })),
    baseline: bars ? 1 - vertical.project(0) : 1,
    xAt: bars ? undefined : horizontal.at,
    yAt: (position: number) => vertical.at(1 - position),
  };
}
