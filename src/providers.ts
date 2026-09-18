import { FlyflorError, type ImageInput, type JsonObject, type ModelAdapter, type ModelReply, type ModelRequest, type ProviderConfig, type ToolCall, type ToolResult, type Usage } from "./types.ts";

const COMPACTION_BETA = "compact-2026-09-04";
const PROTECTED = new Set(["model", "messages", "input", "system", "instructions", "tools", "tool_choice", "stream", "stream_options", "previous_response_id", "conversation", "store", "compaction", "context_management"]);

function fail(code: string, message: string, details?: unknown): never {
  throw new FlyflorError(code, message, details);
}

function cancelled(signal: AbortSignal): void {
  if (signal.aborted) fail("cancelled", "Model request cancelled");
}

function errorText(body: unknown): string {
  if (typeof body === "string") return body;
  const value = body as JsonObject | null;
  return String(value?.error?.message ?? value?.message ?? JSON.stringify(body));
}

function apiError(status: number, body: unknown): FlyflorError {
  const message = errorText(body);
  const tag = JSON.stringify(body);
  let code = "request_error";
  if (/context[_ ](?:length|window)|maximum context|too many (?:input )?tokens|prompt is too long|input.{0,20}(?:too long|exceed)/i.test(tag)) code = "context_length";
  else if (/(?:image|vision).{0,80}(?:not supported|unsupported|does not support|not accept)|(?:not support|unsupported).{0,80}(?:image|vision)/i.test(tag)) code = "image_unsupported";
  return new FlyflorError(code, `Model API ${status}: ${message}`, { status, body });
}

function streamUnsupported(error: unknown): boolean {
  if (!(error instanceof FlyflorError) || error.code !== "request_error") return false;
  const details = error.details as { status?: number; body?: unknown } | undefined;
  if (![400, 404, 422, 501].includes(details?.status ?? 0)) return false;
  return /stream(?:ing)?.{0,90}(?:not supported|unsupported|not allowed|not implemented|not permitted)|(?:does not support|unsupported (?:parameter|argument)|unknown (?:parameter|argument)).{0,50}stream/i.test(errorText(details?.body));
}

function compactUnsupported(error: unknown): boolean {
  if (!(error instanceof FlyflorError) || error.code !== "request_error") return false;
  const details = error.details as { status?: number; body?: unknown } | undefined;
  if ([404, 405, 501].includes(details?.status ?? 0)) {
    // A missing model is not evidence that the endpoint lacks compaction.
    return !/(?:model|deployment).{0,80}(?:not found|does not exist|not exist)/i.test(errorText(details?.body));
  }
  if (![400, 422].includes(details?.status ?? 0)) return false;
  return /compact(?:ion)?.{0,120}(?:not supported|unsupported|not available|not permitted|unknown|unrecognized|extra inputs)|(?:does not support|unsupported|unknown|unrecognized).{0,120}compact/i.test(errorText(details?.body));
}

function usage(value: JsonObject | undefined, protocol: ProviderConfig["provider"]): Usage | undefined {
  if (!value) return undefined;
  const input = protocol === "openai-chat" ? value.prompt_tokens : value.input_tokens;
  const output = protocol === "openai-chat" ? value.completion_tokens : value.output_tokens;
  if (typeof input !== "number" || typeof output !== "number") return undefined;
  return { inputTokens: input + (protocol === "anthropic" ? (value.cache_creation_input_tokens ?? 0) + (value.cache_read_input_tokens ?? 0) : 0), outputTokens: output };
}

function validateCalls(calls: ToolCall[]): ToolCall[] {
  const ids = new Set<string>();
  for (const call of calls) {
    if (typeof call.id !== "string" || !call.id || typeof call.name !== "string" || !call.name || ids.has(call.id) || !(typeof call.arguments === "string" || (call.arguments && typeof call.arguments === "object"))) {
      fail("stream_error", "Model returned an incomplete or duplicate tool call");
    }
    ids.add(call.id);
  }
  return calls;
}

function textContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => part.type === "refusal" ? part.refusal ?? "" : ["text", "output_text"].includes(part.type) ? part.text ?? "" : "").join("");
}

function responseItems(items: JsonObject[]): JsonObject[] {
  // Responses output contains provenance fields that the input-item schema rejects.
  // Only touch protocol envelopes, never function arguments or user data.
  return items.map(item => {
    const { created_by: _createdBy, ...input } = item;
    if (Array.isArray(input.content)) input.content = input.content.map((block: JsonObject) => {
      const { created_by: _createdBy, ...content } = block;
      return content;
    });
    return input;
  });
}

function responseReply(value: JsonObject): ModelReply {
  if (value.error) throw apiError(200, value);
  if (value.status === "incomplete") fail(value.incomplete_details?.reason === "max_output_tokens" ? "output_limit" : "stream_error", `Incomplete model response: ${value.incomplete_details?.reason ?? "unknown reason"}`);
  if (value.status !== "completed" || !Array.isArray(value.output)) fail("stream_error", "Responses API did not return a completed response");
  const calls = value.output.filter((item: JsonObject) => item.type === "function_call").map((item: JsonObject) => ({ id: item.call_id, name: item.name, arguments: item.arguments }));
  return { items: responseItems(value.output), calls: validateCalls(calls), text: value.output.filter((item: JsonObject) => item.type === "message").map((item: JsonObject) => textContent(item.content)).join(""), usage: usage(value.usage, "openai-responses") };
}

function chatReply(value: JsonObject): ModelReply {
  if (value.error) throw apiError(200, value);
  const choice = value.choices?.[0];
  if (choice?.finish_reason === "length") fail("output_limit", "Model reached its output token limit");
  if (!["stop", "tool_calls"].includes(choice?.finish_reason) || !choice?.message) fail("stream_error", `Chat API did not finish normally (${choice?.finish_reason ?? "missing finish reason"})`);
  const item = { ...choice.message, role: "assistant" };
  const calls = (item.tool_calls ?? []).map((call: JsonObject) => {
    if (call.type !== "function") fail("stream_error", "Unsupported tool call type");
    return { id: call.id, name: call.function?.name, arguments: call.function?.arguments };
  });
  if (choice.finish_reason === "tool_calls" && !calls.length) fail("stream_error", "Model finished with tool_calls but returned no calls");
  return { items: [item], text: textContent(item.content) || item.refusal || "", calls: validateCalls(calls), usage: usage(value.usage, "openai-chat") };
}

function anthropicReply(value: JsonObject): ModelReply {
  if (value.type === "error" || value.error) throw apiError(200, value);
  if (value.stop_reason === "max_tokens") fail("output_limit", "Model reached its output token limit");
  if (value.stop_reason === "model_context_window_exceeded") fail("context_length", "Model context window exceeded");
  if (!["end_turn", "tool_use", "stop_sequence", "refusal"].includes(value.stop_reason) || !Array.isArray(value.content)) fail("stream_error", `Anthropic did not finish normally (${value.stop_reason ?? "missing stop reason"})`);
  const calls = value.content.filter((block: JsonObject) => block.type === "tool_use").map((block: JsonObject) => ({ id: block.id, name: block.name, arguments: block.input }));
  if (value.stop_reason === "tool_use" && !calls.length) fail("stream_error", "Model finished with tool_use but returned no calls");
  return { items: [{ role: "assistant", content: value.content }], text: textContent(value.content), calls: validateCalls(calls), usage: usage(value.usage, "anthropic") };
}

