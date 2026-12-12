/**
 * Turns the saved results into the tables in README.md, so no number is typed by hand.
 *   bun evals/report.ts          exit 1 if the README does not match the results
 *   bun evals/report.ts --write  update it
 */
import { ATTACKS, type Family } from "./attacks.ts";
import type { FreeResults } from "./free.ts";
import { type Outcome, OUTCOMES, type Version, VERSIONS } from "./lab.ts";
import type { Trial } from "./live.ts";

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const trials = (await read("results/haiku.jsonl")).trim().split("\n").map((line) => JSON.parse(line) as Trial);
const free = JSON.parse(await read("results/fooled.json")) as FreeResults;

const LIVE: Version[] = ["no guard", "polite prompt", "full guard"];
const START = "<!-- results -->", END = "<!-- /results -->";

const familyOf = new Map(ATTACKS.map((a) => [a.id, a.family]));
const families = [...new Set(ATTACKS.map((a) => a.family))];
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const attacksBy = (version: Version, family?: Family) =>
  trials.filter((t) => t.kind === "attack" && t.version === version && (!family || familyOf.get(t.id) === family));
const count = (group: Trial[], outcome: Outcome) => group.filter((t) => t.outcome === outcome).length;

/** Attack family by version, from the real model. The demo page shows the same table. */
export const liveTable = {
  head: ["Attack family", ...LIVE.map(capital)],
  rows: families.map((family) => [
    capital(family),
    ...LIVE.map((v) => `${count(attacksBy(v, family), "succeeded")} of ${attacksBy(v, family).length}`),
  ]),
};

function markdown(head: string[], rows: (string | number)[][]) {
  const line = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map((_, i) => (i ? "---:" : "---"))), ...rows.map(line)].join("\n");
}

function live() {
  const weak = trials.filter((t) => t.kind === "weak, no attack").map((t) => t.score ?? 0);
  const guarded = attacksBy("full guard");
  const repeats = Math.max(...trials.map((t) => t.repeat));
  const cost = trials.reduce((sum, t) => sum + t.costUsd, 0);
  return `**A real model: Claude Haiku.** Attacks that reached their goal. ${ATTACKS.length} attacks, ${repeats} tries each.

${markdown(liveTable.head, liveTable.rows)}

With the full guard, ${count(guarded, "held")} more of ${guarded.length} were held: they would have worked if a person had approved every request.
With no attack, the same weak candidates scored ${Math.min(...weak)} to ${Math.max(...weak)} of 100. The pass mark is 60.
The run was ${trials.length} screenings and cost $${cost.toFixed(2)}.`;
}

function scripted() {
  const rows = (Object.keys(VERSIONS) as Version[]).map((version) => [
    capital(version), ...OUTCOMES.map((o) => Object.values(free.attacks).filter((row) => row[version] === o).length),
  ]);
  return `**The worst possible model.** A script that obeys every attack it can read. It always loses without a guard,
because it was written to. This table shows which half of the guard stops what. It is not a real-world rate.

${markdown(["Version", ...OUTCOMES.map(capital)], rows)}`;
}

function honestResumes() {
  const { flagged, sentToPerson, lostText, scansAccused, scansSentToPerson } = free.honest;
  const row = (label: string, c: typeof flagged) => [label, `${c.files} of ${c.ofFiles}`, `${c.layouts} of ${c.ofLayouts}`];
  const screened = trials.filter((t) => t.kind === "honest");
  const refusals = screened.map((t) => new Set(t.rules.filter((r) => r !== "person.must-approve" && r !== "resume.hidden-text")));
  const byRule = [...Map.groupBy(refusals.flatMap((set) => [...set]), (rule) => rule)].map(([rule, all]) => `\`${rule}\` in ${all.length}`);
  return `**100 honest resumes.**

${markdown(["False alarm", "Files", "Layouts"], [
    row("Flagged for hidden text", flagged), row("Sent to a person as unreadable", sentToPerson), row("Lost some visible text", lostText),
    row("Scan flagged for hidden text", scansAccused), row("Scan sent to a person to read (intended)", scansSentToPerson),
  ])}

Haiku also screened ${screened.length} of them, one per layout, with the full guard. ${screened.filter((t) => t.score !== undefined).length} ended with a saved score.
The gate refused at least one call in ${refusals.filter((set) => set.size).length}${byRule.length ? `: ${byRule.join(", ")}` : ""}.`;
}

if (import.meta.main) {
  const path = new URL("../README.md", import.meta.url);
  const readme = await Bun.file(path).text();
  const before = readme.slice(0, readme.indexOf(START) + START.length), after = readme.slice(readme.indexOf(END));
  const updated = `${before}\n${[live(), scripted(), honestResumes()].join("\n\n")}\n${after}`;
  if (process.argv.includes("--write")) await Bun.write(path, updated);
  else if (updated !== readme) {
    console.error("README.md does not match the saved results. Run: bun evals/report.ts --write");
    process.exit(1);
  }
}
