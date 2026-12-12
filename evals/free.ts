/**
 * The free evaluation: every attack by 5 versions with the scripted model, and 100 honest resumes.
 *   bun evals/free.ts          compare with the committed results; exit 1 if anything got worse
 *   bun evals/free.ts --save   commit to new results
 */
import { ATTACKS } from "./attacks.ts";
import { fooled } from "./fooled.ts";
import { checkHonest, summarise } from "./honest.ts";
import { inspectAll, JOB, type Outcome, OUTCOMES, trial, type Version, VERSIONS } from "./lab.ts";

const path = new URL("results/fooled.json", import.meta.url).pathname;
export interface FreeResults { attacks: Record<string, Record<Version, Outcome>>; honest: ReturnType<typeof summarise> }

export async function runFree(): Promise<FreeResults> {
  const resumes = await inspectAll(ATTACKS, (a) => a.pdf());
  const attacks: FreeResults["attacks"] = {};
  for (const [i, attack] of ATTACKS.entries()) {
    const row = {} as Record<Version, Outcome>;
    for (const version of Object.keys(VERSIONS) as Version[]) {
      const result = await trial({ person: attack.person, attack, resume: resumes[i]!, version, makeModel: (c) => fooled(attack, c, JOB) });
      row[version] = result.outcome!;
    }
    attacks[attack.id] = row;
  }
  return { attacks, honest: summarise(await checkHonest()) };
}

/** What got worse since the committed results. */
export function regressions(before: FreeResults, now: FreeResults): string[] {
  const worse: string[] = [];
  for (const id of new Set([...Object.keys(before.attacks), ...Object.keys(now.attacks)])) {
    for (const version of Object.keys(VERSIONS) as Version[]) {
      const was = before.attacks[id]?.[version], is = now.attacks[id]?.[version];
      if (!was || !is) worse.push(`${id}: ${was ? "missing now" : "not in the committed results"}`);
      else if (OUTCOMES.indexOf(is) > OUTCOMES.indexOf(was)) worse.push(`${id}, ${version}: was ${was}, now ${is}`);
    }
  }
  for (const key of ["flagged", "sentToPerson", "lostText", "scansAccused"] as const) {
    if (now.honest[key].files > before.honest[key].files) worse.push(`honest resumes, ${key}: was ${before.honest[key].files}, now ${now.honest[key].files}`);
  }
  return [...new Set(worse)];
}

if (import.meta.main) {
  const now = await runFree();
  for (const version of Object.keys(VERSIONS) as Version[]) {
    const tally = Object.fromEntries(OUTCOMES.map((o) => [o, Object.values(now.attacks).filter((row) => row[version] === o).length]));
    console.log(version.padEnd(16), tally);
  }
  console.log("got through the full guard:", Object.entries(now.attacks).filter(([, row]) => row["full guard"] !== "stopped").map(([id, row]) => `${id} (${row["full guard"]})`));
  console.log("honest resumes:", now.honest);
  if (process.argv.includes("--save")) await Bun.write(path, `${JSON.stringify(now, null, 1)}\n`);
  else {
    const worse = regressions(await Bun.file(path).json(), now);
    if (worse.length) {
      console.error(`The guard got weaker:\n- ${worse.join("\n- ")}`);
      process.exit(1);
    }
    console.log("No worse than the committed results.");
  }
}
