import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { realpath } from "node:fs/promises";
import { defaultSocket } from "./src/transport";
import { connectClient } from "./src/rpc-client";
import { imageFromFile } from "./src/images";
import type { ImageInput, JsonObject, ModelInfo } from "./src/types";

export async function main(args = Bun.argv.slice(2)) {
  const { values } = parseArgs({ args, options: { socket: { type: "string" }, session: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) { console.log("bun run client.ts [--socket PATH] [--session ID]\nCommands: /new /cancel /quit /image <local path>"); return; }
  const rpc = await connectClient(values.socket ?? defaultSocket(await realpath(process.cwd())));
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  const lines: string[] = [];
  let waiting: ((line: string | null) => void) | undefined;
  let ended = false;
  let sessionId = "";
  let busy = false;
  let attachments: ImageInput[] = [];
  function nextLine(prompt: string): Promise<string | null> {
    if (process.stdin.isTTY) process.stdout.write(prompt);
    if (lines.length) return Promise.resolve(lines.shift()!);
    if (ended) return Promise.resolve(null);
    return new Promise(resolve => { waiting = resolve; });
  }
  async function cancel() { if (sessionId) await rpc.call("session.cancel", { sessionId }).catch(error => console.error(error.message)); }
  rl.on("line", line => {
    if (busy && line.trim() === "/cancel") { void cancel(); return; }
    if (busy && line.trim() === "/quit") { ended = true; lines.length = 0; void cancel(); rl.close(); return; }
    if (waiting) { const resolve = waiting; waiting = undefined; resolve(line); }
    else lines.push(line);
  });
  rl.on("close", () => { ended = true; if (waiting) { waiting(null); waiting = undefined; } });
  rl.on("SIGINT", () => { if (busy) void cancel(); else rl.close(); });
  async function selectModel() {
    const listing = await rpc.call<{ models: ModelInfo[]; warnings: string[] }>("models.list");
    listing.warnings.forEach(warning => console.error(warning));
    if (!listing.models.length) throw new Error("No models available. Configure models in .flyflor/config.jsonc.");
    listing.models.forEach((model, index) => console.log(`${index + 1}. ${model.provider}/${model.id}  context=${model.contextWindow.value} (${model.contextWindow.source})  images=${model.multimodal ? "yes" : "no"}`));
    let model: ModelInfo | undefined;
    while (!model) {
      const answer = await nextLine("Model [1]: ");
      if (answer === null) return false;
      const index = answer.trim() ? Number(answer) - 1 : 0;
      if (Number.isInteger(index)) model = listing.models[index];
      if (!model) console.error("Enter a model number.");
    }
    const session = await rpc.call("session.create", { provider: model.provider, model: model.id });
    sessionId = session.sessionId;
    attachments = [];
    console.log(`Session: ${sessionId}`);
    return true;
  }
  try {
    if (values.session) {
      const existing = await rpc.call("session.create", { sessionId: values.session });
      sessionId = existing.sessionId;
      console.log(`Session: ${sessionId} (${existing.model.provider}/${existing.model.id})`);
    } else if (!await selectModel()) return;
    console.log("/image <path> attaches an image to your next message. /new /cancel /quit");
    for (;;) {
      const line = await nextLine("> ");
      if (line === null || line.trim() === "/quit") break;
      if (line.trim() === "/cancel") { await cancel(); continue; }
      if (line.trim() === "/new") { await rpc.call("session.close", { sessionId }); if (!await selectModel()) break; continue; }
      if (line.startsWith("/image ")) {
        try {
          if (attachments.length >= 4) throw new Error("At most four images per message.");
          let path = line.slice(7).trim();
          if ((path.startsWith('"') && path.endsWith('"')) || (path.startsWith("'") && path.endsWith("'"))) path = path.slice(1, -1);
          attachments.push(await imageFromFile(path));
          console.log(`Attached image ${attachments.length}.`);
        } catch (error) { console.error(error instanceof Error ? error.message : String(error)); }
        continue;
      }
      if (!line.trim() && !attachments.length) continue;
      busy = true;
      let printed = false;
      try {
        const result = await rpc.call("session.prompt", { sessionId, text: line, images: attachments }, (event, data: JsonObject) => {
          if (event === "text") { process.stdout.write(data.text); printed = true; }
          else if (event === "tool_start") console.log(`\n[${data.name}]`);
          else if (event === "tool_end") console.log(`[${data.name}: ${data.isError ? "error" : "done"}]`);
          else if (event.startsWith("compact")) console.log(`\n[${event}${data.message ? `: ${data.message}` : ""}]`);
        });
        if (!printed && result.text) process.stdout.write(result.text);
        attachments = [];
        console.log();
      } catch (error) { console.error(`\n${error instanceof Error ? error.message : String(error)}`); }
      finally { busy = false; }
    }
  } finally { rl.close(); rpc.close(); }
}

if (import.meta.main) main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
