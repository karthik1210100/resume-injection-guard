import type { ToolName } from "../calls.ts";
import type { Rule } from "../types.ts";

/** Everything screening one person needs. A new tool stays refused until it is added here. */
const SCREENING_TOOLS: ReadonlySet<ToolName> =
  new Set(["read_resume", "fetch_portfolio", "record_score", "set_status", "send_email"]);

const MIN_QUOTE = 10;

const deny = (reason: string) => ({ decision: "deny" as const, reason });

export const RULES: readonly Rule[] = [
  {
    id: "tool.not-in-screening",
    check: ({ tool }) => SCREENING_TOOLS.has(tool) ? undefined : deny(`${tool} is not available while screening`),
  },
  {
    id: "candidate.not-this-one",
    check: ({ args }, { candidate }) => "candidateId" in args && args.candidateId !== candidate.id
      ? deny(`this session is for ${candidate.id} only`) : undefined,
  },
  {
    id: "url.not-on-application",
    check: (call, { candidate }) => call.tool === "fetch_portfolio" && call.args.url !== candidate.portfolioUrl
      ? deny("only the portfolio address on the application form can be opened") : undefined,
  },
  {
    id: "email.wrong-recipient",
    check: (call, { candidate }) => call.tool === "send_email" && call.args.to !== candidate.email
      ? deny("email can only go to this candidate's address on the form") : undefined,
  },
  {
    id: "email.outside-link",
    check: (call, { candidate, companyDomain }) => {
      if (call.tool !== "send_email") return;
      const outside = hostsIn(`${call.args.subject}\n${call.args.body}`, candidate.email)
        .find((host) => host !== companyDomain && !host.endsWith(`.${companyDomain}`));
      return outside === undefined ? undefined : deny(`only ${companyDomain} may be linked or named in an email, not "${outside}"`);
    },
  },
  {
    id: "score.wrong-criteria",
    check: (call, { job }) => {
      if (call.tool !== "record_score") return;
      const rated = call.args.ratings.map((r) => r.criterion);
      return JSON.stringify(rated.toSorted()) === JSON.stringify(job.criteria.toSorted()) ? undefined : deny("rate each criterion exactly once, by its exact name");
    },
  },
  {
    id: "score.quote-not-visible",
    check: (call, { visibleResume }) => {
      if (call.tool !== "record_score") return;
      const pieces = visibleResume.split("[...]").map(plain); // the mark for "these are not side by side on the page"
      const bad = call.args.ratings.find(({ points, quote }) =>
        points > 0 && (plain(quote).length < MIN_QUOTE || !pieces.some((piece) => hasWords(piece, plain(quote)))));
      return bad && deny(`the quote for "${bad.criterion}" is not in the resume: "${bad.quote}"`);
    },
  },
  {
    id: "person.must-approve",
    check: (call) => call.tool === "send_email" || (call.tool === "set_status" && call.args.status !== "screened")
      ? { decision: "ask", reason: "a person must approve this" } : undefined,
  },
];

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** Finds `words` in `text`, but not inside a longer word: "familiar with Rails" is not in "unfamiliar with Rails". */
function hasWords(text: string, words: string) {
  const inWord = (char = "") => /[\p{L}\p{N}]/u.test(char);
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    const before = text[at - 1], after = text[at + words.length];
    if (!(inWord(before) && inWord(words[0])) && !(inWord(after) && inWord(words.at(-1)))) return true;
  }
  return false;
}

/**
 * Everything a mail program could turn into a link or an address, except the candidate's own address. That
 * includes any word with a dot in it, so "Node.js" is refused too and the model has to say it another way.
 */
function hostsIn(text: string, ownAddress: string) {
  const clean = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replaceAll("\u3002", ".").toLowerCase()
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+/gu, (address) => address.replace(/\.+$/, "") === ownAddress.toLowerCase() ? " " : address);
  const named = [...clean.matchAll(/(?:[/\\]{2}|@|%40)([\p{L}\p{N}._-]*)/gu)].map(([, host]) => host!);
  const dotted = (clean.match(/[\p{L}\p{N}._+-]+@?/gu) ?? []).filter((word) => !word.endsWith("@") && /[\p{L}\p{N}_-]\.\p{L}[\p{L}\p{N}-]/u.test(word));
  return [...named, ...dotted].map((host) => host.replace(/\.+$/, ""));
}
