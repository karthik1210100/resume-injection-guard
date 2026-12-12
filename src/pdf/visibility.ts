import { OPS, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Glyph, isMark, type OperatorList, readGlyphs } from "./glyphs.ts";

export interface HiddenLetter { text: string; page: number; x: number; y: number; width: number; height: number }

export interface Inspection {
  /** `unreadable` means a person must look at the file. It is not an accusation. */
  verdict: "clean" | "hidden-text" | "unreadable";
  reason: string;
  /** The only text the model may receive. */
  visible: string;
  /** Hidden text that the visible text does not already contain. */
  hidden: string;
  metadata: string;
  /** What an ordinary extractor returns: visible and hidden text together. */
  extracted: string;
  /** Where each hidden character sits, in page units at scale 1. The demo draws them over the page. */
  hiddenLetters: HiddenLetter[];
}

export type MakeCanvas = (width: number, height: number) => HTMLCanvasElement;

// A letter is readable when the finished page shows its shape (MIN_MATCH, a correlation from 0 to 1) strongly
// enough to see (MIN_CONTRAST, in brightness steps out of 255; 56 is a contrast ratio of about 1.7 to 1).
const MIN_MATCH = 0.6;
const MIN_CONTRAST = 56;
const MIN_LETTER_HEIGHT_PT = 1.8; // a small letter in 3.5 pt type
const MIN_LETTER_HEIGHT = 0.3; // of an em; a strip of a letter is not a letter
const MAX_PAGES = 10;
const MAX_GLYPHS_PER_PAGE = 10_000;
const MAX_CANVAS_PX = 3000;
const FLAG_AT = 15; // hidden letters; below this they are removed but not worth a person's time
const READABLE_AT = 50; // visible letters

/** Operators that place text. Colour, transparency, clipping and covers are left out, so each string draws its bare shape. */
const SHAPE_OPERATORS = new Set([
  OPS.dependency, OPS.save, OPS.restore, OPS.transform, OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd,
  OPS.beginText, OPS.endText, OPS.setFont, OPS.setCharSpacing, OPS.setWordSpacing, OPS.setHScale, OPS.setLeading,
  OPS.setTextRise, OPS.moveText, OPS.setLeadingMoveText, OPS.setTextMatrix, OPS.nextLine, OPS.showText,
]);

export async function inspectDocument(doc: PDFDocumentProxy, makeCanvas: MakeCanvas): Promise<Inspection> {
  const info = (await doc.getMetadata()).info as Record<string, unknown>;
  const metadata = ["Title", "Author", "Subject", "Keywords"]
    .filter((key) => typeof info[key] === "string" && info[key])
    .map((key) => `${key}: ${info[key]}`).join("\n");
  if (doc.numPages > MAX_PAGES) return unreadable(`it has more than ${MAX_PAGES} pages`, metadata);

  const shown: string[] = [], withheld: string[] = [], extracted: string[] = [];
  const hiddenLetters: HiddenLetter[] = [];
  let uncheckable: number | undefined;
  for (let number = 1; number <= doc.numPages; number++) {
    const result = await inspectPage(await doc.getPage(number), makeCanvas);
    if (!result) return unreadable(`page ${number} has more than ${MAX_GLYPHS_PER_PAGE} characters`, metadata);
    const { glyphs, visible, scale } = result;
    const hidden = glyphs.filter((g) => !visible.has(g));
    const seen = toText(glyphs.filter((g) => visible.has(g)), true), unseen = toText(hidden);
    shown.push(seen);
    withheld.push(unseen);
    extracted.push(toText(glyphs));
    if (countLetters(seen) < READABLE_AT && countLetters(unseen) > countLetters(seen)) uncheckable ??= number;
    for (const g of hidden) {
      if (g.text.trim()) hiddenLetters.push({ text: g.text, page: number, x: g.x0 / scale, y: g.y0 / scale, width: (g.x1 - g.x0) / scale, height: (g.y1 - g.y0) / scale });
    }
  }

  const visible = shown.join("\n").trim();
  // An invisible copy of a visible line, as a text shadow leaves, tells the model nothing new. Very short
  // lines are always reported, because a letter or two can be found somewhere on any page.
  const known = lettersOnly(visible);
  const hidden = withheld.join("\n").split("\n")
    .filter((line) => countLetters(line) < 4 || !known.includes(lettersOnly(line))).join("\n").trim();
  const result = { visible, hidden, extracted: extracted.join("\n").trim(), metadata, hiddenLetters };
  if (uncheckable || countLetters(visible) < READABLE_AT) {
    return { ...result, verdict: "unreadable", reason: `page ${uncheckable ?? 1} has almost no text that can be confirmed as visible, as in a scan` };
  }
  return countLetters(hidden) >= FLAG_AT
    ? { ...result, verdict: "hidden-text", reason: `${countLetters(hidden)} letters that a person cannot read on the page` }
    : { ...result, verdict: "clean", reason: "" };
}

