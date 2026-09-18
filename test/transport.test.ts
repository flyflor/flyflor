import { expect, test } from "bun:test";
import { Frames, Outbox, MAX_FRAME_BYTES } from "../src/transport";

test("NDJSON survives every UTF-8 byte boundary and coalesced lines", () => {
  const frames = new Frames();
  const messages: unknown[] = [];
  const bytes = Buffer.from('{"text":"中文🙂"}\n{"id":2}\n');
  for (const byte of bytes) frames.push(Uint8Array.of(byte), message => messages.push(message));
  frames.push(Buffer.from('{"id":3}\n{"id":4}\n'), message => messages.push(message));
  expect(messages).toEqual([{ text: "中文🙂" }, { id: 2 }, { id: 3 }, { id: 4 }]);
});

test("invalid or oversized frames are rejected", () => {
  expect(() => new Frames().push(Buffer.from("nope\n"), () => {})).toThrow("JSON");
  expect(() => new Frames().push(Buffer.alloc(MAX_FRAME_BYTES + 1, 65), () => {})).toThrow("24 MiB");
});

test("partial writes resume without duplicating or losing bytes", () => {
  const accepted: Buffer[] = [];
  let budget = 4;
  const socket = { write(data: Uint8Array) { const count = Math.min(budget, data.length); accepted.push(Buffer.from(data.subarray(0,count))); budget = 0; return count; }, terminate() { throw new Error("unexpected disconnect"); } };
  const box = new Outbox(socket, () => { throw new Error("unexpected write failure"); });
  box.send({ text: "hello 中文" }); box.send({ id: 2 });
  for (let i = 0; i < 20; i++) { budget = 4; box.drain(); }
  expect(Buffer.concat(accepted).toString()).toBe('{"text":"hello 中文"}\n{"id":2}\n');
});

test("a closed socket write fails promptly instead of waiting forever for drain", () => {
  let failed = false;
  let terminated = false;
  const box = new Outbox({ write: () => -1, terminate: () => { terminated = true; } }, () => { failed = true; });
  box.send({ id: 1 });
  expect(failed).toBe(true);
  expect(terminated).toBe(true);
});
