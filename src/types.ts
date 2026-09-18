export type JsonObject = Record<string, any>;
export type Protocol = "openai-responses" | "openai-chat" | "anthropic";

export interface ModelConfig {
  name: string;
  maxLength?: number;
  multimodal?: boolean;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  parameters?: JsonObject;
}
export interface ProviderConfig {
  provider: Protocol;
  baseURL: string;
  token: string;
  models?: (string | ModelConfig)[];
  stream?: boolean | "auto";
  parameters?: JsonObject;
}
export interface Config { providers: Record<string, ProviderConfig> }
export interface Limit { value: number; source: "config" | "default" | "error" }
export interface ModelInfo {
  provider: string;
  id: string;
  contextWindow: Limit;
  maxInputTokens: Limit | null;
  maxOutputTokens: Limit | null;
  multimodal: boolean;
  nativeCompaction: boolean;
  parameters: JsonObject;
}
export interface ImageInput { mime: "image/png" | "image/jpeg" | "image/webp"; data: string }
export interface ToolDefinition { name: string; description: string; parameters: JsonObject }
export interface ToolCall { id: string; name: string; arguments: string | JsonObject }
export interface ToolResult { id: string; content: string; isError: boolean }
export interface Usage { inputTokens: number; outputTokens: number }
export interface ModelRequest {
  model: ModelInfo;
  system: string;
  history: JsonObject[];
  tools: ToolDefinition[];
  signal: AbortSignal;
  onText?: (text: string) => void;
  purpose?: "chat" | "summary" | "vision";
}
export interface ModelReply {
  items: JsonObject[];
  text: string;
  calls: ToolCall[];
  usage?: Usage;
}
export interface ModelAdapter {
  userMessage(text: string, images?: ImageInput[]): JsonObject;
  toolResults(results: ToolResult[]): JsonObject[];
  call(request: ModelRequest): Promise<ModelReply>;
  compact(request: ModelRequest): Promise<JsonObject[] | null>;
}
export interface AgentEvent { event: string; data: JsonObject }
export class FlyflorError extends Error {
  constructor(public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = "FlyflorError";
  }
}
