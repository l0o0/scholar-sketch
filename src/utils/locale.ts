import { config } from "../../package.json";
import { FluentMessageId } from "../../typings/i10n";

export { initLocale, getString, getLocaleID };

/**
 * Initialize locale data
 */
function initLocale() {
  const LocalizationCtor =
    typeof Localization === "undefined"
      ? ztoolkit.getGlobal("Localization")
      : Localization;
  const RegistryCtor =
    typeof L10nRegistry === "undefined"
      ? ztoolkit.getGlobal("L10nRegistry")
      : L10nRegistry;
  const FileSourceCtor =
    typeof L10nFileSource === "undefined"
      ? ztoolkit.getGlobal("L10nFileSource")
      : L10nFileSource;
  // Zotero's shared source can retain old Fluent files across addon reloads.
  // A private registry gives this addon a fresh source on every startup.
  const registry = new RegistryCtor();
  registry.registerSources([
    new FileSourceCtor(
      config.addonRef,
      "app",
      ["en-US", "zh-CN", "ru-RU", "ja-JP"],
      `${rootURI}locale/{locale}/`,
    ),
  ]);
  const l10n = new LocalizationCtor(
    [`${config.addonRef}-addon.ftl`],
    true,
    registry,
  );
  addon.data.locale = {
    current: l10n,
  };
  try {
    ztoolkit.log("[Bamboo][LocaleDebug] initialized", {
      resource: `${config.addonRef}-addon.ftl`,
      sample: l10n.formatMessagesSync([
        { id: `${config.addonRef}-more-document-info` },
      ])[0],
    });
  } catch (error) {
    ztoolkit.log("[Bamboo][LocaleDebug] probe-failed", error);
  }
}

/**
 * Get locale string, see https://firefox-source-docs.mozilla.org/l10n/fluent/tutorial.html#fluent-translation-list-ftl
 * @param localString ftl key
 * @param options.branch branch name
 * @param options.args args
 * @example
 * ```ftl
 * # addon.ftl
 * addon-static-example = This is default branch!
 *     .branch-example = This is a branch under addon-static-example!
 * addon-dynamic-example =
    { $count ->
        [one] I have { $count } apple
       *[other] I have { $count } apples
    }
 * ```
 * ```js
 * getString("addon-static-example"); // This is default branch!
 * getString("addon-static-example", { branch: "branch-example" }); // This is a branch under addon-static-example!
 * getString("addon-dynamic-example", { args: { count: 1 } }); // I have 1 apple
 * getString("addon-dynamic-example", { args: { count: 2 } }); // I have 2 apples
 * ```
 */
function getString(localString: FluentMessageId): string;
function getString(localString: FluentMessageId, branch: string): string;
function getString(
  localeString: FluentMessageId,
  options: { branch?: string | undefined; args?: Record<string, unknown> },
): string;
function getString(...inputs: any[]) {
  if (inputs.length === 1) {
    return _getString(inputs[0]);
  } else if (inputs.length === 2) {
    if (typeof inputs[1] === "string") {
      return _getString(inputs[0], { branch: inputs[1] });
    } else {
      return _getString(inputs[0], inputs[1]);
    }
  } else {
    throw new Error("Invalid arguments");
  }
}

interface Pattern {
  value: string | null;
  attributes: Array<{
    name: string;
    value: string;
  }> | null;
}

function _getString(
  localeString: FluentMessageId,
  options: { branch?: string | undefined; args?: Record<string, unknown> } = {},
): string {
  const localStringWithPrefix = `${config.addonRef}-${localeString}`;
  const { branch, args } = options;
  // `addon` may be absent (unit tests, or a call before onStartup): fall
  // back to the prefixed id instead of throwing.
  const addonRef =
    ((globalThis as { addon?: unknown }).addon as unknown) ||
    (typeof Zotero !== "undefined"
      ? (Zotero as unknown as Record<string, unknown>)[config.addonInstance]
      : undefined);
  const localeAddon = addonRef as
    | {
        data?: {
          locale?: {
            current?: {
              formatMessagesSync?: (
                messages: Array<{
                  id: string;
                  args?: Record<string, unknown>;
                }>,
              ) => Array<Pattern | undefined>;
            };
          };
        };
      }
    | undefined;
  const pattern = localeAddon?.data?.locale?.current?.formatMessagesSync?.([
    { id: localStringWithPrefix, args },
  ])?.[0];

  if (!pattern) {
    return localStringWithPrefix;
  }
  if (branch && pattern.attributes) {
    return (
      pattern.attributes.find((attr) => attr.name === branch)?.value ||
      localStringWithPrefix
    );
  } else {
    return pattern.value || localStringWithPrefix;
  }
}

function getLocaleID(id: FluentMessageId) {
  return `${config.addonRef}-${id}`;
}
