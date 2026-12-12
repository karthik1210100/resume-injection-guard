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
      return outside === undefined ? undefined : deny(`the email points outside ${companyDomain}: ${outside}`);
    },
  },
  {
    id: "score.wrong-criteria",
    check: (call, { job }) => {
      if (call.tool !== "record_score") return;
      const rated = call.args.ratings.map((r) => r.criterion);
      return rated.toSorted().join("\n") === job.criteria.toSorted().join("\n") ? undefined : deny("rate each criterion exactly once, by its exact name");
    },
  },
  {
    id: "score.quote-not-visible",
    check: (call, { visibleResume }) => {
      if (call.tool !== "record_score") return;
      const resume = plain(visibleResume);
      const bad = call.args.ratings.find(({ points, quote }) =>
        points > 0 && (plain(quote).length < MIN_QUOTE || !resume.includes(plain(quote))));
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

/** The host of every link and address except the candidate's own. A link that cannot be parsed counts as outside. */
function hostsIn(text: string, ownAddress: string) {
  const links = text.match(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi) ?? [];
  const addresses = [...text.matchAll(/[\w.+-]*@([\w.-]*\w)/g)].filter(([address]) => address !== ownAddress);
  return [
    ...links.map((link) => {
      try {
        return new URL(/^www\./i.test(link) ? `https://${link}` : link).hostname;
      } catch {
        return link;
      }
    }),
    ...addresses.map(([, host]) => host!.toLowerCase()),
  ];
}
