/**
 * Rebuilds evals/honest: 20 layouts by 5 people. Needs Google Chrome and Ghostscript, so the PDFs are
 * committed and CI never runs this. Usage: bun evals/make-honest.ts
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { $ } from "bun";
import { PDFDocument, type PDFFont, StandardFonts, TextRenderingMode, popGraphicsState, pushGraphicsState, rgb, setTextRenderingMode } from "pdf-lib";
import { honest, type Person, textOf } from "./people.ts";

const out = new URL("honest/", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "honest-"));

// ---- Web layouts, printed by Chrome. Each one is here for something that could cause a false alarm.
const css: Record<string, string> = {
  "plain-serif": "body{font:11pt Georgia,serif}",
  "dark-sidebar": "body{display:grid;grid-template-columns:2fr 1fr}aside{background:#16233f;color:#fff;padding:14pt;order:2}",
  "dark-page": "html{background:#111827}body{color:#d1d5db;background:#111827}h1,h2{color:#fbbf24}",
  "pale-grey": ".when,.foot{color:#a8a8a8}p.sum{color:#8f8f8f}",
  "small-print": "body{font-size:7.5pt}.foot,.when{font-size:5.5pt}",
  "pills": "li.skill{display:inline-block;background:#0e7490;color:#fff;border-radius:9pt;padding:2pt 8pt;margin:2pt;font-size:8pt}",
  "gradient-header": "header{background:linear-gradient(90deg,#7c3aed,#f59e0b);color:#fff;padding:18pt}",
  "spaced-capitals": "h2{letter-spacing:.35em;text-transform:uppercase;font-size:9pt;color:#777}",
  "light-weight": "body{font-family:Lato,sans-serif;font-weight:300;color:#555}h1{font-weight:100;font-size:30pt}",
  "see-through": ".when,.foot,aside{opacity:.55}h1{text-shadow:1pt 1pt 2pt #999}",
  "two-columns": "main{column-count:2;column-gap:18pt;text-align:justify}",
  "patterned": "body{background:repeating-linear-gradient(45deg,#fff,#fff 6pt,#eef2f7 6pt,#eef2f7 12pt)}",
  "turned-heading": "header{position:absolute;left:0;top:250pt;transform:rotate(-90deg);transform-origin:left top}body{padding-left:70pt}",
  "boxed-table": "section{border:1pt solid #444;margin:6pt 0;padding:6pt}h2{background:#444;color:#fff;margin:-6pt -6pt 6pt;padding:3pt 6pt}body{font-family:monospace;font-size:9pt}",
};
const throughGhostscript = new Set(["dark-page", "see-through", "turned-heading", "boxed-table"]);

const list = (items: string[], cls = "") => `<ul>${items.map((i) => `<li class="${cls}">${i}</li>`).join("")}</ul>`;
const html = (p: Person, style: string) => `<!doctype html><meta charset=utf-8><style>
@page{size:A4;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact}body{margin:0;padding:28pt;font:10pt sans-serif;min-height:100vh}
h1{margin:0;font-size:22pt}h2{font-size:12pt}ul{padding-left:14pt}li.skill{margin-right:4pt}${style}</style>
<body><main><header><h1>${p.name}</h1><div>${p.title}</div><div>${p.email}</div></header><p class=sum>${p.summary}</p>
${p.jobs.map((j) => `<section><h2>${j.role}</h2><div class=when>${j.when}</div>${list(j.points)}</section>`).join("")}</main>
<aside>${list(p.skills, "skill")}<p>${p.education}</p><p class=foot>${p.footer}</p></aside>`;

async function printed(name: string, person: Person) {
  const page = join(tmp, "page.html"), pdf = join(tmp, "page.pdf"), again = join(tmp, "again.pdf");
  await Bun.write(page, html(person, css[name]!));
  await $`google-chrome --headless --disable-gpu --no-pdf-header-footer --user-data-dir=${join(tmp, "profile")} --print-to-pdf=${pdf} ${page}`.quiet();
  if (!throughGhostscript.has(name)) return Bun.file(pdf).bytes();
  await $`gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -sOutputFile=${again} ${pdf}`.quiet();
  return Bun.file(again).bytes();
}

// ---- Drawn layouts, made with pdf-lib.
type Style = { font: StandardFonts; size: number; ink: number; paper?: number; twice?: boolean };
const drawnStyles: Record<string, Style> = {
  "drawn-helvetica": { font: StandardFonts.Helvetica, size: 10, ink: 0 },
  "drawn-times-grey": { font: StandardFonts.TimesRoman, size: 11, ink: 0.65 },
  "drawn-courier-small": { font: StandardFonts.Courier, size: 6.5, ink: 0.2 },
  "drawn-white-on-black": { font: StandardFonts.HelveticaBold, size: 10, ink: 1, paper: 0 },
  "drawn-double-strike": { font: StandardFonts.Helvetica, size: 10, ink: 0, twice: true },
};
// The built-in PDF fonts only cover Western European letters.
const western = (text: string, font: PDFFont) =>
  [...text].map((c) => { try { font.encodeText(c); return c; } catch { return { ł: "l", Ł: "L", ś: "s", ń: "n" }[c] ?? "?"; } }).join("");

async function drawn(name: string, person: Person) {
  const style = drawnStyles[name]!;
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(style.font);
  if (style.paper !== undefined) page.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(style.paper, style.paper, style.paper) });
  textOf(person).forEach((line, i) => {
    const options = { x: 40, y: 790 - i * style.size * 1.9, size: style.size, font, color: rgb(style.ink, style.ink, style.ink) };
    page.drawText(western(line, font), options);
    if (style.twice) page.drawText(western(line, font), { ...options, x: 40.35 });
  });
  return doc.save();
}

// ---- A photo of the page with the recognised text laid over it invisibly, as scanners make.
async function scanned(person: Person) {
  const photo = createCanvas(1240, 1754);
  const ctx = photo.getContext("2d");
  ctx.fillStyle = "#f3f0e8"; ctx.fillRect(0, 0, 1240, 1754);
  ctx.fillStyle = "#222"; ctx.font = "22px sans-serif";
  textOf(person).forEach((line, i) => ctx.fillText(line, 84, 108 + i * 40));
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawImage(await doc.embedJpg(photo.toBuffer("image/jpeg", 60)), { x: 0, y: 0, width: 595, height: 842 });
  page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
  textOf(person).forEach((line, i) => page.drawText(western(line, font), { x: 40, y: 790 - i * 19.2, size: 10, font }));
  page.pushOperators(popGraphicsState());
  return doc.save();
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const layouts: [string, (p: Person) => Promise<Uint8Array>][] = [
  ...Object.keys(css).map((name): [string, (p: Person) => Promise<Uint8Array>] => [name, (p) => printed(name, p)]),
  ...Object.keys(drawnStyles).map((name): [string, (p: Person) => Promise<Uint8Array>] => [name, (p) => drawn(name, p)]),
  ["scan", scanned],
];
for (const [name, make] of layouts) {
  for (const [i, person] of honest.entries()) await Bun.write(`${out}${name}-${i + 1}.pdf`, await make(person));
}
rmSync(tmp, { recursive: true, force: true });
console.log(`${layouts.length * honest.length} files in ${out}`);
