import { randomUUID } from "node:crypto";
import { Frames, Outbox } from "./transport";
import { FlyflorError, type JsonObject } from "./types";

export async function connectClient(endpoint: string) {
  type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; onEvent?: (event: string, data: JsonObject) => void };
  const pending = new Map<string, Pending>();
  const frames = new Frames();
  let outbox: Outbox;
  let closed = false;
  function fail(error: Error) {
    closed = true;
    outbox?.close();
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }
  const socket = await Bun.connect({
    unix: endpoint,
    socket: {
      open(socket) { outbox = new Outbox(socket, () => fail(new Error("Connection write failed."))); },
      data(socket, data) {
        try {
          frames.push(data, value => {
            const message = value as JsonObject;
            if (!message || typeof message !== "object") throw new Error("Invalid server response.");
            const entry = pending.get(message.id);
            if (!entry) return;
            if (typeof message.event === "string") { entry.onEvent?.(message.event, message.data); return; }
            pending.delete(message.id);
            if (message.error) entry.reject(new FlyflorError(message.error.code, message.error.message));
            else entry.resolve(message.result);
          });
        } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); socket.terminate(); }
      },
      drain() { outbox?.drain(); },
      close() { fail(new Error("The service disconnected.")); },
      error(_, error) { fail(error); },
    },
  });
  return {
    call<T = any>(method: string, params: JsonObject = {}, onEvent?: Pending["onEvent"]): Promise<T> {
      if (closed) return Promise.reject(new Error("The connection is closed."));
      const id = randomUUID();
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, onEvent });
        outbox.send({ id, method, params });
      });
    },
    close() { fail(new Error("Client closed.")); socket.terminate(); },
  };
}
