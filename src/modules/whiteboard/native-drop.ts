import type { NativeAcademicDropResolution } from "./editor";
import type { AcademicDropSourceRef } from "./protocol";

type ZoteroDragTransfer = Pick<DataTransfer, "types" | "getData">;

const ZOTERO_DRAG_PRECEDENCE = [
  "zotero/collection",
  "zotero/annotation",
  "zotero/item",
  "zotero/search",
] as const;

function primaryZoteroDragType(transfer: ZoteroDragTransfer) {
  const types = Array.from(transfer.types ?? []);
  return ZOTERO_DRAG_PRECEDENCE.find((type) => types.includes(type));
}

export function parseDroppedItemIDs(transfer: ZoteroDragTransfer): number[] {
  return readDroppedItemIDs(transfer).itemIDs;
}

function readDroppedItemIDs(transfer: ZoteroDragTransfer): {
  itemIDs: number[];
  diagnostic?: string;
} {
  if (primaryZoteroDragType(transfer) !== "zotero/item") {
    return { itemIDs: [] };
  }
  let payload: string;
  try {
    payload = transfer.getData("zotero/item").trim();
  } catch (error) {
    return {
      itemIDs: [],
      diagnostic: error instanceof Error ? error.message : String(error),
    };
  }
  if (!payload || !/^\d+(?:\s*,\s*\d+)*$/.test(payload)) {
    return { itemIDs: [] };
  }
  const ids = payload.split(",").map((value) => Number(value.trim()));
  return {
    itemIDs: ids.every((id) => Number.isSafeInteger(id) && id > 0) ? ids : [],
  };
}

interface AcademicDropResolverDependencies {
  userLibraryID: number;
  getItem(itemID: number): Zotero.Item | null;
  getByLibraryAndKey(libraryID: number, key: string): Zotero.Item | null;
  getLibrary(
    libraryID: number,
  ): { libraryType: string; groupID?: number } | null;
}

function droppedLibrary(
  libraryID: number,
  dependencies: AcademicDropResolverDependencies,
): AcademicDropSourceRef["library"] | null {
  if (libraryID === dependencies.userLibraryID) return { type: "user" };
  const library = dependencies.getLibrary(libraryID);
  return library?.libraryType === "group" && typeof library.groupID === "number"
    ? { type: "group", groupID: library.groupID }
    : null;
}

function resolveDroppedAnnotations(
  transfer: ZoteroDragTransfer,
  dependencies: AcademicDropResolverDependencies,
): NativeAcademicDropResolution {
  const records: unknown = JSON.parse(transfer.getData("zotero/annotation"));
  if (!Array.isArray(records) || !records.length)
    return { status: "rejected", code: "drop-malformed" };
  // Direct Reader selections have no annotation key. Their separate transfer
  // path preserves the text and region as a Markdown-backed note.
  if (
    records.every(
      (record) =>
        record && typeof record === "object" && record.id === undefined,
    )
  )
    return { status: "ignored" };
  const sources: AcademicDropSourceRef[] = [];
  for (const record of records) {
    if (
      !record ||
      typeof record !== "object" ||
      typeof record.id !== "string" ||
      !record.id ||
      !Number.isSafeInteger(record.attachmentItemID) ||
      record.attachmentItemID <= 0
    )
      return { status: "rejected", code: "drop-malformed" };
    const attachment = dependencies.getItem(record.attachmentItemID);
    if (!attachment?.isAttachment() || !attachment.key)
      return { status: "rejected", code: "drop-malformed" };
    const annotation = dependencies.getByLibraryAndKey(
      attachment.libraryID,
      record.id,
    );
    if (
      !annotation?.isAnnotation() ||
      annotation.key !== record.id ||
      annotation.libraryID !== attachment.libraryID ||
      annotation.parentItem?.id !== attachment.id ||
      annotation.parentItem?.key !== attachment.key
    )
      return { status: "rejected", code: "drop-malformed" };
    const library = droppedLibrary(attachment.libraryID, dependencies);
    if (!library) return { status: "rejected", code: "drop-unsupported" };
    const parent = attachment.parentItem;
    if (
      parent &&
      (!parent.isRegularItem() || parent.libraryID !== attachment.libraryID)
    )
      return { status: "rejected", code: "drop-malformed" };
    sources.push({
      library,
      ...(parent ? { itemKey: parent.key } : {}),
      attachmentKey: attachment.key,
      annotationKey: annotation.key,
    });
  }
  return { status: "accepted", sources };
}

export function resolveNativeAcademicDrop(
  transfer: ZoteroDragTransfer,
  dependencies: AcademicDropResolverDependencies = {
    userLibraryID: Zotero.Libraries.userLibraryID,
    getItem: (itemID) => Zotero.Items.get(itemID) || null,
    getByLibraryAndKey: (libraryID, key) =>
      Zotero.Items.getByLibraryAndKey(libraryID, key) || null,
    getLibrary: (libraryID) => Zotero.Libraries.get(libraryID) || null,
  },
): NativeAcademicDropResolution {
  const type = primaryZoteroDragType(transfer);
  if (!type) return { status: "ignored" };
  if (type === "zotero/annotation") {
    try {
      return resolveDroppedAnnotations(transfer, dependencies);
    } catch (error) {
      return {
        status: "rejected",
        code: "drop-malformed",
        diagnostic:
          error instanceof SyntaxError
            ? "Invalid Zotero annotation JSON."
            : error instanceof Error
              ? error.message
              : String(error),
      };
    }
  }
  if (type !== "zotero/item") {
    return { status: "rejected", code: "drop-unsupported" };
  }
  const parsed = readDroppedItemIDs(transfer);
  const itemIDs = parsed.itemIDs;
  if (!itemIDs.length) {
    return {
      status: "rejected",
      code: "drop-malformed",
      ...(parsed.diagnostic ? { diagnostic: parsed.diagnostic } : {}),
    };
  }
  const sources: AcademicDropSourceRef[] = [];
  try {
    for (const itemID of itemIDs) {
      const item = dependencies.getItem(itemID);
      if (!item?.key) {
        return { status: "rejected", code: "drop-malformed" };
      }
      const library = droppedLibrary(item.libraryID, dependencies);
      if (!library) {
        return { status: "rejected", code: "drop-unsupported" };
      }
      const isAttachment = item.isAttachment?.() ?? false;
      const isRegular = item.isRegularItem?.() ?? !isAttachment;
      if (isAttachment) {
        sources.push({ library, attachmentKey: item.key });
        continue;
      }
      if (isRegular) sources.push({ library, itemKey: item.key });
      else return { status: "rejected", code: "drop-unsupported" };
    }
  } catch (error) {
    return {
      status: "rejected",
      code: "drop-malformed",
      diagnostic: error instanceof Error ? error.message : String(error),
    };
  }
  return { status: "accepted", sources };
}
