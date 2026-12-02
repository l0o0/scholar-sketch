import { getString } from "../../utils/locale";
import type { FluentMessageId } from "../../../typings/i10n";

type Key = Extract<FluentMessageId, `artifact-${string}`>;
type Label = Key extends infer K
  ? K extends `artifact-${infer S}`
    ? S
    : never
  : never;

export function artifactString(
  label: Label,
  args?: Record<string, unknown>,
): string {
  return args
    ? getString(`artifact-${label}`, { args })
    : getString(`artifact-${label}`);
}
