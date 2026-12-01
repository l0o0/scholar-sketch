import {
  inferAttachmentContentType,
  MAX_ATTACHMENT_BYTES,
  isSafeAttachmentDataUrl,
  isSafeImagePreview,
} from "../model/file-attachment";
import type {
  CanvasFileImportResult,
  CanvasFileImportInput,
  StoredCanvasFile,
} from "../model/protocol";
import { createImageThumbnail, createFileThumbnail } from "./image-thumbnail";

export const MAX_ATTACHMENT_BATCH_BYTES = 30 * 1024 * 1024;
export const MAX_TEXT_PREVIEW_CHARS = 2000;

export function canAcceptNativeFileTransfer(
  transfer: Pick<DataTransfer, "files" | "types">,
): boolean {
  const types = Array.from(transfer.types);
  if (!transfer.files.length && !types.includes("Files")) return false;
  return !types.some((type) => /zotero/i.test(type));
}

export function isEditingImportSessionCurrent(
  current: { nodeId: string; value: string; revision: number },
  expected: { nodeId: string; value: string; revision: number },
): boolean {
  return (
    current.nodeId === expected.nodeId &&
    current.value === expected.value &&
    current.revision === expected.revision
  );
}

const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
]);

export interface ImportedWhiteboardFile {
  title: string;
  contentType: string;
  size: number;
  fileData: string;
  preview?: string;
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
}

export type StoreCanvasFile = (
  files: CanvasFileImportInput[],
  accept: (results: CanvasFileImportResult[]) => boolean,
) => Promise<void>;

export function consumesNoteAttachmentSlot(file: File) {
  return (
    file.size > MAX_ATTACHMENT_BYTES ||
    !IMAGE_TYPES.has(inferAttachmentContentType(file.name, file.type))
  );
}
export type ImportedCanvasFile =
  | ImportedWhiteboardFile
  | (Omit<ImportedWhiteboardFile, "fileData"> & {
      fileData?: never;
    } & StoredCanvasFile);

/** Cards use thumbnails; opening a raster image must retain the original. */
export function originalImagePreview(
  image: string | undefined,
  fileData: string | undefined,
  contentType: string | undefined,
): string | undefined {
  if (
    (!contentType || contentType.trim().toLowerCase().startsWith("image/")) &&
    fileData &&
    isSafeImagePreview(fileData)
  )
    return fileData;
  return image && isSafeImagePreview(image) ? image : undefined;
}

export function importedImageMarkdown(file: ImportedCanvasFile): string {
  const title = file.title.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  if (
    "fileAsset" in file &&
    file.fileAsset &&
    IMAGE_TYPES.has(file.contentType)
  )
    return `![${title}](${file.fileAsset})`;
  if (
    !IMAGE_TYPES.has(file.contentType) ||
    !file.fileData?.startsWith(`data:${file.contentType};base64,`) ||
    !isSafeAttachmentDataUrl(file.fileData)
  )
    return "";
  return `![${title}](${file.fileData})`;
}

export interface FileImportFailure {
  title: string;
  reason: "too-large" | "batch-too-large" | "read-failed" | "parent-required";
  error?: unknown;
}

export interface FileImportResult<T = ImportedCanvasFile> {
  files: T[];
  failures: FileImportFailure[];
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("FileReader returned no data URL."));
    reader.onerror = () =>
      reject(reader.error ?? new Error("File read failed."));
    reader.readAsDataURL(file);
  });
}

function readText(file: Blob): Promise<string> {
  return typeof file.text === "function"
    ? file.text()
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () =>
          reject(reader.error ?? new Error("File read failed."));
        reader.readAsText(file);
      });
}

function isTextType(contentType: string, filename: string): boolean {
  return (
    contentType.startsWith("text/") ||
    /\.(?:md|markdown|txt|csv|json|xml|yaml|yml|log|html?|css|js|ts|tsx|jsx)$/i.test(
      filename,
    )
  );
}

function normalizeDataUrlMime(dataUrl: string, contentType: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0
    ? `data:${contentType};base64,${dataUrl.slice(comma + 1)}`
    : dataUrl;
}

