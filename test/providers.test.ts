import { afterEach, describe, expect, test } from "bun:test";
import { createAdapter } from "../src/providers.ts";
import { FlyflorError, type JsonObject, type ModelRequest, type Protocol, type ProviderConfig } from "../src/types.ts";

const servers: ReturnType<typeof Bun.serve>[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.stop(true); });

function mock(handler: (body: JsonObject, request: Request) => Response | Promise<Response>, protocol: Protocol = "openai-responses", options: Partial<ProviderConfig> = {}) {
  const requests: { body: JsonObject; url: string; headers: Headers }[] = [];
  const server = Bun.serve({ port: 0, async fetch(request) {
    const body = await request.json() as JsonObject;
    requests.push({ body, url: request.url, headers: request.headers });
    return handler(body, request);
  } });
  servers.push(server);
  const adapter = createAdapter({ provider: protocol, baseURL: `http://127.0.0.1:${server.port}/gateway/v1///`, token: "secret", ...options });
  return { adapter, requests };
}

function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: { id: "test", provider: "main", contextWindow: { value: 262144, source: "config" }, maxInputTokens: null, maxOutputTokens: null, multimodal: true, nativeCompaction: true, parameters: {} },
    system: "Work carefully.", history: [{ role: "user", content: "hello" }],
    tools: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }],
    signal: new AbortController().signal, ...overrides,
  };
}

function sse(values: (JsonObject | string)[], split = 3): Response {
  const bytes = new TextEncoder().encode(values.map(value => `data: ${typeof value === "string" ? value : JSON.stringify(value)}\r\n\r\n`).join(""));
  return new Response(new ReadableStream({ start(controller) {
    for (let offset = 0; offset < bytes.length; offset += split) controller.enqueue(bytes.slice(offset, offset + split));
    controller.close();
  } }), { headers: { "content-type": "text/event-stream" } });
}

function responseOutput(text = "done"): JsonObject {
  return { status: "completed", output: [{ type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text, annotations: [] }] }], usage: { input_tokens: 20, output_tokens: 5 } };
}

