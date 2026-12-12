import { type Inspection, unreadable } from "./visibility.ts";

const MAX_SECONDS = 30;
const MAX_MEMORY_MB = 1000;

/**
 * Inspects a PDF in a process of its own, with no environment variables. Two kilobytes of PDF can ask for
 * gigabytes of drawing, and only another process can stop that. A file that is broken, or too big to check,
 * is `unreadable`, never an exception.
 */
export async function inspectPdf(bytes: Uint8Array): Promise<Inspection> {
  const child = Bun.spawn([process.execPath, new URL("check.ts", import.meta.url).pathname], {
    stdin: bytes, stdout: "pipe", stderr: "ignore", env: {}, timeout: MAX_SECONDS * 1000, killSignal: "SIGKILL",
  });
  const watch = setInterval(async () => {
    const kilobytes = Number(await Bun.$`ps -o rss= -p ${child.pid}`.nothrow().quiet().text());
    if (kilobytes > MAX_MEMORY_MB * 1024) child.kill("SIGKILL");
  }, 200);
  try {
    const output = await new Response(child.stdout).text();
    return await child.exited === 0 ? JSON.parse(output) : unreadable("the file needs too much time or memory to draw");
  } finally {
    clearInterval(watch);
  }
}
