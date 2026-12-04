export const PROSE_TOP_INSET = "24px";

// Both units refer to the available pane: the editor iframe viewport or the
// reader's page container. Keep space for the Live table handles at all widths.
export function proseSideInsets(unit: "vw" | "cqi") {
  return {
    left: `clamp(20px, calc(10${unit} - 16px), 34px)`,
    right: `clamp(20px, calc(10${unit} - 20px), 30px)`,
  };
}
