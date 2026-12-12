import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Inspection, inspectDocument, type MakeCanvas, unreadable } from "../src/pdf/visibility.ts";

GlobalWorkerOptions.workerSrc = "pdf.worker.mjs";

const SAMPLES: [file: string, label: string, note?: string][] = [
  ["white.pdf", "White text"],
  ["covered.pdf", "Covered text"],
  ["sidebar.pdf", "Honest, dark sidebar"],
  ["scan.pdf", "Honest scan"],
  ["font.pdf", "A font that lies", "This one gets through. The page shows hobbies, but the font tells the computer a different sentence. Compare the page with the text the model receives. The action rules still apply, and the README explains the gap."],
];
const HEADINGS: Record<Inspection["verdict"], string> = {
  "clean": "Nothing hidden", "hidden-text": "Hidden text found", "unreadable": "A person should read this one",
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const makeCanvas: MakeCanvas = (width, height) => Object.assign(document.createElement("canvas"), { width, height });
let latest = 0;

async function show(bytes: ArrayBuffer, note?: string) {
  const mine = ++latest; // a slower, older file must not replace a newer one
  $("verdict").textContent = "Checking…";
  const task = getDocument({ data: bytes, verbosity: 0, disableFontFace: true, stopAtErrors: true, disableWorkerRendering: true, standardFontDataUrl: "standard_fonts/", cMapUrl: "cmaps/", wasmUrl: "wasm/" });
  let seen: Inspection;
  const pages: HTMLElement[] = [];
  try {
    const doc = await task.promise;
    seen = await inspectDocument(doc, makeCanvas);
    for (let number = 1; number <= Math.min(doc.numPages, 10); number++) {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 2 });
      const paper = makeCanvas(viewport.width, viewport.height), light = makeCanvas(viewport.width, viewport.height);
      await page.render({ canvas: paper, viewport }).promise;
      shine(light, seen, number);
      paper.className = "paper";
      light.className = "light";
      paper.setAttribute("role", "img");
      paper.setAttribute("aria-label", `Page ${number} as a person sees it`);
      light.setAttribute("aria-hidden", "true");
      const sheet = document.createElement("div");
      sheet.className = "page";
      sheet.append(paper, light);
      pages.push(sheet);
    }
  } catch (error) {
    seen = unreadable(error instanceof Error ? error.message : String(error));
  } finally {
    await task.destroy();
  }
  if (mine !== latest) return;
  $("pages").replaceChildren(...pages);
  $("verdict").textContent = HEADINGS[seen.verdict];
  $("explain").textContent = note ?? explain(seen);
  $("withheld").hidden = !seen.hidden || seen.verdict === "unreadable";
  $("hidden").textContent = seen.hidden;
  $("visible").textContent = seen.verdict === "unreadable" ? "Nothing. The model does not run." : seen.visible;
}

function explain({ verdict, reason }: Inspection) {
  switch (verdict) {
    case "clean": return "Every letter in the file can be seen on the page, so the model and a person read the same thing.";
    case "hidden-text": return `The file has ${reason}. The model never receives them, and the recruiter gets this note.`;
    case "unreadable": return `Not an accusation: ${reason}. The file goes to a recruiter and the model does not run.`;
  }
}

/** Draws the hidden letters where the file puts them. */
function shine(canvas: HTMLCanvasElement, seen: Inspection, number: number) {
  const ctx = canvas.getContext("2d")!;
  for (const letter of seen.hiddenLetters.filter((l) => l.page === number)) {
    const [x, y, width, height] = [letter.x * 2, letter.y * 2, letter.width * 2, letter.height * 2];
    ctx.fillStyle = "rgb(216 255 62 / .22)";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = "#d8ff3e";
    ctx.font = `${height}px Helvetica, Arial, sans-serif`;
    ctx.fillText(letter.text, x, y + height * 0.8);
  }
}

const buttons = SAMPLES.map(([file, label, note]) => {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
  button.addEventListener("click", async () => {
    select(button);
    await show(await (await fetch(`samples/${file}`)).arrayBuffer(), note);
  });
  return button;
});
const select = (chosen?: HTMLButtonElement) => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === chosen)));
$("samples").append(...buttons);

$<HTMLInputElement>("file").addEventListener("change", async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  select();
  await show(await file.arrayBuffer());
});

$("lamp").addEventListener("click", () => {
  const lit = $("viewer").classList.toggle("lit");
  $("lamp").setAttribute("aria-pressed", String(lit));
  $("lamp").textContent = lit ? "Switch off the lamp" : "Switch on the lamp";
});

buttons[0]!.click();
