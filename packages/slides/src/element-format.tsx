import type { SlidesMessages } from "./locale";
import { useRef, useState } from "react";
import { ColorPicker } from "../../whiteboard/src/chrome/ColorPicker";
import { colorPalette } from "../../whiteboard/src/chrome/color";
import { StyleMenu, StyleOption } from "../../whiteboard/src/chrome/StyleMenu";
import {
  IconBold,
  IconOpacity,
  IconStrokeWeight,
  IconStrokePreview,
} from "../../whiteboard/src/whiteboard/icons";
import { slideFontFamilies } from "../../../src/modules/slides/visuals";
import type {
  SlideBlock,
  SlideOverlay,
  OverlayStyle,
} from "../../../src/modules/slides/schema";
import { sid } from "./editor-state";
type Labels = keyof SlidesMessages;
const fontLabels: Record<(typeof slideFontFamilies)[number], Labels> = {
  "sans-serif": "sansSerif",
  serif: "serif",
  monospace: "monospace",
} as const;
const strokeWidths = [1, 2, 3, 4, 6, 8] as const;
const radii = [0, 4, 8, 16] as const;
function ElementColorControl(props: {
  target: "color" | "stroke" | "fill";
  inline?: boolean;
  value?: string;
  defaultColor: string;
  msg: SlidesMessages;
  onChange: (color?: string, group?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const colorGesture = useRef<string | undefined>(undefined);
  const { target, msg } = props;
  const value = props.value ?? props.defaultColor;
  const title =
    target === "fill"
      ? msg.fill
      : target === "stroke"
        ? msg.strokeColor
        : msg.textColor;
  const swatch = (
    <span
      aria-hidden="true"
      className={`zmd-board-color-swatch slides-free-color-sample is-${target}${value === "transparent" ? " is-transparent" : ""}`}
      style={
        target === "stroke"
          ? { borderColor: value }
          : { backgroundColor: value }
      }
    />
  );
  const icon =
    target === "color" ? (
      <span aria-hidden="true" className="slides-free-color-letter">
        A{swatch}
      </span>
    ) : (
      swatch
    );
  const picker = (
    <ColorPicker
      compact
      title={title}
      labels={{
        commonColors: msg.commonColors,
        transparent: msg.transparent,
        resetColor: msg.resetColor,
        customColor: msg.customColor,
        opacity: msg.opacity,
      }}
      color={value}
      defaultColor={props.defaultColor}
      presets={colorPalette(target === "fill")}
      allowTransparent={target === "fill"}
      onChange={(color) => {
        colorGesture.current ??= sid();
        props.onChange(color, colorGesture.current);
      }}
      onChangeEnd={() => {
        colorGesture.current = undefined;
      }}
      onReset={() => props.onChange(undefined)}
    />
  );
  if (props.inline)
    return (
      <details
        className="slides-free-panel-color"
        onKeyDown={(event) => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}
        onToggle={() => {
          colorGesture.current = undefined;
        }}
      >
        <summary className="zmd-editor-tool">
          {icon}
          {title}
        </summary>
        {picker}
      </details>
    );
  return (
    <StyleMenu
      label={title}
      kind="color"
      colorTarget={target}
      open={open}
      onOpenChange={(next) => {
        colorGesture.current = undefined;
        setOpen(next);
      }}
      icon={icon}
    >
      {picker}
    </StyleMenu>
  );
}

interface FormatProps {
  kind: SlideBlock["type"] | SlideOverlay["type"];
  textBox: boolean;
  style: OverlayStyle;
  editFont: number;
  bold: boolean;
  textColor?: string;
  ink: string;
  accent: string;
  updateStyle(patch: OverlayStyle, group?: string): void;
  panel?: boolean;
  msg: SlidesMessages;
}
export function ElementFormat({
  kind,
  textBox,
  style,
  editFont,
  bold,
  textColor,
  ink,
  accent,
  updateStyle,
  panel,
  msg,
}: FormatProps) {
  const [strokeMenu, setStrokeMenu] = useState(false);
  const hasText = kind === "text" || kind === "heading";
  const hasStroke =
    kind === "rect" ||
    kind === "ellipse" ||
    kind === "arrow" ||
    kind === "line";
  const muted = style.opacity === 0.5;
  return (
    <>
      {hasText && panel && (
        <label className="slides-property-row">
          {msg.fontFamily}
          <select
            value={style.fontFamily ?? ""}
            onChange={(event) =>
              updateStyle({
                fontFamily: slideFontFamilies.find(
                  (font) => font === event.target.value,
                ),
              })
            }
          >
            <option value="">{msg.themeFont}</option>
            {slideFontFamilies.map((font) => (
              <option key={font} value={font}>
                {msg[fontLabels[font]]}
              </option>
            ))}
          </select>
        </label>
      )}
      {hasText && (
        <>
          <label
            className={panel ? "slides-property-row" : "zmd-board-style-group"}
          >
            {panel && msg.fontSize}
            <select
              value={editFont}
              title={msg.fontSize}
              aria-label={msg.fontSize}
              onChange={(e) => updateStyle({ fontSize: +e.target.value })}
            >
              {[...new Set([16, 20, 24, 28, 32, 40, 48, 64, 80, editFont])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n}>{n}</option>
                ))}
            </select>
          </label>
          <button
            type="button"
            title={msg.bold}
            aria-label={msg.bold}
            aria-pressed={bold}
            className={bold ? "is-active" : undefined}
            onClick={() => updateStyle({ fontWeight: bold ? 400 : 700 })}
          >
            <IconBold />
            {panel && msg.bold}
          </button>
        </>
      )}
      {(hasText || hasStroke) && (
        <>
          <ElementColorControl
            inline={panel}
            key={hasStroke ? "stroke" : "color"}
            target={hasStroke ? "stroke" : "color"}
            value={hasStroke ? style.stroke : (style.color ?? textColor)}
            defaultColor={hasStroke ? accent : ink}
            msg={msg}
            onChange={(value, group) =>
              updateStyle(
                hasStroke ? { stroke: value } : { color: value },
                group,
              )
            }
          />
          {hasStroke &&
            (panel ? (
              <label className="slides-property-row">
                {msg.strokeWidth}
                <select
                  value={style.strokeWidth ?? 3}
                  onChange={(event) =>
                    updateStyle({
                      strokeWidth: strokeWidths[event.target.selectedIndex],
                    })
                  }
                >
                  {strokeWidths.map((n) => (
                    <option key={n} value={n}>
                      {n} px
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <StyleMenu
                label={msg.strokeWidth}
                icon={<IconStrokeWeight />}
                open={strokeMenu}
                onOpenChange={setStrokeMenu}
              >
                {strokeWidths.map((width) => (
                  <StyleOption
                    key={width}
                    label={`${width} px`}
                    selected={(style.strokeWidth ?? 3) === width}
                    onClick={() => updateStyle({ strokeWidth: width })}
                  >
                    <IconStrokePreview width={width} />
                    {width} px
                  </StyleOption>
                ))}
              </StyleMenu>
            ))}
          {(kind === "rect" || kind === "ellipse" || (panel && textBox)) && (
            <ElementColorControl
              inline={panel}
              target="fill"
              value={style.fill}
              defaultColor="transparent"
              msg={msg}
              onChange={(fill, group) => updateStyle({ fill }, group)}
            />
          )}
          {panel && kind === "rect" && (
            <label className="slides-property-row">
              {msg.cornerRadius}
              <select
                value={style.radius ?? 0}
                onChange={(event) =>
                  updateStyle({ radius: radii[event.target.selectedIndex] })
                }
              >
                {radii.map((n) => (
                  <option key={n} value={n}>
                    {n} px
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            title={msg.mute}
            aria-label={msg.mute}
            aria-pressed={muted}
            className={muted ? "is-active" : undefined}
            onClick={() => updateStyle({ opacity: muted ? 1 : 0.5 })}
          >
            <IconOpacity />
            {panel && msg.mute}
          </button>
        </>
      )}
    </>
  );
}
