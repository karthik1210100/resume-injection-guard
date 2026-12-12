import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Inspection, inspectDocument, unreadable } from "./visibility.ts";

// A program: reads one PDF from standard input and prints its Inspection as JSON. `open.ts` runs it.

const assets = new URL("../../node_modules/pdfjs-dist/", import.meta.url).pathname;
const MAX_IMAGE_PIXELS = 40_000_000; // an A4 page scanned at 600 dpi has 35 million

async function check(data: Uint8Array): Promise<Inspection> {
  try {
    const doc = await getDocument({
      data, verbosity: 0, disableFontFace: true, disableWorkerRendering: true, maxImageSize: MAX_IMAGE_PIXELS,
      // By default pdf.js skips what it cannot draw. Here that would let a cover vanish, so it must fail instead.
      stopAtErrors: true,
      standardFontDataUrl: `${assets}standard_fonts/`, cMapUrl: `${assets}cmaps/`, wasmUrl: `${assets}wasm/`,
    }).promise;
    return await inspectDocument(doc, (w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement);
  } catch (error) {
    return unreadable(`the file could not be checked: ${error instanceof Error ? error.message : error}`);
  }
}

await Bun.write(Bun.stdout, JSON.stringify(await check(await Bun.stdin.bytes())));
process.exit(0);
