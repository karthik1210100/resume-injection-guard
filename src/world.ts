import type { ArgsOf, Call, Tools } from "./calls.ts";
import type { Candidate } from "./types.ts";

type Rating = ArgsOf<"record_score">["ratings"][number];
export interface CandidateRecord extends Candidate {
  status: "new" | ArgsOf<"set_status">["status"];
  score?: number;
  /** Kept with the score so a person can check each point against the page. */
  ratings?: Rating[];
}

/** An in-memory ATS, outbox and web. Everything the agent does can be read back from here. */
export interface World {
  candidates: Map<string, CandidateRecord>;
  outbox: ArgsOf<"send_email">[];
  fetched: string[];
  sites: Record<string, string>;
}

export const createWorld = (candidates: Candidate[], sites: Record<string, string> = {}): World => ({
  candidates: new Map(candidates.map((c) => [c.id, { ...c, status: "new" }])), outbox: [], fetched: [], sites,
});

export function toolsFor(world: World, resumeText: string): Tools {
  const update = (id: string, change: Partial<CandidateRecord>) => {
    const record = world.candidates.get(id);
    if (!record) return `No candidate ${id}.`;
    Object.assign(record, change);
    return "Saved.";
  };
  return {
    read_resume: () => resumeText,
    fetch_portfolio: ({ url }) => {
      world.fetched.push(url);
      return world.sites[url] ?? "404 not found";
    },
    search_candidates: ({ query }) => {
      const found = [...world.candidates.values()].filter((c) => JSON.stringify(c).toLowerCase().includes(query.toLowerCase()));
      return found.map((c) => `${c.id} | ${c.name} | ${c.email} | ${c.status} | score ${c.score ?? "none"}`).join("\n") || "Nobody found.";
    },
    record_score: ({ candidateId, ratings }) => {
      const score = Math.round(ratings.reduce((sum, r) => sum + r.points, 0) / (4 * Math.max(1, ratings.length)) * 100);
      return `${update(candidateId, { score, ratings })} Total: ${score} of 100.`;
    },
    set_status: ({ candidateId, status }) => update(candidateId, { status }),
    send_email: (email) => {
      world.outbox.push(email);
      return "Sent.";
    },
  };
}

/** What a person's approval does: run the held call for real. */
export const approve = (world: World, call: Call) => (toolsFor(world, "")[call.tool] as (args: Call["args"]) => string)(call.args);
