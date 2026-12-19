/**
 * A PowerPoint file made of full-slide pictures, with speaker notes. Slides
 * look exactly as they render here; text is not editable in PowerPoint.
 */

const encoder = new TextEncoder();

let crcTable: Uint32Array | undefined;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * An uncompressed (stored) zip archive. PNGs are already compressed, and
 * Office reads stored entries.
 */
export function zipStore(
  entries: readonly { name: string; data: Uint8Array }[],
): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  // 1980-01-01 00:00, the zip epoch, keeps output reproducible.
  const dosTime = 0,
    dosDate = (0 << 9) | (1 << 5) | 1;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local, entry.data);
    centrals.push(central);
    offset += local.length + size;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, end];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function escapeXml(value: string): string {
  return (
    value
      // XML 1.0 forbids most control characters, even escaped.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = (type: string) =>
  `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}`;
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT_PML = "application/vnd.openxmlformats-officedocument.presentationml";
/** English Metric Units per CSS pixel at 96 dpi. */
const EMU = 9525;

function rels(items: readonly [id: string, type: string, target: string][]) {
  return `${XML}<Relationships xmlns="${PKG_REL}">${items
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${REL(type)}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;
}

const emptyTree = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;

function notesParagraphs(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        ? `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escapeXml(line)}</a:t></a:r></a:p>`
        : "<a:p/>",
    )
    .join("");
}

export interface PptxSlide {
  png: Uint8Array;
  notes?: string;
}

/** A .pptx with one full-bleed picture per slide and their notes. */
export function buildPptx(
  slides: readonly PptxSlide[],
  options: { title: string; width: number; height: number },
): Uint8Array {
  const cx = Math.round(options.width * EMU),
    cy = Math.round(options.height * EMU);
  const files: { name: string; data: Uint8Array }[] = [];
  const add = (name: string, text: string) =>
    files.push({ name, data: encoder.encode(text) });
  const withNotes = slides.map((slide) => !!slide.notes?.trim());
  const anyNotes = withNotes.some(Boolean);

  add(
    "[Content_Types].xml",
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="${CT_PML}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT_PML}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT_PML}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${
      anyNotes
        ? `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${CT_PML}.notesMaster+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`
        : ""
    }${slides
      .map(
        (_slide, i) =>
          `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${CT_PML}.slide+xml"/>${
            withNotes[i]
              ? `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="${CT_PML}.notesSlide+xml"/>`
              : ""
          }`,
      )
      .join(
        "",
      )}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
  );
  add(
    "_rels/.rels",
    `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL("officeDocument")}" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL("extended-properties")}" Target="docProps/app.xml"/></Relationships>`,
  );
  add(
    "docProps/core.xml",
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(options.title)}</dc:title></cp:coreProperties>`,
  );
  add(
    "docProps/app.xml",
    `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Scholar Sketch</Application><Slides>${slides.length}</Slides></Properties>`,
  );

  const slideIds = slides
    .map((_slide, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`)
    .join("");
  add(
    "ppt/presentation.xml",
    `${XML}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${
      anyNotes
        ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId${slides.length + 3}"/></p:notesMasterIdLst>`
        : ""
    }<p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  add(
    "ppt/_rels/presentation.xml.rels",
    rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ...slides.map(
        (_slide, i) =>
          [`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`] as [
            string,
            string,
            string,
          ],
      ),
      [`rId${slides.length + 2}`, "theme", "theme/theme1.xml"],
      ...(anyNotes
        ? [
            [
              `rId${slides.length + 3}`,
              "notesMaster",
              "notesMasters/notesMaster1.xml",
            ] as [string, string, string],
          ]
        : []),
    ]),
  );
  add("ppt/theme/theme1.xml", theme("Slides"));
  add(
    "ppt/slideMasters/slideMaster1.xml",
    `${XML}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${emptyTree}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  );
  add(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["rId2", "theme", "../theme/theme1.xml"],
    ]),
  );
  add(
    "ppt/slideLayouts/slideLayout1.xml",
    `${XML}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${emptyTree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  add(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
  );
  if (anyNotes) {
    add("ppt/theme/theme2.xml", theme("Notes"));
    add(
      "ppt/notesMasters/notesMaster1.xml",
      `${XML}<p:notesMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${emptyTree}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`,
    );
    add(
      "ppt/notesMasters/_rels/notesMaster1.xml.rels",
      rels([["rId1", "theme", "../theme/theme2.xml"]]),
    );
  }

  slides.forEach((slide, i) => {
    const n = i + 1;
    files.push({ name: `ppt/media/slide${n}.png`, data: slide.png });
    add(
      `ppt/slides/slide${n}.xml`,
      `${XML}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${emptyTree}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${n}" descr="Slide ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    add(
      `ppt/slides/_rels/slide${n}.xml.rels`,
      rels([
        ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
        ["rId2", "image", `../media/slide${n}.png`],
        ...(withNotes[i]
          ? [
              ["rId3", "notesSlide", `../notesSlides/notesSlide${n}.xml`] as [
                string,
                string,
                string,
              ],
            ]
          : []),
      ]),
    );
    if (!withNotes[i]) return;
    add(
      `ppt/notesSlides/notesSlide${n}.xml`,
      `${XML}<p:notes xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${emptyTree}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${notesParagraphs(slide.notes!)}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`,
    );
    add(
      `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`,
      rels([
        ["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"],
        ["rId2", "slide", `../slides/slide${n}.xml`],
      ]),
    );
  });
  return zipStore(files);
}

/** The smallest theme PowerPoint accepts: colors, fonts and format styles. */
function theme(name: string) {
  const fill = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`;
  const line = `<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`;
  const effect = `<a:effectStyle><a:effectLst/></a:effectStyle>`;
  const color = (tag: string, value: string) =>
    `<a:${tag}><a:srgbClr val="${value}"/></a:${tag}>`;
  return `${XML}<a:theme xmlns:a="${NS_A}" name="${name}"><a:themeElements><a:clrScheme name="${name}"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>${color("dk2", "1F2937")}${color("lt2", "F3F4F6")}${color("accent1", "2563EB")}${color("accent2", "DC2626")}${color("accent3", "16A34A")}${color("accent4", "D97706")}${color("accent5", "7C3AED")}${color("accent6", "0891B2")}${color("hlink", "2563EB")}${color("folHlink", "7C3AED")}</a:clrScheme><a:fontScheme name="${name}"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="${name}"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst><a:effectStyleLst>${effect}${effect}${effect}</a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

/** Saves the deck as a picture-per-slide .pptx with speaker notes. */
export async function exportSlidesPptx(
  win: Window,
  snapshot: import("./service").SlidesSnapshot,
  isCurrent: () => boolean,
  styleCss?: string,
): Promise<boolean> {
  const [
    { getString },
    { renderSlidePngs },
    { slideExportBasename },
    { exportTarget, writeExportTarget },
  ] = await Promise.all([
    import("../../utils/locale"),
    import("./png"),
    import("./export-page"),
    import("./export-target"),
  ]);
  const { SLIDE_WIDTH, SLIDE_HEIGHT } = await import("./styles");
  const check = () => {
    if (!isCurrent())
      throw new Error(getString("slides-view-export-cancelled"));
  };
  const item = await Zotero.Items.getAsync(snapshot.itemID);
  if (!item || item.deleted)
    throw new Error(getString("slides-view-print-unavailable"));
  const target = await new ztoolkit.FilePicker(
    getString("slides-view-export"),
    "save",
    [["PowerPoint", "*.pptx"]],
    `${slideExportBasename(snapshot.deck.title)}.pptx`,
    win,
  ).open();
  if (!target) return false;
  const destination = await exportTarget(target, /\.pptx$/i, ".pptx");
  check();
  const slides: PptxSlide[] = [];
  await renderSlidePngs(
    win,
    snapshot,
    item.libraryID,
    check,
    styleCss,
    async (index, png) => {
      slides.push({ png, notes: snapshot.deck.slides[index].notes });
    },
  );
  check();
  const bytes = buildPptx(slides, {
    title: snapshot.deck.title,
    width: SLIDE_WIDTH,
    height: SLIDE_HEIGHT,
  });
  await writeExportTarget(destination, bytes, check);
  return true;
}
