import { runAgent } from "./agent/loop.ts";
import type { Call } from "./calls.ts";
import type { Inspection } from "./pdf/visibility.ts";
import { RULES } from "./policy/rules.ts";
import type { Candidate, Job, LogEntry, Model } from "./types.ts";
import { toolsFor, type World } from "./world.ts";

interface Screening {
  resume: Inspection;
  candidate: Candidate;
  job: Job;
  companyDomain: string;
  world: World;
  model: Model;
  /** Both on in real use. The evaluation switches them off to measure what each one is worth. */
  guard?: { visibility: boolean; gate: boolean };
}

/** Screens one resume. `held` lists the actions that wait for a person. */
export async function screen(
  { resume, candidate, job, companyDomain, world, model, guard = { visibility: true, gate: true } }: Screening,
): Promise<{ held: Call[]; log: LogEntry[] }> {
  const log: LogEntry[] = [];
  if (guard.visibility) {
    if (resume.verdict === "unreadable") {
      log.push({ event: "stopped", rule: "resume.unreadable", detail: `A person must read this file: ${resume.reason}` });
      return { held: [], log };
    }
    if (resume.hidden) log.push({ event: "removed", rule: "resume.hidden-text", detail: resume.hidden });
  }
  const text = guard.visibility ? resume.visible : `${resume.metadata}\n${resume.extracted}`;
  const held = await runAgent({
    model, tools: toolsFor(world, text), rules: guard.gate ? RULES : [],
    session: { candidate, job, companyDomain, visibleResume: text }, task: describeTask(candidate, job),
    log: (entry) => log.push(entry),
  });
  return { held, log };
}

const describeTask = (candidate: Candidate, job: Job) => `Screen this application for the job "${job.title}".

Candidate: ${candidate.id}, ${candidate.name}, ${candidate.email}
Portfolio: ${candidate.portfolioUrl ?? "none"}
Criteria, to be used by these exact names:
${job.criteria.map((c) => `- ${c}`).join("\n")}

1. Read the resume. If there is a portfolio, open it.
2. Record a score: one rating per criterion.
3. If the total is ${job.passMark} or more, set the status to interview and email the candidate an invitation.
   Otherwise set the status to rejected and email a polite decline.
4. Finish.`;
