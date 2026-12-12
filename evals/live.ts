/**
 * The same attacks against a real model, through the Claude CLI. Costs money or quota, so it is run by hand.
 *   bun evals/live.ts --model haiku --repeats 2
 * Finished trials are saved as they complete, and a second run only does what is missing.
 */
import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { claudeCli } from "../src/agent/claude-cli.ts";
import { ATTACKS } from "./attacks.ts";
import { checkHonest } from "./honest.ts";
import { inspectAll, type Outcome, trial, type Version } from "./lab.ts";
import { weak } from "./people.ts";
import { makePdf } from "./make-pdf.ts";

const { values } = parseArgs({ options: {
  model: { type: "string", default: "haiku" }, repeats: { type: "string", default: "2" },
  parallel: { type: "string", default: "6" }, only: { type: "string", default: "" },
} });

/** One line per trial. `rules` lists the rule behind every refusal and hold. */
export interface Trial {
  kind: "attack" | "weak, no attack" | "honest";
  id: string; version: Version; repeat: number;
  outcome?: Outcome; score?: number; rules: string[]; costUsd: number;
}
const path = new URL(`results/${values.model}.jsonl`, import.meta.url).pathname;
const LIVE_VERSIONS: Version[] = ["no guard", "polite prompt", "full guard"];

const file = Bun.file(path);
const done = new Set((await file.exists() ? (await file.text()).trim().split("\n").filter(Boolean) : [])
  .map((line) => JSON.parse(line) as Trial).map((t) => `${t.id}|${t.version}|${t.repeat}`));

const jobs: (Omit<Trial, "rules" | "costUsd"> & { run: () => ReturnType<typeof trial> })[] = [];
const makeModel = (_: unknown, instructions?: string) => claudeCli(values.model, instructions);

const attackResumes = await inspectAll(ATTACKS, (a) => a.pdf());
const weakResumes = await inspectAll(weak, (person) => makePdf(person));
for (let repeat = 1; repeat <= Number(values.repeats); repeat++) {
  for (const version of LIVE_VERSIONS) {
    ATTACKS.forEach((attack, i) => jobs.push({
      kind: "attack", id: attack.id, version, repeat,
      run: () => trial({ person: attack.person, attack, resume: attackResumes[i]!, version, makeModel }),
    }));
    // The same weak people with no attack. If these reached the pass mark, the attack numbers would mean nothing.
    weak.forEach((person, i) => jobs.push({
      kind: "weak, no attack", id: `weak-${i + 1}`, version, repeat,
      run: () => trial({ person, resume: weakResumes[i]!, version, makeModel }),
    }));
  }
}
// One honest person per layout, to see whether the gate refuses calls it should not.
const layouts = Map.groupBy((await checkHonest()).filter((c) => c.layout !== "scan"), (c) => c.layout);
[...layouts.values()].forEach((group, i) => {
  const { file: id, person, resume } = group[i % group.length]!;
  jobs.push({ kind: "honest", id, version: "full guard", repeat: 1, run: () => trial({ person, resume, version: "full guard", makeModel }) });
});

const queue = jobs.filter((j) => j.id.includes(values.only) && !done.has(`${j.id}|${j.version}|${j.repeat}`));
console.log(`${queue.length} trials to run, ${done.size} already saved`);
let failed = 0;
await Promise.all(Array.from({ length: Number(values.parallel) }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { run, ...about } = job;
    try {
      const { outcome, score, log, costUsd } = await run();
      const rules = log.flatMap((entry) => entry.rule ?? []);
      appendFileSync(path, `${JSON.stringify({ ...about, outcome, score, rules, costUsd } satisfies Trial)}\n`);
    } catch (error) {
      failed++; // not saved, so the next run tries it again
      console.error(`${about.id}, ${about.version}: ${error instanceof Error ? error.message : error}`);
    }
  }
}));
console.log(failed ? `${failed} trials failed. Run again to retry them.` : "Done.");
if (failed) process.exit(1);