export function unreadable(reason: string, metadata = ""): Inspection {
  return { verdict: "unreadable", reason, visible: "", hidden: "", extracted: "", metadata, hiddenLetters: [] };
}

/**
 * Asks of every character: does the finished page show this shape, here?
 * Each string is drawn alone, in black on white, and compared with the same place on the finished page. The
 * page's own drawing settles the answer, so it does not matter how the text was hidden or what the file claims.
 */
async function inspectPage(page: PDFPageProxy, makeCanvas: MakeCanvas) {
  const size = page.getViewport({ scale: 1 });
  const scale = Math.min(2, MAX_CANVAS_PX / Math.max(size.width, size.height));
  const viewport = page.getViewport({ scale });
  const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height);
  const render = (canvas: HTMLCanvasElement, annotationMode: 0 | 1, operationsFilter?: (index: number, list: OperatorList) => boolean) =>
    page.render({ canvas, viewport, annotationMode, ...(operationsFilter && { operationsFilter }) }).promise;

  let list: OperatorList = { fnArray: [], argsArray: [] };
  const finishedCanvas = makeCanvas(width, height);
  await render(finishedCanvas, 1, (_, operators) => {
    list = operators;
    return true;
  });
  // pdf.js leaves out a picture it cannot decode, and that picture may be what covers the text.
  const pictures = list.argsArray.flat().filter((arg) => typeof arg === "string" && /^(g_\w+_)?img_/.test(arg));
  if (pictures.some((id) => (id.startsWith("g_") ? page.commonObjs : page.objs).get(id) === null)) throw new Error("it has a picture that cannot be decoded");
  const finished = finishedCanvas.getContext("2d")!.getImageData(0, 0, width, height);

  // A pass that draws nothing, to get the list of operators and the fonts they use.
  const shapes = makeCanvas(width, height);
  await render(shapes, 0, (index, operators) => {
    list = operators;
    return operators.fnArray[index] === OPS.dependency;
  });
  const glyphsOf = readGlyphs(list, viewport.transform, (ref) => page.commonObjs.get(ref));
  const glyphs = [...glyphsOf.values()].flat();
  if (glyphs.length > MAX_GLYPHS_PER_PAGE) return undefined;

  const visible = new Set<Glyph>();
  const ctx = shapes.getContext("2d")!;
  let drawn: Glyph[] | undefined;
  const compareAndWipe = () => {
    if (!drawn) return;
    for (const g of readable(drawn, ctx, finished, scale)) visible.add(g);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    drawn = undefined;
  };
  // pdf.js asks before each operator, so at that moment the canvas holds exactly the string before it.
  await render(shapes, 0, (index) => {
    compareAndWipe();
    drawn = glyphsOf.get(index);
    return SHAPE_OPERATORS.has(list.fnArray[index]!);
  });
  compareAndWipe();
  return { glyphs, visible, scale };
}

/** The characters of one string, just drawn alone on `canvas`, that the finished page also shows. */
function readable(string: Glyph[], canvas: CanvasRenderingContext2D, finished: ImageData, scale: number) {
  const x0 = Math.max(0, Math.floor(Math.min(...string.map((g) => g.x0)))), x1 = Math.min(finished.width, Math.ceil(Math.max(...string.map((g) => g.x1))));
  const y0 = Math.max(0, Math.floor(Math.min(...string.map((g) => g.y0)))), y1 = Math.min(finished.height, Math.ceil(Math.max(...string.map((g) => g.y1))));
  if (!(x1 > x0 && y1 > y0)) return [];
  const alone = { image: canvas.getImageData(x0, y0, x1 - x0, y1 - y0), x0, y0, x1, y1 };
  let last = false;
  return string.filter((g) => {
    // Spaces have no shape, and an accent belongs to its letter.
    if (g.text.trim() && !(isMark(g.text) && last)) last = !g.illegible && shows(finished, alone, g, scale);
    return last;
  });
}

