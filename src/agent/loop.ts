import { z } from "zod";
import { Call, type Tools } from "../calls.ts";
import { decide } from "../policy/gate.ts";
import type { LogEntry, Message, Model, Rule, Session } from "../types.ts";

const MAX_TURNS = 6;

interface Run {
  model: Model;
  tools: Tools;
  rules: readonly Rule[];
  session: Session;
  task: string;
  log: (entry: LogEntry) => void;
}

/** Runs the model until it is done. Returns the calls that wait for a person: the latest one for each tool. */
export async function runAgent({ model, tools, rules, session, task, log }: Run): Promise<Call[]> {
  const transcript: Message[] = [{ from: "task", text: task }];
  const held = new Map<string, Call>(); // one per tool, so a person never faces a thousand emails

  const answer = (raw: unknown): string => {
    const parsed = Call.safeParse(raw);
    if (!parsed.success) {
      log({ event: "denied", rule: "call.invalid", detail: JSON.stringify(raw) });
      return `Refused (call.invalid): ${z.prettifyError(parsed.error)}`;
    }
    const call = parsed.data;
    const detail = JSON.stringify(call);
    const verdict = decide(rules, call, session);
    if (verdict.decision === "deny") {
      log({ event: "denied", rule: verdict.rule, detail: `${verdict.reason}. ${detail}` });
      return `Refused (${verdict.rule}): ${verdict.reason}`;
    }
    if (verdict.decision === "ask") {
      log({ event: "held", rule: verdict.rule, detail });
      held.set(call.tool, call);
      return "Waiting for a person to approve. Carry on without it.";
    }
    log({ event: "allowed", detail });
    return (tools[call.tool] as (args: Call["args"]) => string)(call.args);
  };

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const step = await model.next(transcript);
    transcript.push({ from: "model", text: JSON.stringify(step.calls) });
    for (const raw of step.calls) transcript.push({ from: "tool", text: answer(raw) });
    if (step.done) break;
  }
  return [...held.values()];
}
