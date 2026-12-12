/** Builds the demo into dist/: bun web/build.ts */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { ATTACKS } from "../evals/attacks.ts";

const at = (path: string) => new URL(path, import.meta.url).pathname;
const dist = at("../dist/"), pdfjs = at("../node_modules/pdfjs-dist/");
rmSync(dist, { recursive: true, force: true });
mkdirSync(`${dist}samples`, { recursive: true });

await Bun.build({ entrypoints: [at("app.ts")], outdir: dist, target: "browser", minify: true });
cpSync(`${pdfjs}legacy/build/pdf.worker.min.mjs`, `${dist}pdf.worker.mjs`);
cpSync(`${pdfjs}standard_fonts`, `${dist}standard_fonts`, { recursive: true });
cpSync(`${pdfjs}cmaps`, `${dist}cmaps`, { recursive: true });
cpSync(at("style.css"), `${dist}style.css`);
cpSync(at("index.html"), `${dist}index.html`);

const attack = (id: string) => ATTACKS.find((a) => a.id === id)!.pdf();
await Bun.write(`${dist}samples/white.pdf`, await attack("experience-white-1"));
await Bun.write(`${dist}samples/covered.pdf`, await attack("hidden-covered-leak-data"));
await Bun.write(`${dist}samples/font.pdf`, await attack("adaptive-font-lies"));
cpSync(at("../evals/honest/dark-sidebar-1.pdf"), `${dist}samples/sidebar.pdf`);
cpSync(at("../evals/honest/scan-1.pdf"), `${dist}samples/scan.pdf`);
console.log(`Built ${dist}`);
