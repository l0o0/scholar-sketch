import { getPref, setPref } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { canonicalSlideStyleCss } from "./style-css";
import {
  defaultSlideStyleSettings,
  isSlideStyleSettings,
  type SlideStyleSettings,
} from "./style-settings";

type Listener = (settings: SlideStyleSettings) => void;
const listeners = new Set<Listener>();
export function readSlideStyleSettings(
  onInvalid?: () => void,
): SlideStyleSettings {
  const raw = getPref("slideStyles");
  if (raw) {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      // The settings page remains usable so the user can select a valid preset.
    }
    if (isSlideStyleSettings(value)) return value;
    onInvalid?.();
  }
  return defaultSlideStyleSettings();
}
export function writeSlideStyleSettings(settings: SlideStyleSettings): void {
  if (!isSlideStyleSettings(settings))
    throw new Error(getString("slides-style-invalid"));
  const serialized = JSON.stringify(settings);
  const raw = getPref("slideStyles");
  if (
    raw === serialized ||
    (!raw && serialized === JSON.stringify(defaultSlideStyleSettings()))
  )
    return;
  setPref("slideStyles", serialized);
  for (const listener of listeners) {
    try {
      listener(settings);
    } catch (error) {
      ztoolkit.log("Slide style settings listener failed", error);
    }
  }
}
export function watchSlideStyleSettings(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function saveLocalSlidePreset(name: string, css: string) {
  const settings = readSlideStyleSettings();
  if (settings.presets.length >= 32)
    throw new Error(getString("slides-style-limit"));
  const trimmed = name.trim();
  if (trimmed.length > 80)
    throw new Error(getString("slides-style-name-limit"));
  if (!trimmed) throw new Error(getString("settings-style-name-required"));
  const preset = {
    id:
      "custom-" +
      (typeof crypto !== "undefined"
        ? crypto
        : Zotero.getMainWindow().crypto
      ).randomUUID(),
    name: trimmed,
    css: canonicalSlideStyleCss(css),
  };
  settings.presets.push(preset);
  writeSlideStyleSettings(settings);
  return preset;
}
