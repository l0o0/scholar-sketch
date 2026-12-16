import {
  canvasAssetReferences,
  canvasMarkdownImages,
} from "../../../packages/whiteboard/src/model/asset-references";
import { createStoredImageThumbnail } from "../../../packages/whiteboard/src/whiteboard/image-thumbnail";
import {
  decodeAttachmentDataUrl,
  inferAttachmentContentType,
  isSafeImagePreview,
  isWhiteboardAssetPath,
  MAX_ATTACHMENT_BYTES,
} from "../../../packages/whiteboard/src/model/file-attachment";
import {
  markAttachmentForUpload,
  withAttachmentWrite,
} from "../attachment-sync";
import {
  hasOpaqueCanvasNode,
  parseStoredCanvas,
} from "../../../packages/whiteboard/src/model/canvas-file";
import { digest, libraryRef } from "../research-package/repository";
import { requiresExplicitSave, safeEmbeddedFilename } from "./embedded-file";
import {
  parseCanvasDocument,
  type AttachmentSource,
  type CanvasDocument,
} from "./snapshot";

interface CanvasFileBytes {
  title: string;
  contentType: string;
  bytes: Uint8Array<ArrayBuffer>;
}

type CanvasFileInput =
  | CanvasFileBytes
  | { title: string; contentType: string; path: string; size: number };

type OriginalFile =
  | { fileAsset: string; source?: never }
  | { fileAsset?: never; source: AttachmentSource };

