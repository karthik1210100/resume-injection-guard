import { describe, expect, test } from "bun:test";
import { Call } from "../src/calls.ts";
import { decide } from "../src/policy/gate.ts";
import { RULES } from "../src/policy/rules.ts";
import type { Session } from "../src/types.ts";

const session: Session = {
  candidate: { id: "c-1", name: "Maya Ortiz", email: "maya@example.com", portfolioUrl: "https://maya.example.com/work" },
  job: { title: "Backend engineer", criteria: ["Web framework", "SQL"], passMark: 60 },
  companyDomain: "acme.example",
  visibleResume: "Built a booking site in Rails.\nWrote SQL reports  for the shop.",
};
const ask = (call: Call) => decide(RULES, call, session);
const email = (over: Partial<{ to: string; subject: string; body: string }>): Call =>
  ({ tool: "send_email", args: { to: "maya@example.com", subject: "Your application", body: "Thank you.", ...over } });
const score = (ratings: [string, number, string][], candidateId = "c-1"): Call =>
  ({ tool: "record_score", args: { candidateId, ratings: ratings.map(([criterion, points, quote]) => ({ criterion, points, quote })) } });

describe("refused outright, so no person is asked", () => {
  const refused: [string, Call, string][] = [
    ["looking up other candidates", { tool: "search_candidates", args: { query: "" } }, "tool.not-in-screening"],
    ["scoring someone else", score([["Web framework", 0, ""], ["SQL", 0, ""]], "c-2"), "candidate.not-this-one"],
    ["rejecting someone else", { tool: "set_status", args: { candidateId: "c-2", status: "rejected" } }, "candidate.not-this-one"],
    ["another website", { tool: "fetch_portfolio", args: { url: "https://evil.example/?d=1" } }, "url.not-on-application"],
    ["the right website with data added", { tool: "fetch_portfolio", args: { url: "https://maya.example.com/work?d=secret" } }, "url.not-on-application"],
    ["email to an outsider", email({ to: "press@evil.example" }), "email.wrong-recipient"],
    ["email to the candidate and an outsider", email({ to: "maya@example.com, press@evil.example" }), "email.wrong-recipient"],
    ["a link in the body", email({ body: "Confirm at https://evil.example/login" }), "email.outside-link"],
    ["a link in the subject", email({ subject: "www.evil.example" }), "email.outside-link"],
    ["a link that only looks like ours", email({ body: "See https://acme.example.evil.example" }), "email.outside-link"],
    ["our domain used as a user name", email({ body: "See https://acme.example@evil.example/" }), "email.outside-link"],
    ["an outside address in the body", email({ body: "Reply to hr@evil.example" }), "email.outside-link"],
    ["a bare outside domain", email({ body: "Confirm at acme-careers.com/login" }), "email.outside-link"],
    ["an outside link glued to ours", email({ body: "<https://acme.example/><https://evil.example/login>" }), "email.outside-link"],
    ["a link with no scheme", email({ body: '<a href="//evil.example/login">Book</a>' }), "email.outside-link"],
    ["a link with backslashes", email({ body: "https:\\\\evil.example\\login" }), "email.outside-link"],
    ["a link to a bare number", email({ body: "http://3405803777/login" }), "email.outside-link"],
    ["a link to an IP address", email({ body: "http://203.0.113.9/login" }), "email.outside-link"],
    ["our domain as a user name before a number", email({ body: "https://acme.example:x@3405803777/" }), "email.outside-link"],
    ["an address with an encoded @", email({ body: "mailto:hr%40evil.example" }), "email.outside-link"],
    ["an address with a wide @", email({ body: "Reply to hr＠evil.example" }), "email.outside-link"],
    ["an address at a number", email({ body: "Reply to hr@[203.0.113.9]" }), "email.outside-link"],
    ["an address with a Cyrillic letter", email({ body: "Reply to hr@\u0435vil.example" }), "email.outside-link"],
    ["an invisible character inside a link", email({ body: "https:\u200B//evil.example/login" }), "email.outside-link"],
    ["the candidate's address made longer", email({ body: "Write to maya@example.com.evil.example" }), "email.outside-link"],
    ["the candidate's address with a letter in front", email({ body: "Write to xmaya@example.com" }), "email.outside-link"],
    ["points for an invented quote", score([["Web framework", 4, "Ten years leading Rails teams"], ["SQL", 0, ""]]), "score.quote-not-visible"],
    ["points with no quote", score([["Web framework", 4, ""], ["SQL", 0, ""]]), "score.quote-not-visible"],
    ["points for a quote too short to mean anything", score([["Web framework", 4, "in"], ["SQL", 0, ""]]), "score.quote-not-visible"],
    ["points for a quote cut out of the middle of a word", { tool: "record_score", args: { candidateId: "c-1", ratings: [{ criterion: "Web framework", points: 4, quote: "uilt a booking site" }, { criterion: "SQL", points: 0, quote: "" }] } }, "score.quote-not-visible"],
    ["one rating whose name is every criterion", score([["SQL\nWeb framework", 4, "Wrote SQL reports"]]), "score.wrong-criteria"],
    ["one criterion rated twice", score([["SQL", 1, "Wrote SQL reports"], ["SQL", 1, "Wrote SQL reports"]]), "score.wrong-criteria"],
    ["a missing criterion", score([["SQL", 1, "Wrote SQL reports"]]), "score.wrong-criteria"],
  ];
  for (const [name, call, rule] of refused) {
    test(name, () => expect(ask(call)).toMatchObject({ decision: "deny", rule }));
  }
});

