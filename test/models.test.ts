import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { discoverModels, updateLimitsFromError } from "../src/models";
import { FlyflorError, type Config } from "../src/types";

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0)) await dispose(); });
async function configFile(content: string) {
  const directory = await mkdtemp(join(tmpdir(), "flyflor-models-"));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "config.jsonc");
  await Bun.write(path, content);
  return path;
}

describe("configuration-driven models", () => {
  test("JSONC preserves gateway paths and uses configured name, limits, and multimodal", async () => {
    const path = await configFile(`{
      // Settings are authoritative, including model capabilities.
      "providers": { "main": {
        "provider": "openai-responses", "baseURL": "https://example.test/gateway/v1///", "token": "secret",
        "parameters": { "reasoning": { "effort": "high" } },
        "models": [{ "name": "xxx", "maxLength": 10000000, "multimodal": true,
          "maxInputTokens": 9000000, "maxOutputTokens": 64000, "parameters": { "temperature": 0.2 } }],
      } }
    }`);
    const config = await loadConfig(path);
    expect(config.providers.main!.baseURL).toBe("https://example.test/gateway/v1");
    const { models, warnings } = await discoverModels(config);
    expect(warnings).toEqual([]);
    expect(models[0]).toMatchObject({ id: "xxx", multimodal: true, contextWindow: { value: 10000000, source: "config" }, maxInputTokens: { value: 9000000, source: "config" }, maxOutputTokens: { value: 64000, source: "config" }, parameters: { reasoning: { effort: "high" }, temperature: 0.2 } });
  });

  test("manual configuration never queries a provider; unspecified specs are conservative defaults", async () => {
    let requests = 0;
    const server = Bun.serve({ port: 0, fetch() { requests++; return new Response("Unexpected network"); } });
    cleanup.push(() => { server.stop(true); });
    const config: Config = { providers: { local: { provider: "openai-chat", baseURL: server.url.href, token: "", models: ["plain", { name: "explicit", multimodal: false }] } } };
    const { models } = await discoverModels(config);
    expect(requests).toBe(0);
    expect(models).toHaveLength(2);
    for (const model of models) {
      expect(model.contextWindow).toEqual({ value: 262144, source: "default" });
      expect(model.maxInputTokens).toBeNull();
      expect(model.maxOutputTokens).toBeNull();
      expect(model.multimodal).toBe(false);
      expect(model.nativeCompaction).toBe(false);
    }
  });

  test("optional discovery takes IDs only, preserves prefixes, and isolates provider failure", async () => {
    const requests: string[] = [];
    const server = Bun.serve({ port: 0, fetch(request) {
      requests.push(new URL(request.url).pathname);
      if (new URL(request.url).pathname === "/gateway/v1/models") return Response.json({ data: [{ id: "remote", context_length: 100, max_input_tokens: 50, top_provider: { max_completion_tokens: 25 }, architecture: { input_modalities: ["text", "image"] } }] });
      return new Response("Token secret must never be echoed", { status: 401 });
    } });
    cleanup.push(() => { server.stop(true); });
    const { models, warnings } = await discoverModels({ providers: {
      working: { provider: "openai-chat", baseURL: `${server.url.origin}/gateway/v1/`, token: "secret" },
      broken: { provider: "openai-chat", baseURL: `${server.url.origin}/broken`, token: "secret" },
      manual: { provider: "anthropic", baseURL: "http://127.0.0.1:1", token: "", models: [{ name: "configured", maxLength: 1000, multimodal: true }] },
    } });
    expect(requests).toContain("/gateway/v1/models");
    expect(models.map(model => model.id)).toEqual(["remote", "configured"]);
    expect(models[0]!.contextWindow).toEqual({ value: 262144, source: "default" });
    expect(models[0]!.multimodal).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings.join()).not.toContain("secret");
  });

  test("Anthropic model listing follows cursor pages without using metadata", async () => {
    const server = Bun.serve({ port: 0, fetch(request) {
      expect(request.headers.get("x-api-key")).toBe("key");
      expect(request.headers.get("anthropic-version")).toBe("2023-06-01");
      return Response.json(new URL(request.url).searchParams.has("after_id")
        ? { data: [{ id: "two", max_input_tokens: 10 }], has_more: false }
        : { data: [{ id: "one" }], has_more: true, last_id: "one" });
    } });
    cleanup.push(() => { server.stop(true); });
    const { models } = await discoverModels({ providers: { claude: { provider: "anthropic", baseURL: server.url.origin, token: "key" } } });
    expect(models.map(model => model.id)).toEqual(["one", "two"]);
    expect(models[1]!.maxInputTokens).toBeNull();
  });

  test("configuration validation does not leak credentials", async () => {
    for (const change of [{ maxLength: 0 }, { maxLength: -1 }, { maxLength: 1.5 }, { multimodal: "true" }, { parameters: { messages: [] } }]) {
      const path = await configFile(JSON.stringify({ providers: { p: { provider: "openai-chat", baseURL: "https://example.test/v1", token: "private-token", models: [{ name: "m", ...change }] } } }));
      await expect(loadConfig(path)).rejects.toBeInstanceOf(FlyflorError);
      try { await loadConfig(path); } catch (error) { expect(String(error)).not.toContain("private-token"); }
    }
    const invalid = await configFile('{"token": "private-token",');
    try { await loadConfig(invalid); throw new Error("Should reject"); } catch (error) { expect(String(error)).not.toContain("private-token"); }
  });

  test("service errors tighten only explicitly named limits", async () => {
    const { models } = await discoverModels({ providers: { p: { provider: "openai-chat", baseURL: "https://example.test", token: "", models: ["m"] } } });
    const model = models[0]!;
    expect(updateLimitsFromError(model, new Error("429; tried 1000 tokens"))).toBe(false);
    expect(updateLimitsFromError(model, new Error("This model's maximum context length is 32,768 tokens. You requested 33000 tokens."))).toBe(true);
    expect(model.contextWindow).toEqual({ value: 32768, source: "error" });
    expect(updateLimitsFromError(model, new FlyflorError("provider_error", "Request too large", { error: { limits: { max_input_tokens: 30000, max_output_tokens: 4000 } } }))).toBe(true);
    expect(model.maxInputTokens).toEqual({ value: 30000, source: "error" });
    expect(model.maxOutputTokens).toEqual({ value: 4000, source: "error" });
    expect(updateLimitsFromError(model, new Error("maximum context length is 100000 tokens"))).toBe(false);
  });
});
