export type Protocol = 'openai' | 'anthropic';
export type Modality = 'text' | 'image';

export interface ModelDescription {
    protocol: Protocol;
    id: string;
    displayName?: string;
    declared?: Partial<Pick<ModelEntry, 'contextWindow' | 'maxInputTokens' | 'maxOutputTokens' | 'modalities'>>;
    contextWindow: number | null;
    maxInputTokens: number | null;
    streaming: boolean | null;
    maxOutputTokens: number | null;
    modalities: Modality[] | null;
    outputModalities?: Modality[] | null;
    source: string;
}

export interface ModelEntry {
    id: string;
    displayName?: string;
    protocol: Protocol | null;
    contextWindow: number | null;
    maxInputTokens: number | null;
    maxOutputTokens: number | null;
    streaming: boolean | null;
    modalities: Modality[] | null;
    outputModalities: Modality[] | null;
    source: string;
}

export interface ModelList {
    protocol: Protocol | null;
    source: 'provider' | 'unavailable' | 'cache';
    fetchedAt: string;
    models: ModelEntry[];
}

export interface Image {
    mediaType: string;
    data: string;
}

export interface ToolCall {
    id: string;
    name: string;
    arguments: string;
}

export interface Message {
    role: 'user' | 'assistant' | 'tool';
    memory?: 'summary' | 'memo' | 'exchange';
    archived?: boolean;
    batch?: true;
    content: string;
    images?: Image[];
    calls?: ToolCall[];
    call?: string;
}

export interface ToolDefinition {
    name: string;
    description: string;
    input: Record<string, unknown>;
}

export interface CompletionRequest {
    system: string;
    messages: Message[];
    tools: ToolDefinition[];
}

export interface Completion {
    text: string;
    calls: ToolCall[];
    usage?: { input: number; output: number };
    stop?: string;
}

export type TextListener = (text: string) => void | Promise<void>;

export interface ServerEvent {
    event: string;
    data: string;
}
