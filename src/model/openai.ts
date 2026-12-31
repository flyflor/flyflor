import { Component, Inject, Singleton } from '../container';
import { Stream } from './stream';
import type { Completion, CompletionRequest, TextListener, ToolCall } from './types';

@Component()
@Singleton()
export class Openai {
    @Inject()
    public stream!: Stream;

    public constructor() {}

    public body(model: string, request: CompletionRequest, maximum: number): Record<string, unknown> {
        const messages: Record<string, unknown>[] = [];
        if (request.system) messages.push({ role: 'system', content: request.system });
        let pending: Record<string, unknown>[] = [];
        for (const message of request.messages) {
            if (message.role !== 'tool' && pending.length) {
                messages.push({ role: 'user', content: pending });
                pending = [];
            }
            if (message.role === 'tool') {
                if (!message.call) throw new Error('Tool result is missing its call identifier');
                messages.push({ role: 'tool', tool_call_id: message.call, content: message.content });
                for (const image of message.images ?? [])
                    pending.push({
                        type: 'image_url',
                        image_url: { url: 'data:' + image.mediaType + ';base64,' + image.data },
                    });
                continue;
            }
            const content: unknown = message.images?.length
                ? [
                      { type: 'text', text: message.content },
                      ...message.images.map((image) => ({
                          type: 'image_url',
                          image_url: { url: 'data:' + image.mediaType + ';base64,' + image.data },
                      })),
                  ]
                : message.content;
            const value: Record<string, unknown> = { role: message.role, content };
            if (message.calls?.length)
                value.tool_calls = message.calls.map((call) => ({
                    id: call.id,
                    type: 'function',
                    function: { name: call.name, arguments: call.arguments },
                }));
            messages.push(value);
        }
        if (pending.length) messages.push({ role: 'user', content: pending });
        const body: Record<string, unknown> = {
            model,
            messages,
            stream: true,
            stream_options: { include_usage: true },
            max_completion_tokens: maximum,
        };
        if (request.tools.length)
            body.tools = request.tools.map((tool) => ({
                type: 'function',
                function: { name: tool.name, description: tool.description, parameters: tool.input },
            }));
        return body;
    }

    public async read(response: Response, onText: TextListener, signal: AbortSignal): Promise<Completion> {
        if (!(response.headers.get('content-type') ?? '').includes('text/event-stream'))
            return this.readJson(response, onText, signal);
        const completion: Completion = { text: '', calls: [] };
        const calls = new Map<number, ToolCall>();
        let finished = false;
        for await (const event of this.stream.events(response, signal)) {
            if (event.data === '[DONE]') break;
            let value: Record<string, unknown>;
            try {
                value = this.object(JSON.parse(event.data));
            } catch {
                throw new Error('OpenAI stream contains invalid JSON');
            }
            if (value.error || event.event === 'error') throw new Error('OpenAI stream reported a provider error');
            if (value.usage) completion.usage = this.usage(value.usage);
            if (!Array.isArray(value.choices)) throw new Error('OpenAI stream is missing choices');
            for (const item of value.choices) {
                const choice = this.object(item);
                if (choice.index !== undefined && choice.index !== 0) continue;
                const delta = this.object(choice.delta ?? {});
                const text =
                    (typeof delta.content === 'string' ? delta.content : '') +
                    (typeof delta.refusal === 'string' ? delta.refusal : '');
                if (text) {
                    if (finished) throw new Error('OpenAI stream has content after its finish reason');
                    completion.text += text;
                    if (Buffer.byteLength(completion.text) > 4_194_304) throw new Error('Model text exceeds four MiB');
                    await onText(text);
                }
                if (Array.isArray(delta.tool_calls)) {
                    if (finished) throw new Error('OpenAI stream has tool calls after its finish reason');
                    for (const part of delta.tool_calls) {
                        const fragment = this.object(part);
                        const index = fragment.index;
                        if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= 64)
                            throw new Error('OpenAI tool call index is invalid');
                        const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
                        if (typeof fragment.id === 'string') call.id += fragment.id;
                        const fn = this.object(fragment.function ?? {});
                        if (typeof fn.name === 'string') call.name += fn.name;
                        if (typeof fn.arguments === 'string') call.arguments += fn.arguments;
                        if (
                            Buffer.byteLength(call.arguments) > 1_048_576 ||
                            call.id.length > 512 ||
                            call.name.length > 128
                        )
                            throw new Error('Model tool call exceeds its size limit');
                        calls.set(index, call);
                    }
                }
                if (typeof choice.finish_reason === 'string') {
                    completion.stop = choice.finish_reason;
                    finished = true;
                }
            }
        }
        if (!finished) throw new Error('OpenAI stream ended before completion');
        completion.calls = [...calls.entries()].sort(([left], [right]) => left - right).map(([, call]) => call);
        this.validate(completion);
        return completion;
    }

    private async readJson(response: Response, onText: TextListener, signal: AbortSignal): Promise<Completion> {
        const value = this.object(await this.stream.json(response, signal));
        if (value.error) throw new Error('OpenAI returned a provider error');
        if (!Array.isArray(value.choices) || value.choices.length < 1)
            throw new Error('OpenAI response is missing choices');
        const choice = this.object(value.choices[0]);
        const message = this.object(choice.message);
        const completion: Completion = {
            text:
                (typeof message.content === 'string' ? message.content : '') +
                (typeof message.refusal === 'string' ? message.refusal : ''),
            calls: [],
        };
        if (typeof choice.finish_reason !== 'string') throw new Error('OpenAI response is missing a finish reason');
        completion.stop = choice.finish_reason;
        if (value.usage) completion.usage = this.usage(value.usage);
        if (completion.stop !== 'length' && Array.isArray(message.tool_calls))
            completion.calls = message.tool_calls.map((item) => {
                const call = this.object(item);
                const fn = this.object(call.function);
                if (typeof call.id !== 'string' || typeof fn.name !== 'string' || typeof fn.arguments !== 'string')
                    throw new Error('OpenAI returned an invalid tool call');
                return { id: call.id, name: fn.name, arguments: fn.arguments };
            });
        this.validate(completion);
        if (completion.text) await onText(completion.text);
        return completion;
    }

    private validate(completion: Completion): void {
        // Preserve provider accounting, but never hand an unfinished call to the agent.
        if (completion.stop === 'length') {
            completion.calls = [];
            return;
        }
        if (completion.calls.length > 64) throw new Error('Model returned too many tool calls');
        if (completion.stop === 'tool_calls' && !completion.calls.length)
            throw new Error('OpenAI ended with tool_calls but returned no calls');
        if (completion.calls.some((call) => !call.id || !call.name || !call.arguments))
            throw new Error('OpenAI returned an incomplete tool call');
        if (
            completion.calls.some(
                (call) =>
                    call.id.length > 512 || call.name.length > 128 || Buffer.byteLength(call.arguments) > 1_048_576,
            )
        )
            throw new Error('Model tool call exceeds its size limit');
        if (new Set(completion.calls.map((call) => call.id)).size !== completion.calls.length)
            throw new Error('Model returned duplicate tool call identifiers');
        if (completion.calls.length && completion.stop !== 'tool_calls')
            throw new Error('OpenAI tool calls ended without a tool_calls finish reason');
    }

    private usage(value: unknown): { input: number; output: number } {
        const usage = this.object(value);
        return {
            input: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0,
            output: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0,
        };
    }

    private object(value: unknown): Record<string, unknown> {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new Error('OpenAI returned an invalid object');
        return value as Record<string, unknown>;
    }
}