export function importWhiteboardFiles(
  input: Iterable<File>,
): Promise<FileImportResult<ImportedWhiteboardFile>>;
export function importWhiteboardFiles(
  input: Iterable<File>,
  store: StoreCanvasFile | undefined,
  options?: { note?: boolean; accept?: (result: FileImportResult) => boolean },
): Promise<FileImportResult>;
export async function importWhiteboardFiles(
  input: Iterable<File>,
  store?: StoreCanvasFile,
  options: {
    note?: boolean;
    accept?: (result: FileImportResult) => boolean;
  } = {},
): Promise<FileImportResult> {
  const entries: CanvasFileImportInput[] = [];
  const metadata: Omit<ImportedWhiteboardFile, "fileData">[] = [];
  const files: ImportedCanvasFile[] = [];
  const failures: FileImportFailure[] = [];
  let batchBytes = 0;
  for (const file of input) {
    const title = file.name || "Untitled file";
    if (!store && file.size > MAX_ATTACHMENT_BYTES) {
      failures.push({ title, reason: "too-large" });
      continue;
    }
    if (!store && batchBytes + file.size > MAX_ATTACHMENT_BATCH_BYTES) {
      failures.push({ title, reason: "batch-too-large" });
      continue;
    }
    batchBytes += file.size;
    try {
      const contentType = inferAttachmentContentType(title, file.type);
      if (store) {
        const thumbnail =
          !options.note &&
          IMAGE_TYPES.has(contentType) &&
          file.size <= MAX_ATTACHMENT_BYTES
            ? await createFileThumbnail(file)
            : undefined;
        const preview = isTextType(contentType, title)
          ? (await readText(file.slice(0, MAX_TEXT_PREVIEW_CHARS * 4))).slice(
              0,
              MAX_TEXT_PREVIEW_CHARS,
            )
          : undefined;
        entries.push({
          file,
          ...(thumbnail?.blob ? { thumbnail: thumbnail.blob } : {}),
        });
        metadata.push({
          title,
          contentType,
          size: file.size,
          ...(preview !== undefined ? { preview } : {}),
          ...(thumbnail?.width
            ? { imageWidth: thumbnail.width, imageHeight: thumbnail.height }
            : {}),
        });
        continue;
      }
      const fileData = normalizeDataUrlMime(
        await readAsDataUrl(file),
        contentType,
      );
      const result: ImportedWhiteboardFile = {
        title,
        contentType,
        size: file.size,
        fileData,
      };
      if (isTextType(contentType, title)) {
        result.preview = (await readText(file)).slice(
          0,
          MAX_TEXT_PREVIEW_CHARS,
        );
      }
      if (!options.note && IMAGE_TYPES.has(contentType)) {
        const dimensions = await createImageThumbnail(fileData);
        if (dimensions.width) result.imageWidth = dimensions.width;
        if (dimensions.height) result.imageHeight = dimensions.height;
        if (dimensions.image) result.image = dimensions.image;
      }
      files.push(result);
    } catch (error) {
      failures.push({ title, reason: "read-failed", error });
    }
  }
  const result = { files, failures };
  if (store && entries.length) {
    await store(entries, (results) => {
      if (results.length !== entries.length) return false;
      for (const [i, location] of results.entries()) {
        const entry = metadata[i]!;
        if ("error" in location)
          failures.push({
            title: entry.title,
            reason:
              location.error === "parent-required"
                ? "parent-required"
                : "read-failed",
          });
        else files.push({ ...entry, ...location });
      }
      return options.accept?.(result) ?? true;
    });
  } else options.accept?.(result);
  return result;
}

export function fileImportFailureMessage(
  failure: FileImportFailure,
  labels: {
    fileTooLarge: string;
    fileImportFailed: string;
    parentRequired?: string;
  },
): string {
  if (failure.reason === "parent-required")
    return `${failure.title}: ${labels.parentRequired ?? labels.fileImportFailed}`;
  return failure.reason === "too-large" || failure.reason === "batch-too-large"
    ? `${failure.title}: ${labels.fileTooLarge}`
    : `${failure.title}: ${labels.fileImportFailed}`;
}
