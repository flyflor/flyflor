import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { connectClient } from "../src/rpc-client";

const binary = resolve("dist", process.platform === "win32" ? "flyflor.exe" : "flyflor");
const directory = await mkdtemp(join(tmpdir(), "fly-binary-"));
const id = randomUUID().slice(0,12);
const endpoint = process.platform === "win32" ? `\\\\.\\pipe\\fly-binary-${id}` : join(tmpdir(), `fly-bin-${id}.sock`);
const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  if (new URL(request.url).pathname !== "/gateway/chat/completions") throw new Error("API prefix was lost.");
  const body = await request.json() as any;
  const completed = body.messages.some((item: any) => item.role === "tool");
  return Response.json({ id: "smoke", choices: [{ index: 0, finish_reason: completed ? "stop" : "tool_calls", message: completed
    ? { role: "assistant", content: "binary works" }
    : { role: "assistant", content: null, tool_calls: [{ id: "write", type: "function", function: { name: "write", arguments: JSON.stringify({ path: "binary-result.txt", content: "standalone" }) } }] },
  }] });
} });
let processHandle: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined;
let client: Awaited<ReturnType<typeof connectClient>> | undefined;
try {
  await mkdir(join(directory, ".flyflor"));
  await writeFile(join(directory, ".flyflor/config.jsonc"), JSON.stringify({ providers: { smoke: { provider: "openai-chat", baseURL: `http://127.0.0.1:${upstream.port}/gateway`, token: "mock-only", stream: false, models: [{ name: "test" }] } } }));
  // The daemon receives no Bun/Node or external dependencies on PATH and runs outside the repo.
  processHandle = Bun.spawn([binary, "--socket", endpoint], { cwd: directory, env: { ...process.env, PATH: directory }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const outputPromise = new Response(processHandle.stdout).text();
  const errorPromise = new Response(processHandle.stderr).text();
  for (let attempt = 0; attempt < 100; attempt++) {
    try { client = await connectClient(endpoint); break; }
    catch { if (processHandle.exitCode !== null) throw new Error(`Binary exited: ${await errorPromise}`); await Bun.sleep(50); }
  }
  if (!client) throw new Error("Binary did not start within five seconds.");
  const { sessionId } = await client.call("session.create", { provider: "smoke", model: "test" });
  const result = await client.call("session.prompt", { sessionId, text: "write a file" });
  if (result.text !== "binary works" || await readFile(join(directory, "binary-result.txt"), "utf8") !== "standalone") throw new Error("Binary tool loop failed.");
  client.close(); client = undefined;
  processHandle.kill("SIGTERM");
  await processHandle.exited;
  await outputPromise;
  const errors = await errorPromise;
  if (errors.trim()) throw new Error(errors);
  console.log("Standalone binary smoke test passed (outside repo, empty runtime PATH).");
} finally {
  client?.close();
  if (processHandle?.exitCode === null) { processHandle.kill(); await processHandle.exited; }
  upstream.stop(true);
  await rm(directory, { recursive: true, force: true });
}
