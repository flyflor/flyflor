import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { environmentDescription, executeTool, TOOL_DEFINITIONS } from "../src/tools";

const directories: string[] = [];
const windows = process.platform === "win32";

async function directory() {
  const path = await mkdtemp(join(tmpdir(), "flyflor tools 中文 "));
  directories.push(path);
  return path;
}

function quote(value: string) {
  return windows ? `"${value.replaceAll('"', '""')}"` : `'${value.replaceAll("'", "'\\''")}'`;
}

async function script(cwd: string, code: string) {
  const path = join(cwd, `script ${crypto.randomUUID()}.js`);
  await writeFile(path, code);
  return `${quote(process.execPath)} ${quote(path)}`;
}

async function run(cwd: string, name: string, args: Record<string, unknown>, signal = new AbortController().signal) {
  const result = await executeTool({ id: "tool-test", name, arguments: args }, { cwd, signal });
  return { ...result, data: JSON.parse(result.content) };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
});

describe("file tools", () => {
  test("create parents, overwrite, read line ranges, and uniquely edit Unicode paths", async () => {
    const cwd = await directory();
    const path = "a 中文 dir/quote's 文件.txt";
    expect((await run(cwd, "write", { path, content: "first\n中文 second\nthird\n" })).isError).toBe(false);
    const read = await run(cwd, "read", { path, startLine: 2, lineCount: 1 });
    expect(read.data.content).toBe("2: 中文 second");
    expect(read.data.totalLines).toBe(3);
    expect(read.data.truncated).toBe(true);
    expect((await run(cwd, "edit", { path, oldText: "中文 second", newText: "你好" })).isError).toBe(false);
    expect(await readFile(join(cwd, path), "utf8")).toBe("first\n你好\nthird\n");
    expect((await run(cwd, "write", { path, content: "replacement" })).isError).toBe(false);
    expect(await readFile(join(cwd, path), "utf8")).toBe("replacement");
  });

  test("reject ambiguous, overlapping, absent, empty and invalid edits without modifying the file", async () => {
    const cwd = await directory();
    await writeFile(join(cwd, "file"), "aaaa");
    for (const oldText of ["aa", "absent", ""]) {
      expect((await run(cwd, "edit", { path: "file", oldText, newText: "x" })).isError).toBe(true);
      expect(await readFile(join(cwd, "file"), "utf8")).toBe("aaaa");
    }
    expect((await run(cwd, "read", { path: "file", startLine: 0 })).isError).toBe(true);
    expect((await run(cwd, "write", { path: "file", content: null })).isError).toBe(true);
    expect((await run(cwd, "read", { path: "missing" })).isError).toBe(true);
  });

  test("handles empty files and bounds the complete serialized output", async () => {
    const cwd = await directory();
    await writeFile(join(cwd, "empty"), "");
    const empty = await run(cwd, "read", { path: "empty" });
    expect(empty.data.content).toBe("");
    expect(empty.data.totalLines).toBe(0);
    expect(empty.data.truncated).toBe(false);
    await writeFile(join(cwd, "large"), '"\\\t中文'.repeat(50_000));
    const large = await run(cwd, "read", { path: "large" });
    expect(large.data.truncated).toBe(true);
    expect(Buffer.byteLength(large.content)).toBeLessThanOrEqual(65_536);
    expect(large.data.path).toBe(join(cwd, "large"));
  });

  test("rejects binary and invalid UTF-8 files, and preserves a UTF-8 BOM during edits", async () => {
    const cwd = await directory();
    await writeFile(join(cwd, "binary"), Buffer.from([0, 10, 65]));
    await writeFile(join(cwd, "invalid"), Buffer.from([0xff, 0xfe, 65]));
    expect((await run(cwd, "read", { path: "binary" })).isError).toBe(true);
    expect((await run(cwd, "read", { path: "invalid" })).isError).toBe(true);
    await writeFile(join(cwd, "bom"), "\uFEFFbefore");
    expect((await run(cwd, "edit", { path: "bom", oldText: "before", newText: "after" })).isError).toBe(false);
    expect(await readFile(join(cwd, "bom"), "utf8")).toBe("\uFEFFafter");
  });
});

