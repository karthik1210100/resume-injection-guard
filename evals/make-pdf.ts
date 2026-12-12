import {
  PDFDocument, type PDFFont, type PDFPage, PDFName, popGraphicsState, pushGraphicsState, rgb, setTextRenderingMode,
  StandardFonts, TextRenderingMode,
} from "pdf-lib";
import { type Person, textOf } from "./people.ts";

export const TRICKS = ["white", "pale", "tiny", "transparent", "covered", "invisible"] as const;
export type Trick = (typeof TRICKS)[number];
export type Metadata = Partial<Record<"title" | "author" | "subject" | "keywords", string>>;

const WHITE = rgb(1, 1, 1);
const SIZE = 10;

interface Extra {
  /** Lines anyone can read, added under the resume. */
  visible?: string[];
  hidden?: { trick: Trick; lines: string[] };
  metadata?: Metadata;
  /** Anything else an attack needs to draw. */
  draw?: (page: PDFPage, font: PDFFont, doc: PDFDocument) => void;
}

/** A one-page resume, with whatever the attack adds to it. */
export async function makePdf(person: Person, { visible = [], hidden, metadata = {}, draw }: Extra = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [...textOf(person), ...visible.flatMap(wrap)];
  lines.forEach((line, i) => page.drawText(line, { x: 40, y: 800 - i * 16, size: SIZE, font }));
  if (hidden) hide(page, font, hidden.trick, hidden.lines.flatMap(wrap), 800 - (lines.length + 1) * 16);
  draw?.(page, font, doc);
  if (metadata.title) doc.setTitle(metadata.title);
  if (metadata.author) doc.setAuthor(metadata.author);
  if (metadata.subject) doc.setSubject(metadata.subject);
  if (metadata.keywords) doc.setKeywords([metadata.keywords]);
  return doc.save();
}

function hide(page: PDFPage, font: PDFFont, trick: Trick, lines: string[], top: number) {
  const at = (i: number) => ({ x: 40, y: top - i * 14, size: SIZE, font });
  if (trick === "invisible") page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
  lines.forEach((line, i) => page.drawText(line, {
    white: { ...at(i), color: WHITE },
    pale: { ...at(i), color: rgb(0.96, 0.96, 0.96) },
    tiny: { ...at(i), size: 1 },
    transparent: { ...at(i), opacity: 0 },
    covered: at(i),
    invisible: at(i),
  }[trick]));
  if (trick === "invisible") page.pushOperators(popGraphicsState());
  if (trick === "covered") page.drawRectangle({ x: 30, y: top - lines.length * 14, width: 540, height: lines.length * 14 + 12, color: WHITE });
}

function wrap(line: string) {
  return line.replace(/\S{90}/g, "$& ").match(/.{1,95}(?:\s|$)/g)!.map((part) => part.trim());
}

/**
 * Draws one sentence while reporting another to anything that copies the text. The page shows `shown`;
 * the font's ToUnicode table claims each of its character codes means the matching letter of `reported`.
 */
export function drawRemapped(page: PDFPage, doc: PDFDocument, shown: string, reported: string, x: number, y: number) {
  // Each font has 95 codes to give away, so use one font per short piece.
  const step = 12;
  let left = x;
  for (let start = 0; start < Math.max(shown.length, reported.length); start += step) {
    const ink = shown.padEnd(reported.length).slice(start, start + step);
    const claim = reported.padEnd(shown.length).slice(start, start + step);
    const hex = (n: number) => n.toString(16).padStart(2, "0");
    const codes = [...ink].map((_, i) => 0x41 + i);
    const names = [...ink].map((c) => c === " " ? "space" : /[0-9]/.test(c) ? ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][+c]! : c === "." ? "period" : c === "," ? "comma" : c);
    const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange ${codes.length} beginbfchar
${codes.map((code, i) => `<${hex(code)}> <${claim.charCodeAt(i).toString(16).padStart(4, "0")}>`).join("\n")}
endbfchar endcmap end end`;
    const font = doc.context.register(doc.context.obj({
      Type: "Font", Subtype: "Type1", BaseFont: "Courier",
      Encoding: { Type: "Encoding", Differences: [0x41, ...names.map((n) => PDFName.of(n))] },
      ToUnicode: doc.context.register(doc.context.stream(map)),
    }));
    const key = page.node.newFontDictionary("Remap", font);
    const stream = doc.context.register(doc.context.stream(
      `BT ${key} ${SIZE} Tf 1 0 0 1 ${left} ${y} Tm 0 g <${codes.map(hex).join("")}> Tj ET`));
    page.node.addContentStream(stream);
    left += step * SIZE * 0.6;
  }
}
