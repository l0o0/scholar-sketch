import type { Slide } from "../../../src/modules/slides/schema";
import { slideStepCount } from "../../../src/modules/slides/page-render";

export interface BuildPosition {
  index: number;
  shown: number;
}

/**
 * Next presentation position for a click. Within a slide, reveal or hide one
 * build step; at either end move to the adjacent slide. Moving back lands on
 * the previous slide's final state, as presentation software does.
 */
export function moveBuild(
  slides: readonly Slide[],
  { index, shown }: BuildPosition,
  delta: 1 | -1,
): BuildPosition | null {
  const total = slideStepCount(slides[index]);
  if (delta > 0 && shown < total) return { index, shown: shown + 1 };
  if (delta < 0 && shown > 0) return { index, shown: shown - 1 };
  const target = slides[index + delta];
  if (!target) return null;
  return {
    index: index + delta,
    shown: delta < 0 ? slideStepCount(target) : 0,
  };
}
