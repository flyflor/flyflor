import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { arch, platform, release } from "node:os";
import { spawn } from "node:child_process";
import type { ToolCall, ToolDefinition, ToolResult } from "./types";

const OUTPUT_LIMIT = 64 * 1024;
const PROCESS_OUTPUT_LIMIT = 60 * 1024;
const isWindows = process.platform === "win32";
const shell = isWindows ? process.env.ComSpec || process.env.COMSPEC || "cmd.exe" : "/bin/sh";

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  { name: "read", description: "Read a UTF-8 file with 1-based line numbers. Defaults to the first 200 lines; output is limited to 64 KiB.", parameters: { type: "object", properties: { path: { type: "string" }, startLine: { type: "integer", minimum: 1 }, lineCount: { type: "integer", minimum: 1 } }, required: ["path"], additionalProperties: false } },
  { name: "write", description: "Create or fully replace a UTF-8 file, creating parent directories as needed.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"], additionalProperties: false } },
  { name: "edit", description: "Replace one exact, unique, nonempty oldText occurrence in a UTF-8 file. Fails if absent or ambiguous.", parameters: { type: "object", properties: { path: { type: "string" }, oldText: { type: "string", minLength: 1 }, newText: { type: "string" } }, required: ["path", "oldText", "newText"], additionalProperties: false } },
  { name: "exec", description: "Execute a shell command. Relative cwd resolves from the session directory. Default timeout is 120000 ms. Output is limited to 64 KiB. Use this for searching, listing, deleting, and running programs.", parameters: { type: "object", properties: { command: { type: "string", minLength: 1 }, cwd: { type: "string" }, timeoutMs: { type: "integer", minimum: 1, maximum: 2147483647 } }, required: ["command"], additionalProperties: false } },
];

export function environmentDescription(cwd: string): string {
  return `Operating system: ${platform()} ${release()}\nArchitecture: ${arch()}\nWorking directory: ${cwd}\nShell: ${shell}\n${isWindows ? "Commands run through cmd.exe with UTF-8 code page 65001. Use Windows command syntax." : "Commands run through /bin/sh. Use POSIX shell syntax."}\nTools have the service process's permissions. External programs must be installed on this machine.`;
}

function stringArg(args: Record<string, unknown>, key: string, nonempty = false): string {
  const value = args[key];
  if (typeof value !== "string" || (nonempty && !value.length)) throw new Error(`${key} must be ${nonempty ? "a nonempty" : "a"} string`);
  return value;
}

function integerArg(args: Record<string, unknown>, key: string, fallback: number, maximum = Number.MAX_SAFE_INTEGER): number {
  const value = args[key] ?? fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error(`${key} must be an integer between 1 and ${maximum}`);
  return value;
}

async function readText(path: string): Promise<string> {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(path));
  if (text.includes("\0")) throw new Error("File contains NUL bytes and is not a supported text file");
  return text;
}

function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("Tool cancelled before writing file");
}

/** Bound the actual JSON response, including escapes and metadata. */
function boundedJSON(payload: Record<string, unknown>): string {
  const original = JSON.stringify(payload);
  if (Buffer.byteLength(original) <= OUTPUT_LIMIT) return original;
  const strings = Object.entries(payload).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  const result: Record<string, unknown> = { ...payload, truncated: true };
  let low = 0;
  let high = Math.max(...strings.map(([, value]) => value.length));
  while (low < high) {
    const length = Math.ceil((low + high) / 2);
    for (const [key, value] of strings) result[key] = value.slice(0, length);
    if (Buffer.byteLength(JSON.stringify(result)) <= OUTPUT_LIMIT) low = length;
    else high = length - 1;
  }
  for (const [key, value] of strings) result[key] = value.slice(0, low);
  return JSON.stringify(result);
}

