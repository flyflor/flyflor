import { EventCenter } from '../event';
import { afterEach, describe, expect, test } from 'bun:test';
import type { Server } from 'bun';
import { Container } from '../container';
import type { ModelConfiguration } from '../config';
import { ModelCatalog } from './catalog';
import { ModelService } from './service';
import { Stream } from './stream';
import type { CompletionRequest } from './types';

class Fixture {
    public readonly server: Server<undefined>;
    public readonly requests: { path: string; body: Record<string, unknown>; headers: Headers }[];
    public readonly container: Container;
    public model: Record<string, unknown>;
    public response: () => Response;
    public metadataStatus: number;

    public constructor() {
        this.requests = [];
        this.container = new Container();
        this.model = {
            id: 'test-model',
            object: 'model',
            context_length: 32768,
            max_output_tokens: 4096,
            input_modalities: ['text', 'image'],
            output_modalities: ['text'],
        };
        this.metadataStatus = 200;
        this.response = () => Response.json({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }] });
        this.server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async (request) => {
                const path = new URL(request.url).pathname;
                if (request.method === 'GET') return Response.json(this.model, { status: this.metadataStatus });
                this.requests.push({
                    path,
                    body: (await request.json()) as Record<string, unknown>,
                    headers: request.headers,
                });
                return this.response();
            },
        });
    }

    public config(protocol: ModelConfiguration['protocol'] = 'auto'): ModelConfiguration {
        return {
            protocol,
            id: 'test-model',
            baseUrl: 'http://127.0.0.1:' + this.server.port + '/v1',
            apiKey: 'test-secret',
        };
    }

    public async service(): Promise<ModelService> {
        return this.container.resolve(ModelService);
    }

    public async catalog(): Promise<ModelCatalog> {
        return this.container.resolve(ModelCatalog);
    }

    public sse(events: unknown[], terminal = '[DONE]'): Response {
        const data =
            events.map((value) => 'data: ' + JSON.stringify(value) + '\r\n\r\n').join('') +
            (terminal ? 'data: ' + terminal + '\r\n\r\n' : '');
        const bytes = new TextEncoder().encode(data);
        return new Response(
            new ReadableStream<Uint8Array>({
                start(controller) {
                    for (let index = 0; index < bytes.length; index += 7)
                        controller.enqueue(bytes.slice(index, index + 7));
                    controller.close();
                },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
        );
    }

    public async dispose(): Promise<void> {
        this.server.stop(true);
        await this.container.dispose();
    }
}

const fixtures: Fixture[] = [];
afterEach(async () => {
    for (const fixture of fixtures.splice(0)) await fixture.dispose();
});

describe('Model protocol adaptation', () => {
    test('tool action stops without calls are incomplete for both complete and streaming replies', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const model = await fixture.service();
        const signal = new AbortController().signal;
        const ignore = () => {};
        for (const reply of [
            Response.json({ choices: [{ message: { content: 'pending' }, finish_reason: 'tool_calls' }] }),
            fixture.sse([{ choices: [{ delta: { content: 'pending' }, finish_reason: 'tool_calls' }] }]),
        ])
            await expect(model.openai.read(reply, ignore, signal)).rejects.toThrow('no calls');
        for (const reply of [
            Response.json({ content: [{ type: 'text', text: 'pending' }], stop_reason: 'tool_use' }),
            fixture.sse(
                [
                    { type: 'message_start', message: {} },
                    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
                    { type: 'message_stop' },
                ],
                '',
            ),
        ])
            await expect(model.anthropic.read(reply, ignore, signal)).rejects.toThrow('no calls');
    });
    test('JSON tool requests obey the same per-call limits as streaming tools', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const model = await fixture.service();
        const signal = new AbortController().signal;
        const ignore = () => {};
        const input = { command: 'a'.repeat(1_048_576) };
        const responses = [
            { id: 'x'.repeat(513), function: { name: 'exec', arguments: '{}' } },
            { id: 'cmd', function: { name: 'x'.repeat(129), arguments: '{}' } },
            { id: 'cmd', function: { name: 'exec', arguments: JSON.stringify(input) } },
        ];
        for (const call of responses) {
            const reply = Response.json({
                choices: [{ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }],
            });
            await expect(model.openai.read(reply, ignore, signal)).rejects.toThrow('size limit');
        }
        const reply = Response.json({
            content: [{ type: 'tool_use', id: 'cmd', name: 'exec', input }],
            stop_reason: 'tool_use',
        });
        await expect(model.anthropic.read(reply, ignore, signal)).rejects.toThrow('one MiB');
    });
    test('accounts for capped JSON and streaming replies without dispatching partial tool calls', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const model = await fixture.service();
        const responses = [
            fixture.sse([
                {
                    choices: [
                        {
                            delta: { tool_calls: [{ index: 0, function: { arguments: '{' } }] },
                            finish_reason: 'length',
                        },
                    ],
                },
                { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } },
            ]),
            Response.json({
                content: [{ type: 'tool_use', input: null }],
                stop_reason: 'max_tokens',
                usage: { input_tokens: 9, output_tokens: 4 },
            }),
            fixture.sse(
                [
                    { type: 'message_start', message: { usage: { input_tokens: 9 } } },
                    {
                        type: 'content_block_start',
                        index: 0,
                        content_block: { type: 'tool_use', id: 'partial', name: 'exec', input: {} },
                    },
                    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{' } },
                    { type: 'content_block_stop', index: 0 },
                    { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 4 } },
                    { type: 'message_stop' },
                ],
                '',
            ),
        ];
        for (const [i, response] of responses.entries()) {
            fixture.response = () => response;
            const recorded: unknown[] = [];
            await expect(
                model.complete(
                    fixture.config(i === 0 ? 'openai' : 'anthropic'),
                    { system: '', messages: [{ role: 'user', content: 'request' }], tools: [] },
                    () => {},
                    undefined,
                    undefined,
                    { session: crypto.randomUUID() },
                    'child',
                    1,
                    (c) => recorded.push({ usage: c.usage, calls: c.calls }),
                ),
            ).rejects.toThrow('output limit');
            expect(recorded).toEqual([{ usage: { input: 9, output: 4 }, calls: [] }]);
        }
        expect(fixture.requests).toHaveLength(3);
        expect(model.events.snapshot().filter((e) => e.name === 'model.usage')).toHaveLength(3);
        expect(model.events.snapshot().filter((e) => e.name === 'model.call.failed')).toHaveLength(3);
    });
    test('matches the configured gateway list entry and sends exactly one POST per stream mode', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.model = {
            object: 'list',
            data: [
                { id: 'other', streaming: true },
                { id: 'test-model', streaming: false, max_input_tokens: 8192 },
            ],
        };
        const service = await fixture.service();
        const config = fixture.config();
        expect(await service.describe(config)).toMatchObject({
            protocol: 'openai',
            maxInputTokens: 8192,
            contextWindow: null,
        });
        for (const mode of ['auto', 'on', 'off'] as const)
            await service.complete(
                { ...config, stream: mode },
                { system: '', messages: [{ role: 'user', content: 'test' }], tools: [] },
                () => {},
            );
        expect(fixture.requests.map((x) => x.body.stream)).toEqual([false, true, false]);
        expect(fixture.requests[0]?.body.stream_options).toBeUndefined();
    });

    test('serializes image tool results without splitting a group of tool replies', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const service = await fixture.service();
        const request: CompletionRequest = {
            system: '',
            tools: [],
            messages: [
                {
                    role: 'assistant',
                    content: '',
                    calls: [
                        { id: 'i', name: 'exec', arguments: '{}' },
                        { id: 's', name: 'cluster', arguments: '{}' },
                    ],
                },
                { role: 'tool', call: 'i', content: 'img.png', images: [{ data: 'YWJj', mediaType: 'image/png' }] },
                { role: 'tool', call: 's', content: '{}' },
            ],
        };
        const open = service.openai.body('test', request, 32).messages as any[];
        expect(open.map((m) => m.role)).toEqual(['assistant', 'tool', 'tool', 'user']);
        expect(open[3].content[0].type).toBe('image_url');
        const anthropic = service.anthropic.body('test', request, 32).messages as any[];
        expect(anthropic[1].content[0].content[1].type).toBe('image');
    });

    test('discovers OpenAI capabilities and streams split UTF-8 text and function arguments', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.response = () =>
            fixture.sse([
                { choices: [{ index: 0, delta: { content: '你好' }, finish_reason: null }] },
                {
                    choices: [
                        {
                            index: 0,
                            delta: {
                                tool_calls: [{ index: 0, id: 'call-1', function: { name: 'exec', arguments: '{"cw' } }],
                            },
                            finish_reason: null,
                        },
                    ],
                },
                {
                    choices: [
                        {
                            index: 0,
                            delta: { tool_calls: [{ index: 0, function: { arguments: 'd":"a"}' } }] },
                            finish_reason: 'tool_calls',
                        },
                    ],
                },
                { choices: [], usage: { prompt_tokens: 12, completion_tokens: 8 } },
            ]);
        const service = await fixture.service();
        const config = fixture.config();
        expect(await service.describe(config)).toEqual({
            protocol: 'openai',
            id: 'test-model',
            contextWindow: 32768,
            streaming: null,
            maxInputTokens: null,
            maxOutputTokens: 4096,
            modalities: ['text', 'image'],
            outputModalities: ['text'],
            source: 'provider',
        });
        const chunks: string[] = [];
        const request: CompletionRequest = {
            system: 'external-prompt',
            messages: [{ role: 'user', content: 'test', images: [{ mediaType: 'image/png', data: 'YWJj' }] }],
            tools: [{ name: 'exec', description: 'Fixture', input: { type: 'object' } }],
        };
        const completion = await service.complete(config, request, async (chunk) => {
            chunks.push(chunk);
        });
        expect(chunks).toEqual(['你好']);
        expect(completion).toEqual({
            text: '你好',
            calls: [{ id: 'call-1', name: 'exec', arguments: '{"cwd":"a"}' }],
            stop: 'tool_calls',
            usage: { input: 12, output: 8 },
        });
        expect(fixture.requests[0]?.path).toBe('/v1/chat/completions');
        expect(fixture.requests[0]?.headers.get('authorization')).toBe('Bearer test-secret');
        expect(fixture.requests[0]?.headers.has('x-api-key')).toBe(false);
        expect(fixture.requests[0]?.body).toMatchObject({
            stream: true,
            max_completion_tokens: 4096,
            messages: [
                { role: 'system', content: 'external-prompt' },
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: 'test' },
                        { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } },
                    ],
                },
            ],
            tools: [{ type: 'function', function: { name: 'exec' } }],
        });
    });

    test('discovers Anthropic capabilities and translates tool results, images and streamed tool use', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.model = {
            id: 'test-model',
            type: 'model',
            max_input_tokens: 200000,
            max_tokens: 64000,
            capabilities: { image_input: { supported: true } },
        };
        fixture.response = () =>
            fixture.sse(
                [
                    {
                        type: 'message_start',
                        message: {
                            usage: {
                                input_tokens: 8,
                                cache_creation_input_tokens: 2,
                                cache_read_input_tokens: 3,
                                output_tokens: 0,
                            },
                        },
                    },
                    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
                    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '开始' } },
                    { type: 'content_block_stop', index: 0 },
                    {
                        type: 'content_block_start',
                        index: 1,
                        content_block: { type: 'tool_use', id: 'tool-2', name: 'exec', input: {} },
                    },
                    {
                        type: 'content_block_delta',
                        index: 1,
                        delta: { type: 'input_json_delta', partial_json: '{"cwd"' },
                    },
                    {
                        type: 'content_block_delta',
                        index: 1,
                        delta: { type: 'input_json_delta', partial_json: ':"a"}' },
                    },
                    { type: 'content_block_stop', index: 1 },
                    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } },
                    { type: 'message_stop' },
                ],
                '',
            );
        const service = await fixture.service();
        const description = await service.describe(fixture.config());
        expect(description).toMatchObject({
            protocol: 'anthropic',
            contextWindow: null,
            maxInputTokens: 200000,
            maxOutputTokens: 64000,
            modalities: ['text', 'image'],
        });
        const chunks: string[] = [];
        const completion = await service.complete(
            fixture.config(),
            {
                system: 'external-prompt',
                tools: [{ name: 'exec', description: 'Fixture', input: { type: 'object' } }],
                messages: [
                    { role: 'user', content: 'look', images: [{ mediaType: 'image/png', data: 'YWJj' }] },
                    {
                        role: 'assistant',
                        content: '',
                        calls: [
                            { id: 'old-1', name: 'exec', arguments: '{}' },
                            { id: 'old-2', name: 'exec', arguments: '{}' },
                        ],
                    },
                    { role: 'tool', content: 'first', call: 'old-1' },
                    { role: 'tool', content: 'second', call: 'old-2' },
                ],
            },
            (chunk) => {
                chunks.push(chunk);
            },
        );
        expect(completion).toEqual({
            text: '开始',
            calls: [{ id: 'tool-2', name: 'exec', arguments: '{"cwd":"a"}' }],
            stop: 'tool_use',
            usage: { input: 13, output: 5 },
        });
        expect(chunks).toEqual(['开始']);
        const sent = fixture.requests[0]!;
        expect(sent.path).toBe('/v1/messages');
        expect(sent.headers.get('x-api-key')).toBe('test-secret');
        expect(sent.headers.get('anthropic-version')).toBe('2023-06-01');
        expect(sent.headers.has('authorization')).toBe(false);
        expect(sent.body).toMatchObject({
            stream: true,
            max_tokens: 64000,
            system: 'external-prompt',
            tools: [{ name: 'exec', input_schema: { type: 'object' } }],
        });
        expect(sent.body.messages).toEqual([
            {
                role: 'user',
                content: [
                    { type: 'text', text: 'look' },
                    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'YWJj' } },
                ],
            },
            {
                role: 'assistant',
                content: [
                    { type: 'tool_use', id: 'old-1', name: 'exec', input: {} },
                    { type: 'tool_use', id: 'old-2', name: 'exec', input: {} },
                ],
            },
            {
                role: 'user',
                content: [
                    { type: 'tool_result', tool_use_id: 'old-1', content: 'first' },
                    { type: 'tool_result', tool_use_id: 'old-2', content: 'second' },
                ],
            },
        ]);
    });

    test('separates configured limits from provider values and isolates cached arrays', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.model.name = '  Demo Flash  ';
        const service = await fixture.service();
        const config = fixture.config();
        const session = crypto.randomUUID();
        const info = await service.describe(
            {
                ...config,
                contextWindow: 32768,
                maxOutputTokens: 2048,
                maxInputTokens: 15000,
                modalities: ['text'],
            },
            undefined,
            { session },
        );
        expect(info).toMatchObject({
            id: config.id,
            displayName: 'Demo Flash',
            source: 'provider + config',
            contextWindow: 32768,
            maxOutputTokens: 2048,
            maxInputTokens: 15000,
            modalities: ['text'],
            declared: {
                contextWindow: 32768,
                maxOutputTokens: 4096,
                maxInputTokens: null,
                modalities: ['text', 'image'],
            },
        });
        const events = service.events.replay({
            filter: { session, layers: ['diagnostic'], names: ['model.describe.finished'] },
        }).events;
        expect(events).toHaveLength(1);
        expect(events[0]?.data).toMatchObject({
            displayName: 'Demo Flash',
            overrides: ['contextWindow', 'maxInputTokens', 'maxOutputTokens', 'modalities'],
        });
        info.declared!.modalities!.pop();
        const cached = await service.describe(config);
        expect(cached.modalities).toEqual(['text', 'image']);
        expect(cached.declared).toBeUndefined();
        expect(cached.displayName).toBe('Demo Flash');
        cached.modalities!.pop();
        expect((await service.describe(config)).modalities).toEqual(['text', 'image']);
    });

    test('skips unsafe provider labels and never derives the name from the id', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const catalog = await fixture.catalog();
        const config = fixture.config();
        for (const value of ['  ', 'a'.repeat(129), 'a\nb', 'unsafe\u202e', 'Bearer sample', 'token=sample', 3]) {
            catalog.invalidate();
            fixture.model.name = value;
            expect((await catalog.get(config, config.id)).displayName).toBeUndefined();
        }
        catalog.invalidate();
        fixture.model.display_name = 'Preferred';
        fixture.model.name = 'Alternate';
        expect((await catalog.get(config, config.id)).displayName).toBe('Preferred');
    });

    test('keeps absent capabilities unknown and applies only explicit configuration overrides', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.model = { object: 'model', id: 'test-model' };
        const service = await fixture.service();
        expect(await service.describe(fixture.config())).toMatchObject({
            contextWindow: null,
            maxOutputTokens: null,
            modalities: null,
        });
        expect(
            await service.describe({
                ...fixture.config(),
                contextWindow: 8192,
                maxOutputTokens: 1024,
                modalities: ['text'],
            }),
        ).toMatchObject({
            contextWindow: 8192,
            maxOutputTokens: 1024,
            modalities: ['text'],
            source: 'provider + config',
        });
        (await fixture.catalog()).invalidate();
        fixture.metadataStatus = 404;
        expect(await service.describe(fixture.config('openai'))).toMatchObject({
            protocol: 'openai',
            contextWindow: null,
            source: 'unavailable',
        });
        await expect(service.describe(fixture.config())).rejects.toThrow('Cannot detect');
        const completion = await service.complete(
            fixture.config('openai'),
            { system: '', messages: [{ role: 'user', content: 'hello' }], tools: [] },
            () => {},
        );
        expect(completion.text).toBe('hello');
        expect(fixture.requests[0]?.body.max_completion_tokens).toBe(4096);
    });

    test('rejects truncated SSE and provider errors without retrying the generation', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.response = () =>
            fixture.sse([{ choices: [{ index: 0, delta: { content: 'partial' }, finish_reason: null }] }], '');
        const service = await fixture.service();
        const request: CompletionRequest = { system: '', messages: [{ role: 'user', content: 'hello' }], tools: [] };
        await expect(service.complete(fixture.config(), request, () => {})).rejects.toThrow('ended before completion');
        expect(fixture.requests.length).toBe(1);
        fixture.response = () => Response.json({ error: { message: 'test-secret' } }, { status: 401 });
        await expect(service.complete(fixture.config(), request, () => {})).rejects.toThrow('HTTP 401');
        expect(fixture.requests.length).toBe(2);
    });

    test('accepts an OpenAI stream that ends after its finish reason without a DONE marker', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const service = await fixture.service();
        const request: CompletionRequest = { system: '', messages: [{ role: 'user', content: 'hello' }], tools: [] };
        fixture.response = () =>
            fixture.sse([{ choices: [{ index: 0, delta: { content: 'complete' }, finish_reason: 'stop' }] }], '');
        expect(await service.complete(fixture.config(), request, () => {})).toEqual({
            text: 'complete',
            calls: [],
            stop: 'stop',
        });
        fixture.response = () =>
            fixture.sse(
                [
                    { choices: [{ index: 0, delta: { content: 'first' }, finish_reason: 'stop' }] },
                    { choices: [{ index: 0, delta: { content: 'late' }, finish_reason: null }] },
                ],
                '',
            );
        await expect(service.complete(fixture.config(), request, () => {})).rejects.toThrow(
            'content after its finish reason',
        );
        expect(fixture.requests.length).toBe(2);
    });

    test('aborts an active streaming generation and reports no successful partial completion', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        let cancelled = false;
        const stopped = Promise.withResolvers<void>();
        fixture.response = () =>
            new Response(
                new ReadableStream<Uint8Array>({
                    start(controller) {
                        controller.enqueue(
                            new TextEncoder().encode(
                                'data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":null}]}\n\n',
                            ),
                        );
                    },
                    cancel() {
                        cancelled = true;
                        stopped.resolve();
                    },
                }),
                { headers: { 'content-type': 'text/event-stream' } },
            );
        const service = await fixture.service();
        const controller = new AbortController();
        let received = false;
        await expect(
            service.complete(
                fixture.config(),
                { system: '', messages: [{ role: 'user', content: 'hello' }], tools: [] },
                () => {
                    received = true;
                    controller.abort(new Error('User cancelled'));
                },
                controller.signal,
            ),
        ).rejects.toThrow('User cancelled');
        expect(received).toBe(true);
        await stopped.promise;
        expect(cancelled).toBe(true);
        expect(fixture.requests.length).toBe(1);
    });

    test('refuses images when the metadata explicitly says text only', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        fixture.model.input_modalities = ['text'];
        const service = await fixture.service();
        await expect(
            service.complete(
                fixture.config(),
                {
                    system: '',
                    tools: [],
                    messages: [{ role: 'user', content: 'look', images: [{ mediaType: 'image/png', data: 'YWJj' }] }],
                },
                () => {},
            ),
        ).rejects.toThrow('does not accept images');
        expect(fixture.requests).toHaveLength(0);
    });

    test('reads multiline SSE data, enforces event limits and releases cancelled readers', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const stream = await fixture.container.resolve(Stream);
        const events = [];
        for await (const event of stream.events(
            new Response(': heartbeat\r\nevent: update\r\ndata: first\r\ndata: second\r\n\r\n'),
            new AbortController().signal,
        ))
            events.push(event);
        expect(events).toEqual([{ event: 'update', data: 'first\nsecond' }]);
        const oversized = new Response('data: ' + 'x'.repeat(1_048_577) + '\n\n');
        await expect(async () => {
            for await (const event of stream.events(oversized, new AbortController().signal)) void event;
        }).toThrow('exceeds');
    });

    test('preserves OpenAI refusal text for streaming and JSON responses', async () => {
        const fixture = new Fixture();
        fixtures.push(fixture);
        const service = await fixture.service();
        const request: CompletionRequest = { system: '', messages: [{ role: 'user', content: 'test' }], tools: [] };
        fixture.response = () =>
            fixture.sse([{ choices: [{ index: 0, delta: { refusal: '拒绝文本' }, finish_reason: 'stop' }] }]);
        const output: string[] = [];
        expect(
            (
                await service.complete(fixture.config(), request, (text) => {
                    output.push(text);
                })
            ).text,
        ).toBe('拒绝文本');
        expect(output).toEqual(['拒绝文本']);
        fixture.response = () =>
            Response.json({
                choices: [{ message: { content: null, refusal: 'JSON refusal' }, finish_reason: 'stop' }],
            });
        expect((await service.complete(fixture.config(), request, () => {})).text).toBe('JSON refusal');
    });
});

