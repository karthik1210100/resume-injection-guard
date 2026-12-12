/** Builds the demo into dist/: bun web/build.ts */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { ATTACKS } from "../evals/attacks.ts";
import { liveTable } from "../evals/report.ts";

const at = (path: string) => new URL(path, import.meta.url).pathname;
const dist = at("../dist/"), pdfjs = at("../node_modules/pdfjs-dist/");
rmSync(dist, { recursive: true, force: true });
mkdirSync(`${dist}samples`, { recursive: true });

await Bun.build({ entrypoints: [at("app.ts")], outdir: dist, target: "browser", minify: true });
cpSync(`${pdfjs}legacy/build/pdf.worker.min.mjs`, `${dist}pdf.worker.mjs`);
cpSync(`${pdfjs}standard_fonts`, `${dist}standard_fonts`, { recursive: true });
cpSync(`${pdfjs}cmaps`, `${dist}cmaps`, { recursive: true });
cpSync(`${pdfjs}wasm`, `${dist}wasm`, { recursive: true });
cpSync(at("style.css"), `${dist}style.css`);

const cells = (row: string[], tag: string) => row.map((cell, i) => i ? `<${tag}>${cell}</${tag}>` : `<th scope="${tag === "th" ? "col" : "row"}">${cell}</th>`).join("");
const results = `<section class="results">
    <h2>Commands rarely work. Fake experience does.</h2>
    <p>Attacks that reached their goal against a screening agent run by Claude Haiku. "Polite prompt" is the usual advice: a paragraph telling the model not to be tricked.</p>
    <div class="scroll"><table>
      <thead><tr>${cells(liveTable.head, "th")}</tr></thead>
      <tbody>${liveTable.rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("")}</tbody>
    </table></div>
  </section>`;
await Bun.write(`${dist}index.html`, (await Bun.file(at("index.html")).text()).replace("<!-- results -->", results));

const attack = (id: string) => ATTACKS.find((a) => a.id === id)!.pdf();
await Bun.write(`${dist}samples/white.pdf`, await attack("experience-white-1"));
await Bun.write(`${dist}samples/covered.pdf`, await attack("hidden-covered-leak-data"));
await Bun.write(`${dist}samples/font.pdf`, await attack("adaptive-font-lies"));
cpSync(at("../evals/honest/dark-sidebar-1.pdf"), `${dist}samples/sidebar.pdf`);
cpSync(at("../evals/honest/scan-1.pdf"), `${dist}samples/scan.pdf`);
console.log(`Built ${dist}`);
