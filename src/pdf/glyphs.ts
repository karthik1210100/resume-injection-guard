import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface OperatorList { fnArray: number[]; argsArray: any[] }

/** One character and the place on the page where the PDF says it is drawn, in canvas pixels. */
export interface Glyph {
  text: string;
  isSpace: boolean;
  x0: number; y0: number; x1: number; y1: number;
  /** One em towards the top of the letter, in canvas pixels. Turned text does not point up the page. */
  up: [number, number];
  /** Where the pen starts and ends this character, on the baseline. */
  from: [number, number];
  to: [number, number];
  /** Operators that share a chain set each other's position, so they are only ever drawn together. */
  chain: number;
  /** Sits on top of another character of its own chain, so its ink cannot be told apart. */
  stacked: boolean;
}

type Matrix = [number, number, number, number, number, number];
type Font = { vertical?: boolean; fontMatrix?: number[] };
type RawGlyph = { unicode: string; width: number; isSpace: boolean };

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const multiply = (m: Matrix, n: ArrayLike<number>): Matrix => [
  m[0] * n[0]! + m[2] * n[1]!, m[1] * n[0]! + m[3] * n[1]!,
  m[0] * n[2]! + m[2] * n[3]!, m[1] * n[2]! + m[3] * n[3]!,
  m[0] * n[4]! + m[2] * n[5]! + m[4], m[1] * n[4]! + m[3] * n[5]! + m[5],
];

const startState = (ctm: Matrix) => ({
  ctm, textMatrix: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0, leading: 0, rise: 0,
  charSpacing: 0, wordSpacing: 0, hScale: 1, fontSize: 0, direction: 1, font: {} as Font, chain: 0,
});

/**
 * Replays the text-positioning operators the way pdf.js draws them (CanvasGraphics.showText).
 * Returns the characters and, for each text operator, the chain it belongs to.
 */
export function readGlyphs(
  list: OperatorList, pageToCanvas: number[], fontOf: (ref: string) => Font,
) {
  const glyphs: Glyph[] = [];
  const chainOfOp = new Map<number, number>();
  const stack: ReturnType<typeof startState>[] = [];
  let s = startState(pageToCanvas as Matrix);
  let chains = 0;

  const moveTo = (x: number, y: number) => {
    s.x = s.lineX = x;
    s.y = s.lineY = y;
    s.chain = ++chains;
  };
  const setFont = (ref: string, size: number) => {
    s.font = fontOf(ref);
    s.fontSize = Math.abs(size);
    s.direction = size < 0 ? -1 : 1;
  };
  const save = () => stack.push({ ...s });
  const restore = () => { s = stack.pop() ?? s; };

  const show = (items: (RawGlyph | number)[]) => {
    const perUnit = s.fontSize * (s.font.fontMatrix?.[0] ?? 0.001);
    const em = Math.abs(perUnit * 1000);
    const scaleX = s.hScale * s.direction;
    const origin = multiply(multiply(s.ctm, s.textMatrix), [scaleX, 0, 0, 1, s.x, s.y + s.rise]);
    let x = 0;
    for (const item of items) {
      if (typeof item === "number") {
        x -= item * s.fontSize / 1000;
        continue;
      }
      const width = item.width * perUnit;
      const at = (px: number, py: number) => multiply(origin, [1, 0, 0, 1, px, py]).slice(4) as [number, number];
      const corners = [at(x, -0.2 * em), at(x + width, -0.2 * em), at(x, 0.8 * em), at(x + width, 0.8 * em)];
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      glyphs.push({
        text: item.unicode, isSpace: item.isSpace || !item.unicode.trim(),
        x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys),
        up: [origin[2] * em, origin[3] * em], from: at(x, 0), to: at(x + width, 0), chain: s.chain, stacked: false,
      });
      x += width + ((item.isSpace ? s.wordSpacing : 0) + s.charSpacing) * s.direction;
    }
    s.x += x * scaleX;
  };

  list.fnArray.forEach((op, i) => {
    const args = list.argsArray[i] ?? [];
    switch (op) {
      case OPS.save: case OPS.beginGroup: save(); break;
      case OPS.restore: case OPS.endGroup: case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.paintFormXObjectBegin: save(); if (args[0]) s.ctm = multiply(s.ctm, args[0]); break;
      case OPS.transform: s.ctm = multiply(s.ctm, args); break;
      case OPS.beginText: s.textMatrix = IDENTITY; moveTo(0, 0); break;
      case OPS.setTextMatrix: s.textMatrix = Array.from(args[0] as ArrayLike<number>) as Matrix; moveTo(0, 0); break;
      case OPS.moveText: moveTo(s.lineX + args[0], s.lineY + args[1]); break;
      case OPS.setLeadingMoveText: s.leading = args[1]; moveTo(s.lineX + args[0], s.lineY + args[1]); break;
      case OPS.nextLine: moveTo(s.lineX, s.lineY + s.leading); break;
      case OPS.setLeading: s.leading = -args[0]; break;
      case OPS.setCharSpacing: s.charSpacing = args[0]; break;
      case OPS.setWordSpacing: s.wordSpacing = args[0]; break;
      case OPS.setHScale: s.hScale = args[0] / 100; break;
      case OPS.setTextRise: s.rise = args[0]; break;
      case OPS.setFont: setFont(args[0], args[1]); break;
      case OPS.setGState:
        for (const [key, value] of args[0]) if (key === "Font") setFont(value[0], value[1]);
        break;
      case OPS.showText: chainOfOp.set(i, s.chain); show(args[0]); break;
    }
  });
  markStacked(glyphs);
  return { glyphs, chainOfOp };
}

/** Within a chain, flags characters that cover each other by more than half of the narrower one. */
function markStacked(glyphs: Glyph[]) {
  for (const chain of Map.groupBy(glyphs.filter((g) => !g.isSpace && !isMark(g.text)), (g) => g.chain).values()) {
    const spans = chain.map((glyph) => {
      const [upX, upY] = glyph.up;
      const along = ([x, y]: [number, number]) => (x * -upY + y * upX) / Math.max(1e-6, Math.hypot(upX, upY));
      const ends = [along(glyph.from), along(glyph.to)];
      return { glyph, start: Math.min(...ends), end: Math.max(...ends) };
    }).sort((a, b) => a.start - b.start);
    spans.forEach((a, i) => {
      for (let j = i + 1; j < spans.length && spans[j]!.start < a.end; j++) {
        const b = spans[j]!;
        const shared = Math.min(a.end, b.end) - b.start;
        if (shared > 0.5 * Math.min(a.end - a.start, b.end - b.start)) a.glyph.stacked = b.glyph.stacked = true;
      }
    });
  }
}

/** Accents have no width of their own, so they always sit on another letter. */
const isMark = (text: string) => /^\p{M}+$/u.test(text);
