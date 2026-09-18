import { createHash } from "node:crypto";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { FlyflorError } from "./types";

export const MAX_FRAME_BYTES = 24 * 1024 * 1024;
const MAX_PENDING_BYTES = MAX_FRAME_BYTES * 2;

export function defaultSocket(cwd = process.cwd()): string {
  const key = createHash("sha256").update(`${userInfo().username}\0${resolve(cwd)}`).digest("hex").slice(0,16);
  return process.platform === "win32" ? `\\\\.\\pipe\\flyflor-${key}` : join(tmpdir(), `flyflor-${key}.sock`);
}

export class Frames {
  private chunks: Buffer[] = [];
  private bytes = 0;
  push(data: Uint8Array, receive: (message: unknown) => void): void {
    const bytes = Buffer.from(data);
    let from = 0;
    for (let newline = bytes.indexOf(10, from); newline !== -1; newline = bytes.indexOf(10, from)) {
      const part = bytes.subarray(from, newline);
      if (this.bytes + part.length > MAX_FRAME_BYTES) throw new FlyflorError("frame_too_large", "The NDJSON frame exceeds 24 MiB.");
      const line = Buffer.concat([...this.chunks, part]);
      this.chunks = []; this.bytes = 0;
      if (line.length) {
        try { receive(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line))); }
        catch (error) {
          if (error instanceof FlyflorError) throw error;
          throw new FlyflorError("invalid_json", "Expected a valid UTF-8 JSON line.");
        }
      }
      from = newline + 1;
    }
    if (from < bytes.length) {
      const remainder = Buffer.from(bytes.subarray(from));
      this.bytes += remainder.length;
      if (this.bytes > MAX_FRAME_BYTES) throw new FlyflorError("frame_too_large", "The NDJSON frame exceeds 24 MiB.");
      this.chunks.push(remainder);
    }
  }
}

export interface WritableSocket { write(data: Uint8Array): number; terminate(): void }
export class Outbox {
  private queue: Buffer[] = [];
  private size = 0;
  private closed = false;
  constructor(private socket: WritableSocket, private onFailure: () => void) {}
  send(message: unknown): void {
    if (this.closed) return;
    const data = Buffer.from(JSON.stringify(message) + "\n");
    if (data.length - 1 > MAX_FRAME_BYTES || this.size + data.length > MAX_PENDING_BYTES) {
      this.close(); this.onFailure(); this.socket.terminate(); return;
    }
    this.queue.push(data); this.size += data.length;
    this.drain();
  }
  drain(): void {
    while (!this.closed && this.queue.length) {
      const head = this.queue[0];
      let count: number;
      try { count = this.socket.write(head); }
      catch { this.close(); this.onFailure(); this.socket.terminate(); return; }
      if (count < 0) { this.close(); this.onFailure(); this.socket.terminate(); return; }
      if (count === 0) return;
      this.size -= count;
      if (count < head.length) { this.queue[0] = head.subarray(count); return; }
      this.queue.shift();
    }
  }
  close(): void { this.closed = true; this.queue = []; this.size = 0; }
}
