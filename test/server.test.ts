import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { startServer } from "../src/server";
import { connectClient } from "../src/rpc-client";
import type { Config, JsonObject } from "../src/types";

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => { for (const clean of cleanup.splice(0).reverse()) await clean(); });
function endpoint() { const id = randomUUID().slice(0,12); return process.platform === "win32" ? `\\\\.\\pipe\\flyflor-test-${id}` : join(tmpdir(), `fly-${id}.sock`); }
function config(baseURL: string): Config {
  return { providers: { test: { provider: "openai-chat", baseURL, token: "not-real", stream: false, models: [{ name: "test", maxLength: 262144, multimodal: true }] } } };
}
function completion(message: JsonObject, finish = "stop") { return Response.json({ id: "test", choices: [{ index: 0, message, finish_reason: finish }], usage: { prompt_tokens: 100, completion_tokens: 20 } }); }

test("socket service completes write/read tools and reconnects to its in-memory session", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fly-server-"));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const requests: JsonObject[] = [];
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    expect(new URL(request.url).pathname).toBe("/proxy/v1/chat/completions");
    const body = await request.json() as JsonObject;
    requests.push(body);
    const tools = body.messages.filter((item: JsonObject) => item.role === "tool");
    if (tools.length === 0) return completion({ role: "assistant", content: null, tool_calls: [{ id: "write-id", type: "function", function: { name: "write", arguments: JSON.stringify({ path: "中文 result.txt", content: "hello 中文" }) } }] }, "tool_calls");
    if (tools.length === 1) return completion({ role: "assistant", content: null, tool_calls: [{ id: "read-id", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "中文 result.txt" }) } }] }, "tool_calls");
    return completion({ role: "assistant", content: "Done." });
  } });
  cleanup.push(() => upstream.stop(true));
  const server = await startServer(config(`http://127.0.0.1:${upstream.port}/proxy/v1/`), { cwd: directory, socket: endpoint() });
  cleanup.push(() => server.stop());
  const client = await connectClient(server.endpoint);
  cleanup.push(() => client.close());
  const listed = await client.call("models.list");
  expect(listed.models[0].contextWindow).toEqual({ value: 262144, source: "config" });
  expect(JSON.stringify(listed)).not.toContain("not-real");
  const { sessionId } = await client.call("session.create", { provider: "test", model: "test" });
  const events: string[] = [];
  const result = await client.call("session.prompt", { sessionId, text: "write and verify" }, event => events.push(event));
  expect(result.text).toBe("Done.");
  expect(await readFile(join(directory, "中文 result.txt"), "utf8")).toBe("hello 中文");
  expect(events.filter(event => event === "tool_end")).toHaveLength(2);
  expect(requests).toHaveLength(3);
  client.close();
  const resumed = await connectClient(server.endpoint);
  cleanup.push(() => resumed.close());
  expect((await resumed.call("session.create", { sessionId })).sessionId).toBe(sessionId);
  expect((await resumed.call("session.prompt", { sessionId, text: "still there?" })).text).toBe("Done.");
  await resumed.call("session.close", { sessionId });
  await expect(resumed.call("session.create", { sessionId })).rejects.toMatchObject({ code: "session_not_found" });
});

test("busy sessions reject overlapping turns; disconnect cancels and permits resume", async () => {
  let reached!: () => void;
  const requested = new Promise<void>(resolve => { reached = resolve; });
  let pending = true;
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    reached();
    if (!pending) return completion({ role: "assistant", content: "resumed" });
    return new Response(new ReadableStream({ start(controller) {
      const stop = () => { try { controller.close(); } catch {} };
      request.signal.addEventListener("abort", stop, { once: true });
    } }), { headers: { "content-type": "application/json" } });
  } });
  cleanup.push(() => upstream.stop(true));
  const server = await startServer(config(`http://127.0.0.1:${upstream.port}`), { socket: endpoint() });
  cleanup.push(() => server.stop());
  const client = await connectClient(server.endpoint);
  cleanup.push(() => client.close());
  const { sessionId } = await client.call("session.create", { provider: "test", model: "test" });
  const running = client.call("session.prompt", { sessionId, text: "wait" }).catch(error => error);
  await requested;
  await expect(client.call("session.prompt", { sessionId, text: "overlap" })).rejects.toMatchObject({ code: "session_busy" });
  client.close();
  await running;
  pending = false;
  const resumed = await connectClient(server.endpoint);
  cleanup.push(() => resumed.close());
  // cancel doubles as a join, ensuring the disconnected run's cleanup has completed.
  await resumed.call("session.cancel", { sessionId });
  expect((await resumed.call("session.prompt", { sessionId, text: "continue" })).text).toBe("resumed");
}, 10000);

test("a live IPC endpoint cannot be replaced by another service", async () => {
  const settings = config("http://127.0.0.1:1");
  const first = await startServer(settings, { socket: endpoint() });
  cleanup.push(() => first.stop());
  await expect(startServer(settings, { socket: first.endpoint })).rejects.toThrow();
  const client = await connectClient(first.endpoint);
  cleanup.push(() => client.close());
  expect((await client.call("models.list")).models).toHaveLength(1);
});
