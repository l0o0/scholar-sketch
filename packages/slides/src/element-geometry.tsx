import type { SlidesMessages } from "./locale";
import { useState } from "react";
import { PAGE_H, PAGE_W, type Box } from "./free-geometry";

function Dimension({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        step="any"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          const next = e.target.valueAsNumber;
          if (
            e.target.validity.valid &&
            Number.isFinite(next) &&
            next !== value
          )
            onChange(next);
          setDraft(undefined);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
            e.currentTarget.blur();
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape" && draft !== undefined) {
            e.preventDefault();
            e.stopPropagation();
            setDraft(undefined);
          }
        }}
      />
    </label>
  );
}

export function ElementGeometry({
  box,
  line,
  msg,
  onChange,
}: {
  box: Box;
  line: boolean;
  msg: SlidesMessages;
  onChange(box: Box): void;
}) {
  return (
    <fieldset className="slides-geometry">
      <legend>{msg.positionAndSize}</legend>
      {(
        [
          ["x", "X", 0, PAGE_W - box.width],
          ["y", "Y", 0, PAGE_H - box.height],
          ["width", msg.width, line ? 0 : 1, PAGE_W - box.x],
          ["height", msg.height, line ? 0 : 1, PAGE_H - box.y],
        ] as const
      ).map(([key, label, min, max]) => (
        <Dimension
          key={key}
          label={label}
          value={box[key]}
          min={min}
          max={max}
          onChange={(value) => onChange({ ...box, [key]: value })}
        />
      ))}
    </fieldset>
  );
}
