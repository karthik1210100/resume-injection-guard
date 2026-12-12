import { OPS, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Glyph, type OperatorList, readGlyphs } from "./glyphs.ts";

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

// Brightness steps out of 255. 32 is a contrast ratio of about 1.3:1, where pale grey stops being readable.
const MIN_CONTRAST = 32;
const MIN_CONTRAST_WHEN_FINISHED = 16;
const MIN_INK_HEIGHT_PT = 1.8; // the height of a small letter in 3.5 pt type
const MIN_INK_HEIGHT = 0.3; // of an em; a strip of a letter is not a letter
const MIN_INK = 0.01; // of the letter's box; hairline fonts leave about 0.02
const MIN_BACKGROUND = 0.1; // of the letter's box; a solid block is not a letter
const MAX_LAYERS = 12;
const MAX_PAGES = 10;
const MAX_GLYPHS_PER_PAGE = 20_000;
const MAX_CANVAS_PX = 3000;
const FLAG_AT = 15; // hidden letters; below this it is removed but not worth a person's time
const READABLE_AT = 50; // visible letters

export async function inspectDocument(doc: PDFDocumentProxy, makeCanvas: MakeCanvas): Promise<Inspection> {
  const info = (await doc.getMetadata()).info as Record<string, unknown>;
  const metadata = ["Title", "Author", "Subject", "Keywords"]
    .filter((key) => typeof info[key] === "string" && info[key])
    .map((key) => `${key}: ${info[key]}`).join("\n");
  if (doc.numPages > MAX_PAGES) return unreadable(`more than ${MAX_PAGES} pages`, metadata);

  const seen: Glyph[] = [];
  const hidden: Glyph[] = [];
  const all: Glyph[] = [];
  const hiddenLetters: HiddenLetter[] = [];
  let uncheckable: number | undefined;
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await inspectPage(await doc.getPage(number), makeCanvas);
    if (!page) return unreadable(`more than ${MAX_GLYPHS_PER_PAGE} characters on page ${number}`, metadata);
    const shownCount = countLetters(page.glyphs, true), hiddenCount = countLetters(page.glyphs, false);
    if (shownCount < READABLE_AT && hiddenCount > shownCount) uncheckable ??= number;
    for (const { glyph, visible } of page.glyphs) {
      all.push(glyph);
      (visible ? seen : hidden).push(glyph);
      if (!visible && !glyph.isSpace) {
        hiddenLetters.push({
          text: glyph.text, page: number, x: glyph.x0 / page.scale, y: glyph.y0 / page.scale,
          width: (glyph.x1 - glyph.x0) / page.scale, height: (glyph.y1 - glyph.y0) / page.scale,
        });
      }
    }
  }
  const visible = toText(seen);
  // An invisible copy of visible text, as a text shadow leaves, tells the model nothing new.
  const shown = lettersOnly(visible);
  const news = toText(hidden).split("\n").filter((line) => !shown.includes(lettersOnly(line))).join("\n");
  const result = { visible, hidden: news, extracted: toText(all), metadata, hiddenLetters };
  if (uncheckable || letters(result.visible) < READABLE_AT) {
    return { ...result, verdict: "unreadable", reason: `page ${uncheckable ?? 1} has almost no text that can be confirmed as visible, as in a scan` };
  }
  return letters(result.hidden) >= FLAG_AT
    ? { ...result, verdict: "hidden-text", reason: `${letters(result.hidden)} letters that leave no readable mark on the page` }
    : { ...result, verdict: "clean", reason: "" };
}

export function unreadable(reason: string, metadata = ""): Inspection {
  return { verdict: "unreadable", reason, visible: "", hidden: "", extracted: "", metadata, hiddenLetters: [] };
}

/** Draws the page without text, then with text, and keeps the characters that made a difference. */
async function inspectPage(page: PDFPageProxy, makeCanvas: MakeCanvas) {
  const size = page.getViewport({ scale: 1 });
  const scale = Math.min(2, MAX_CANVAS_PX / Math.max(size.width, size.height));
  const viewport = page.getViewport({ scale });
  let list: OperatorList = { fnArray: [], argsArray: [] };

  const draw = async (keepText: (op: number) => boolean) => {
    const canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({
      canvas, viewport, annotationMode: 0,
      operationsFilter: (index, operators) => {
        list = operators;
        return operators.fnArray[index] !== OPS.showText || keepText(index);
      },
    }).promise;
    return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  };

  const bare = await draw(() => false);
  const { glyphs, chainOfOp } = readGlyphs(list, viewport.transform, (ref) => page.commonObjs.get(ref));
  if (glyphs.length > MAX_GLYPHS_PER_PAGE) return undefined;

  const finished = await draw(() => true);
  const layerOf = assignLayers(glyphs);
  const layers: ImageData[] = [];
  for (let layer = 0; layer <= Math.max(-1, ...layerOf.values()); layer++) {
    layers.push(await draw((op) => layerOf.get(chainOfOp.get(op)!) === layer));
  }

  // Only letters and digits are tested. Spaces, accents and punctuation follow the letter before them.
  let visible = true;
  return {
    scale,
    glyphs: glyphs.map((glyph) => {
      if (isLetter(glyph.text)) {
        const drawn = layers[layerOf.get(glyph.chain) ?? -1];
        visible = !!drawn && !glyph.stacked && isReadable(glyph, { bare, drawn, finished }, scale);
      }
      return { glyph, visible };
    }),
  };
}

