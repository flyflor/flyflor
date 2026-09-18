import { FlyflorError, type Config, type JsonObject, type ModelConfig, type ProviderConfig, type Protocol } from "./types";

const protocols = new Set<Protocol>(["openai-responses", "openai-chat", "anthropic"]);
const reserved = new Set(["model", "messages", "input", "instructions", "system", "tools", "tool_choice", "stream", "stream_options", "store", "previous_response_id", "context_management"]);
const object = (value: unknown): value is JsonObject => !!value && typeof value === "object" && !Array.isArray(value);
function invalid(message: string): never { throw new FlyflorError("invalid_config", message); }
function parameters(value: unknown, location: string): JsonObject | undefined {
  if (value === undefined) return undefined;
  if (!object(value)) invalid(`${location}.parameters must be an object`);
  if (Object.keys(value).some(key => reserved.has(key))) invalid(`${location}.parameters contains a reserved runtime field`);
  return value;
}
function positive(value: unknown, location: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) invalid(`${location} must be a positive integer`);
  return value;
}

export async function loadConfig(path: string): Promise<Config> {
  let raw: unknown;
  try { raw = Bun.JSONC.parse(await Bun.file(path).text()); }
  catch { invalid("Cannot read or parse the configuration file"); }
  if (!object(raw) || !object(raw.providers) || !Object.keys(raw.providers).length) invalid("providers must be a non-empty object");
  const providers: Record<string, ProviderConfig> = Object.create(null);
  for (const [name, entry] of Object.entries(raw.providers)) {
    const location = `providers.${name}`;
    if (!name.trim() || !object(entry)) invalid("Each provider must have a name and an object configuration");
    if (!protocols.has(entry.provider)) invalid(`${location}.provider must be openai-responses, openai-chat, or anthropic`);
    if (typeof entry.baseURL !== "string") invalid(`${location}.baseURL must be an HTTP(S) URL`);
    let url: URL;
    try { url = new URL(entry.baseURL); } catch { invalid(`${location}.baseURL must be an HTTP(S) URL`); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) invalid(`${location}.baseURL must be an HTTP(S) API root without credentials, query, or fragment`);
    if (typeof entry.token !== "string") invalid(`${location}.token must be a string (an empty string is allowed for local servers)`);
    if (entry.stream !== undefined && entry.stream !== "auto" && typeof entry.stream !== "boolean") invalid(`${location}.stream must be auto, true, or false`);
    let models: (string | ModelConfig)[] | undefined;
    if (entry.models !== undefined) {
      if (!Array.isArray(entry.models) || !entry.models.length) invalid(`${location}.models must be a non-empty array`);
      const names = new Set<string>();
      models = entry.models.map((model: unknown) => {
        const id = typeof model === "string" ? model : object(model) ? model.name : null;
        if (typeof id !== "string" || !id.trim() || id !== id.trim()) invalid(`${location}.models entries require a non-empty name`);
        if (names.has(id)) invalid(`${location}.models contains duplicate names`);
        names.add(id);
        if (typeof model === "string") return model;
        if (!object(model)) invalid(`${location}.models entries must be strings or objects`);
        if (model.multimodal !== undefined && typeof model.multimodal !== "boolean") invalid(`${location}.models.multimodal must be a boolean`);
        return {
          name: id,
          maxLength: positive(model.maxLength, `${location}.models.maxLength`),
          maxInputTokens: positive(model.maxInputTokens, `${location}.models.maxInputTokens`),
          maxOutputTokens: positive(model.maxOutputTokens, `${location}.models.maxOutputTokens`),
          multimodal: model.multimodal,
          parameters: parameters(model.parameters, `${location}.models`),
        };
      });
    }
    providers[name] = { provider: entry.provider, baseURL: entry.baseURL.replace(/\/+$/, ""), token: entry.token, models, stream: entry.stream ?? "auto", parameters: parameters(entry.parameters, location) };
  }
  return { providers };
}
