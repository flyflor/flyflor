import { describe, expect, test } from "bun:test";
import { compactSession, createSession, inputBudget, runTurn, visibleText } from "../src/agent";
import { FlyflorError, type ModelAdapter, type ModelInfo, type ModelReply, type ModelRequest } from "../src/types";

function model(): ModelInfo {
  return { provider: "test", id: "model", contextWindow: { value: 262144, source: "default" }, maxInputTokens: null, maxOutputTokens: null, multimodal: false, nativeCompaction: false, parameters: {} };
}
function adapter(call: (request: ModelRequest) => Promise<ModelReply>): ModelAdapter {
  return {
    userMessage: (text, images = []) => ({ role: "user", content: text, images }),
    toolResults: results => results.map(result => ({ role: "tool", tool_call_id: result.id, content: result.content })),
    call, compact: async () => null,
  };
}
const reply = (text: string): ModelReply => ({ items: [{ role: "assistant", content: text }], text, calls: [] });

describe("agent continuity", () => {
  test("executes complete calls sequentially and sends their results back", async () => {
    let calls = 0;
    const sequence: string[] = [];
    const api = adapter(async request => {
      if (++calls === 1) return { ...reply("Working"), calls: [
        { id: "a", name: "write", arguments: {} }, { id: "b", name: "read", arguments: {} },
      ] };
      expect(request.history.slice(-2).map(item => item.tool_call_id)).toEqual(["a", "b"]);
      return reply("finished");
    });
    const session = createSession(model(), api, process.cwd());
    const result = await runTurn(session, "do it", [], new AbortController().signal, () => {}, async call => {
      sequence.push(call.name);
      return { id: call.id, content: "ok", isError: false };
    });
    expect(result.text).toBe("finished");
    expect(sequence).toEqual(["write", "read"]);
  });

  test("cancel preserves completed effects and pairs all remaining tool calls", async () => {
    const controller = new AbortController();
    const api = adapter(async () => ({ ...reply(""), calls: [
      { id: "done", name: "write", arguments: {} }, { id: "pending", name: "exec", arguments: {} },
    ] }));
    const session = createSession(model(), api, process.cwd());
    let executed = 0;
    await expect(runTurn(session, "work", [], controller.signal, () => {}, async call => {
      executed++; controller.abort();
      return { id: call.id, content: "file was written", isError: false };
    })).rejects.toMatchObject({ code: "cancelled" });
    expect(executed).toBe(1);
    expect(session.history.slice(-2)).toMatchObject([
      { tool_call_id: "done", content: "file was written" },
      { tool_call_id: "pending" },
    ]);
    expect(session.history.at(-1)?.content).toContain("not started");
  });

  test("compaction replaces history only after success and drops old opaque blocks", async () => {
    const api = adapter(async request => {
      expect(request.purpose).toBe("summary");
      expect(JSON.stringify(request.history)).not.toContain("opaque-secret");
      expect(request.tools).toHaveLength(0);
      return reply("Already wrote result.txt. Still need to verify.");
    });
    const session = createSession(model(), api, process.cwd());
    session.history = [{ type: "reasoning", encrypted_content: "opaque-secret" }, { role: "user", content: "write result.txt" }];
    session.latestText = "verify the file";
    session.latestImages = [{ mime: "image/png", data: "fixture" }];
    await compactSession(session, new AbortController().signal, () => {});
    expect(session.history).toHaveLength(1);
    expect(session.history[0].content).toContain("Already wrote");
    expect(session.history[0].images).toEqual(session.latestImages);
    expect(JSON.stringify(session.history)).not.toContain("opaque-secret");
  });

  test("summary requests receive historical image bytes and bounded output capacity", async () => {
    const png = { mime: "image/png" as const, data: "old-image-bytes" };
    let received = false;
    const api = adapter(async request => {
      expect(request.model.maxOutputTokens!.value).toBeLessThanOrEqual(2048);
      received ||= JSON.stringify(request.history).includes(png.data);
      return reply("The earlier image shows label ABC-123.");
    });
    const session = createSession(model(), api, process.cwd());
    session.history = [{ role: "user", content: [
      { type: "text", text: "remember this label" },
      { type: "image", source: { type: "base64", media_type: png.mime, data: png.data } },
    ] }, { role: "user", content: "continue" }];
    session.latestText = "continue";
    await compactSession(session, new AbortController().signal, () => {});
    expect(received).toBe(true);
    expect(session.history[0].content).toContain("ABC-123");
  });

  test("summary image batches fit small windows and preserve configured output ceilings", async () => {
    const info = model();
    info.contextWindow = { value: 8192, source: "config" };
    info.maxOutputTokens = { value: 1000, source: "config" };
    let seen = 0;
    const api = adapter(async request => {
      expect(request.model.maxOutputTokens!.value).toBeLessThanOrEqual(1000);
      const images = request.history[0].images;
      seen += images.length;
      expect(images.length).toBeLessThanOrEqual(3);
      return reply("Images contain the task's visual details.");
    });
    const session = createSession(info, api, process.cwd());
    session.history = [{ role: "user", content: Array.from({ length: 4 }, (_, index) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: `image-${index}` } })) }];
    await compactSession(session, new AbortController().signal, () => {});
    expect(seen).toBe(4);
  });

  test("a failed native compaction leaves the original history untouched", async () => {
    const api = adapter(async () => reply("unused"));
    api.compact = async () => { throw new FlyflorError("request_error", "Unauthorized"); };
    const session = createSession(model(), api, process.cwd());
    session.history = [{ role: "user", content: "keep me" }];
    const original = session.history;
    await expect(compactSession(session, new AbortController().signal, () => {})).rejects.toThrow("Unauthorized");
    expect(session.history).toBe(original);
  });

  test("context overflow gets one recovery, while unrelated errors do not retry", async () => {
    let attempts = 0;
    const api = adapter(async request => {
      if (request.purpose === "summary") return reply("summary");
      attempts++;
      throw new FlyflorError("context_length", "context length exceeded");
    });
    const session = createSession(model(), api, process.cwd());
    await expect(runTurn(session, "test", [], new AbortController().signal, () => {})).rejects.toMatchObject({ code: "context_length" });
    expect(attempts).toBe(2);
    let unrelated = 0;
    const another = createSession(model(), adapter(async () => { unrelated++; throw new FlyflorError("request_error", "network failed"); }), process.cwd());
    await expect(runTurn(another, "test", [], new AbortController().signal, () => {})).rejects.toThrow("network failed");
    expect(unrelated).toBe(1);
  });

  test("multimodal flag controls image input without changing history", async () => {
    const session = createSession(model(), adapter(async () => reply("unused")), process.cwd());
    await expect(runTurn(session, "look", [{ mime: "image/png", data: "fixture" }], new AbortController().signal, () => {})).rejects.toMatchObject({ code: "image_unsupported" });
    expect(session.history).toHaveLength(0);
  });

  test("explicit input capacity is not clamped to a made-up default window", () => {
    const info = model();
    info.maxInputTokens = { value: 1_000_000, source: "config" };
    expect(inputBudget(info)).toBe(1_000_000);
    expect(visibleText({ type: "input_image", image_url: "data:image/png;base64,not-token-text" })).toBe("[image]");
  });

  test("large configured output budgets leave the correct input capacity", () => {
    const info = model();
    info.contextWindow = { value: 100_000, source: "config" };
    info.parameters.max_output_tokens = 90_000;
    expect(inputBudget(info)).toBe(10_000);
    info.parameters.max_output_tokens = 100_000;
    expect(() => inputBudget(info)).toThrow("smaller than maxLength");
  });

  test("a long tool loop compacts at a completed tool-result boundary", async () => {
    const info = model();
    info.contextWindow = { value: 20_000, source: "config" };
    let round = 0;
    let compactions = 0;
    const api = adapter(async () => {
      round++;
      if (round === 1) return { ...reply("working"), calls: [{ id: "once", name: "read", arguments: {} }], usage: { inputTokens: 12_000, outputTokens: 500 } };
      return reply("finished");
    });
    api.compact = async request => {
      compactions++;
      expect(request.history.at(-1)?.tool_call_id).toBe("once");
      return [{ role: "user", content: "Already read file; continue." }];
    };
    const session = createSession(info, api, process.cwd());
    await runTurn(session, "long task", [], new AbortController().signal, () => {}, async call => ({ id: call.id, content: "file result", isError: false }));
    expect(compactions).toBe(1);
    expect(round).toBe(2);
  });
});
