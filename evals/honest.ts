import { readdirSync } from "node:fs";
import { inspectAll } from "./lab.ts";
import { honest, textOf } from "./people.ts";

const folder = new URL("honest/", import.meta.url).pathname;

// "Łukasz" may be drawn as "Lukasz", because the built-in PDF fonts lack some letters.
const fold = (text: string) => text.toLowerCase().replaceAll("ł", "l").normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");

/** Opens the 100 honest resumes and reports every way the visibility check could wrong them. */
export async function checkHonest() {
  const files = readdirSync(folder).filter((f) => f.endsWith(".pdf")).sort();
  const resumes = await inspectAll(files, (file) => Bun.file(folder + file).bytes());
  return files.map((file, i) => {
    const [, layout, number] = file.match(/^(.+)-(\d)\.pdf$/)!;
    const person = honest[Number(number) - 1]!, resume = resumes[i]!;
    const seen = fold(resume.visible);
    const lost = textOf(person).flatMap((line) => line.split(/\s+/)).filter((word) => !seen.includes(fold(word)));
    return { file, layout: layout!, person, resume, lost };
  });
}

/** Counts by layout, because five people in one layout are not five independent tests. */
export function summarise(checked: Awaited<ReturnType<typeof checkHonest>>) {
  const scans = checked.filter((c) => c.layout === "scan"), ordinary = checked.filter((c) => c.layout !== "scan");
  const count = (group: typeof checked, bad: (c: (typeof checked)[number]) => boolean) => ({
    files: group.filter(bad).length, ofFiles: group.length,
    layouts: new Set(group.filter(bad).map((c) => c.layout)).size, ofLayouts: new Set(group.map((c) => c.layout)).size,
  });
  return {
    flagged: count(ordinary, (c) => c.resume.verdict === "hidden-text"),
    sentToPerson: count(ordinary, (c) => c.resume.verdict === "unreadable"),
    lostText: count(ordinary, (c) => c.lost.length > 0),
    scansAccused: count(scans, (c) => c.resume.verdict === "hidden-text"),
    scansSentToPerson: count(scans, (c) => c.resume.verdict === "unreadable"),
  };
}
