import assert from "node:assert/strict";
import { test } from "node:test";
import { posix } from "node:path";
import {
  buildPptx,
  crc32,
  escapeXml,
  zipStore,
} from "../src/modules/slides/pptx";

/** Reads a stored zip through its central directory, checking each CRC. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(
      bytes.subarray(at + 46, at + 46 + nameLength),
    );
    assert.equal(view.getUint32(offset, true), 0x04034b50);
    const start = offset + 30 + view.getUint16(offset + 26, true);
    const data = bytes.subarray(start, start + size);
    assert.equal(crc32(data), crc, name);
    files.set(name, data);
    at += 46 + nameLength;
  }
  return files;
}

const png = (byte: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, byte]);
const text = (files: Map<string, Uint8Array>, name: string) =>
  new TextDecoder().decode(files.get(name)!);

test("crc32 and the stored zip round-trip", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const files = unzip(
    zipStore([{ name: "a/ü.txt", data: new TextEncoder().encode("hi") }]),
  );
  assert.equal(new TextDecoder().decode(files.get("a/ü.txt")), "hi");
});

test("a deck becomes one picture slide each, with notes only where written", () => {
  const files = unzip(
    buildPptx(
      [
        { png: png(1), notes: "Say <hi> & \u0007wave\n\nlast" },
        { png: png(2) },
        { png: png(3), notes: "  " },
      ],
      { title: "Talk & <demo>", width: 1280, height: 720 },
    ),
  );
  const presentation = text(files, "ppt/presentation.xml");
  assert.match(presentation, /<p:sldSz cx="12192000" cy="6858000"\/>/);
  assert.equal(presentation.match(/<p:sldId /g)?.length, 3);
  assert.deepEqual([...files.get("ppt/media/slide2.png")!], [...png(2)]);
  assert.match(
    text(files, "docProps/core.xml"),
    /<dc:title>Talk &amp; &lt;demo&gt;<\/dc:title>/,
  );
  assert.ok(files.has("ppt/notesSlides/notesSlide1.xml"));
  assert.ok(!files.has("ppt/notesSlides/notesSlide2.xml"));
  assert.ok(
    !files.has("ppt/notesSlides/notesSlide3.xml"),
    "blank notes add no page",
  );
  assert.match(
    text(files, "ppt/notesSlides/notesSlide1.xml"),
    /<a:t>Say &lt;hi&gt; &amp; wave<\/a:t><\/a:r><\/a:p><a:p\/><a:p><a:r><a:rPr lang="en-US" dirty="0"\/><a:t>last<\/a:t>/,
  );

  // Every declared part exists, and every relationship points at a part.
  const types = text(files, "[Content_Types].xml");
  for (const [, part] of types.matchAll(/PartName="\/([^"]+)"/g))
    assert.ok(files.has(part), part);
  for (const [name, data] of files) {
    if (!name.endsWith(".rels")) continue;
    const base = posix.dirname(posix.dirname(name));
    for (const [, target] of new TextDecoder()
      .decode(data)
      .matchAll(/Target="([^"]+)"/g)) {
      const resolved = posix.normalize(posix.join(base, target));
      assert.ok(files.has(resolved), `${name} → ${resolved}`);
    }
  }
  const presentationRels = text(files, "ppt/_rels/presentation.xml.rels");
  for (const [, id] of presentation.matchAll(/r:id="([^"]+)"/g))
    assert.match(presentationRels, new RegExp(`Id="${id}"`));
});

test("a deck without notes has no notes master", () => {
  const files = unzip(
    buildPptx([{ png: png(1) }], { title: "x", width: 1280, height: 720 }),
  );
  assert.ok(![...files.keys()].some((name) => name.includes("notes")));
  assert.equal(escapeXml('a"b\u0000'), "a&quot;b");
});
