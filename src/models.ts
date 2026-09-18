import { type Config, type JsonObject, type Limit, type ModelConfig, type ModelInfo, type ProviderConfig } from "./types";

const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const configuredLimit = (value: number | undefined): Limit | null => positive(value) ? { value, source: "config" } : null;

function modelInfo(provider: string, config: ProviderConfig, entry: string | ModelConfig): ModelInfo {
  const model = typeof entry === "string" ? { name: entry } : entry;
  return {
    provider, id: model.name,
    contextWindow: configuredLimit(model.maxLength) ?? { value: 262_144, source: "default" },
    maxInputTokens: configuredLimit(model.maxInputTokens),
    maxOutputTokens: configuredLimit(model.maxOutputTokens),
    multimodal: model.multimodal === true,
    nativeCompaction: config.provider !== "openai-chat",
    parameters: { ...config.parameters, ...model.parameters },
  };
}

async function discoverIds(config: ProviderConfig, signal?: AbortSignal): Promise<string[]> {
  const headers: Record<string, string> = config.provider === "anthropic"
    ? { "anthropic-version": "2023-06-01", ...(config.token ? { "x-api-key": config.token } : {}) }
    : config.token ? { authorization: `Bearer ${config.token}` } : {};
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const url = new URL(`${config.baseURL.replace(/\/+$/, "")}/models`);
    if (cursor) url.searchParams.set("after_id", cursor);
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json() as JsonObject;
    const entries = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : null;
    if (!entries) throw new Error("Invalid model list");
    for (const entry of entries) if (entry && typeof entry.id === "string" && entry.id.trim()) ids.add(entry.id);
    cursor = config.provider === "anthropic" && body.has_more === true && typeof body.last_id === "string" ? body.last_id : undefined;
    if (cursor) { if (cursors.has(cursor)) throw new Error("Repeated model list cursor"); cursors.add(cursor); }
  } while (cursor);
  return [...ids];
}

export async function discoverModels(config: Config, signal?: AbortSignal): Promise<{ models: ModelInfo[]; warnings: string[] }> {
  const results = await Promise.all(Object.entries(config.providers).map(async ([name, provider]) => {
    try {
      const entries = provider.models ?? await discoverIds(provider, signal);
      return { models: entries.map(entry => modelInfo(name, provider, entry)), warning: entries.length ? null : `${name}: no models returned; configure models manually` };
    } catch {
      signal?.throwIfAborted();
      return { models: [], warning: `${name}: model discovery failed; configure models manually` };
    }
  }));
  return { models: results.flatMap(result => result.models), warnings: results.flatMap(result => result.warning ? [result.warning] : []) };
}

/** Only consume explicit service limits, never arbitrary numbers in an error. */
export function updateLimitsFromError(model: ModelInfo, error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as JsonObject;
  const details = value.details && typeof value.details === "object" ? value.details : {};
  const payload = details.body ?? details;
  const service = payload.error && typeof payload.error === "object" ? payload.error : payload;
  const limits = service.limits && typeof service.limits === "object" ? service.limits : service;
  let context = [limits.context_window, limits.max_context_tokens, limits.max_model_len].find(positive);
  let input = [limits.max_input_tokens].find(positive);
  let output = [limits.max_output_tokens, limits.max_completion_tokens].find(positive);
  const message = typeof service.message === "string" ? service.message : typeof value.message === "string" ? value.message : "";
  if (!context) {
    const match = message.match(/(?:maximum context length is|maximum context window(?: is| of)?|context window is)\s*([\d,]+)\s*tokens/i);
    if (match) context = Number(match[1]!.replaceAll(",", ""));
  }
  if (!input) {
    const match = message.match(/(?:maximum input(?: length)?(?: is| of)?|max input tokens(?: is|:))\s*([\d,]+)\s*(?:tokens)?/i);
    if (match) input = Number(match[1]!.replaceAll(",", ""));
  }
  if (!output) {
    const match = message.match(/(?:maximum output(?: length)?(?: is| of)?|max output tokens(?: is|:))\s*([\d,]+)\s*(?:tokens)?/i);
    if (match) output = Number(match[1]!.replaceAll(",", ""));
  }
  let changed = false;
  for (const [field, limit] of [["contextWindow", context], ["maxInputTokens", input], ["maxOutputTokens", output]] as const) {
    if (positive(limit) && (!model[field] || limit < model[field]!.value)) { model[field] = { value: limit, source: "error" }; changed = true; }
  }
  return changed;
}
