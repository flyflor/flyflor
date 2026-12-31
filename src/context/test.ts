import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Container } from '../container';
import { Mock } from '../../example/mock';
import type { Completion, Message, ModelDescription } from '../model';
import type { Configuration } from '../config';
import { Context, type FitOptions } from './service';
describe('Context compaction', () => {
    let calibration = { ratio: 3 };
    const SUMMARY = 'Summarize the conversation record as a compact semantic summary.';

    function configuration(context: Partial<Configuration['context']> = {}): Configuration {
        return {
            model: { protocol: 'openai', baseUrl: 'http://127.0.0.1:1/v1', id: 'mock', apiKey: 'fixture-only' },
            context: {
                triggerRatio: 0.8,
                targetRatio: 0.6,
                reserveTokens: 8192,
                keepRecentTurns: 1,
                toolResultLimit: 8192,
                archiveThreshold: 4096,
                summaryMaxTokens: 1024,
                summaryCalls: 2,
                ...context,
            },
            agents: { concurrency: 4, maxTasks: 8 },
            summarizer: {},
        };
    }

    function description(overrides: Partial<ModelDescription> = {}): ModelDescription {
        return {
            id: 'mock',
            protocol: 'openai',
            contextWindow: null,
            maxInputTokens: 1000,
            maxOutputTokens: 512,
            streaming: null,
            modalities: null,
            source: 'config',
            ...overrides,
        };
    }

    function answer(text: string): Completion {
        return { text, calls: [], stop: 'stop' };
    }

    function input(messages: Message[], overrides: Partial<FitOptions> = {}): FitOptions {
        return {
            pack: { system: 'system', summary: SUMMARY, omission: 'full output omitted from context' },
            messages,
            tools: [],
            description: description(),
            config: configuration(),
            signal: new AbortController().signal,
            calibration,
            scope: { session: crypto.randomUUID() },
            ...overrides,
        };
    }

    function stage(events: unknown[]): string[] {
        return events.map((event) => (event as { stage: string }).stage);
    }

    function rejected(): () => Promise<Completion> {
        return () => {
            throw new Error('unexpected model call');
        };
    }

    describe('context compaction', () => {
        let container: Container;
        let context: Context;

        beforeEach(async () => {
            calibration = { ratio: 3 };
            container = new Container();
            context = await container.resolve(Context);
        });

        afterEach(async () => {
            await container.dispose();
        });

        test('keeps the history untouched below the trigger waterline', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'hi' },
                { role: 'assistant', content: 'hello' },
            ];
            const snapshot = structuredClone(messages);
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            const events: unknown[] = [];
            context.events.subscribe({ names: ['context.stage'] }, (e) => events.push(e.data));
            await context.fit(input(messages, {}));
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toEqual(snapshot);
            expect(events).toHaveLength(0);
        });

        test('compacts on serialized bytes alone before sending a long visual conversation', async () => {
            const images = [
                { mediaType: 'image/png', data: 'A'.repeat(4_000_000) },
                { mediaType: 'image/png', data: 'B'.repeat(3_970_000) },
            ];
            const messages: Message[] = [
                { role: 'user', content: 'old' },
                { role: 'assistant', content: 'a'.repeat(36_000) },
                { role: 'user', content: 'keep images', images },
            ];
            const fit = input(messages, { description: description({ maxInputTokens: 2_000_000 }) });
            const before = Buffer.byteLength(JSON.stringify({ messages, tools: [] }));
            const complete = spyOn(context.model, 'complete').mockImplementation(async (_model, request) => {
                expect(request.messages[0]!.content).not.toContain('AAAA');
                return answer('old work');
            });
            const bytes = await context.fit(fit);
            expect(complete).toHaveBeenCalledTimes(1);
            expect(bytes).toBeLessThanOrEqual(8_000_000);
            expect(bytes).toBe(Buffer.byteLength(JSON.stringify({ messages, tools: [] })));
            expect(messages.at(-1)?.images).toBe(images);
            const events = context.events.snapshot().filter((e) => e.name.startsWith('context.'));
            expect(events.find((e) => e.name === 'context.capacity')?.data).toEqual({
                bytes: before,
                byteLimit: 8_000_000,
            });
            expect(events.find((e) => e.name === 'context.estimate')!.data.tokens).toBeLessThan(20_000);
            expect(events.at(-1)?.name).toBe('context.compact.finished');
        });

        test('rolls back byte-triggered tool previews when pinned images still exceed the limit', async () => {
            const pinned: Message = {
                role: 'user',
                content: 'image',
                images: [
                    { mediaType: 'image/png', data: 'A'.repeat(4_000_000) },
                    { mediaType: 'image/png', data: 'B'.repeat(4_000_000) },
                ],
            };
            const tool: Message = { role: 'tool', call: 'x', content: 'z'.repeat(50_000) };
            const messages: Message[] = [
                pinned,
                { role: 'assistant', content: '', calls: [{ id: 'x', name: 'exec', arguments: '{}' }] },
                tool,
            ];
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            await expect(
                context.fit(input(messages, { description: description({ maxInputTokens: 2_000_000 }) })),
            ).rejects.toThrow('eight million bytes');
            expect(messages.at(-1)).toBe(tool);
            expect(messages[0]).toBe(pinned);
            expect(complete).not.toHaveBeenCalled();
            expect(
                context.events
                    .snapshot()
                    .filter((e) => e.name.startsWith('context.'))
                    .map((e) => e.name),
            ).toEqual([
                'context.estimate',
                'context.compact.started',
                'context.capacity',
                'context.preview',
                'context.stage',
                'context.rollback',
                'context.compact.failed',
            ]);
        });

        test('shrinks oversized tool results without calling the model', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'run something' },
                { role: 'assistant', content: '', calls: [{ id: 'call-1', name: 'exec', arguments: '{}' }] },
                { role: 'tool', call: 'call-1', content: 'x'.repeat(6000) },
            ];
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            const events: unknown[] = [];
            context.events.subscribe({ names: ['context.stage'] }, (e) => events.push(e.data));
            await context.fit(
                input(messages, {
                    config: configuration({ toolResultLimit: 50, keepRecentTurns: 1 }),
                }),
            );
            expect(complete).not.toHaveBeenCalled();
            const content = messages[2]!.content;
            expect(content.length).toBeLessThan(6000);
            const marker = JSON.parse(content) as { truncated: boolean; bytes: number; preview: string; note: string };
            expect(marker.truncated).toBe(true);
            expect(marker.bytes).toBe(6000);
            expect(marker.note).toBe('full output omitted from context');
            expect(marker.preview).toContain('x');
            expect(messages[2]!.call).toBe('call-1');
            expect(stage(events)).toEqual(['l1']);
        });

        test('archives the full earlier observation after its L1 preview becomes eligible in a later round', async () => {
            const directory = await mkdtemp(join(tmpdir(), 'flyflor-later-'));
            try {
                const content = 'begin-' + 'x'.repeat(9000) + '-retained-middle-' + 'y'.repeat(9000) + '-end';
                const messages: Message[] = [
                    { role: 'user', content: 'current' },
                    { role: 'assistant', content: '', calls: [{ id: 'one', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'one', content },
                ];
                const options = input(messages, {
                    description: description({ maxInputTokens: 4000 }),
                    config: configuration({ toolResultLimit: 512, archiveThreshold: 1200 }),
                    artifacts: { directory },
                });
                const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
                await context.fit(options);
                const short = messages[2]!;
                expect(JSON.parse(short.content).truncated).toBe(true);
                expect(JSON.stringify(messages)).not.toContain('retained-middle');
                expect(context.events.snapshot().some((e) => e.name === 'context.archive.started')).toBe(false);
                const next: Message[] = [
                    ...messages,
                    { role: 'assistant', content: '', calls: [{ id: 'two', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'two', content: 'latest' },
                ];
                const pack = { ...options.pack, system: 'p'.repeat(8370) };
                await context.fit({
                    ...options,
                    pack,
                    messages: next,
                    config: configuration({
                        toolResultLimit: 512,
                        archiveThreshold: 1200,
                        triggerRatio: 0.8,
                        targetRatio: 0.79,
                    }),
                });
                expect(complete).not.toHaveBeenCalled();
                const marker = JSON.parse(next[2]!.content);
                expect(marker.bytes).toBe(Buffer.byteLength(content));
                expect(marker.artifact).toBeString();
                expect(await readFile(marker.artifact, 'utf8')).toBe(content);
                expect(next.at(-1)?.content).toBe('latest');
                expect(messages[2]).toBe(short);
                expect(JSON.stringify(context.events.snapshot())).not.toContain('retained-middle');
                expect(context.events.snapshot().filter((e) => e.name === 'context.archive.finished')).toHaveLength(1);
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        });

        test('bounds retained L1 observations across snapshots of one history and isolates other histories', async () => {
            const directory = await mkdtemp(join(tmpdir(), 'flyflor-limit-'));
            try {
                const raw = '文'.repeat(40000);
                const group = (size: number): Message[] => [
                    { role: 'user', content: 'request' },
                    {
                        role: 'assistant',
                        content: '',
                        calls: Array.from({ length: size }, (_, i) => ({
                            id: String(i),
                            name: 'exec',
                            arguments: '{}',
                        })),
                    },
                    ...Array.from({ length: size }, (_, i): Message => ({
                        role: 'tool',
                        call: String(i),
                        content: raw,
                    })),
                ];
                const messages = group(67);
                const options = input(messages, {
                    config: configuration({ toolResultLimit: 256, archiveThreshold: 0 }),
                    description: description({ maxInputTokens: 100000 }),
                    artifacts: { directory },
                });
                await context.fit(options);
                const snapshots = context.events.snapshot().filter((e) => e.name === 'context.preview');
                expect(snapshots).toHaveLength(67);
                expect(snapshots.filter((e) => e.data.retained)).toHaveLength(66);
                expect(snapshots.at(-1)?.data.retained).toBe(false);
                expect(snapshots.every((e) => e.data.bytes === 120000 && e.data.visible < 1000)).toBe(true);
                // A second view of the same history must count previous reservations.
                const next: Message[] = [...messages, { role: 'assistant', content: 'answer' }, ...group(1)];
                await context.fit({
                    ...options,
                    messages: next,
                    config: configuration({ keepRecentTurns: 2, toolResultLimit: 256, archiveThreshold: 0 }),
                    description: description({ maxInputTokens: 40000 }),
                });
                expect(
                    context.events
                        .snapshot()
                        .filter((e) => e.name === 'context.preview')
                        .at(-1)?.data.retained,
                ).toBe(false);
                // A different conversation has its own quota.
                await context.fit({
                    ...options,
                    messages: group(1),
                    description: description({ maxInputTokens: 40000 }),
                });
                expect(
                    context.events
                        .snapshot()
                        .filter((e) => e.name === 'context.preview')
                        .at(-1)?.data.retained,
                ).toBe(true);
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        });

        test('never archives a preview as raw data or sends its hidden original to the summarizer', async () => {
            for (const retain of [false, true]) {
                const unretained: Message[] = [
                    { role: 'user', content: 'request' },
                    { role: 'assistant', content: '', calls: [{ id: 'one', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'one', content: 'x'.repeat(8000) + 'hidden-original' + 'y'.repeat(8000) },
                ];
                const latest: Message[] = [
                    { role: 'assistant', content: '', calls: [{ id: 'two', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'two', content: 'latest' },
                ];
                const without = input(unretained, {
                    config: configuration({ toolResultLimit: 256, archiveThreshold: 0 }),
                    description: description({ maxInputTokens: 4000 }),
                    artifacts: retain ? { directory: tmpdir() } : undefined,
                });
                await context.fit(without);
                expect(
                    context.events
                        .snapshot()
                        .filter((e) => e.name === 'context.preview')
                        .at(-1)?.data.retained,
                ).toBe(retain);
                const visible = unretained[2]!.content;
                const nextScope = [...unretained, ...latest];
                const complete = spyOn(context.model, 'complete').mockImplementation(async () => answer('old'));
                await context.fit({
                    ...without,
                    messages: nextScope,
                    artifacts: retain ? undefined : { directory: tmpdir() },
                    description: description({ maxInputTokens: 1000 }),
                    pack: { ...without.pack, system: 'p'.repeat(1800) },
                });
                expect(context.events.snapshot().filter((e) => e.name === 'context.archive.started')).toHaveLength(0);
                expect(complete).toHaveBeenCalledTimes(1);
                const source = complete.mock.calls[0]![1].messages[0]!.content;
                expect(source).not.toContain('hidden-original');
                expect(JSON.parse(source)[1].content).toEqual(visible);
                complete.mockRestore();
            }
        });

        test('mixed child outcomes remain addressable under the smallest calibrated L1 budget', () => {
            const children = Array.from({ length: 8 }, (_, i) => ({
                task: '第' + i + '项' + '甲'.repeat(4000),
                usage: { input: 8000, output: 10, calls: 2, unknown: 0 },
                summary: i % 2 === 0 ? i + '甲🍏\n"\\'.repeat(1000) : '',
                ...(i % 2 === 1 ? { error: i + '报错'.repeat(400) } : {}),
            }));
            for (const budget of [384, 1024, 8192, 131072]) {
                const output = context.results(children, budget);
                expect(Buffer.byteLength(output)).toBeLessThanOrEqual(budget);
                const entries = JSON.parse(output);
                expect(entries).toHaveLength(children.length);
                for (const [i, item] of entries.entries()) {
                    const body = i % 2 === 0 ? item.summary : item.error;
                    expect(body.startsWith(String(i)) && body.isWellFormed()).toBe(true);
                    if (budget >= 8192) expect(item.usage).toEqual(children[i]!.usage);
                    if (budget < 8192) expect(item.truncated).toBe(true);
                }
            }
        });

        test('a cancelled preview can be recomputed from the untouched original', async () => {
            const abort = new AbortController();
            const messages: Message[] = [
                { role: 'user', content: 'current' },
                { role: 'assistant', content: '', calls: [{ id: 'a', name: 'exec', arguments: '{}' }] },
                { role: 'tool', call: 'a', content: 'a'.repeat(9000) },
            ];
            const old = messages[2];
            const options = input(messages, {
                config: configuration({ toolResultLimit: 256, archiveThreshold: 512 }),
                artifacts: { directory: tmpdir() },
            });
            const stop = context.events.subscribe({ names: ['context.preview'] }, () => abort.abort());
            await expect(context.fit({ ...options, signal: abort.signal })).rejects.toMatchObject({
                name: 'AbortError',
            });
            stop();
            expect(messages[2]).toBe(old);
            expect(
                context.events
                    .snapshot()
                    .filter((e) => e.name.startsWith('context.'))
                    .map((e) => e.name),
            ).toEqual([
                'context.estimate',
                'context.compact.started',
                'context.preview',
                'context.stage',
                'context.rollback',
                'context.compact.cancelled',
            ]);
            await context.fit(options);
            expect(messages[2]).not.toBe(old);
            expect(
                context.events
                    .snapshot()
                    .filter((e) => e.name === 'context.preview')
                    .map((e) => e.data.retained),
            ).toEqual([true, true]);
        });

        test('records reported usage even when a truncated summary forces a rollback', async () => {
            const mock = await Mock.create();
            try {
                mock.handler = () => mock.answer('incomplete', 'length');
                const config = configuration();
                config.model.baseUrl = 'http://127.0.0.1:' + mock.server.port + '/v1';
                const messages: Message[] = [
                    { role: 'user', content: 'old question' },
                    { role: 'assistant', content: 'a'.repeat(9900) },
                    { role: 'user', content: 'current' },
                ];
                const snapshot = structuredClone(messages);
                const usage: Completion['usage'][] = [];
                await expect(
                    context.fit(
                        input(messages, {
                            config,
                            description: description({ maxInputTokens: 4000 }),
                            usage: (c) => usage.push(c.usage),
                        }),
                    ),
                ).rejects.toThrow('output limit');
                expect(messages).toEqual(snapshot);
                expect(usage).toEqual([{ input: 60, output: 3 }]);
                expect(mock.calls).toHaveLength(1);
                expect(
                    context.events
                        .snapshot()
                        .filter((e) =>
                            ['model.usage', 'model.call.failed', 'context.rollback', 'context.compact.failed'].includes(
                                e.name,
                            ),
                        )
                        .map((e) => e.name),
                ).toEqual(['model.usage', 'model.call.failed', 'context.rollback', 'context.compact.failed']);
            } finally {
                await mock.dispose();
            }
        });

        test('archives old tool results when an artifact directory is provided', async () => {
            const directory = await mkdtemp(join(tmpdir(), 'flyflor-context-'));
            try {
                const content = 'y'.repeat(15000);
                const messages: Message[] = [
                    { role: 'user', content: 'old turn' },
                    { role: 'assistant', content: '', calls: [{ id: 'call-1', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'call-1', content },
                    { role: 'assistant', content: 'done' },
                    { role: 'user', content: 'recent turn' },
                    { role: 'assistant', content: 'ok' },
                    { role: 'user', content: 'current' },
                ];
                const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
                const events: unknown[] = [];
                context.events.subscribe({ names: ['context.stage'] }, (e) => events.push(e.data));
                await context.fit(
                    input(messages, {
                        config: configuration({ keepRecentTurns: 2 }),
                        description: description({ maxInputTokens: 4000 }),
                        artifacts: { directory },
                    }),
                );
                expect(complete).not.toHaveBeenCalled();
                const marker = JSON.parse(messages[2]!.content) as { artifact: string; bytes: number; preview: string };
                expect(marker.bytes).toBe(15000);
                expect(marker.preview).toBe(content.slice(0, 512));
                expect(await readFile(marker.artifact, 'utf8')).toBe(content);
                expect(messages[2]!.call).toBe('call-1');
                expect(stage(events)).toEqual(['l2']);
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        });

        test('archives the original tool result instead of shrinking it when both stages apply', async () => {
            const directory = await mkdtemp(join(tmpdir(), 'flyflor-context-'));
            try {
                const content = 'w'.repeat(30000);
                const messages: Message[] = [
                    { role: 'user', content: 'old turn' },
                    { role: 'assistant', content: '', calls: [{ id: 'call-1', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'call-1', content },
                    { role: 'assistant', content: 'done' },
                    { role: 'user', content: 'recent turn' },
                    { role: 'assistant', content: 'ok' },
                    { role: 'user', content: 'current' },
                ];
                const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
                const events: unknown[] = [];
                context.events.subscribe({ names: ['context.stage'] }, (e) => events.push(e.data));
                await context.fit(
                    input(messages, {
                        config: configuration({ keepRecentTurns: 2 }),
                        description: description({ maxInputTokens: 4000 }),
                        artifacts: { directory },
                    }),
                );
                expect(complete).not.toHaveBeenCalled();
                const marker = JSON.parse(messages[2]!.content) as { artifact: string; truncated?: boolean };
                expect(marker.artifact).toBeDefined();
                expect(marker.truncated).toBeUndefined();
                expect(await readFile(marker.artifact, 'utf8')).toBe(content);
                expect(stage(events)).toEqual(['l2']);
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        });

        test('summarizes an old complete segment through the summary prompt', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'old question' },
                { role: 'assistant', content: 'A'.repeat(10000) },
                { role: 'user', content: 'current' },
            ];

            const events: unknown[] = [];
            context.events.subscribe({ names: ['context.stage'] }, (e) => events.push(e.data));
            const complete = spyOn(context.model, 'complete').mockImplementation(
                async (_config, request, _onText, signal, known) => {
                    expect(request.tools).toEqual([]);
                    expect(request.system).toBe(SUMMARY);
                    expect(request.messages).toHaveLength(1);
                    expect(JSON.parse(request.messages[0]!.content)).toEqual(messages.slice(0, 2));
                    expect(known?.maxOutputTokens).toBe(512);
                    expect(signal).toBeDefined();
                    return answer('{"goals":["ship"],"facts":["old answer"]}');
                },
            );
            await context.fit(
                input(messages, {
                    description: description({ maxInputTokens: 4000, maxOutputTokens: 512 }),
                }),
            );
            expect(complete).toHaveBeenCalledTimes(1);

            expect(messages).toHaveLength(2);
            expect(messages[1]).toEqual({ role: 'user', content: 'current' });
            expect(JSON.parse(messages[0]!.content).historySummary).toEqual({ goals: ['ship'], facts: ['old answer'] });
            expect(stage(events)).toEqual(['l3']);
        });

        test('loads separate summary capabilities once per compaction without carrying over primary overrides', async () => {
            const config = configuration({ triggerRatio: 0.1, targetRatio: 0.05, summaryMaxTokens: 512 });
            config.model = {
                ...config.model,
                contextWindow: 1_000_000,
                maxInputTokens: 800_000,
                maxOutputTokens: 8192,
                modalities: ['text'],
            };
            config.summarizer.model = 'small';
            const request = spyOn(context.model, 'describe').mockImplementation(async (model, signal, scope) => {
                expect(model.id).toBe('small');
                expect(model.apiKey).toBe(config.model.apiKey);
                expect(model.contextWindow).toBeUndefined();
                expect(model.maxOutputTokens).toBeUndefined();
                expect(model.maxInputTokens).toBeUndefined();
                expect(model.modalities).toBeUndefined();
                expect(signal).toBeDefined();
                expect(scope?.span).toBeDefined();
                return description({ id: 'small', contextWindow: 2400, maxInputTokens: 5000, maxOutputTokens: 160 });
            });
            const complete = spyOn(context.model, 'complete').mockImplementation(
                async (model, body, _text, _signal, known) => {
                    expect(model.id).toBe('small');
                    expect(known?.id).toBe('small');
                    expect(known?.maxOutputTokens).toBe(160);
                    expect(body.tools).toEqual([]);
                    expect(body.messages[0]!.content).not.toContain('too large');
                    return answer('saved');
                },
            );
            const messages: Message[] = [
                { role: 'user', content: 'too large' },
                { role: 'assistant', content: 'A'.repeat(7500) },
                { role: 'user', content: 'second' },
                { role: 'assistant', content: 'B'.repeat(2000) },
                { role: 'user', content: 'third' },
                { role: 'assistant', content: 'C'.repeat(2000) },
                { role: 'user', content: 'now' },
            ];
            const setup = { config, description: description({ maxInputTokens: 8000 }), calibration: { ratio: 6 } };
            await context.fit(input([{ role: 'user', content: 'small' }], setup));
            expect(request).not.toHaveBeenCalled();
            await context.fit(input(messages, setup));
            expect(request).toHaveBeenCalledTimes(1);
            expect(complete).toHaveBeenCalledTimes(2);
            expect(messages[0]?.content).toBe('too large');
            expect(messages.filter((m) => m.memory === 'summary')).toHaveLength(2);
            expect(context.events.snapshot().find((e) => e.name === 'context.summarizer')?.data).toEqual({
                model: 'small',
                limit: 2240,
                outputLimit: 160,
            });
        });

        test('cancels separate summarizer discovery before generation and preserves uncommitted messages', async () => {
            const config = configuration();
            config.summarizer.model = 'small';
            const messages: Message[] = [
                { role: 'user', content: 'then' },
                { role: 'assistant', content: 'x'.repeat(10000) },
                { role: 'user', content: 'now' },
            ];
            const snapshot = structuredClone(messages);
            const controller = new AbortController();
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            spyOn(context.model, 'describe').mockImplementation(async (_model, signal) => {
                expect(signal).toBe(controller.signal);
                controller.abort();
                return description();
            });
            await expect(
                context.fit(
                    input(messages, {
                        config,
                        description: description({ maxInputTokens: 4000 }),
                        signal: controller.signal,
                    }),
                ),
            ).rejects.toThrow();
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toEqual(snapshot);
            expect(
                context.events
                    .snapshot()
                    .slice(-2)
                    .map((e) => e.name),
            ).toEqual(['context.rollback', 'context.compact.cancelled']);
        });
        test('rolls the staged copy back when the summary model fails', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'old question' },
                { role: 'assistant', content: 'A'.repeat(10000) },
                { role: 'user', content: 'current' },
            ];
            const original = messages[0]!;
            const snapshot = structuredClone(messages);
            spyOn(context.model, 'complete').mockRejectedValue(new Error('offline summary failure'));
            await expect(
                context.fit(input(messages, { description: description({ maxInputTokens: 4000 }) })),
            ).rejects.toThrow('offline summary failure');
            expect(messages).toEqual(snapshot);
            expect(messages[0]).toBe(original);
        });

        test('does not write back when the signal aborts during summarization', async () => {
            const controller = new AbortController();
            const messages: Message[] = [
                { role: 'user', content: 'old question' },
                { role: 'assistant', content: 'A'.repeat(10000) },
                { role: 'user', content: 'current' },
            ];
            const snapshot = structuredClone(messages);
            spyOn(context.model, 'complete').mockImplementation(async () => {
                controller.abort(new Error('cancelled summary'));
                return answer('{"facts":["x"]}');
            });
            await expect(
                context.fit(
                    input(messages, {
                        description: description({ maxInputTokens: 4000 }),
                        signal: controller.signal,
                    }),
                ),
            ).rejects.toThrow('cancelled summary');
            expect(messages).toEqual(snapshot);
        });

        test('folds the oldest summaries once more than four history summaries exist', async () => {
            const summaries: Message[] = Array.from({ length: 5 }, (_value, index) => ({
                role: 'user' as const,
                memory: 'summary',
                content: JSON.stringify({ historySummary: { summary: 'summary-' + index } }),
            }));
            const messages: Message[] = [
                { role: 'user', content: 'first question' },
                {
                    role: 'assistant',
                    content: 'a longer answer with sufficient details to compress into a concise summary',
                },
                ...summaries,
                {
                    role: 'assistant',
                    content: 'Z'.repeat(10000),
                    calls: [{ id: 'call-1', name: 'exec', arguments: '{}' }],
                },
                { role: 'user', content: 'current' },
            ];

            const events: unknown[] = [];
            context.events.subscribe({ names: ['context.stage'] }, (e) => events.push(e.data));
            let invocations = 0;
            const complete = spyOn(context.model, 'complete').mockImplementation(async (_config, request) => {
                invocations += 1;
                if (invocations === 1) {
                    expect(JSON.parse(request.messages[0]!.content)).toEqual([
                        { role: 'user', content: 'first question' },
                        {
                            role: 'assistant',
                            content: 'a longer answer with sufficient details to compress into a concise summary',
                        },
                    ]);
                    return answer('{"summary":"collapsed old turns"}');
                }
                const merged = JSON.parse(request.messages[0]!.content) as Message[];
                expect(merged).toHaveLength(4);
                expect(merged.every((item) => item.content.includes('historySummary'))).toBe(true);
                return answer('Merged memo');
            });
            await context.fit(
                input(messages, {
                    config: configuration({ keepRecentTurns: 1 }),
                    description: description({ maxInputTokens: 4000, maxOutputTokens: 512 }),
                }),
            );
            expect(complete).toHaveBeenCalledTimes(2);

            expect(JSON.parse(messages[0]!.content)).toEqual({ historyMemo: 'Merged memo' });
            expect(messages.filter((message) => message.content.includes('historySummary'))).toHaveLength(2);
            expect(stage(events)).toEqual(['l3', 'l4']);
        });

        test('retains only verifiable excerpts and preserves their order through two lossy folds', async () => {
            const items = ['Yarrow', '柳树', '星河', 'cedar', 'rain', 'bell', 'yuzu', 'dawn'];
            const key = 'synthetic-key-for-context';
            context.events.privacy.add(key);
            const messages: Message[] = [];
            const complete = spyOn(context.model, 'complete').mockImplementation(async (_, request) => {
                const source = JSON.parse(request.messages[0]!.content) as Message[];
                if (source[0]!.memory) return answer('{"summary":"A compact group","retain":["fiction"]}');
                const label = source[0]!.content.split('\n')[0]!;
                return answer(
                    JSON.stringify({ summary: 'A project decision', retain: [label, 'fiction', key, label] }),
                );
            });
            for (const [i, item] of items.entries()) {
                messages.push(
                    { role: 'user', content: item + '\n' + key + '\n' + 'f'.repeat(4200) },
                    { role: 'assistant', content: 'done' },
                );
                const working = [...messages, { role: 'user' as const, content: 'next' }];
                await context.fit(
                    input(working, {
                        config: configuration({ triggerRatio: 0.04, targetRatio: 0.01 }),
                        description: description({ maxInputTokens: 8000 }),
                    }),
                );
                messages.splice(0, messages.length, ...working.slice(0, -1));
                const exact = messages.flatMap((m) => {
                    const parsed = JSON.parse(m.content);
                    return (parsed.historySummary ?? parsed.historyMemo).retain;
                });
                expect(exact).toEqual(items.slice(0, i + 1));
                expect(JSON.stringify(messages)).not.toContain(key);
            }
            expect(complete).toHaveBeenCalledTimes(10);
            const memory = context.events
                .snapshot()
                .filter((e) => e.name === 'context.memory')
                .filter((e) => e.data.folded);
            expect(memory.map((e) => e.data.count)).toEqual([4, 7]);
            expect(JSON.stringify(context.events.snapshot())).not.toContain('Yarrow');
        });

        test('never moves unrelated summaries across a live user message or a pinned image', async () => {
            const past: Message[] = Array.from({ length: 6 }, (_, i) => ({
                role: 'user',
                memory: 'summary',
                content: JSON.stringify({ historySummary: { summary: 'step-' + i + 'x'.repeat(350) } }),
            }));
            past.splice(
                3,
                0,
                { role: 'user', content: 'pinned', images: [{ mediaType: 'image/png', data: 'YWJj' }] },
                { role: 'assistant', content: 'seen' },
            );
            const snapshot = structuredClone(past);
            const complete = spyOn(context.model, 'complete').mockImplementation(async () => answer('collapsed'));
            await context.fit(
                input(past, {
                    config: configuration({ triggerRatio: 0.3, targetRatio: 0.1 }),
                    description: description({ maxInputTokens: 5000 }),
                }),
            );
            expect(complete).not.toHaveBeenCalled();
            expect(past).toEqual(snapshot);
        });

        test('never summarizes image attachments or an open tool group', async () => {
            const image: Message = {
                role: 'user',
                content: 'attachment',
                images: [{ mediaType: 'image/png', data: 'YWJj' }],
            };
            const messages: Message[] = [
                image,
                { role: 'assistant', content: 'seen' },
                { role: 'user', content: 'before' },
                {
                    role: 'assistant',
                    content: 'C'.repeat(16000),
                    calls: [{ id: 'pending', name: 'exec', arguments: '{}' }],
                },
                { role: 'tool', call: 'pending', content: 'result' },
                { role: 'user', content: 'current' },
            ];
            const snapshot = structuredClone(messages);
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            await context.fit(input(messages, { description: description({ maxInputTokens: 8000 }) }));
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toEqual(snapshot);
            expect(messages[0]).toBe(image);
        });

        test('observe() calibrates the estimate and changes the trigger decision', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'question' },
                { role: 'assistant', content: 'A'.repeat(1200) },
                { role: 'user', content: 'current' },
            ];
            const complete = spyOn(context.model, 'complete').mockResolvedValue(answer('{"facts":["x"]}'));
            const first = input(messages);
            await context.fit(first);
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toHaveLength(3);
            // Lower the observed bytes-per-token so the same history now exceeds the waterline.
            for (let round = 0; round < 3; round += 1) context.observe(calibration, 1000, 1_000_000, false, {});
            await context.fit(input(messages));
            expect(complete).toHaveBeenCalledTimes(1);
            expect(messages).toHaveLength(2);
            expect(JSON.parse(messages[0]!.content).historySummary).toBeDefined();
        });

        test('observe() ignores visual observations when calibrating compaction', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'question' },
                { role: 'assistant', content: 'A'.repeat(1200) },
                { role: 'user', content: 'current' },
            ];
            const complete = spyOn(context.model, 'complete').mockResolvedValue(answer('{"facts":["x"]}'));
            for (let round = 0; round < 3; round += 1) context.observe(calibration, 1000, 1_000_000, true, {});
            await context.fit(input(messages));
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toHaveLength(3);
            for (let round = 0; round < 3; round += 1) context.observe(calibration, 1000, 1_000_000, false, {});
            await context.fit(input(messages));
            expect(complete).toHaveBeenCalledTimes(1);
            expect(messages).toHaveLength(2);
            expect(JSON.parse(messages[0]!.content).historySummary).toBeDefined();
        });

        test('honors the configured trigger and target ratios', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'question' },
                { role: 'assistant', content: 'A'.repeat(2400) },
                { role: 'user', content: 'current' },
            ];
            const complete = spyOn(context.model, 'complete').mockResolvedValue(answer('{"facts":["x"]}'));
            await context.fit(input(messages, { config: configuration({ triggerRatio: 0.95, targetRatio: 0.6 }) }));
            expect(complete).not.toHaveBeenCalled();
            await context.fit(input(messages, { config: configuration({ triggerRatio: 0.8, targetRatio: 0.6 }) }));
            expect(complete).toHaveBeenCalledTimes(1);
            expect(JSON.parse(messages[0]!.content).historySummary).toBeDefined();
        });

        test('fails when pinned messages alone exceed the waterline', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'attachment', images: [{ mediaType: 'image/png', data: 'YWJj' }] },
                { role: 'assistant', content: 'seen' },
                { role: 'user', content: 'before' },
                {
                    role: 'assistant',
                    content: 'C'.repeat(23000),
                    calls: [{ id: 'pending', name: 'exec', arguments: '{}' }],
                },
                { role: 'tool', call: 'pending', content: 'result' },
                { role: 'user', content: 'current' },
            ];
            const snapshot = structuredClone(messages);
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            await expect(
                context.fit(input(messages, { description: description({ maxInputTokens: 8000 }) })),
            ).rejects.toThrow('Pinned context exceeds input budget');
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toEqual(snapshot);
        });

        test('compacts only finished exchanges before the most recent result in a long turn', async () => {
            const calls = (id: string) => ({ id, name: 'exec', arguments: '{}' });
            const messages: Message[] = [
                { role: 'user', content: 'current' },
                { role: 'assistant', content: '', calls: [calls('a'), calls('b')] },
                { role: 'tool', call: 'a', content: 'a'.repeat(900) },
                { role: 'tool', call: 'b', content: 'b'.repeat(900) },
                { role: 'assistant', content: '', calls: [calls('c')] },
                { role: 'tool', call: 'c', content: 'c'.repeat(550) },
            ];
            const recent = messages.slice(-2);
            const complete = spyOn(context.model, 'complete').mockResolvedValue(answer('preserved work'));
            await context.fit(input(messages));
            expect(complete).toHaveBeenCalledTimes(1);
            expect(messages[0]!.content).toBe('current');
            expect(messages[1]!.content).toContain('preserved work');
            expect(messages.slice(-2)).toEqual(recent);
            expect(context.events.snapshot().filter((e) => e.name === 'context.exchange.finished')).toHaveLength(1);
        });
        test('archives a complete early exchange that cannot fit into a summary request, even in the first turn', async () => {
            const directory = await mkdtemp(join(tmpdir(), 'flyflor-exchange-'));
            try {
                const original = '原始记录'.repeat(1100);
                const messages: Message[] = [
                    { role: 'user', content: 'long task' },
                    { role: 'assistant', content: '', calls: [{ id: 'first', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'first', content: original },
                    { role: 'assistant', content: '', calls: [{ id: 'last', name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: 'last', content: 'x'.repeat(400) },
                ];
                const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
                await context.fit(
                    input(messages, {
                        config: configuration({ archiveThreshold: 100, toolResultLimit: 256, keepRecentTurns: 0 }),
                        artifacts: { directory },
                    }),
                );
                const archived = JSON.parse(messages[2]!.content);
                expect(await readFile(archived.artifact, 'utf8')).toBe(original);
                expect(archived.preview).not.toContain('\uFFFD');
                expect(messages[4]!.content).toBe('x'.repeat(400));
                expect(messages[4]!.archived).toBeUndefined();
                expect(complete).not.toHaveBeenCalled();
                expect(context.events.snapshot().filter((e) => e.name === 'context.archive.finished')).toHaveLength(1);
            } finally {
                await rm(directory, { recursive: true, force: true });
            }
        });
        function grouped(lengths: number[]) {
            const messages: Message[] = [{ role: 'user', content: 'preserve the original request' }];
            for (const [index, length] of lengths.entries()) {
                const id = 'tool' + index;
                messages.push(
                    { role: 'assistant', content: '', calls: [{ id, name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: id, content: String(index).repeat(length) },
                );
            }
            return messages;
        }

        test('bypasses an oversized atomic group while summarizing subsequent exchanges in place', async () => {
            const messages = grouped([3600, 1600, 1600, 150]);
            messages[1]!.calls!.push({ id: 'paired', name: 'exec', arguments: '{}' });
            messages.splice(3, 0, { role: 'tool', call: 'paired', content: 'also pinned' });
            const before = structuredClone(messages);
            const config = configuration({ summaryMaxTokens: 100 });
            config.summarizer.model = 'smaller';
            const describe = spyOn(context.model, 'describe').mockResolvedValue(
                description({ id: 'smaller', contextWindow: 1100 }),
            );
            const seen: string[][] = [];
            spyOn(context.model, 'complete').mockImplementation(async (_model, body) => {
                const source = JSON.parse(body.messages[0]!.content) as Message[];
                seen.push(source.filter((item) => item.role === 'tool').map((item) => item.call!));
                return answer('summary ' + seen.length);
            });
            await context.fit(input(messages, { config, description: description({ maxInputTokens: 2250 }) }));
            expect(describe).toHaveBeenCalledTimes(1);
            expect(seen).toEqual([['tool1'], ['tool2']]);
            expect(messages.slice(0, 4)).toEqual(before.slice(0, 4));
            expect(messages.slice(4, 6).map((item) => item.memory)).toEqual(['exchange', 'exchange']);
            expect(messages.slice(-2)).toEqual(before.slice(-2));
            const events = context.events.snapshot();
            const skipped = events.filter((event) => event.name === 'context.skipped');
            expect(skipped).toHaveLength(1);
            expect(skipped[0]!.data).toEqual({ oversized: 1, unchanged: 0 });
            expect(skipped[0]!.layer).toBe('diagnostic');
            expect(skipped[0]!.span).toBe(events.find((e) => e.name === 'context.compact.started')!.span);
            expect(events.find((e) => e.name === 'context.stage')!.data.calls).toBe(2);
            expect(events.at(-1)?.name).toBe('context.compact.finished');
        });

        test('does not spend another call on unchanged tool groups or cross an existing summary', async () => {
            const messages = grouped([500, 500, 1550, 150]);
            const middle: Message = { role: 'user', memory: 'exchange', content: 'preserve this summary' };
            messages.splice(5, 0, middle);
            const before = structuredClone(messages);
            const seen: string[][] = [];
            spyOn(context.model, 'complete').mockImplementation(async (_model, body) => {
                const source = JSON.parse(body.messages[0]!.content) as Message[];
                seen.push(source.filter((item) => item.role === 'tool').map((item) => item.call!));
                return answer(seen.length === 1 ? 'x'.repeat(1700) : 'smaller');
            });
            await context.fit(input(messages));
            expect(seen).toEqual([['tool0', 'tool1'], ['tool2']]);
            expect(messages.slice(0, 6)).toEqual(before.slice(0, 6));
            expect(messages[5]).toBe(middle);
            expect(messages[6]?.memory).toBe('exchange');
            expect(messages.slice(-2)).toEqual(before.slice(-2));
            expect(context.events.snapshot().find((e) => e.name === 'context.skipped')?.data).toEqual({
                oversized: 0,
                unchanged: 2,
            });
        });

        test('reports skipped groups once even when the later exchange is cancelled', async () => {
            const messages = grouped([3400, 1600, 80]);
            const before = structuredClone(messages);
            const controller = new AbortController();
            const config = configuration({ summaryMaxTokens: 100 });
            config.summarizer.model = 'smaller';
            spyOn(context.model, 'describe').mockResolvedValue(description({ id: 'smaller' }));
            const complete = spyOn(context.model, 'complete').mockImplementation(async () => {
                controller.abort();
                return answer('discard');
            });
            await expect(
                context.fit(
                    input(messages, {
                        config,
                        signal: controller.signal,
                        description: description({ maxInputTokens: 1900 }),
                    }),
                ),
            ).rejects.toThrow();
            expect(complete).toHaveBeenCalledTimes(1);
            expect(messages).toEqual(before);
            expect(
                context.events
                    .snapshot()
                    .slice(-4)
                    .map((event) => event.name),
            ).toEqual([
                'context.exchange.cancelled',
                'context.skipped',
                'context.rollback',
                'context.compact.cancelled',
            ]);
        });

        test('a failure in a later exchange summary rolls back earlier replacements in the same turn', async () => {
            const messages: Message[] = [{ role: 'user', content: 'retain this request' }];
            for (const id of ['one', 'two', 'latest']) {
                messages.push(
                    { role: 'assistant', content: '', calls: [{ id, name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: id, content: id === 'latest' ? 'last' : 'z'.repeat(1600) },
                );
            }
            const original = structuredClone(messages);
            spyOn(context.model, 'complete')
                .mockResolvedValueOnce(answer('memo'))
                .mockRejectedValueOnce(new Error('summary disconnected'));
            await expect(context.fit(input(messages))).rejects.toThrow('summary disconnected');
            expect(messages).toEqual(original);
            expect(
                context.events
                    .snapshot()
                    .filter(
                        (e) =>
                            e.name.startsWith('context.exchange.') ||
                            e.name === 'context.rollback' ||
                            e.name === 'context.compact.failed',
                    )
                    .map((e) => e.name),
            ).toEqual([
                'context.exchange.started',
                'context.exchange.finished',
                'context.exchange.started',
                'context.exchange.failed',
                'context.rollback',
                'context.compact.failed',
            ]);
        });
        test('partial and mismatched results are kept with their calls', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'current' },
                { role: 'assistant', content: 'a'.repeat(2470), calls: [{ name: 'exec', id: 'x', arguments: '{}' }] },
                { role: 'tool', call: 'y', content: 'unexpected' },
            ];
            const snapshot = structuredClone(messages);
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            await context.fit(input(messages));
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toEqual(snapshot);
        });
        test('a summary that cannot shrink the segment does not spin or replace it', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'old' },
                { role: 'assistant', content: 'a'.repeat(2450) },
                { role: 'user', content: 'recent' },
            ];
            const snapshot = structuredClone(messages);
            const complete = spyOn(context.model, 'complete').mockResolvedValue(answer('b'.repeat(2700)));
            await context.fit(input(messages));
            expect(messages).toEqual(snapshot);
            expect(complete).toHaveBeenCalledTimes(1);
        });

        test('does not treat JSON supplied by the user as an internal memory marker', async () => {
            const messages: Message[] = Array.from({ length: 6 }, () => ({
                role: 'user',
                content: JSON.stringify({ historySummary: { text: 'hello' } }),
            }));
            messages.push({ role: 'user', content: 'x'.repeat(2200) });
            const snapshot = structuredClone(messages);
            const complete = spyOn(context.model, 'complete').mockImplementation(rejected());
            await context.fit(input(messages));
            expect(complete).not.toHaveBeenCalled();
            expect(messages).toEqual(snapshot);
        });
        test('L1 budgets UTF-8 bytes and avoids partial emoji in preview and tail', async () => {
            const messages: Message[] = [
                { role: 'user', content: 'review' },
                { role: 'assistant', content: '', calls: [{ id: 'c', name: 'exec', arguments: '{}' }] },
                { role: 'tool', call: 'c', content: '💡中文'.repeat(1400) },
            ];
            await context.fit(input(messages, { config: configuration({ toolResultLimit: 256 }) }));
            const marker = JSON.parse(messages[2]!.content);
            expect(marker.truncated).toBe(true);
            expect(Buffer.byteLength(marker.preview)).toBeLessThanOrEqual(460);
            expect(Buffer.byteLength(marker.tail)).toBeLessThanOrEqual(153);
            expect(marker.preview + marker.tail).not.toContain('\ufffd');
        });
        test('can compact several complete groups in a single turn when one summary cannot hold all groups', async () => {
            const messages: Message[] = [{ role: 'user', content: 'keep this user request' }];
            for (const id of ['one', 'two', 'latest']) {
                messages.push(
                    { role: 'assistant', content: '', calls: [{ id, name: 'exec', arguments: '{}' }] },
                    { role: 'tool', call: id, content: id === 'latest' ? 'last' : 'x'.repeat(1600) },
                );
            }
            const complete = spyOn(context.model, 'complete').mockResolvedValue(answer('memo'));
            await context.fit(input(messages));
            expect(complete).toHaveBeenCalledTimes(2);
            expect(messages.filter((m) => m.memory === 'exchange')).toHaveLength(2);
            expect(messages[0]!.content).toBe('keep this user request');
            expect(messages.at(-1)!.content).toBe('last');
        });
    });
});