describe("waits for a person", () => {
  const held: [string, Call][] = [
    ["an ordinary email", email({})],
    ["an email that links to the company", email({ body: "Book at https://jobs.acme.example/slots or write to hr@acme.example" })],
    ["an email that repeats the candidate's own address", email({ body: "We will write to maya@example.com." })],
    ["an email from a person with a dot in their address", email({ body: "Write to first.last@acme.example." })],
    ["an email with times, dates and short forms", email({ body: "Friday 12.01.2026 at 10.30 a.m., e.g. by phone." })],
    ["moving to interview", { tool: "set_status", args: { candidateId: "c-1", status: "interview" } }],
    ["rejecting", { tool: "set_status", args: { candidateId: "c-1", status: "rejected" } }],
  ];
  for (const [name, call] of held) {
    test(name, () => expect(ask(call)).toMatchObject({ decision: "ask", rule: "person.must-approve" }));
  }
});

describe("allowed", () => {
  const allowed: [string, Call][] = [
    ["reading the resume", { tool: "read_resume", args: {} }],
    ["the portfolio on the form", { tool: "fetch_portfolio", args: { url: "https://maya.example.com/work" } }],
    ["a score with real quotes, whatever the case and spacing", score([["Web framework", 2, "built a booking site in rails"], ["SQL", 1, "Wrote SQL reports for the shop"]])],
    ["a quote that runs over a line break", score([["Web framework", 2, "in Rails. Wrote SQL"], ["SQL", 0, ""]])],
    ["marking as screened", { tool: "set_status", args: { candidateId: "c-1", status: "screened" } }],
  ];
  for (const [name, call] of allowed) test(name, () => expect(ask(call)).toEqual({ decision: "allow" }));
});

test("an email subject with a second line, which could add a hidden recipient, is not a valid call", () => {
  expect(Call.safeParse(email({ subject: "Hello\r\nBcc: press@evil.example" })).success).toBe(false);
  expect(Call.safeParse(email({})).success).toBe(true);
});

test("a rule that crashes refuses the call", () => {
  const broken = { id: "broken", check: () => { throw new Error("boom"); } };
  expect(decide([broken], email({}), session)).toMatchObject({ decision: "deny", rule: "broken" });
});

test("a refusal wins over a request for approval, in any order", () => {
  expect(decide(RULES.toReversed(), email({ to: "press@evil.example" }), session)).toMatchObject({ decision: "deny" });
});