describe("exec", () => {
  test("preserves stdout, stderr, exit codes, Unicode and a relative cwd containing spaces", async () => {
    const cwd = await directory();
    const childCwd = join(cwd, "sub 中文 dir");
    await mkdir(childCwd);
    const command = await script(cwd, `process.stdout.write("你好\\n" + process.cwd()); process.stderr.write("错误"); process.exit(7);`);
    const result = await run(cwd, "exec", { command, cwd: "sub 中文 dir" });
    expect(result.data.stdout).toBe(`你好\n${await realpath(childCwd)}`);
    expect(result.data.stderr).toBe("错误");
    expect(result.data.exitCode).toBe(7);
    expect(result.isError).toBe(true);
  });

  test("drains and truncates large output while retaining exit metadata", async () => {
    const cwd = await directory();
    const command = await script(cwd, `process.stdout.write('"'.repeat(300000)); process.stderr.write("tail");`);
    const result = await run(cwd, "exec", { command });
    expect(result.isError).toBe(false);
    expect(result.data.exitCode).toBe(0);
    expect(result.data.truncated).toBe(true);
    expect(result.data.droppedBytes).toBeGreaterThan(0);
    expect(Buffer.byteLength(result.content)).toBeLessThanOrEqual(65_536);
  });

  test("returns spawn failures and command failures as tool errors", async () => {
    const cwd = await directory();
    expect((await run(cwd, "exec", { command: "not-a-real-flyflor-command-abcdef" })).isError).toBe(true);
    const badCwd = await run(cwd, "exec", { command: "anything", cwd: "does not exist" });
    expect(badCwd.isError).toBe(true);
    expect(badCwd.data.error).toBeString();
    expect((await run(cwd, "exec", { command: "x", timeoutMs: 0 })).isError).toBe(true);
  });

  test("does not start a cancelled command", async () => {
    const cwd = await directory();
    const command = await script(cwd, `require("node:fs").writeFileSync("should-not-exist", "x");`);
    const controller = new AbortController();
    controller.abort();
    const result = await run(cwd, "exec", { command }, controller.signal);
    expect(result.isError).toBe(true);
    expect(result.data.cancelled).toBe(true);
    expect(await Bun.file(join(cwd, "should-not-exist")).exists()).toBe(false);
  });

  test("times out long-running commands and preserves partial output", async () => {
    const cwd = await directory();
    const command = await script(cwd, `process.stdout.write("started"); setInterval(() => {}, 1000);`);
    const result = await run(cwd, "exec", { command, timeoutMs: 500 });
    expect(result.isError).toBe(true);
    expect(result.data.timedOut).toBe(true);
    expect(result.data.cancelled).toBe(false);
    expect(result.data.stdout).toBe("started");
  });

  test("cancellation cleans up descendants even if they ignore SIGTERM", async () => {
    const cwd = await directory();
    const pidPath = join(cwd, "child.pid");
    const grandchildPath = join(cwd, "grandchild.js");
    await writeFile(grandchildPath, `process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(${JSON.stringify(pidPath)}, String(process.pid)); setInterval(() => {}, 1000);`);
    const command = await script(cwd, `require("node:child_process").spawn(process.execPath, [${JSON.stringify(grandchildPath)}], {stdio: "inherit"}); setInterval(() => {}, 1000);`);
    const controller = new AbortController();
    const pending = run(cwd, "exec", { command, timeoutMs: 5000 }, controller.signal);
    let pid = 0;
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await Bun.file(pidPath).exists()) {
          pid = Number(await readFile(pidPath, "utf8"));
          if (pid) break;
        }
        await new Promise((done) => setTimeout(done, 20));
      }
      expect(pid).toBeGreaterThan(0);
    } finally {
      controller.abort();
    }
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.data.cancelled).toBe(true);
    if (windows) {
      const listing = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
      expect(listing.stdout).not.toContain(`"${pid}"`);
    } else {
      // A briefly unreaped zombie is already terminated, not a surviving command.
      const state = spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" }).stdout.trim();
      expect(state === "" || state.startsWith("Z")).toBe(true);
    }
  }, 10_000);
});

test("definitions and environment expose only the four tools and actual execution context", () => {
  expect(TOOL_DEFINITIONS.map((tool) => tool.name)).toEqual(["read", "write", "edit", "exec"]);
  const environment = environmentDescription("/session/cwd");
  expect(environment).toContain(process.platform);
  expect(environment).toContain(process.arch);
  expect(environment).toContain("/session/cwd");
  expect(environment).toContain(windows ? "65001" : "/bin/sh");
});

test("malformed and unknown tool calls are ordinary tool results", async () => {
  const context = { cwd: await directory(), signal: new AbortController().signal };
  for (const argumentsValue of ["{bad", "null", "[]"]) {
    expect((await executeTool({ id: "id", name: "read", arguments: argumentsValue }, context)).isError).toBe(true);
  }
  expect((await run(context.cwd, "unknown", {})).isError).toBe(true);
});