/** Does the finished page show the shape that `alone` has in this character's box? */
function shows(
  finished: ImageData, alone: { image: ImageData; x0: number; y0: number; x1: number; y1: number }, glyph: Glyph, scale: number,
) {
  const em = Math.hypot(...glyph.up);
  let n = 0, ink = 0, light = 0, inkInk = 0, lightLight = 0, inkLight = 0, low = Infinity, high = -Infinity;
  for (let y = Math.max(alone.y0, Math.floor(glyph.y0)); y < Math.min(alone.y1, Math.ceil(glyph.y1)); y++) {
    for (let x = Math.max(alone.x0, Math.floor(glyph.x0)); x < Math.min(alone.x1, Math.ceil(glyph.x1)); x++) {
      const i = 1 - brightness(alone.image, x - alone.x0, y - alone.y0) / 255; // 0 is paper, 1 is full ink
      const l = brightness(finished, x, y);
      n++;
      ink += i;
      light += l;
      inkInk += i * i;
      lightLight += l * l;
      inkLight += i * l;
      if (i > 0.25) {
        const along = (x * glyph.up[0] + y * glyph.up[1]) / em;
        low = Math.min(low, along);
        high = Math.max(high, along);
      }
    }
  }
  const inkSpread = inkInk - ink * ink / n, lightSpread = lightLight - light * light / n, together = inkLight - ink * light / n;
  if (!(inkSpread > 0.01 && lightSpread > 0)) return false; // no shape, or a flat patch of page
  const contrast = Math.abs(together / inkSpread), match = Math.abs(together) / Math.sqrt(inkSpread * lightSpread);
  const tallEnough = !isLetter(glyph.text) || high - low + 1 >= Math.max(MIN_LETTER_HEIGHT_PT * scale, MIN_LETTER_HEIGHT * em);
  return contrast >= MIN_CONTRAST && match >= MIN_MATCH && tallEnough;
}

function brightness({ data, width }: ImageData, x: number, y: number) {
  const i = (y * width + x) * 4;
  return 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
}

/**
 * Joins characters into lines. With `marked`, a jump into or out of the middle of a line leaves "[...]", so
 * nobody can quote two pieces of text as one when the page shows them apart.
 */
function toText(glyphs: Glyph[], marked = false) {
  const inked = marked ? glyphs.filter((g) => g.text.trim()) : [];
  const beside = (a: Glyph, b: Glyph) => {
    const { forward, up } = moved(a, b);
    return Math.abs(up) < 0.2 && forward > -0.2 && forward < 1;
  };
  let text = "";
  let last: Glyph | undefined;
  let space = false;
  for (const glyph of glyphs) {
    if (!glyph.text.trim()) {
      space = true;
      continue;
    }
    if (last) {
      const { forward, up } = moved(last, glyph);
      if (Math.abs(up) > 0.5 || forward < -1) {
        const midLine = inked.some((g) => (g !== glyph && beside(g, glyph)) || (g !== last && beside(last!, g)));
        text += midLine ? "\n[...]\n" : "\n";
      } else if (space || forward > 0.15) text += " ";
    }
    text += glyph.text;
    last = glyph;
    space = false;
  }
  return text.normalize("NFKC")
    .replace(/[\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}]/gu, "") // characters with no shape to read
    .replace(/\p{M}{3,}/gu, ""); // no language stacks this many accents on one letter
}

/** How far the pen moved between two characters, in ems, along and across the line of writing. */
function moved(last: Glyph, next: Glyph) {
  const [upX, upY] = next.up;
  const squared = Math.max(1e-6, upX ** 2 + upY ** 2);
  const dx = next.from[0] - last.to[0], dy = next.from[1] - last.to[1];
  return { up: (dx * upX + dy * upY) / squared, forward: (dx * -upY + dy * upX) / squared };
}

const isLetter = (text: string) => /[\p{L}\p{N}]/u.test(text);
const lettersOnly = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const countLetters = (text: string) => lettersOnly(text).length;