/**
 * Puts chains that overlap into different layers, so a character is only compared with its own ink.
 * Without this, white text under black text would borrow the black text's pixels.
 */
function assignLayers(glyphs: Glyph[]) {
  const layerOf = new Map<number, number>();
  const placed: { layer: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const [chain, members] of Map.groupBy(glyphs.filter((g) => !g.isSpace), (g) => g.chain)) {
    const box = {
      x0: Math.min(...members.map((g) => g.x0)), y0: Math.min(...members.map((g) => g.y0)),
      x1: Math.max(...members.map((g) => g.x1)), y1: Math.max(...members.map((g) => g.y1)),
    };
    const taken = new Set(placed.filter((p) =>
      Math.min(p.x1, box.x1) - Math.max(p.x0, box.x0) > 1 && Math.min(p.y1, box.y1) - Math.max(p.y0, box.y0) > 1,
    ).map((p) => p.layer));
    let layer = 0;
    while (taken.has(layer)) layer++;
    if (layer >= MAX_LAYERS) continue; // no layer: its characters count as hidden
    layerOf.set(chain, layer);
    placed.push({ ...box, layer });
  }
  return layerOf;
}

/**
 * A letter is readable if it leaves enough ink of its own (`drawn` against `bare`) and that ink still
 * stands out from what surrounds it once everything else is painted (`finished`).
 */
function isReadable(glyph: Glyph, page: { bare: ImageData; drawn: ImageData; finished: ImageData }, scale: number) {
  const { width, height } = page.bare;
  const x0 = Math.max(0, Math.floor(glyph.x0)), x1 = Math.min(width, Math.ceil(glyph.x1));
  const y0 = Math.max(0, Math.floor(glyph.y0)), y1 = Math.min(height, Math.ceil(glyph.y1));
  const area = (x1 - x0) * (y1 - y0);
  const em = Math.hypot(...glyph.up);
  let ink = 0, inkTotal = 0, restTotal = 0, low = Infinity, high = -Infinity;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const after = brightness(page.finished, i);
      if (Math.abs(brightness(page.drawn, i) - brightness(page.bare, i)) >= MIN_CONTRAST) {
        ink++;
        inkTotal += after;
        const along = (x * glyph.up[0] + y * glyph.up[1]) / em;
        low = Math.min(low, along);
        high = Math.max(high, along);
      } else restTotal += after;
    }
  }
  const rest = area - ink;
  return ink >= MIN_INK * area && rest >= MIN_BACKGROUND * area
    && high - low + 1 >= Math.max(MIN_INK_HEIGHT_PT * scale, MIN_INK_HEIGHT * em)
    && Math.abs(inkTotal / ink - restTotal / rest) >= MIN_CONTRAST_WHEN_FINISHED;
}

const brightness = ({ data }: ImageData, i: number) => 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;

/** Joins characters into lines by where they sit on the page. */
function toText(glyphs: Glyph[]) {
  let text = "";
  let last: Glyph | undefined;
  let space = false;
  for (const glyph of glyphs) {
    if (glyph.isSpace) {
      space = true;
      continue;
    }
    if (last) {
      const { forward, up } = moved(last, glyph);
      if (Math.abs(up) > 0.5 || forward < -1) text += "\n";
      else if (space || forward > 0.15) text += " ";
    }
    text += glyph.text;
    last = glyph;
    space = false;
  }
  // Format, private-use and unassigned code points have no shape a person could read.
  return text.normalize("NFKC").replace(/[\p{Cf}\p{Co}\p{Cn}]/gu, "");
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
const letters = (text: string) => lettersOnly(text).length;
const countLetters = (glyphs: { glyph: Glyph; visible: boolean }[], visible: boolean) =>
  glyphs.filter((g) => g.visible === visible && isLetter(g.glyph.text)).length;