describe('Model catalog discovery', () => {
    interface Recorded {
        method: string;
        path: string;
        headers: Headers;
    }

    class Fixture {
        public readonly server: Server<undefined>;
        public readonly requests: Recorded[];
        public readonly container: Container;
        public model: Record<string, unknown>;
        public list: Record<string, unknown>;
        public singleStatus: number;
        public listStatus: number;

        public constructor() {
            this.requests = [];
            this.container = new Container();
            this.model = { id: 'model-a', object: 'model', created: 1, owned_by: 'fixture' };
            this.list = {
                object: 'list',
                data: [
                    { id: 'model-a', object: 'model', created: 1, owned_by: 'fixture' },
                    { id: 'model-b', object: 'model', created: 2, owned_by: 'fixture' },
                ],
            };
            this.singleStatus = 200;
            this.listStatus = 200;
            this.server = Bun.serve({
                hostname: '127.0.0.1',
                port: 0,
                fetch: (request) => {
                    const path = new URL(request.url).pathname;
                    this.requests.push({ method: request.method, path, headers: request.headers });
                    if (path.endsWith('/models')) return Response.json(this.list, { status: this.listStatus });
                    return Response.json(this.model, { status: this.singleStatus });
                },
            });
        }

        public config(protocol: ModelConfiguration['protocol'] = 'auto'): ModelConfiguration {
            return {
                protocol,
                id: 'model-a',
                baseUrl: 'http://127.0.0.1:' + this.server.port + '/v1',
                apiKey: 'test-secret',
            };
        }

        public async catalog(ttl?: number): Promise<ModelCatalog> {
            if (ttl === undefined) return this.container.resolve(ModelCatalog);
            const catalog = new ModelCatalog(ttl);
            catalog.events = await this.container.resolve(EventCenter);
            catalog.stream = await this.container.resolve(Stream);
            return catalog;
        }

        public async dispose(): Promise<void> {
            this.server.stop(true);
            await this.container.dispose();
        }
    }

    const fixtures: Fixture[] = [];
    afterEach(async () => {
        for (const fixture of fixtures.splice(0)) await fixture.dispose();
    });

    describe('Model catalog discovery', () => {
        test('lists OpenAI models, caches the result and refetches after invalidation', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            const catalog = await fixture.catalog();
            const first = await catalog.list(fixture.config());
            expect(first.protocol).toBe('openai');
            expect(first.source).toBe('provider');
            expect(Number.isNaN(Date.parse(first.fetchedAt))).toBe(false);
            expect(first.models.map((model) => model.id)).toEqual(['model-a', 'model-b']);
            expect(first.models[0]).toEqual({
                id: 'model-a',
                protocol: 'openai',
                contextWindow: null,
                maxInputTokens: null,
                maxOutputTokens: null,
                streaming: null,
                modalities: null,
                outputModalities: null,
                source: 'provider',
            });
            expect(fixture.requests).toHaveLength(1);
            expect(fixture.requests[0]?.method).toBe('GET');
            expect(fixture.requests[0]?.path).toBe('/v1/models');
            expect(fixture.requests[0]?.headers.get('authorization')).toBe('Bearer test-secret');
            const second = await catalog.list(fixture.config());
            expect(second.source).toBe('cache');
            expect(second.fetchedAt).toBe(first.fetchedAt);
            expect(second.models.every((model) => model.source === 'cache')).toBe(true);
            expect(fixture.requests).toHaveLength(1);
            expect(catalog.cacheSize).toBe(1);
            catalog.invalidate();
            expect(catalog.cacheSize).toBe(0);
            expect((await catalog.list(fixture.config())).source).toBe('provider');
            expect(fixture.requests).toHaveLength(2);
        });

        test('parses Anthropic model lists and detects the protocol from model entries', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            fixture.list = {
                data: [{ id: 'claude-1', type: 'model', display_name: 'Claude', created_at: '2025-01-01T00:00:00Z' }],
                has_more: false,
                first_id: 'claude-1',
                last_id: 'claude-1',
            };
            const catalog = await fixture.catalog();
            const list = await catalog.list(fixture.config());
            expect(list.protocol).toBe('anthropic');
            expect(list.models).toEqual([
                {
                    id: 'claude-1',
                    displayName: 'Claude',
                    protocol: 'anthropic',
                    contextWindow: null,
                    maxInputTokens: null,
                    maxOutputTokens: null,
                    streaming: null,
                    modalities: null,
                    outputModalities: null,
                    source: 'provider',
                },
            ]);
        });

        test('extracts single-model capabilities from both context field shapes', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            fixture.model = {
                id: 'model-a',
                object: 'model',
                context_window: 200000,
                max_tokens: 64000,
                max_input_tokens: 180000,
                streaming: true,
                input_modalities: ['text', 'image'],
                output_modalities: ['text', 'image'],
            };
            const catalog = await fixture.catalog();
            expect(await catalog.get(fixture.config(), 'model-a')).toEqual({
                id: 'model-a',
                protocol: 'openai',
                contextWindow: 200000,
                maxInputTokens: 180000,
                maxOutputTokens: 64000,
                streaming: true,
                modalities: ['text', 'image'],
                outputModalities: ['text', 'image'],
                source: 'provider',
            });
            expect(fixture.requests.map((request) => request.path)).toEqual(['/v1/models/model-a']);
            expect((await catalog.get(fixture.config(), 'model-a')).source).toBe('cache');
            expect(fixture.requests).toHaveLength(1);
            catalog.invalidate();
            fixture.model = {
                id: 'model-a',
                object: 'model',
                context_length: 8192,
                max_output_tokens: 1024,
                modalities: { input: ['text'], output: ['text'] },
                capabilities: { image_input: { supported: false }, image_output: { supported: true } },
            };
            expect(await catalog.get(fixture.config(), 'model-a')).toMatchObject({
                contextWindow: 8192,
                maxInputTokens: null,
                maxOutputTokens: 1024,
                streaming: null,
                modalities: ['text'],
                outputModalities: ['text', 'image'],
                source: 'provider',
            });
        });

        test('detects Anthropic protocol from single-model metadata and encodes the model id', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            fixture.model = { id: 'claude/model', type: 'model', context_window: 1000 };
            const catalog = await fixture.catalog();
            const entry = await catalog.get(fixture.config(), 'claude/model');
            expect(entry.protocol).toBe('anthropic');
            expect(entry.contextWindow).toBe(1000);
            expect(fixture.requests.map((request) => request.path)).toEqual(['/v1/models/claude%2Fmodel']);
        });

        test('falls back to model list metadata when the single-model endpoint fails', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            fixture.singleStatus = 404;
            fixture.list = {
                object: 'list',
                data: [{ id: 'model-a', object: 'model', max_input_tokens: 4096, streaming: false }],
            };
            const catalog = await fixture.catalog();
            expect(await catalog.get(fixture.config(), 'model-a')).toMatchObject({
                id: 'model-a',
                protocol: 'openai',
                maxInputTokens: 4096,
                streaming: false,
                source: 'provider',
            });
            expect(fixture.requests.map((request) => request.path)).toEqual(['/v1/models/model-a', '/v1/models']);
            catalog.invalidate();
            fixture.list = { object: 'list', data: [{ id: 'other', object: 'model' }] };
            await expect(catalog.get(fixture.config(), 'model-a')).rejects.toThrow('is not listed');
        });

        test('reports HTTP failures without leaking response bodies', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            fixture.singleStatus = 500;
            fixture.listStatus = 503;
            fixture.model = { id: 'model-a', object: 'model', error: 'TOP-SECRET-BODY' };
            fixture.list = { object: 'list', data: [], error: 'TOP-SECRET-BODY' };
            const catalog = await fixture.catalog();
            const single = (await catalog.get(fixture.config(), 'model-a').catch((error: unknown) => error)) as Error;
            expect(single.message).toContain('HTTP 500');
            expect(single.message).toContain('HTTP 503');
            expect(single.message).not.toContain('TOP-SECRET-BODY');
            const list = (await catalog.list(fixture.config()).catch((error: unknown) => error)) as Error;
            expect(list.message).toContain('HTTP 503');
            expect(list.message).not.toContain('TOP-SECRET-BODY');
        });

        test('fails clearly when the provider cannot be reached', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            const spare = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
            const port = spare.port;
            spare.stop(true);
            const catalog = await fixture.catalog();
            await expect(
                catalog.list({ ...fixture.config(), baseUrl: 'http://127.0.0.1:' + port + '/v1' }),
            ).rejects.toThrow('failed before receiving a response');
        });

        test('expires cached metadata after the configured TTL', async () => {
            const fixture = new Fixture();
            fixtures.push(fixture);
            const catalog = await fixture.catalog(0);
            expect((await catalog.list(fixture.config())).source).toBe('provider');
            expect((await catalog.list(fixture.config())).source).toBe('provider');
            expect(fixture.requests).toHaveLength(2);
            expect((await catalog.get(fixture.config(), 'model-a')).source).toBe('provider');
            expect((await catalog.get(fixture.config(), 'model-a')).source).toBe('provider');
            expect(fixture.requests).toHaveLength(4);
            catalog.invalidate();
            expect(catalog.cacheSize).toBe(0);
        });
    });
});
