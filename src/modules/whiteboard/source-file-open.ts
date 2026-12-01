import { getString } from "../../utils/locale";
import { createZoteroSourceGateway } from "./source-gateway";

/** Only the native host can prompt before exporting an inert executable attachment. */
export function createWhiteboardSourceGateway() {
  return createZoteroSourceGateway(undefined, async (attachment) => {
    const path = await attachment.getFilePathAsync();
    if (!path || !(await IOUtils.exists(path)))
      throw new Error(getString("whiteboard-file-unavailable"));
    const destination = await new ztoolkit.FilePicker(
      getString("whiteboard-file-open"),
      "save",
      [[getString("whiteboard-file-generic"), "*.*"]],
      attachment.attachmentFilename,
      Zotero.getMainWindow(),
    ).open();
    if (destination) await IOUtils.copy(path, destination);
  });
}