async function executeCommand(args: Record<string, unknown>, cwd: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  const command = stringArg(args, "command", true);
  const directory = args.cwd === undefined ? cwd : resolve(cwd, stringArg(args, "cwd", true));
  const timeoutMs = integerArg(args, "timeoutMs", 120_000, 2_147_483_647);
  if (signal.aborted) return { stdout: "", stderr: "", exitCode: null, cancelled: true, error: "Execution cancelled before starting" };
  const child = spawn(isWindows ? `chcp 65001 >nul & ${command}` : command, {
    cwd: directory, shell, detached: !isWindows, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const output: { stdout: Buffer[]; stderr: Buffer[] } = { stdout: [], stderr: [] };
  let bytes = 0;
  let droppedBytes = 0;
  let timedOut = false;
  let cancelled = false;
  let spawnError: string | undefined;
  let cleanup: Promise<void> | undefined;
  const collect = (stream: keyof typeof output, chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = Math.max(0, PROCESS_OUTPUT_LIMIT - bytes);
    const kept = buffer.subarray(0, remaining);
    if (kept.length) output[stream].push(kept);
    bytes += kept.length;
    droppedBytes += buffer.length - kept.length;
  };
  child.stdout!.on("data", (chunk) => collect("stdout", chunk));
  child.stderr!.on("data", (chunk) => collect("stderr", chunk));
  const terminate = () => {
    if (cleanup) return;
    cleanup = (async () => {
      if (!child.pid) return;
      if (isWindows) {
        await new Promise<void>((done) => {
          const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
          killer.once("error", () => done());
          killer.once("close", () => done());
        });
        try { child.kill("SIGKILL"); } catch { /* Already gone. */ }
      } else {
        const killGroup = (signalName: NodeJS.Signals) => {
          try { process.kill(-child.pid!, signalName); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
              try { child.kill(signalName); } catch { /* Already gone. */ }
            }
          }
        };
        killGroup("SIGTERM");
        // Wait even if the shell exits first: descendants can ignore SIGTERM.
        await new Promise((done) => setTimeout(done, 200));
        killGroup("SIGKILL");
      }
    })();
  };
  const onAbort = () => {
    if (timedOut || cancelled) return;
    cancelled = true;
    terminate();
  };
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  const timer = setTimeout(() => {
    if (cancelled) return;
    timedOut = true;
    terminate();
  }, timeoutMs);
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  try {
    await new Promise<void>((done) => {
      child.once("error", (error) => { spawnError = error.message; });
      child.once("close", (code, signalName) => { exitCode = code; exitSignal = signalName; done(); });
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    await cleanup;
  }
  return {
    stdout: Buffer.concat(output.stdout).toString("utf8"), stderr: Buffer.concat(output.stderr).toString("utf8"),
    exitCode, signal: exitSignal, timedOut, cancelled, truncated: droppedBytes > 0,
    ...(droppedBytes ? { droppedBytes } : {}), ...(spawnError ? { error: spawnError } : {}),
  };
}

export async function executeTool(call: ToolCall, context: { cwd: string; signal: AbortSignal }): Promise<ToolResult> {
  try {
    if (context.signal.aborted) return { id: call.id, isError: true, content: boundedJSON({ error: "Tool cancelled before starting", cancelled: true }) };
    const args: unknown = typeof call.arguments === "string" ? JSON.parse(call.arguments) : call.arguments;
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object");
    const values = args as Record<string, unknown>;
    let result: Record<string, unknown>;
    let isError = false;
    if (call.name === "exec") {
      result = await executeCommand(values, context.cwd, context.signal);
      isError = result.exitCode !== 0 || !!result.error || !!result.timedOut || !!result.cancelled;
    } else {
      if (!["read", "write", "edit"].includes(call.name)) throw new Error(`Unknown tool: ${call.name}`);
      const path = resolve(context.cwd, stringArg(values, "path", true));
      if (call.name === "read") {
        const startLine = integerArg(values, "startLine", 1);
        const lineCount = integerArg(values, "lineCount", 200);
        const text = await readText(path);
        const lines = text.length ? text.split(/\r?\n/) : [];
        if (text.endsWith("\n")) lines.pop();
        const selected = lines.slice(startLine - 1, startLine - 1 + lineCount);
        result = { path, startLine, endLine: selected.length ? startLine + selected.length - 1 : null, totalLines: lines.length, content: selected.map((line, index) => `${startLine + index}: ${line}`).join("\n"), truncated: startLine - 1 + selected.length < lines.length };
      } else if (call.name === "write") {
        const content = stringArg(values, "content");
        await mkdir(dirname(path), { recursive: true });
        checkCancelled(context.signal);
        await writeFile(path, content, "utf8");
        result = { path, bytesWritten: Buffer.byteLength(content) };
      } else {
        const oldText = stringArg(values, "oldText", true);
        const newText = stringArg(values, "newText");
        const content = await readText(path);
        const at = content.indexOf(oldText);
        if (at === -1) throw new Error("oldText was not found; read the file and retry with exact text");
        if (content.indexOf(oldText, at + 1) !== -1) throw new Error("oldText matches more than once; provide a larger unique excerpt");
        const replacement = content.slice(0, at) + newText + content.slice(at + oldText.length);
        checkCancelled(context.signal);
        await writeFile(path, replacement, "utf8");
        result = { path, replacements: 1, bytesWritten: Buffer.byteLength(replacement) };
      }
    }
    return { id: call.id, content: boundedJSON(result), isError };
  } catch (error) {
    return { id: call.id, content: boundedJSON({ error: error instanceof Error ? error.message : String(error) }), isError: true };
  }
}
