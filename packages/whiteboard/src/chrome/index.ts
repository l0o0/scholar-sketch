// Public chrome controls that the slides package reuses. Other whiteboard
// modules stay internal; slides import only from this entry and controls.css.
export * from "../whiteboard/icons";
export { ColorPicker } from "./ColorPicker";
export { colorPalette } from "./color";
export { StyleMenu, StyleOption } from "./StyleMenu";
export { useFloatingStyleBar } from "./FloatingStyleBar";
export { AgentPointerIcon } from "./AgentPointer";
