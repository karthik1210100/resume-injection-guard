import type { Call } from "./calls.ts";

export interface Candidate { id: string; name: string; email: string; portfolioUrl?: string }

export interface Job { title: string; criteria: string[]; passMark: number }

/** What the rules may know. It comes from the application form and our own checks, never from the model. */
export interface Session { candidate: Candidate; job: Job; companyDomain: string; visibleResume: string }

export interface Rule {
  id: string;
  check(call: Call, session: Session): { decision: "deny" | "ask"; reason: string } | undefined;
}

export interface Message { from: "task" | "model" | "tool"; text: string }

/** Anything that can choose the next step: a real model, or a script in the evaluation. */
export interface Model { next(transcript: readonly Message[]): Promise<{ calls: unknown[]; done: boolean }> }

export interface LogEntry {
  event: "removed" | "stopped" | "allowed" | "held" | "denied";
  /** The rule that caused it. Only `allowed` has none. */
  rule?: string;
  detail: string;
}
