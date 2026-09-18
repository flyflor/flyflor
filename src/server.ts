import { realpath, stat, chmod } from "node:fs/promises";
import { resolve } from "node:path";
import { createSession, runTurn, type Session } from "./agent";
import { discoverModels } from "./models";
import { validateImages } from "./images";
import { createAdapter } from "./providers";
import { defaultSocket, Frames, Outbox } from "./transport";
import { FlyflorError, type Config, type JsonObject, type ModelInfo } from "./types";

interface Active { owner: Connection; controller: AbortController; promise: Promise<unknown> }
interface StoredSession { session: Session; active?: Active }
interface Connection { frames: Frames; outbox: Outbox; ids: Set<string | number>; closed: boolean }
interface Request { id: string | number; method: string; params: JsonObject }

export function publicModel(model: ModelInfo): Omit<ModelInfo, "parameters"> {
  const { parameters: _, ...info } = model;
  return info;
}

export async function startServer(config: Config, options: { cwd?: string; socket?: string } = {}) {
  const cwd = await realpath(options.cwd ?? process.cwd());
  const endpoint = options.socket ?? defaultSocket(cwd);
  const discovery = await discoverModels(config);
  const sessions = new Map<string, StoredSession>();
  const adapters = new Map(Object.entries(config.providers).map(([name, value]) => [name, createAdapter(value)]));
  const connections = new Set<Connection>();
  let stopping = false;

  function disconnect(connection: Connection) {
    if (connection.closed) return;
    connection.closed = true; connection.outbox.close(); connections.delete(connection);
    for (const stored of sessions.values()) if (stored.active?.owner === connection) stored.active.controller.abort();
  }
  function findSession(id: unknown): StoredSession {
    if (typeof id !== "string" || !sessions.has(id)) throw new FlyflorError("session_not_found", "Unknown session ID. Sessions only live until the service restarts.");
    return sessions.get(id)!;
  }
  function describe(stored: StoredSession) {
    return { sessionId: stored.session.id, cwd: stored.session.cwd, model: publicModel(stored.session.model), busy: !!stored.active };
  }
  async function dispatch(connection: Connection, request: Request): Promise<unknown> {
    const params = request.params;
    switch (request.method) {
      case "models.list": return { models: discovery.models.map(publicModel), warnings: discovery.warnings };
      case "session.create": {
        // Reattachment is a read of the existing in-memory session, not a new model choice.
        if (params.sessionId !== undefined) return describe(findSession(params.sessionId));
        if (typeof params.provider !== "string" || typeof params.model !== "string") throw new FlyflorError("invalid_request", "session.create requires provider and model.");
        const model = discovery.models.find(item => item.provider === params.provider && item.id === params.model);
        if (!model) throw new FlyflorError("model_not_found", "Choose a model returned by models.list, or add it to config.jsonc.");
        if (params.cwd !== undefined && typeof params.cwd !== "string") throw new FlyflorError("invalid_request", "cwd must be a directory path.");
        const directory = await realpath(resolve(cwd, params.cwd ?? "."));
        if (!(await stat(directory)).isDirectory()) throw new FlyflorError("invalid_request", "cwd must be a directory.");
        const stored: StoredSession = { session: createSession(model, adapters.get(model.provider)!, directory) };
        sessions.set(stored.session.id, stored);
        return describe(stored);
      }
      case "session.prompt": {
        const stored = findSession(params.sessionId);
        if (stored.active) throw new FlyflorError("session_busy", "This session already has an active request.");
        if (params.text !== undefined && typeof params.text !== "string") throw new FlyflorError("invalid_request", "text must be a string.");
        const images = validateImages(params.images ?? []);
        const text = params.text ?? "";
        if (!text.trim() && !images.length) throw new FlyflorError("invalid_request", "Provide text or at least one image.");
        const controller = new AbortController();
        const active: Active = { owner: connection, controller, promise: Promise.resolve() };
        stored.active = active;
        // Set ownership before scheduling any work, so concurrent NDJSON requests cannot race.
        active.promise = Promise.resolve().then(() => runTurn(stored.session, text, images, controller.signal, message => {
          connection.outbox.send({ id: request.id, ...message });
        }));
        try { return await active.promise; }
        finally { if (stored.active === active) stored.active = undefined; }
      }
      case "session.cancel": {
        const stored = findSession(params.sessionId);
        const active = stored.active;
        active?.controller.abort();
        if (active) await active.promise.catch(() => {});
        return { sessionId: stored.session.id, cancelled: !!active };
      }
      case "session.close": {
        const stored = findSession(params.sessionId);
        const active = stored.active;
        active?.controller.abort();
        if (active) await active.promise.catch(() => {});
        sessions.delete(stored.session.id);
        return { closed: true };
      }
      default: throw new FlyflorError("method_not_found", `Unknown method: ${request.method}`);
    }
  }
  async function receive(connection: Connection, value: unknown) {
    let id: string | number | null = null;
    let ownsId = false;
    try {
      if (stopping) throw new FlyflorError("server_stopping", "The service is shutting down.");
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new FlyflorError("invalid_request", "Expected an object.");
      const raw = value as JsonObject;
      if ((typeof raw.id !== "string" && typeof raw.id !== "number") || !Number.isFinite(typeof raw.id === "number" ? raw.id : 0)) throw new FlyflorError("invalid_request", "id must be a string or finite number.");
      id = raw.id;
      if (connection.ids.has(id!)) throw new FlyflorError("duplicate_id", "Request ID is already in use on this connection.");
      connection.ids.add(id!); ownsId = true;
      if (typeof raw.method !== "string" || (raw.params !== undefined && (!raw.params || typeof raw.params !== "object" || Array.isArray(raw.params)))) throw new FlyflorError("invalid_request", "Expected method and object params.");
      const result = await dispatch(connection, { id: id!, method: raw.method, params: raw.params ?? {} });
      connection.outbox.send({ id, result });
    } catch (error) {
      connection.outbox.send({ id, error: { code: error instanceof FlyflorError ? error.code : "internal_error", message: error instanceof Error ? error.message : "Unexpected service error." } });
    } finally { if (ownsId) connection.ids.delete(id!); }
  }

  const listener = Bun.listen<Connection>({
    unix: endpoint,
    socket: {
      open(socket) {
        const connection = { frames: new Frames(), ids: new Set<string | number>(), closed: false } as Connection;
        connection.outbox = new Outbox(socket, () => disconnect(connection));
        socket.data = connection;
        connections.add(connection);
      },
      data(socket, bytes) {
        try { socket.data.frames.push(bytes, message => { void receive(socket.data, message); }); }
        catch (error) {
          socket.data.outbox.send({ id: null, error: { code: error instanceof FlyflorError ? error.code : "invalid_json", message: error instanceof Error ? error.message : String(error) } });
          disconnect(socket.data); socket.end();
        }
      },
      drain(socket) { socket.data.outbox.drain(); },
      close(socket) { disconnect(socket.data); },
      error(socket) { if (socket.data) disconnect(socket.data); },
    },
  });
  if (process.platform !== "win32") await chmod(endpoint, 0o600).catch(() => {});
  return {
    endpoint, models: discovery.models, warnings: discovery.warnings,
    async stop() {
      if (stopping) return;
      stopping = true;
      const active = [...sessions.values()].flatMap(item => item.active ? [item.active] : []);
      for (const running of active) running.controller.abort();
      await Promise.allSettled(active.map(item => item.promise));
      for (const connection of connections) connection.outbox.close();
      listener.stop(true);
      connections.clear(); sessions.clear();
    },
  };
}
