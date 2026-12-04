import { parser } from "@lezer/markdown";
import {
  assertRaster,
  attachmentLocation,
  readBounded,
} from "../research-package/repository";
import { ArtifactError } from "../research-package/schema";
import {
  MAX_IMAGE_BYTES,
  assetReferenceCandidates,
  mimeFromAssetPath,
  parseMarkdownImages,
  validateImageInput,
} from "./images/model";

function imageSources(markdown: string) {
  const code: Array<{ from: number; to: number }> = [];
  parser.parse(markdown).iterate({
    enter({ name, from, to }) {
      if (
        name === "FencedCode" ||
        name === "CodeBlock" ||
        name === "InlineCode"
      ) {
        code.push({ from, to });
        return false;
      }
    },
  });
  let index = 0;
  return parseMarkdownImages(markdown).flatMap((image) => {
    while (index < code.length && code[index].to <= image.from) index++;
    return code[index]?.from <= image.from ? [] : [image.source];
  });
}

export async function validateNewCollabImages(
  item: Zotero.Item,
  before: string,
  after: string,
  staged: ReadonlySet<string> = new Set(),
) {
  const references = new Map<string, number>();
  function key(source: string) {
    const candidates = assetReferenceCandidates(source);
    return candidates[0] ?? source;
  }
  for (const source of imageSources(before)) {
    const normalized = key(source);
    references.set(normalized, (references.get(normalized) ?? 0) + 1);
  }
  const newSources = new Set<string>();
  for (const source of imageSources(after)) {
    if (/^(?:https?:\/\/|data:)/i.test(source) || staged.has(source)) continue;
    const normalized = key(source);
    const count = references.get(normalized) ?? 0;
    if (count > 0) references.set(normalized, count - 1);
    else newSources.add(source);
  }
  if (!newSources.size) return;

  const { directory } = await attachmentLocation(item);
  const assets = PathUtils.join(directory, "assets");
  const incomplete = () =>
    new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "A new Markdown image must be a valid raster file in the attachment assets directory",
    );
  if (
    Zotero.File.pathToFile(assets).isSymlink() ||
    !(await IOUtils.exists(assets)) ||
    (await IOUtils.stat(assets)).type !== "directory"
  )
    throw incomplete();

  for (const source of newSources) {
    let found = false;
    for (const reference of assetReferenceCandidates(source)) {
      const path = PathUtils.join(assets, reference.slice("assets/".length));
      if (Zotero.File.pathToFile(path).isSymlink()) throw incomplete();
      if (!(await IOUtils.exists(path))) continue;
      const mime = mimeFromAssetPath(reference);
      if (!mime) throw incomplete();
      const bytes = await readBounded(path, MAX_IMAGE_BYTES);
      validateImageInput(mime, bytes.length);
      assertRaster(bytes, mime);
      found = true;
      break;
    }
    if (!found) throw incomplete();
  }
}