describe("Responses adapter", () => {
  test("keeps gateway prefix, protects runtime fields, preserves encrypted reasoning and tool IDs", async () => {
    const output = [
      { type: "reasoning", id: "r1", summary: [], encrypted_content: "opaque-ciphertext" },
      { type: "message", id: "m1", role: "assistant", phase: "commentary", content: [{ type: "output_text", text: "检查文件", annotations: [] }] },
      { type: "function_call", id: "fc1", call_id: "c1", name: "read", arguments: '{"path":"notes.txt"}', status: "completed" },
    ];
    const { adapter, requests } = mock(() => Response.json({ status: "completed", output, usage: { input_tokens: 50, output_tokens: 12 } }), "openai-responses", { stream: false, parameters: { model: "bad", input: ["bad"], instructions: "bad", stream: true, tools: ["bad"], reasoning: { effort: "high" } } });
    const reply = await adapter.call(request());
    expect(requests[0]!.url).toEndWith("/gateway/v1/responses");
    expect(requests[0]!.body).toMatchObject({ model: "test", instructions: "Work carefully.", stream: false, store: false, reasoning: { effort: "high" }, include: ["reasoning.encrypted_content"] });
    expect(requests[0]!.body.tools[0]).toMatchObject({ type: "function", name: "read", strict: false });
    expect(reply.items).toEqual(output);
    expect(reply.calls).toEqual([{ id: "c1", name: "read", arguments: '{"path":"notes.txt"}' }]);
    expect(reply.usage).toEqual({ inputTokens: 50, outputTokens: 12 });
    expect(adapter.toolResults([{ id: "c1", content: "ok", isError: false }])).toEqual([{ type: "function_call_output", call_id: "c1", output: "ok" }]);
    await adapter.call(request({ history: [...request().history, ...reply.items, ...adapter.toolResults([{ id: "c1", content: "ok", isError: false }])] }));
    expect(requests[1]!.body.input[1].encrypted_content).toBe("opaque-ciphertext");
  });

  test("decodes split Unicode and trusts complete output only", async () => {
    const { adapter } = mock(() => sse([
      { type: "response.output_text.delta", delta: "你好 🌱" },
      { type: "response.completed", response: responseOutput("你好 🌱") },
    ], 1));
    let seen = "";
    const reply = await adapter.call(request({ onText: text => { seen += text; } }));
    expect(seen).toBe("你好 🌱");
    expect(reply.text).toBe(seen);
    expect(reply.items[0]!.phase).toBe("final_answer");
  });

  test("never returns executable calls after a truncated stream or output limit", async () => {
    const { adapter } = mock(() => sse([
      { type: "response.output_item.added", item: { type: "function_call", call_id: "x", name: "exec", arguments: "{}" } },
      { type: "response.function_call_arguments.done", arguments: "{}" },
    ]));
    await expect(adapter.call(request())).rejects.toMatchObject({ code: "stream_error" });
    const limited = mock(() => Response.json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }), "openai-responses", { stream: false });
    await expect(limited.adapter.call(request())).rejects.toMatchObject({ code: "output_limit" });
  });

  test("uses native compact result as the entire replacement context", async () => {
    const output = [{ type: "compaction", id: "cmp", encrypted_content: "native" }, { role: "user", content: "keep" }];
    const { adapter, requests } = mock(() => Response.json({ object: "response.compaction", output }));
    expect(await adapter.compact(request())).toEqual(output);
    expect(requests[0]!.url).toEndWith("/gateway/v1/responses/compact");
    expect(requests[0]!.body).toEqual({ model: "test", input: request().history, instructions: "Work carefully." });
  });

  test("strips output provenance from replay without changing reasoning or tool arguments", async () => {
    const output = [
      { type: "reasoning", id: "r", created_by: "internal", encrypted_content: "cipher", summary: [] },
      { type: "message", role: "assistant", created_by: "internal", phase: "final_answer", content: [{ type: "output_text", text: "ok", created_by: "internal" }] },
      { type: "function_call", id: "fc", call_id: "call", name: "write", arguments: '{"created_by":"user"}', created_by: "internal" },
    ];
    const { adapter, requests } = mock((_body, req) => req.url.endsWith("/compact") ? Response.json({ output }) : Response.json({ status: "completed", output }), "openai-responses", { stream: false });
    const reply = await adapter.call(request({ history: output }));
    expect(requests[0]!.body.input[0].created_by).toBeUndefined();
    expect(requests[0]!.body.input[1].content[0].created_by).toBeUndefined();
    expect(reply.items[0]!.encrypted_content).toBe("cipher");
    expect(reply.items[1]!.phase).toBe("final_answer");
    expect(reply.items[2]!.arguments).toBe('{"created_by":"user"}');
    expect((await adapter.compact(request({ history: output })))![0]!.created_by).toBeUndefined();
    expect(output[0]!.created_by).toBe("internal");
  });
});