export interface CanvasResourceStore {
  file(input: CanvasFileInput): Promise<OriginalFile>;
  thumbnail(input: CanvasFileBytes): Promise<string>;
  copyAsset(reference: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
}

// The compatibility release preserves external resources while new writes
// retain embedded content. The migration implementation stays testable directly.
export const writeExternalCanvasAssets =
  typeof __writeExternalCanvasAssets__ === "undefined" ||
  __writeExternalCanvasAssets__;

export function canMigrateCanvasAssets(item: Zotero.Item): boolean {
  if (
    item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE ||
    !item.isEditable?.() ||
    item.deleted ||
    [1, 4, 5, "to_download", "force_download", "in_conflict"].includes(
      item.attachmentSyncState as number | string,
    )
  )
    return false;
  const library = Zotero.Libraries.get(item.libraryID);
  return Boolean(library && library.editable && library.filesEditable);
}

function parentRequired(): Error {
  return Object.assign(
    new Error(
      "Move the whiteboard under a regular Zotero item before importing this file.",
    ),
    { code: "CANVAS_ASSET_PARENT_REQUIRED" },
  );
}

function isLibraryFile(input: CanvasFileInput): boolean {
  const { title, contentType } = input;
  const size = "path" in input ? input.size : input.bytes.byteLength;
  return (
    size > MAX_ATTACHMENT_BYTES ||
    /\.(?:pdf|epub|doc[xm]?|xls[xmb]?|ppt[xm]?|od[pts]|rtf)$/i.test(title) ||
    /^(?:application\/(?:pdf|epub\+zip|msword|rtf|vnd\.(?:ms-(?:word|excel|powerpoint)|openxmlformats-officedocument|oasis\.opendocument)\b))/i.test(
      contentType,
    )
  );
}

function extension(input: CanvasFileInput): string {
  return (
    /\.([a-z0-9]{1,12})$/i
      .exec(safeEmbeddedFilename(input.title, input.contentType))?.[1]
      .toLowerCase() ?? "bin"
  );
}

async function verifyFile(path: string, size: number, hash: string) {
  if (Zotero.File.pathToFile(path).isSymlink())
    throw new Error("Canvas resource is a symbolic link");
  const stat = await IOUtils.stat(path);
  if (
    stat.type !== "regular" ||
    stat.size !== size ||
    (await IOUtils.computeHexDigest(path, "sha256")) !== hash
  )
    throw new Error("Canvas resource does not match its original bytes");
}

function requireDirectory(path: string) {
  const directory = Zotero.File.pathToFile(path);
  if (directory.isSymlink() || !directory.isDirectory())
    throw new Error("Canvas storage is not a regular directory");
}

async function withResources<T>(
  item: Zotero.Item,
  path: string,
  operation: (store: CanvasResourceStore) => Promise<T>,
  takeFinish?: (finish: (keep: boolean) => Promise<void>) => void,
): Promise<T> {
  if (!canMigrateCanvasAssets(item))
    throw new Error(
      "Canvas resources cannot be changed in the current library or sync state",
    );
  const root = Zotero.Attachments.getStorageDirectory(item).path;
  if (
    PathUtils.parent(path) !== root ||
    Zotero.File.pathToFile(path).isSymlink()
  )
    throw new Error("Canvas is outside its attachment directory");
  requireDirectory(root);
  const assets = PathUtils.join(root, "assets");
  let stage: string | undefined;
  let ownedAssetsMarker: string | undefined;
  const prepareRollback = async () => {
    stage ??= await IOUtils.createUniqueDirectory(root, ".canvas-rollback-");
    return stage;
  };
  const createdFiles: Array<{
    path: string;
    reference: string;
    size: number;
    hash: string;
  }> = [];
  const importedItems: Zotero.Item[] = [];
  // An original placed twice in one edit can refer to a single library attachment.
  const imports = new Map<string, AttachmentSource>();

  async function publish(
    reference: string,
    bytes: Uint8Array<ArrayBuffer>,
    hash: string,
  ) {
    const name = reference.slice("assets/".length);
    const target = PathUtils.join(assets, name);
    if (!(await IOUtils.exists(assets))) {
      const staging = await prepareRollback();
      const preparedAssets = PathUtils.join(staging, "new-assets");
      await IOUtils.makeDirectory(preparedAssets, { ignoreExisting: false });
      const marker = PathUtils.filename(staging);
      await IOUtils.makeDirectory(PathUtils.join(preparedAssets, marker), {
        ignoreExisting: false,
      });
      await IOUtils.move(preparedAssets, assets, { noOverwrite: true });
      ownedAssetsMarker = marker;
    }
    requireDirectory(assets);
    if (!(await IOUtils.exists(target))) {
      const staging = await prepareRollback();
      const prepared = PathUtils.join(staging, name);
      await IOUtils.write(prepared, bytes, { mode: "create", flush: true });
      await IOUtils.move(prepared, target, { noOverwrite: true });
      createdFiles.push({ path: target, reference, size: bytes.length, hash });
    }
    await verifyFile(target, bytes.length, hash);
  }
  async function localFile(input: CanvasFileBytes) {
    if (input.bytes.length > MAX_ATTACHMENT_BYTES)
      throw new Error("Canvas asset exceeds the file size limit");
    const hash = await digest(input.bytes);
    const reference = `assets/f-${hash}.${extension(input)}`;
    await publish(reference, input.bytes, hash);
    return reference;
  }

  const store: CanvasResourceStore = {
    async file(input) {
      input = {
        ...input,
        contentType: inferAttachmentContentType(input.title, input.contentType),
      };
      const size = "path" in input ? input.size : input.bytes.byteLength;
      if ("path" in input) {
        if (Zotero.File.pathToFile(input.path).isSymlink())
          throw new Error("Source file is a symbolic link");
        const info = await IOUtils.stat(input.path);
        if (info.type !== "regular" || size !== info.size)
          throw new Error("Source file size changed");
      }
      if (!isLibraryFile(input)) {
        const bytes =
          "path" in input
            ? new Uint8Array(
                await IOUtils.read(input.path, {
                  maxBytes: MAX_ATTACHMENT_BYTES + 1,
                }),
              )
            : input.bytes;
        if (size !== bytes.length) throw new Error("Source file size changed");
        return { fileAsset: await localFile({ ...input, bytes }) };
      }
      const parent = item.parentItem;
      if (
        !parent ||
        !parent.isRegularItem() ||
        parent.deleted ||
        !parent.isEditable()
      )
        throw parentRequired();
      const hash =
        "path" in input
          ? await IOUtils.computeHexDigest(input.path, "sha256")
          : await digest(input.bytes);
      const inert = requiresExplicitSave(input.title, input.contentType);
      const suggested = safeEmbeddedFilename(input.title, input.contentType);
      const filename = inert
        ? suggested.replace(/(?:\.[^.]+)?$/, ".bin")
        : suggested;
      const id = hash + "." + extension(input);
      const known = imports.get(id);
      if (known) return { source: known };
      let staging: string | undefined;
      try {
        let file: string;
        if ("path" in input && PathUtils.filename(input.path) === filename)
          file = input.path;
        else {
          staging = await IOUtils.createUniqueDirectory(
            Zotero.getTempDirectory().path,
            "scholar-canvas-import",
          );
          file = PathUtils.join(staging, filename);
          if ("path" in input)
            await IOUtils.copy(input.path, file, { noOverwrite: true });
          else
            await IOUtils.write(file, input.bytes, {
              mode: "create",
              flush: true,
            });
        }
        await prepareRollback();
        const imported = await Zotero.Attachments.importFromFile({
          file,
          title: input.title,
          parentItemID: parent.id,
          contentType: inert ? "application/octet-stream" : input.contentType,
        });
        if (!imported?.id)
          throw new Error("Zotero did not import the canvas attachment");
        importedItems.push(imported);
        const importedPath = await imported.getFilePathAsync();
        if (!importedPath)
          throw new Error("Imported canvas attachment is unavailable");
        await verifyFile(importedPath, size, hash);
        const source = {
          library: libraryRef(item.libraryID),
          attachmentKey: imported.key,
        };
        imports.set(id, source);
        return { source };
      } finally {
        if (staging) await IOUtils.remove(staging, { recursive: true });
      }
    },
    thumbnail: localFile,
    async copyAsset(reference, bytes) {
      if (
        !isWhiteboardAssetPath(reference) ||
        bytes.byteLength > MAX_ATTACHMENT_BYTES
      )
        throw new Error("Invalid canvas resource");
      const hash = await digest(bytes);
      if (!reference.startsWith(`assets/f-${hash}.`))
        throw new Error("Source canvas resource checksum mismatch");
      await publish(reference, bytes, hash);
    },
  };
  async function finish(keep: boolean) {
    if (!stage) return;
    let retainStage = false;
    try {
      if (keep || !(await IOUtils.exists(stage))) return;
      requireDirectory(root);
      requireDirectory(stage);
      if (Zotero.File.pathToFile(path).isSymlink()) return;
      const source = String(await Zotero.File.getContentsAsync(path));
      const parsed = parseStoredCanvas(source);
      if (
        parsed.issues.length ||
        parsed.document.nodes.some(hasOpaqueCanvasNode)
      )
        return;
      const references = new Set(canvasAssetReferences(parsed.document));
      const serialized = JSON.stringify(JSON.parse(source));
      const unchanged = async () => {
        try {
          return (
            !Zotero.File.pathToFile(path).isSymlink() &&
            String(await Zotero.File.getContentsAsync(path)) === source
          );
        } catch {
          // An unreadable manifest cannot authorize removing prepared files.
          return false;
        }
      };
      for (const owned of importedItems) {
        if (serialized.includes(owned.key)) continue;
        if (!(await unchanged()) || !(await IOUtils.exists(stage))) return;
        await owned.eraseTx();
      }
      for (const file of createdFiles) {
        if (references.has(file.reference)) continue;
        requireDirectory(assets);
        if (!(await IOUtils.exists(file.path))) continue;
        await verifyFile(file.path, file.size, file.hash);
        if (!(await unchanged())) return;
        // The random destination disappears with the package. In that case
        // this atomic move cannot remove a file from the replacement package.
        const moved = PathUtils.join(stage, PathUtils.filename(file.path));
        await IOUtils.move(file.path, moved, { noOverwrite: true });
        retainStage = true;
        const movedIsOwned = await verifyFile(moved, file.size, file.hash).then(
          () => true,
          () => false,
        );
        if (!movedIsOwned || !(await unchanged()))
          await IOUtils.move(moved, file.path, { noOverwrite: true });
        retainStage = false;
      }
      if (
        ownedAssetsMarker &&
        (await IOUtils.exists(PathUtils.join(assets, ownedAssetsMarker))) &&
        (await IOUtils.getChildren(assets)).length === 1 &&
        (await unchanged())
      ) {
        requireDirectory(assets);
        const moved = PathUtils.join(stage, "empty-assets");
        await IOUtils.move(assets, moved, { noOverwrite: true });
        retainStage = true;
        // A concurrent replacement of assets alone can keep the package's
        // rollback directory. Inspect what actually moved before discarding it.
        const children = await IOUtils.getChildren(moved);
        if (
          children.length !== 1 ||
          PathUtils.filename(children[0]) !== ownedAssetsMarker ||
          !(await unchanged())
        )
          await IOUtils.move(moved, assets, { noOverwrite: true });
        retainStage = false;
      }
    } catch (error) {
      ztoolkit.log("Could not safely roll back Canvas resources", error);
    } finally {
      if (ownedAssetsMarker) {
        try {
          if (await IOUtils.exists(assets)) {
            requireDirectory(root);
            requireDirectory(assets);
            await IOUtils.remove(PathUtils.join(assets, ownedAssetsMarker), {
              ignoreAbsent: true,
            });
          }
        } catch (error) {
          ztoolkit.log("Could not remove Canvas directory marker", error);
        }
      }
      if (!retainStage)
        await IOUtils.remove(stage, {
          recursive: true,
          ignoreAbsent: true,
        }).catch((error) =>
          ztoolkit.log("Could not remove Canvas rollback directory", error),
        );
    }
  }
  try {
    const result = await operation(store);
    if (takeFinish) takeFinish(finish);
    else await finish(true);
    return result;
  } catch (error) {
    await finish(false);
    throw error;
  }
}

/** Keep owned files and sibling items reversible until the originating editor accepts its batch. */
export async function withCanvasImportBatch<T>(
  item: Zotero.Item,
  prepare: (
    stage: <R>(write: (store: CanvasResourceStore) => Promise<R>) => Promise<R>,
  ) => Promise<T>,
  accept: (result: T) => Promise<boolean>,
) {
  return withAttachmentWrite(item, async () => {
    const path = await item.getFilePathAsync();
    if (!path) throw new Error("Canvas is unavailable");
    const finishes: Array<(keep: boolean) => Promise<void>> = [];
    let accepted = false;
    try {
      const result = await prepare((write) =>
        withResources(item, path, write, (finish) => finishes.push(finish)),
      );
      if (finishes.length)
        await markAttachmentForUpload(item, { packageChanged: true });
      accepted = await accept(result);
      return accepted;
    } finally {
      for (const finish of finishes.reverse()) await finish(accepted);
    }
  });
}

/** Import resources before sending their portable descriptors to a live editor. */
export function withCanvasFileImport<T>(
  item: Zotero.Item,
  operation: (store: CanvasResourceStore) => Promise<T>,
): Promise<T> {
  return withAttachmentWrite(item, async () => {
    const path = await item.getFilePathAsync();
    if (!path) throw new Error("Canvas is unavailable");
    return withResources(item, path, async (store) => {
      const result = await operation(store);
      await markAttachmentForUpload(item, { packageChanged: true });
      return result;
    });
  });
}

function dataFile(
  url: string,
  title: string,
  type?: string,
  size?: number,
): CanvasFileBytes {
  const header = /^data:([^;,]+)[;,]/i.exec(url)?.[1].toLowerCase();
  const bytes = decodeAttachmentDataUrl(url);
  if (
    !header ||
    !bytes ||
    (size !== undefined && size !== bytes.length) ||
    (type &&
      type !== "application/octet-stream" &&
      type.toLowerCase().split(";", 1)[0] !== header)
  ) {
    throw new Error("Invalid embedded canvas file or length");
  }
  return {
    title,
    contentType: inferAttachmentContentType(title, header),
    bytes: new Uint8Array(bytes),
  };
}

function noteImageRanges(markdown: string) {
  if (!markdown.includes("data:image/")) return [];
  return canvasMarkdownImages(markdown).filter(
    ({ path }) => /^data:image\//i.test(path) && isSafeImagePreview(path),
  );
}

function hasPreviewAsset(data: {
  image?: string;
  source?: AttachmentSource;
  attachmentID?: number;
  itemID?: number;
}): boolean {
  return Boolean(
    data.image?.startsWith("data:") &&
    !data.source &&
    !data.attachmentID &&
    !data.itemID,
  );
}

export function hasEmbeddedCanvasAssets(document: CanvasDocument): boolean {
  return document.nodes.some((node) => {
    if (node.kind === "attachment" || node.kind === "pdf")
      return Boolean(node.data.fileData || hasPreviewAsset(node.data));
    if (node.kind !== "note") return false;
    return Boolean(
      node.attachments?.some((file) => file.fileData) ||
      noteImageRanges(node.content).length,
    );
  });
}

function previewFile(data: string) {
  if (!isSafeImagePreview(data)) throw new Error("Invalid canvas thumbnail");
  const comma = data.indexOf(",");
  if (
    data.startsWith("data:image/svg+xml") &&
    !data.slice(0, comma).split(";").includes("base64")
  )
    return {
      title: "preview.svg",
      contentType: "image/svg+xml",
      bytes: new TextEncoder().encode(
        decodeURIComponent(data.slice(comma + 1)),
      ),
    };
  return dataFile(data, "thumbnail");
}

/** Caller holds withAttachmentWrite until the protected main-file replacement succeeds. */
export function withExternalizedCanvasAssets<T>(
  item: Zotero.Item,
  path: string,
  document: CanvasDocument,
  commit: (converted: CanvasDocument) => Promise<T>,
): Promise<T> {
  return withResources(item, path, async (store) => {
    const nodes: CanvasDocument["nodes"] = [];
    for (const node of document.nodes) {
      if (node.kind === "note") {
        let content = node.content;
        for (const { from, to, path: url } of noteImageRanges(
          content,
        ).reverse()) {
          const ref = await store.thumbnail(previewFile(url));
          content = content.slice(0, from) + ref + content.slice(to);
        }
        const attachments = [];
        for (const original of node.attachments ?? []) {
          if (!original.fileData) {
            attachments.push(original);
            continue;
          }
          const { fileData, ...metadata } = original;
          const ref = await store.file(
            dataFile(
              fileData,
              original.title,
              original.contentType,
              original.size,
            ),
          );
          attachments.push({ ...metadata, ...ref });
        }
        nodes.push({
          ...node,
          content,
          ...(node.attachments ? { attachments } : {}),
        });
      } else if (node.kind === "attachment" || node.kind === "pdf") {
        const { fileData, image, ...metadata } = node.data;
        if (!fileData && !hasPreviewAsset(node.data)) {
          nodes.push(node);
          continue;
        }
        const original = fileData
          ? dataFile(
              fileData,
              metadata.title,
              metadata.contentType,
              metadata.size,
            )
          : undefined;
        const ref = original ? await store.file(original) : {};
        let thumbnailAsset: string | undefined;
        if (
          original &&
          fileData &&
          "fileAsset" in ref &&
          (!image || image === fileData) &&
          /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,/i.test(fileData)
        ) {
          const { blob } = await createStoredImageThumbnail(
            fileData,
            original.bytes.length,
            Zotero.getMainWindow().document,
          );
          if (blob)
            thumbnailAsset = await store.thumbnail({
              title: "thumbnail",
              contentType: blob.type,
              bytes: new Uint8Array(await blob.arrayBuffer()),
            });
        }
        if (!thumbnailAsset && image?.startsWith("data:"))
          thumbnailAsset = await store.thumbnail(previewFile(image));
        nodes.push({
          ...node,
          data: {
            ...metadata,
            ...ref,
            ...(thumbnailAsset
              ? { thumbnailAsset }
              : image !== undefined
                ? { image }
                : {}),
          },
        });
      } else nodes.push(node);
    }
    const canonical = parseCanvasDocument({ ...document, nodes });
    if (canonical.issues.length)
      throw new Error("Migrated canvas resources could not be represented");
    return commit(canonical.document);
  });
}
