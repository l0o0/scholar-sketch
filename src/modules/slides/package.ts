import {
  assertRaster,
  digest,
  randomID,
  encodeBase64,
  makeDirectory,
  readBounded,
  readJSON,
  removeOwnedPaths,
  writeExclusive,
  writeJSON,
  type PreparedAsset,
} from "../research-package/repository";
import {
  ArtifactError,
  invalid,
  type AssetInput,
} from "../research-package/schema";
import {
  parseSlideDeck,
  parseSlideAssetPath,
  slideAssetPath,
  slideImagePaths,
  SLIDES_FILENAME,
  SLIDES_LIMITS,
  type SlideDeck,
} from "./schema";

export interface SlidePackageTarget {
  libraryID?: number;
  parentItemID?: number;
}

function checkDirectory(path: string) {
  return IOUtils.stat(path).then((info) => {
    if (info.type !== "directory" || Zotero.File.pathToFile(path).isSymlink())
      invalid("slides package directory");
  });
}

const rasterTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
} as const;

export async function readPortableSlideImage(
  directory: string,
  relative: string,
  limit: number = SLIDES_LIMITS.imageBytes,
) {
  const filename = parseSlideAssetPath(relative).slice("assets/".length);
  const extension = filename
    .slice(filename.lastIndexOf(".") + 1)
    .toLowerCase() as keyof typeof rasterTypes;
  const mimeType = rasterTypes[extension];
  await checkDirectory(PathUtils.join(directory, "assets"));
  const bytes = await readBounded(
    PathUtils.join(directory, "assets", filename),
    limit,
  );
  assertRaster(bytes, mimeType);
  const canonicalHash = /^([a-f0-9]{64})\./i.exec(filename)?.[1];
  if (canonicalHash && (await digest(bytes)) !== canonicalHash.toLowerCase())
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Slide package image checksum mismatch",
    );
  return { filename, mimeType, bytes };
}

export async function readSlidePackage(sourcePath: string) {
  if (Zotero.File.pathToFile(sourcePath).isSymlink())
    invalid("slides package source");
  const source =
    (await IOUtils.stat(sourcePath)).type === "directory"
      ? PathUtils.join(sourcePath, SLIDES_FILENAME)
      : sourcePath;
  const directory = PathUtils.parent(source);
  if (!directory || !/\.slides\.json$/i.test(PathUtils.filename(source)))
    invalid("slides package filename");
  await checkDirectory(directory);
  const { value } = await readJSON(source, SLIDES_LIMITS.jsonBytes);
  const deck = parseSlideDeck(value);
  const paths = slideImagePaths(deck);
  if (paths.length > SLIDES_LIMITS.images)
    throw new ArtifactError("LIMIT_EXCEEDED", "Too many slide images");
  const assets: AssetInput[] = [];
  if (paths.length) await checkDirectory(PathUtils.join(directory, "assets"));
  let remaining: number = SLIDES_LIMITS.packageBytes;
  for (const [index, relative] of paths.entries()) {
    const { filename, mimeType, bytes } = await readPortableSlideImage(
      directory,
      relative,
      Math.min(remaining, SLIDES_LIMITS.imageBytes),
    );
    remaining -= bytes.length;
    assets.push({
      id: `image-${index + 1}`,
      filename,
      mimeType,
      base64: encodeBase64(bytes),
    });
  }
  return { deck, assets };
}

export async function writeSlidePackage(
  parentDirectory: string,
  key: string,
  deck: SlideDeck,
  assets: PreparedAsset[],
) {
  await checkDirectory(parentDirectory);
  const staging = await IOUtils.createUniqueDirectory(
    parentDirectory,
    ".slides-export",
  );
  try {
    await writeJSON(
      PathUtils.join(staging, SLIDES_FILENAME),
      deck,
      SLIDES_LIMITS.jsonBytes,
    );
    if (assets.length) await makeDirectory(PathUtils.join(staging, "assets"));
    for (const { descriptor, bytes } of assets) {
      const filename = slideAssetPath(descriptor).slice("assets/".length);
      await writeExclusive(PathUtils.join(staging, "assets", filename), bytes);
    }
    const destination = PathUtils.join(
      parentDirectory,
      `slides-${key}-${randomID()}`,
    );
    await IOUtils.move(staging, destination, { noOverwrite: true });
    return {
      path: PathUtils.join(destination, SLIDES_FILENAME),
      directory: destination,
    };
  } finally {
    await removeOwnedPaths([staging], true);
  }
}