/** SSE framing is independent from transport chunking and decodes split UTF-8 safely. */
async function* events(response: Response, signal: AbortSignal): AsyncGenerator<{ event: string; data: string }> {
  if (!response.body) fail("stream_error", "Model stream has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let kind = "message";
  let parts: string[] = [];
  let eventSize = 0;
  try {
    while (true) {
      cancelled(signal);
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (pending.length > 32 * 1024 * 1024) fail("stream_error", "Model stream event exceeds 32 MiB");
      let end: number;
      while ((end = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, end).replace(/\r$/, "");
        pending = pending.slice(end + 1);
        if (!line) {
          if (parts.length) yield { event: kind, data: parts.join("\n") };
          kind = "message";
          parts = [];
          eventSize = 0;
        } else if (line.startsWith("event:")) kind = line.slice(6).trim();
        else if (line.startsWith("data:")) {
          const data = line.slice(5).replace(/^ /, "");
          eventSize += data.length;
          if (eventSize > 32 * 1024 * 1024) fail("stream_error", "Model stream event exceeds 32 MiB");
          parts.push(data);
        }
      }
      if (done) break;
    }
    // A missing blank-line boundary is a truncated event, not a completed message.
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function parseEvent(data: string): JsonObject {
  try { return JSON.parse(data); } catch { return fail("stream_error", "Malformed JSON in model stream"); }
}

async function responsesStream(response: Response, request: ModelRequest): Promise<ModelReply> {
  for await (const event of events(response, request.signal)) {
    if (event.data === "[DONE]") break;
    const data = parseEvent(event.data);
    const type = data.type ?? event.event;
    if (type === "response.output_text.delta") request.onText?.(data.delta ?? "");
    else if (type === "response.refusal.delta") request.onText?.(data.delta ?? "");
    else if (type === "response.completed") return responseReply(data.response);
    else if (type === "response.incomplete") return responseReply(data.response);
    else if (type === "error" || type === "response.failed") throw apiError(200, data.response ?? data);
  }
  return fail("stream_error", "Responses stream ended before response.completed");
}

function mergeReasoningDetails(existing: JsonObject[], incoming: JsonObject[]): void {
  for (const detail of incoming) {
    const index = typeof detail.index === "number" ? detail.index : existing.findIndex((part) => detail.id && part.id === detail.id);
    if (index < 0 || !existing[index]) {
      if (index >= 0) existing[index] = { ...detail }; else existing.push({ ...detail });
      continue;
    }
    for (const [key, value] of Object.entries(detail)) {
      if (["text", "data", "signature"].includes(key) && typeof value === "string") existing[index][key] = (existing[index][key] ?? "") + value;
      else existing[index][key] = value;
    }
  }
}

async function chatStream(response: Response, request: ModelRequest): Promise<ModelReply> {
  const message: JsonObject = { role: "assistant", content: "" };
  const calls: JsonObject[] = [];
  let finish: string | null = null;
  let finalUsage: JsonObject | undefined;
  let done = false;
  for await (const event of events(response, request.signal)) {
    if (event.data === "[DONE]") { done = true; break; }
    const data = parseEvent(event.data);
    if (data.error) throw apiError(200, data);
    if (data.usage) finalUsage = data.usage;
    const choice = data.choices?.find((value: JsonObject) => (value.index ?? 0) === 0);
    if (!choice) continue;
    if (choice.finish_reason) finish = choice.finish_reason;
    const delta = choice.delta ?? {};
    for (const key of ["content", "refusal", "reasoning_content", "reasoning"]) {
      if (typeof delta[key] === "string") {
        message[key] = (message[key] ?? "") + delta[key];
        if (key === "content" || key === "refusal") request.onText?.(delta[key]);
      }
    }
    if (Array.isArray(delta.reasoning_details)) mergeReasoningDetails(message.reasoning_details ??= [], delta.reasoning_details);
    if (delta.phase !== undefined) message.phase = delta.phase;
    for (const call of delta.tool_calls ?? []) {
      if (!Number.isInteger(call.index) || call.index < 0) fail("stream_error", "Tool call delta has no valid index");
      const accumulated = calls[call.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
      if (call.id) accumulated.id += call.id;
      if (call.type) accumulated.type = call.type;
      if (call.function?.name) accumulated.function.name += call.function.name;
      if (call.function?.arguments) accumulated.function.arguments += call.function.arguments;
    }
  }
  if (!done || !finish) fail("stream_error", "Chat stream ended before its finish reason and [DONE]");
  if (calls.length) message.tool_calls = calls;
  if (!message.content) message.content = null;
  return chatReply({ choices: [{ message, finish_reason: finish }], usage: finalUsage });
}

async function anthropicStream(response: Response, request: ModelRequest): Promise<ModelReply> {
  let message: JsonObject | undefined;
  const blocks: JsonObject[] = [];
  const inputs = new Map<number, string>();
  const open = new Set<number>();
  for await (const event of events(response, request.signal)) {
    const data = parseEvent(event.data);
    const type = data.type ?? event.event;
    if (type === "error") throw apiError(200, data);
    if (type === "message_start") message = { ...data.message, content: blocks, usage: { ...data.message?.usage } };
    else if (type === "content_block_start") {
      if (!Number.isInteger(data.index) || data.index < 0 || blocks[data.index]) fail("stream_error", "Invalid content block start");
      blocks[data.index] = { ...data.content_block };
      open.add(data.index);
    } else if (type === "content_block_delta") {
      const block = blocks[data.index];
      if (!block || !open.has(data.index)) fail("stream_error", "Content delta without an open block");
      const delta = data.delta ?? {};
      if (delta.type === "text_delta") { block.text = (block.text ?? "") + delta.text; request.onText?.(delta.text); }
      else if (delta.type === "thinking_delta") block.thinking = (block.thinking ?? "") + delta.thinking;
      else if (delta.type === "signature_delta") block.signature = (block.signature ?? "") + delta.signature;
      else if (delta.type === "input_json_delta") inputs.set(data.index, (inputs.get(data.index) ?? "") + delta.partial_json);
      else if (delta.type === "citations_delta") (block.citations ??= []).push(delta.citation);
    } else if (type === "content_block_stop") {
      if (!open.delete(data.index)) fail("stream_error", "Content block stopped without starting");
      if (inputs.has(data.index)) {
        try { blocks[data.index]!.input = JSON.parse(inputs.get(data.index)!); }
        catch { fail("stream_error", "Incomplete tool JSON in Anthropic stream"); }
      }
    } else if (type === "message_delta") {
      if (!message) fail("stream_error", "Message delta without message start");
      Object.assign(message, data.delta);
      Object.assign(message.usage, data.usage);
    } else if (type === "message_stop") {
      if (!message || open.size) fail("stream_error", "Anthropic stream stopped with incomplete content");
      return anthropicReply(message);
    }
  }
  return fail("stream_error", "Anthropic stream ended before message_stop");
}

export function createAdapter(config: ProviderConfig): ModelAdapter {
  const url = (path: string) => `${config.baseURL.replace(/\/+$/, "")}${path}`;
  const unsupportedCompaction = new Set<string>();
  const unsupportedStreaming = new Set<string>();
  const anthropic = config.provider === "anthropic";
  const responses = config.provider === "openai-responses";
  const path = anthropic ? "/messages" : responses ? "/responses" : "/chat/completions";

  function headers(beta = false): Record<string, string> {
    return anthropic
      ? { "content-type": "application/json", "x-api-key": config.token, "anthropic-version": "2023-06-01", ...(beta ? { "anthropic-beta": COMPACTION_BETA } : {}) }
      : { "content-type": "application/json", authorization: `Bearer ${config.token}` };
  }

  async function send(endpoint: string, body: JsonObject, request: ModelRequest, beta = false): Promise<Response> {
    cancelled(request.signal);
    let response: Response;
    try { response = await fetch(url(endpoint), { method: "POST", headers: headers(beta), body: JSON.stringify(body), signal: request.signal }); }
    catch (error) { cancelled(request.signal); return fail("request_error", `Could not reach model API: ${error instanceof Error ? error.message : error}`); }
    if (!response.ok) {
      const raw = await response.text();
      let body: unknown = raw.slice(0, 16_384);
      try { body = JSON.parse(raw); } catch { /* Preserve textual errors from proxies. */ }
      throw apiError(response.status, body);
    }
    return response;
  }

  function parameters(request: ModelRequest): JsonObject {
    const value: JsonObject = {};
    for (const [key, parameter] of Object.entries({ ...config.parameters, ...request.model.parameters })) {
      if (!PROTECTED.has(key)) value[key] = parameter;
    }
    // Auxiliary requests return plain text; schema/stop constraints from chat must not truncate summaries.
    if (request.purpose && request.purpose !== "chat") {
      delete value.response_format;
      delete value.stop;
      delete value.stop_sequences;
      if (value.output_config?.format) { value.output_config = { ...value.output_config }; delete value.output_config.format; }
      if (value.text?.format) { value.text = { ...value.text }; delete value.text.format; }
    }
    if (anthropic && request.purpose === "summary") {
      if (value.thinking) value.thinking = { type: "disabled" };
      if (value.output_config?.effort) { value.output_config = { ...value.output_config }; delete value.output_config.effort; }
    }
    const limitKey = anthropic ? "max_tokens" : responses ? "max_output_tokens" : value.max_completion_tokens !== undefined ? "max_completion_tokens" : "max_tokens";
    const configured = value[limitKey];
    const known = request.model.maxOutputTokens?.value;
    const summaryCap = request.purpose === "summary" ? Math.max(256, Math.min(4096, Math.floor(request.model.contextWindow.value / 8))) : undefined;
    if (anthropic || configured !== undefined || known !== undefined || summaryCap !== undefined) {
      const defaultBudget = anthropic ? Math.max(1, Math.min(8192, Math.floor(request.model.contextWindow.value / 4))) : summaryCap ?? known!;
      value[limitKey] = Math.min(typeof configured === "number" && configured > 0 ? configured : defaultBudget, known ?? Infinity, summaryCap ?? Infinity);
    }
    // Explicit thinking needs room below max_tokens. Do not inject incompatible temperature/tool_choice.
    if (anthropic && value.thinking?.type === "enabled" && typeof value.thinking.budget_tokens === "number" && value.thinking.budget_tokens >= value.max_tokens) {
      fail("request_error", "thinking.budget_tokens must be lower than max_tokens");
    }
    return value;
  }

  function body(request: ModelRequest, stream: boolean): JsonObject {
    const params = parameters(request);
    const tools = request.purpose && request.purpose !== "chat" ? [] : request.tools;
    if (responses) {
      return { ...params, model: request.model.id, instructions: request.system, input: responseItems(request.history), tools: tools.map((tool) => ({ type: "function", ...tool, strict: false })), store: false, include: [...new Set([...(Array.isArray(params.include) ? params.include : []), "reasoning.encrypted_content"])], stream };
    }
    if (anthropic) return { ...params, model: request.model.id, system: request.system, messages: request.history, ...(tools.length ? { tools: tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) } : {}), stream };
    return { ...params, model: request.model.id, messages: [{ role: "system", content: request.system }, ...request.history], ...(tools.length ? { tools: tools.map((tool) => ({ type: "function", function: tool })) } : {}), stream, ...(stream ? { stream_options: { include_usage: true } } : {}) };
  }

  function hasSignedCompaction(history: JsonObject[]): boolean {
    return history.some((message) => Array.isArray(message.content) && message.content.some((block: JsonObject) => block.type === "compaction" && block.signature));
  }

  return {
    userMessage(text: string, images: ImageInput[] = []): JsonObject {
      if (responses) return { role: "user", content: [...(text ? [{ type: "input_text", text }] : []), ...images.map((image) => ({ type: "input_image", image_url: `data:${image.mime};base64,${image.data}` }))] };
      if (anthropic) return { role: "user", content: [...(text ? [{ type: "text", text }] : []), ...images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.mime, data: image.data } }))] };
      return { role: "user", content: images.length ? [...(text ? [{ type: "text", text }] : []), ...images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data}` } }))] : text };
    },

    toolResults(results: ToolResult[]): JsonObject[] {
      if (responses) return results.map((result) => ({ type: "function_call_output", call_id: result.id, output: result.content }));
      if (anthropic) return results.length ? [{ role: "user", content: results.map((result) => ({ type: "tool_result", tool_use_id: result.id, content: result.content, is_error: result.isError })) }] : [];
      return results.map((result) => ({ role: "tool", tool_call_id: result.id, content: result.content }));
    },

    async call(request: ModelRequest): Promise<ModelReply> {
      let stream = config.stream !== false && !unsupportedStreaming.has(request.model.id);
      let emitted = false;
      const callbacks = { ...request, onText: (text: string) => { if (text) emitted = true; request.onText?.(text); } };
      while (true) {
        try {
          const response = await send(path, body(request, stream), request, anthropic && hasSignedCompaction(request.history));
          let reply: ModelReply;
          if (stream && response.headers.get("content-type")?.includes("text/event-stream")) {
            reply = await (responses ? responsesStream(response, callbacks) : anthropic ? anthropicStream(response, callbacks) : chatStream(response, callbacks));
          } else {
            let value: JsonObject;
            try { value = await response.json() as JsonObject; } catch { return fail("stream_error", "Model API returned invalid JSON"); }
            reply = responses ? responseReply(value) : anthropic ? anthropicReply(value) : chatReply(value);
            if (reply.text) callbacks.onText(reply.text);
          }
          cancelled(request.signal);
          if (request.purpose && request.purpose !== "chat" && reply.calls.length) fail("stream_error", "Model returned tool calls for a request without tools");
          return reply;
        } catch (error) {
          cancelled(request.signal);
          if (stream && config.stream !== true && !emitted && streamUnsupported(error)) {
            unsupportedStreaming.add(request.model.id);
            stream = false;
            continue;
          }
          if (error instanceof FlyflorError) throw error;
          return fail(stream ? "stream_error" : "request_error", `Model request failed: ${error instanceof Error ? error.message : error}`);
        }
      }
    },

    async compact(request: ModelRequest): Promise<JsonObject[] | null> {
      if ((!responses && !anthropic) || unsupportedCompaction.has(request.model.id) || (anthropic && !request.model.nativeCompaction)) return null;
      try {
        let payload: JsonObject;
        if (responses) {
          payload = { model: request.model.id, input: responseItems(request.history), instructions: request.system };
        } else {
          payload = body({ ...request, purpose: "chat" }, false);
          payload.compaction = { type: "summarize" };
          delete payload.stop_sequences;
          if (payload.output_config) {
            payload.output_config = { ...payload.output_config };
            delete payload.output_config.format;
            delete payload.output_config.task_budget;
          }
        }
        const response = await send(responses ? "/responses/compact" : path, payload, request, anthropic);
        let value: JsonObject;
        try { value = await response.json() as JsonObject; } catch { return fail("stream_error", "Compaction API returned invalid JSON"); }
        if (value.error) throw apiError(200, value);
        if (responses) {
          if (!Array.isArray(value.output) || value.output.length === 0) fail("stream_error", "Compaction API returned empty context");
          return responseItems(value.output);
        }
        if (value.stop_reason === "max_tokens") fail("output_limit", "Native compaction reached its output limit");
        if (value.stop_reason === "model_context_window_exceeded") fail("context_length", "Native compaction exceeded model context");
        if (value.stop_reason !== "compaction" || !Array.isArray(value.content) || value.content.length !== 1 || value.content[0].type !== "compaction" || typeof value.content[0].signature !== "string" || !value.content[0].signature) fail("stream_error", "Anthropic compaction did not return a signed summary");
        return [{ role: "assistant", content: value.content }];
      } catch (error) {
        cancelled(request.signal);
        if (compactUnsupported(error)) { unsupportedCompaction.add(request.model.id); return null; }
        throw error;
      }
    },
  };
}
