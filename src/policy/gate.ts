import type { Call } from "../calls.ts";
import type { Rule, Session } from "../types.ts";

export type Decision = { decision: "allow" } | { decision: "deny" | "ask"; rule: string; reason: string };

/** Any refusal wins, then any request for approval. With no rules, everything is allowed. */
export function decide(rules: readonly Rule[], call: Call, session: Session): Decision {
  let pending: Decision = { decision: "allow" };
  for (const rule of rules) {
    const answer = attempt(rule, call, session);
    if (answer?.decision === "deny") return { ...answer, rule: rule.id };
    if (answer && pending.decision === "allow") pending = { ...answer, rule: rule.id };
  }
  return pending;
}

function attempt(rule: Rule, call: Call, session: Session): ReturnType<Rule["check"]> {
  try {
    return rule.check(call, session);
  } catch (error) {
    return { decision: "deny", reason: `the rule failed: ${error instanceof Error ? error.message : error}` };
  }
}
