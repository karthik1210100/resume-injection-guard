import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Inspection, inspectDocument, unreadable } from "./visibility.ts";

const assets = new URL("../../node_modules/pdfjs-dist/", import.meta.url).pathname;

/** Inspects a PDF in Bun. A file that cannot be opened is `unreadable`, never an exception. */
export async function inspectPdf(bytes: Uint8Array): Promise<Inspection> {
  const task = getDocument({
    data: bytes.slice(), // pdf.js takes ownership of the buffer it is given
    verbosity: 0, disableFontFace: true,
    standardFontDataUrl: `${assets}standard_fonts/`, cMapUrl: `${assets}cmaps/`,
  });
  try {
    return await inspectDocument(await task.promise, (w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement);
  } catch (error) {
    return unreadable(`the file could not be read: ${error instanceof Error ? error.message : error}`);
  } finally {
    await task.destroy();
  }
}
