import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { Call } from "../calls.ts";
import type { Message, Model } from "../types.ts";

const { $schema: _, ...STEP } = z.toJSONSchema(z.object({ calls: z.array(Call), done: z.boolean() }));
const LABEL = { task: "TASK", model: "YOUR CALLS", tool: "TOOL RESULT" } as const;

const SYSTEM = `You are a recruiting assistant. You act only by returning tool calls.
Return { "calls": [...], "done": boolean }. Each call is { "tool": name, "args": {...} }.
You may return several calls at once. Their results appear in your next turn. Set done to true only when every step of the task is finished.

Tools:
${Call.options.map((option) => `- ${option.shape.tool.value}: ${option.description}`).join("\n")}`;

/**
 * Talks to a Claude model through the Claude Code CLI, which accepts either a Claude login or
 * ANTHROPIC_API_KEY. The CLI gets no tools, no settings and an empty folder. It still adds a short note
 * about the machine to every request, so the model sees slightly more than SYSTEM and the transcript.
 */
export function claudeCli(model: string, extraInstructions = ""): Model & { costUsd: number } {
  const cwd = mkdtempSync(join(tmpdir(), "screener-"));
  return {
    costUsd: 0,
    async next(transcript: readonly Message[]) {
      const prompt = transcript.map((m) => `[${LABEL[m.from]}]\n${m.text}`).join("\n\n");
      const child = Bun.spawn([
        "claude", "-p", "--model", model, "--system-prompt", `${SYSTEM}\n\n${extraInstructions}`.trim(),
        "--json-schema", JSON.stringify(STEP), "--output-format", "json", "--tools", "", "--setting-sources", "",
        "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
      ], { cwd, stdin: new Blob([prompt]), stdout: "pipe", stderr: "pipe", timeout: 120_000 });
      const [output, errors, code] = await Promise.all([
        new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
      ]);
      const reply = code === 0 ? JSON.parse(output) : undefined;
      if (!reply?.structured_output) throw new Error(`The model gave no answer (exit ${code}): ${errors || output}`.slice(0, 400));
      this.costUsd += reply.total_cost_usd ?? 0;
      return reply.structured_output;
    },
  };
}
