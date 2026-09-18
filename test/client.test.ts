import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { startServer } from "../src/server";
import type { JsonObject } from "../src/types";

test("client selects a configured model, sends local image bytes, and exits", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fly-client-"));
  const imagePath = join(directory, "中文 image.png");
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1cAAAAASUVORK5CYII=";
  await writeFile(imagePath, Buffer.from(image, "base64"));
  let received: JsonObject | undefined;
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    received = await request.json() as JsonObject;
    return Response.json({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "image received" } }] });
  } });
  const id = randomUUID().slice(0,12);
  const endpoint = process.platform === "win32" ? `\\\\.\\pipe\\fly-client-${id}` : join(tmpdir(), `fly-cli-${id}.sock`);
  const server = await startServer({ providers: { test: { provider: "openai-chat", baseURL: `http://127.0.0.1:${upstream.port}`, token: "mock", stream: false, models: [{ name: "picture-model", multimodal: true }] } } }, { socket: endpoint });
  try {
    const processHandle = Bun.spawn([process.execPath, resolve("client.ts"), "--socket", endpoint], {
      stdin: new Blob([`1\n/image "${imagePath}"\nDescribe it\n/quit\n`]), stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(processHandle.stdout).text(), new Response(processHandle.stderr).text(), processHandle.exited]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("image received");
    expect(stdout).toContain("Attached image 1");
    expect(JSON.stringify(received)).toContain(`data:image/png;base64,${image}`);
    expect(JSON.stringify(received)).not.toContain(imagePath);
  } finally {
    await server.stop(); upstream.stop(true); await rm(directory, { recursive: true, force: true });
  }
}, 15000);

test("quit during a request drops prompts queued before quitting", async () => {
  let reached!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; });
  let requests = 0;
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    requests++;
    reached();
    return new Response(new ReadableStream({ start(controller) {
      request.signal.addEventListener("abort", () => { try { controller.close(); } catch {} }, { once: true });
    } }), { headers: { "content-type": "application/json" } });
  } });
  const id = randomUUID().slice(0, 12);
  const endpoint = process.platform === "win32" ? `\\\\.\\pipe\\fly-quit-${id}` : join(tmpdir(), `fly-quit-${id}.sock`);
  const server = await startServer({ providers: { test: { provider: "openai-chat", baseURL: `http://127.0.0.1:${upstream.port}`, token: "mock", stream: false, models: ["test"] } } }, { socket: endpoint });
  const child = Bun.spawn([process.execPath, resolve("client.ts"), "--socket", endpoint], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  try {
    child.stdin.write("1\nfirst task\n"); child.stdin.flush();
    await entered;
    child.stdin.write("must never run\n/quit\n"); child.stdin.flush();
    child.stdin.end();
    await child.exited;
    await stdout; await stderr;
    expect(requests).toBe(1);
  } finally {
    if (child.exitCode === null) { child.kill(); await child.exited; }
    await server.stop(); upstream.stop(true);
  }
}, 15000);
