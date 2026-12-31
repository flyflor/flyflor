import { Component, Inject, Singleton } from '../container';
import { Stream } from './stream';
import type { Completion, CompletionRequest, TextListener, ToolCall } from './types';

@Component()
@Singleton()
export class Anthropic {
    @Inject()
    public stream!: Stream;

    public constructor() {}

    public body(model: string, request: CompletionRequest, maximum: number): Record<string, unknown> {
        const messages: { role: string; content: Record<string, unknown>[] }[] = [];
        for (const message of request.messages) {
            const content: Record<string, unknown>[] = [];
            if (message.role === 'tool') {
                if (!message.call) throw new Error('Tool result is missing its call identifier');
                content.push({
                    type: 'tool_result',
                    tool_use_id: message.call,
                    content: message.images?.length
                        ? [
                              { type: 'text', text: message.content },
                              ...message.images.map((image) => ({
                                  type: 'image',
                                  source: { type: 'base64', media_type: image.mediaType, data: image.data },
                              })),
                          ]
                        : message.content,
                });
            } else {
                if (message.content) content.push({ type: 'text', text: message.content });
                for (const image of message.images ?? [])
                    content.push({
                        type: 'image',
                        source: { type: 'base64', media_type: image.mediaType, data: image.data },
                    });
                for (const call of message.calls ?? []) {
                    let input: unknown;
                    try {
                        input = JSON.parse(call.arguments);
                    } catch {
                        throw new Error('Tool call arguments are not valid JSON');
                    }
                    content.push({ type: 'tool_use', id: call.id, name: call.name, input: this.object(input) });
                }
            }
            const role = message.role === 'tool' ? 'user' : message.role;
            const previous = messages.at(-1);
            if (previous?.role === role) previous.content.push(...content);
            else messages.push({ role, content });
        }
        const body: Record<string, unknown> = { model, messages, max_tokens: maximum, stream: true };
        if (request.system) body.system = request.system;
        if (request.tools.length)
            body.tools = request.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: tool.input,
            }));
        return body;
    }

    public async read(response: Response, onText: TextListener, signal: AbortSignal): Promise<Completion> {
        if (!(response.headers.get('content-type') ?? '').includes('text/event-stream'))
            return this.readJson(response, onText, signal);
        const completion: Completion = { text: '', calls: [] };
        const blocks = new Map<number, { type: string; call?: ToolCall; initial?: string; stopped: boolean }>();
        let started = false;
        let terminal = false;
        for await (const event of this.stream.events(response, signal)) {
            let value: Record<string, unknown>;
            try {
                value = this.object(JSON.parse(event.data));
            } catch {
                throw new Error('Anthropic stream contains invalid JSON');
            }
            const type = value.type;
            if (type === 'error' || event.event === 'error')
                throw new Error('Anthropic stream reported a provider error');
            if (type === 'ping') continue;
            if (type === 'message_start') {
                if (started) throw new Error('Anthropic stream repeated message_start');
                started = true;
                const message = this.object(value.message);
                if (message.usage) completion.usage = this.usage(message.usage);
            } else if (type === 'message_stop') {
                terminal = true;
                break;
            } else if (type === 'message_delta') {
                const delta = this.object(value.delta);
                if (typeof delta.stop_reason === 'string') completion.stop = delta.stop_reason;
                if (value.usage) {
                    const usage = this.object(value.usage);
                    if (typeof usage.output_tokens === 'number')
                        completion.usage = { input: completion.usage?.input ?? 0, output: usage.output_tokens };
                }
            } else if (type === 'content_block_start') {
                const index = this.index(value.index);
                if (blocks.has(index)) throw new Error('Anthropic stream repeated a content block');
                const content = this.object(value.content_block);
                const block = { type: String(content.type), stopped: false } as {
                    type: string;
                    call?: ToolCall;
                    initial?: string;
                    stopped: boolean;
                };
                if (content.type === 'tool_use') {
                    if (typeof content.id !== 'string' || typeof content.name !== 'string')
                        throw new Error('Anthropic returned an invalid tool call');
                    block.call = { id: content.id, name: content.name, arguments: '' };
                    block.initial = JSON.stringify(this.object(content.input ?? {}));
                } else if (content.type === 'text' && typeof content.text === 'string' && content.text) {
                    completion.text += content.text;
                    if (Buffer.byteLength(completion.text) > 4_194_304) throw new Error('Model text exceeds four MiB');
                    await onText(content.text);
                }
                blocks.set(index, block);
            } else if (type === 'content_block_delta') {
                const block = blocks.get(this.index(value.index));
                if (!block || block.stopped) throw new Error('Anthropic delta has no active content block');
                const delta = this.object(value.delta);
                if (delta.type === 'text_delta') {
                    if (block.type !== 'text' || typeof delta.text !== 'string')
                        throw new Error('Anthropic text delta is invalid');
                    completion.text += delta.text;
                    if (Buffer.byteLength(completion.text) > 4_194_304) throw new Error('Model text exceeds four MiB');
                    await onText(delta.text);
                } else if (delta.type === 'input_json_delta') {
                    if (!block.call || typeof delta.partial_json !== 'string')
                        throw new Error('Anthropic tool delta is invalid');
                    block.call.arguments += delta.partial_json;
                    if (Buffer.byteLength(block.call.arguments) > 1_048_576)
                        throw new Error('Model tool arguments exceed one MiB');
                }
            } else if (type === 'content_block_stop') {
                const block = blocks.get(this.index(value.index));
                if (!block || block.stopped) throw new Error('Anthropic content block stop is invalid');
                block.stopped = true;
                if (block.call && !block.call.arguments) block.call.arguments = block.initial ?? '{}';
            }
        }
        if (!started || !terminal || !completion.stop || [...blocks.values()].some((block) => !block.stopped))
            throw new Error('Anthropic stream ended before completion');
        completion.calls = [...blocks.entries()]
            .sort(([left], [right]) => left - right)
            .flatMap(([, block]) => (block.call ? [block.call] : []));
        this.validate(completion);
        return completion;
    }

    private async readJson(response: Response, onText: TextListener, signal: AbortSignal): Promise<Completion> {
        const value = this.object(await this.stream.json(response, signal));
        if (value.type === 'error' || value.error) throw new Error('Anthropic returned a provider error');
        if (!Array.isArray(value.content) || typeof value.stop_reason !== 'string')
            throw new Error('Anthropic response is incomplete');
        const completion: Completion = { text: '', calls: [], stop: value.stop_reason };
        if (value.usage) completion.usage = this.usage(value.usage);
        for (const item of value.content) {
            const block = this.object(item);
            if (block.type === 'text' && typeof block.text === 'string') completion.text += block.text;
            else if (block.type === 'tool_use' && completion.stop !== 'max_tokens') {
                if (typeof block.id !== 'string' || typeof block.name !== 'string')
                    throw new Error('Anthropic returned an invalid tool call');
                completion.calls.push({
                    id: block.id,
                    name: block.name,
                    arguments: JSON.stringify(this.object(block.input)),
                });
            }
        }
        this.validate(completion);
        if (completion.text) await onText(completion.text);
        return completion;
    }

    private validate(completion: Completion): void {
        if (completion.stop === 'max_tokens') {
            completion.calls = [];
            return;
        }
        if (completion.calls.length > 64) throw new Error('Model returned too many tool calls');
        if (completion.stop === 'tool_use' && !completion.calls.length)
            throw new Error('Anthropic ended with tool_use but returned no calls');
        if (completion.calls.some((call) => Buffer.byteLength(call.arguments) > 1_048_576))
            throw new Error('Model tool arguments exceed one MiB');
        if (completion.calls.some((call) => !call.id || !call.name || call.id.length > 512 || call.name.length > 128))
            throw new Error('Anthropic returned an incomplete tool call');
        if (new Set(completion.calls.map((call) => call.id)).size !== completion.calls.length)
            throw new Error('Model returned duplicate tool call identifiers');
        if (completion.calls.length && completion.stop !== 'tool_use')
            throw new Error('Anthropic tool calls ended without a tool_use stop reason');
    }

    private index(value: unknown): number {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= 64)
            throw new Error('Anthropic content index is invalid');
        return value;
    }

    private usage(value: unknown): { input: number; output: number } {
        const usage = this.object(value);
        const number = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0);
        return {
            input: number('input_tokens') + number('cache_creation_input_tokens') + number('cache_read_input_tokens'),
            output: number('output_tokens'),
        };
    }

    private object(value: unknown): Record<string, unknown> {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new Error('Anthropic returned an invalid object');
        return value as Record<string, unknown>;
    }
}
