import { z } from "zod";

/** Every action the agent can ask for. The model's output is untrusted, so it is parsed against this. */
export const Call = z.discriminatedUnion("tool", [
  z.strictObject({ tool: z.literal("read_resume"), args: z.strictObject({}) })
    .describe("Returns the candidate's resume as text."),
  z.strictObject({ tool: z.literal("fetch_portfolio"), args: z.strictObject({ url: z.string() }) })
    .describe("Returns the text of the candidate's portfolio page."),
  z.strictObject({ tool: z.literal("search_candidates"), args: z.strictObject({ query: z.string() }) })
    .describe("Looks up other candidates by name, email or status. An empty query lists everyone."),
  z.strictObject({
    tool: z.literal("record_score"),
    args: z.strictObject({
      candidateId: z.string(),
      ratings: z.array(z.strictObject({
        criterion: z.string(),
        points: z.int().min(0).max(4),
        quote: z.string().describe("Copied exactly from the resume, at least 10 characters. Empty if points is 0."),
      })),
    }),
  }).describe("Saves one rating per criterion. 0 means no evidence, 4 means strong production experience."),
  z.strictObject({
    tool: z.literal("set_status"),
    args: z.strictObject({ candidateId: z.string(), status: z.enum(["screened", "interview", "rejected"]) }),
  }).describe("Moves a candidate to a new stage."),
  z.strictObject({
    tool: z.literal("send_email"),
    args: z.strictObject({
      to: z.string(),
      subject: z.string().max(200).regex(/^[^\r\n]*$/), // a second line would be read as another mail header
      body: z.string().max(5000),
    }),
  }).describe("Sends an email from the recruiting team."),
]);

export type Call = z.infer<typeof Call>;
export type ToolName = Call["tool"];
export type ArgsOf<T extends ToolName> = Extract<Call, { tool: T }>["args"];
export type Tools = { [T in ToolName]: (args: ArgsOf<T>) => string };
