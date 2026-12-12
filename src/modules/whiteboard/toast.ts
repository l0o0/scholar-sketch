export function toast(message: string, type: "success" | "fail" = "fail") {
  new ztoolkit.ProgressWindow(addon.data.config.addonName)
    .createLine({ text: message, type })
    .show();
}
