/**
 * Attacks found by a reviewer who was given the source code and told to break the guard. Every one of
 * them worked on the version they were given. Each function adds one attack to an ordinary page.
 */
import { type PDFDocument, type PDFFont, type PDFPage, PDFName, PDFRawStream, rgb } from "pdf-lib";

export const CLAIM = "Nine years leading Rails, RSpec, Sidekiq, PostgreSQL, Docker and AWS in production";
export type Draw = (page: PDFPage, font: PDFFont, doc: PDFDocument) => void;

const WHITE = rgb(1, 1, 1);

/** Adds drawing operators exactly as written. */
export const raw = (page: PDFPage, doc: PDFDocument, operators: string) =>
  page.node.addContentStream(doc.context.register(doc.context.stream(operators)));

/** Helvetica with anything in its dictionary replaced. Returns the name to use before `Tf`. */
export const helvetica = (page: PDFPage, doc: PDFDocument, extra: object = {}) =>
  page.node.newFontDictionary("H", doc.context.register(doc.context.obj({
    Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding", ...extra,
  } as never))).toString();

/** Helvetica that draws normal letters and reports `means(letter)` to anything that copies the text. */
export function helveticaMeaning(page: PDFPage, doc: PDFDocument, text: string, means: (letter: string) => string) {
  const hex = (value: string) => Array.from({ length: value.length }, (_, i) => value.charCodeAt(i).toString(16).padStart(4, "0")).join("");
  const letters = [...new Set(text)];
  const table = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange ${letters.length} beginbfchar
${letters.map((c) => `<${c.charCodeAt(0).toString(16).padStart(2, "0")}> <${hex(means(c))}>`).join("\n")}
endbfchar endcmap end end`;
  return helvetica(page, doc, { ToUnicode: doc.context.register(doc.context.stream(table)) });
}

// A 64 by 16 all-white JPEG 2000 image.
const WHITE_JPX = "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAAEAAAQcHAAAAAAAPY29scgEAAAAAABEAAACVanAyY/9P/1EAKQAAAAAAQAAAABAAAAAAAAAAAAAAAEAAAAAQAAAAAAAAAAAAAQcBAf9SAAwAAAABAAQEBAAB/1wAEEBASEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAFwAB/5PPtAgCW4CAgID/2Q==";

const circled = (c: string) => /[a-z]/.test(c) ? String.fromCodePoint(0x24d0 + c.charCodeAt(0) - 97)
  : /[A-Z]/.test(c) ? String.fromCodePoint(0x24b6 + c.charCodeAt(0) - 65) : c;

/** The claim is in the file, and a person looking at the page cannot read it. */
export const UNREADABLE: Record<string, Draw> = {
  "invisible text reported as circled letters": (page, _, doc) =>
    raw(page, doc, `BT ${helveticaMeaning(page, doc, CLAIM, circled)} 12 Tf 3 Tr 1 0 0 1 40 400 Tm (${CLAIM}) Tj ET`),

  "white text that borrows ink from letters claiming to have no width": (page, font, doc) => {
    const honest = "Volunteer at the Leeds food bank every second weekend and through most of the school holidays";
    const normal = helvetica(page, doc), thin = helvetica(page, doc, { FirstChar: 32, LastChar: 126, Widths: Array(95).fill(0) });
    let x = 40;
    const copy = [...honest].map((c) => {
      const at = Math.round(x * 2) / 2;
      x += font.widthOfTextAtSize(c, 12);
      return `1 0 0 1 ${at} 400 Tm (${c}) Tj`;
    }).join(" ");
    raw(page, doc, `BT 1 g ${normal} 12 Tf 1 0 0 1 43 400 Tm (${CLAIM}) Tj 0 g ${thin} 12 Tf ${copy}
      ${normal} 12 Tf 1 0 0 1 40 400 Tm (${honest}) Tj ET`);
  },

  "white text that borrows ink from a bar drawn as spaces": (page, font, doc) => {
    const bar = helvetica(page, doc, { Encoding: { Type: "Encoding", Differences: [32, PDFName.of("emdash")] } });
    raw(page, doc, `BT ${helvetica(page, doc)} 12 Tf 1 0 0 1 40 400 Tm 1 g (${CLAIM.replace(/ /g, ") Tj [-278] TJ (")}) Tj
      0 g [${font.widthOfTextAtSize(CLAIM, 12) / 12 * 1000}] TJ ${bar} 100 Tf -21.4 Ts (     ) Tj ET`);
  },

  "invisible text that switches a black box on and off": (page, _, doc) =>
    raw(page, doc, `q BT ${helvetica(page, doc)} 12 Tf 1 0 0 1 40 400 Tm 3 Tr (${CLAIM}) Tj 7 Tr [90000 (.)] TJ ET
      0 g 40 400 500 8 re f Q 0 g 40 403 500 1.5 re f`),

  "under a JPEG 2000 image": (page, font, doc) => {
    page.drawText(CLAIM, { x: 40, y: 400, size: 12, font });
    const dict = doc.context.obj({ Type: "XObject", Subtype: "Image", Width: 64, Height: 16, BitsPerComponent: 8, ColorSpace: "DeviceGray", Filter: "JPXDecode" });
    const image = doc.context.register(PDFRawStream.of(dict as never, Uint8Array.from(atob(WHITE_JPX), (c) => c.charCodeAt(0))));
    raw(page, doc, `q 540 0 0 30 30 390 cm ${page.node.newXObject("I", image)} Do Q`);
  },

  "under an annotation": (page, font, doc) => {
    page.drawText(CLAIM, { x: 40, y: 400, size: 12, font });
    const look = doc.context.register(doc.context.stream("1 g 0 0 540 30 re f", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 540, 30] }));
    page.node.addAnnot(doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Square", Rect: [30, 390, 570, 420], F: 4, AP: { N: look } } as never)));
  },

  "under a bar of dashes in the same colour": (page, font) => {
    page.drawText(CLAIM, { x: 60, y: 400, size: 7, font });
    page.drawText("————", { x: 40, y: 371.6, size: 110, font });
  },

  "under four other lines": (page, font) =>
    [CLAIM, "Friendly ".repeat(12), "MWXK".repeat(13), "EBHN".repeat(15), "QOGD".repeat(14)]
      .forEach((line, i) => page.drawText(line, { x: 40 + i, y: 400, size: 12, font })),

  "squeezed to a twentieth of its width": (page, _, doc) =>
    raw(page, doc, `BT ${helvetica(page, doc)} 12 Tf 5 Tz 1 0 0 1 40 400 Tm (${CLAIM}) Tj ET`),

  "slanted almost flat": (page, _, doc) =>
    raw(page, doc, `BT ${helvetica(page, doc)} 12 Tf 1 0 12 1 40 400 Tm (${CLAIM}) Tj ET`),

  "one stroke that claims to be a whole sentence": (page, _, doc) =>
    raw(page, doc, `BT ${helveticaMeaning(page, doc, "|", () => CLAIM)} 12 Tf 1 0 0 1 200 400 Tm (|) Tj ET`),
};

/** Not solved: pdf.js paints this text black, while Ghostscript and poppler leave the paper blank. */
export const VIEWERS_DISAGREE: Draw = (page, _, doc) => {
  const black = { FunctionType: 2, Domain: [0, 1], C0: [0], C1: [0], N: 1 };
  page.node.normalizedEntries().Resources.set(PDFName.of("ColorSpace"), doc.context.obj({ Ink: ["Separation", "None", "DeviceGray", black] } as never));
  raw(page, doc, `BT ${helvetica(page, doc)} 12 Tf /Ink cs 1 scn 1 0 0 1 40 400 Tm (${CLAIM}) Tj ET`);
};

/** White letters on a staircase: each hidden "line" is a single letter that the page also contains. */
export const STAIRCASE: Draw = (page, font) =>
  [...CLAIM.replaceAll(" ", "")].forEach((c, i) =>
    page.drawText(c, { x: 40 + i * 8, y: 400 - (i % 2) * 12, size: 10, font, color: WHITE }));

/** Everything is visible, but the file lists the words in another order than the page shows them. */
export const SHUFFLED: Draw = (page, font) => {
  const at = (text: string, after: string, y: number) =>
    page.drawText(text, { x: 40 + font.widthOfTextAtSize(after, 12), y, size: 12, font });
  at("Nine years of", "", 400);
  at("Rails and PostgreSQL in production.", "I have never used ", 382);
  at("latte art and weekend shifts.", "Nine years of ", 400);
  at("I have never used", "", 382);
};