describe("Chat Completions adapter", () => {
  test("assembles multiple tool calls and retains provider reasoning", async () => {
    const { adapter, requests } = mock(() => sse([
      { choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "think ", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "read", arguments: '{"path":' } }, { index: 1, id: "c2", type: "function", function: { name: "read", arguments: '{"path":' } }] } }] },
      { choices: [{ index: 0, delta: { reasoning_content: "more", content: "读取", tool_calls: [{ index: 0, function: { arguments: '"a"}' } }, { index: 1, function: { arguments: '"b"}' } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 120, completion_tokens: 35 } }, "[DONE]",
    ]), "openai-chat");
    let text = "";
    const reply = await adapter.call(request({ onText: delta => { text += delta; } }));
    expect(reply.calls).toEqual([{ id: "c1", name: "read", arguments: '{"path":"a"}' }, { id: "c2", name: "read", arguments: '{"path":"b"}' }]);
    expect(reply.items[0]!.reasoning_content).toBe("think more");
    expect(reply.usage).toEqual({ inputTokens: 120, outputTokens: 35 });
    expect(text).toBe("读取");
    expect(requests[0]!.body.messages[0]).toEqual({ role: "system", content: "Work carefully." });
    expect(adapter.toolResults([{ id: "c2", content: "failed", isError: true }])).toEqual([{ role: "tool", tool_call_id: "c2", content: "failed" }]);
  });

  test("rejects finished chunk without terminal marker", async () => {
    const { adapter } = mock(() => sse([{ choices: [{ index: 0, delta: { content: "partial" }, finish_reason: "stop" }] }]), "openai-chat");
    await expect(adapter.call(request())).rejects.toMatchObject({ code: "stream_error" });
  });

  test("summary disables tools and forced formats, keeps bounded output", async () => {
    const { adapter, requests } = mock(() => Response.json({ choices: [{ message: { role: "assistant", content: "summary" }, finish_reason: "stop" }] }), "openai-chat", { stream: false, parameters: { tool_choice: "required", response_format: { type: "json_object" }, max_completion_tokens: 99999 } });
    await adapter.call(request({ purpose: "summary" }));
    expect(requests[0]!.body.tools).toBeUndefined();
    expect(requests[0]!.body.tool_choice).toBeUndefined();
    expect(requests[0]!.body.response_format).toBeUndefined();
    expect(requests[0]!.body.max_completion_tokens).toBe(4096);
  });

  test("uses compatible max_tokens for summary by default", async () => {
    const { adapter, requests } = mock(() => Response.json({ choices: [{ message: { role: "assistant", content: "summary" }, finish_reason: "stop" }] }), "openai-chat", { stream: false });
    await adapter.call(request({ purpose: "summary" }));
    expect(requests[0]!.body.max_tokens).toBe(4096);
    expect(requests[0]!.body.max_completion_tokens).toBeUndefined();
  });
});

describe("Anthropic adapter", () => {
  test("retains signed thinking and assembles tool input from fragmented JSON", async () => {
    const { adapter } = mock(() => sse([
      { type: "message_start", message: { role: "assistant", content: [], usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "private" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "read", input: {} } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"path":' } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"中文.txt"}' } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 40 } },
      { type: "message_stop" },
    ]), "anthropic");
    const reply = await adapter.call(request());
    expect(reply.items[0]!.content[0]).toEqual({ type: "thinking", thinking: "private", signature: "signed" });
    expect(reply.calls).toEqual([{ id: "t1", name: "read", arguments: { path: "中文.txt" } }]);
    expect(reply.usage).toEqual({ inputTokens: 120, outputTokens: 40 });
    expect(adapter.toolResults([{ id: "t1", content: "missing", isError: true }])).toEqual([{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "missing", is_error: true }] }]);
  });

  test("requires message_stop and closed blocks", async () => {
    const { adapter } = mock(() => sse([
      { type: "message_start", message: { content: [], usage: {} } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "exec", input: {} } },
      { type: "message_delta", delta: { stop_reason: "tool_use" } },
      { type: "message_stop" },
    ]), "anthropic");
    await expect(adapter.call(request())).rejects.toMatchObject({ code: "stream_error" });
  });

  test("signed compaction is replayed exactly with beta header", async () => {
    const block = { type: "compaction", content: "handoff", signature: "native-signature" };
    const { adapter, requests } = mock(body => body.compaction
      ? Response.json({ stop_reason: "compaction", content: [block] })
      : Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "continued" }] }), "anthropic", { stream: false });
    const compacted = await adapter.compact(request());
    expect(compacted).toEqual([{ role: "assistant", content: [block] }]);
    expect(requests[0]!.body.compaction).toEqual({ type: "summarize" });
    expect(requests[0]!.body.tools[0].input_schema).toEqual(request().tools[0]!.parameters);
    expect(requests[0]!.body.max_tokens).toBe(8192);
    await adapter.call(request({ history: compacted! }));
    expect(requests[1]!.body.messages[0].content[0]).toEqual(block);
    expect(requests[0]!.headers.get("anthropic-beta")).toBe("compact-2026-09-04");
    expect(requests[1]!.headers.get("anthropic-beta")).toBe("compact-2026-09-04");
  });

  test("summary disables explicit thinking and honors the caller's smaller output cap", async () => {
    const { adapter, requests } = mock(() => Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "summary" }] }), "anthropic", { stream: false, parameters: { thinking: { type: "enabled", budget_tokens: 12000 }, max_tokens: 16000 } });
    const req = request({ purpose: "summary" });
    req.model.maxOutputTokens = { value: 1000, source: "config" };
    await adapter.call(req);
    expect(requests[0]!.body.max_tokens).toBe(1000);
    expect(requests[0]!.body.thinking).toEqual({ type: "disabled" });
  });
});

