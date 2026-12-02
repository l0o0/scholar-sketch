export const SLIDES_MIME_TYPE = "application/vnd.scholar-sketch.slides+json";

export function isSlidesAttachment(item: Zotero.Item): boolean {
  return Boolean(
    item?.isAttachment?.() &&
    !item.deleted &&
    item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_LINKED_URL &&
    (item.attachmentContentType === SLIDES_MIME_TYPE ||
      item.attachmentFilename?.toLowerCase().endsWith(".slides.json")),
  );
}