describe("shared provider behavior", () => {
  test("only explicit unsupported streaming errors trigger nonstream fallback", async () => {
    const { adapter, requests } = mock(body => body.stream
      ? Response.json({ error: { message: "Streaming is not supported" } }, { status: 400 })
      : Response.json(responseOutput("fallback")));
    expect((await adapter.call(request())).text).toBe("fallback");
    expect(requests.map(r => r.body.stream)).toEqual([true, false]);
    await adapter.call(request());
    expect(requests.map(r => r.body.stream)).toEqual([true, false, false]);
    const broken = mock(() => Response.json({ error: { message: "Bad request" } }, { status: 400 }));
    await expect(broken.adapter.call(request())).rejects.toMatchObject({ code: "request_error" });
    expect(broken.requests).toHaveLength(1);
  });

  test("never retries a stream after visible text or an auth failure", async () => {
    const partial = mock(() => sse([
      { type: "response.output_text.delta", delta: "visible" },
      { type: "error", error: { message: "Streaming is not supported" } },
    ]));
    await expect(partial.adapter.call(request())).rejects.toBeInstanceOf(FlyflorError);
    expect(partial.requests).toHaveLength(1);
    const auth = mock(() => Response.json({ error: { message: "invalid token" } }, { status: 401 }));
    await expect(auth.adapter.compact(request())).rejects.toMatchObject({ code: "request_error" });
    await expect(auth.adapter.compact(request())).rejects.toMatchObject({ code: "request_error" });
    expect(auth.requests).toHaveLength(2);
  });

  test("caches explicit native compaction unavailability for each protocol", async () => {
    for (const protocol of ["openai-responses", "anthropic"] as const) {
      const { adapter, requests } = mock(() => Response.json({ error: { message: "compaction: Extra inputs are not permitted" } }, { status: 400 }), protocol);
      expect(await adapter.compact(request())).toBeNull();
      expect(await adapter.compact(request())).toBeNull();
      expect(requests).toHaveLength(1);
    }
  });

  test("converts images into native input formats", () => {
    const image = { mime: "image/png" as const, data: "aGVsbG8=" };
    const responses = mock(() => Response.json({}));
    const chat = mock(() => Response.json({}), "openai-chat");
    const anthropic = mock(() => Response.json({}), "anthropic");
    expect(responses.adapter.userMessage("look", [image]).content[1]).toEqual({ type: "input_image", image_url: "data:image/png;base64,aGVsbG8=" });
    expect(chat.adapter.userMessage("look", [image]).content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } });
    expect(anthropic.adapter.userMessage("look", [image]).content[1]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "aGVsbG8=" } });
  });

  test("maps context/image errors and cancellation without retries", async () => {
    const context = mock(() => Response.json({ error: { code: "context_length_exceeded", message: "maximum context length is 1000" } }, { status: 400 }));
    await expect(context.adapter.call(request())).rejects.toMatchObject({ code: "context_length" });
    const image = mock(() => Response.json({ error: { message: "Images are not supported by this model" } }, { status: 400 }));
    await expect(image.adapter.call(request())).rejects.toMatchObject({ code: "image_unsupported" });
    const controller = new AbortController();
    controller.abort();
    await expect(context.adapter.call(request({ signal: controller.signal }))).rejects.toMatchObject({ code: "cancelled" });
    expect(context.requests).toHaveLength(1);
  });

  test("honors configured output ceilings for every protocol", async () => {
    for (const protocol of ["openai-responses", "openai-chat", "anthropic"] as const) {
      const { adapter, requests } = mock(() => Response.json(protocol === "openai-responses" ? responseOutput() : protocol === "openai-chat" ? { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] } : { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }), protocol, { stream: false });
      const req = request();
      req.model.maxOutputTokens = { value: 2048, source: "config" };
      await adapter.call(req);
      expect(requests[0]!.body[protocol === "openai-responses" ? "max_output_tokens" : "max_tokens"]).toBe(2048);
    }
  });
});
