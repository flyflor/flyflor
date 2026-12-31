import { beforeAll, beforeEach, afterEach, afterAll, expect, test, describe } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { Mock } from '../../example/mock';
import { Client } from '../../example/connection';
import { Launcher } from '../../example/launcher';
import type { KernelEvent } from '../../docs/protocol/types';

describe('Agent on the public wire', () => {
    let mock: Mock, kernel: Launcher, client: Client, others: Client[], events: KernelEvent[];
    // Share only the executable and mock endpoint. A new connection owns every test's session.
    beforeAll(async () => {
        mock = await Mock.create();
        await Bun.write(join(mock.cwd, 'tsconfig.json'), Bun.file('tsconfig.json'));
        kernel = await Launcher.start([process.execPath, resolve('app.ts')], { root: mock.root, cwd: mock.cwd });
    });
    beforeEach(async () => {
        events = [];
        others = [];
        mock.calls.length = 0;
        mock.handler = () => mock.answer('Ready');
        await mock.configure();
        await writeFile(join(mock.cwd, 'AGENTS.md'), 'ROOT_GUIDE');
        client = await Client.connect(kernel.info, (e) => events.push(e));
        await client.subscribe({ layers: ['business', 'diagnostic'] });
    });
    afterEach(async () => {
        await Promise.all([client?.dispose(), ...(others ?? []).map((c) => c.dispose())]);
    });
    afterAll(async () => {
        try {
            await kernel?.dispose();
        } finally {
            await mock?.dispose();
        }
    });
    test('exceeds former loop and shared budgets and accounts for main and child calls', async () => {
        let main = 0,
            child = 0;
        mock.handler = (input) => {
            if (input.tools?.length === 1) {
                child++;
                return child <= 10 ? mock.tool('exec', { cwd: '.' }, 'child-' + child) : mock.answer('child done');
            }
            main++;
            if (main === 1) return mock.tool('cluster', { tasks: ['one'] }, 'batch');
            if (main <= 23) return mock.tool('exec', { cwd: '.' }, 'step-' + main);
            return mock.answer('finished');
        };
        const result = await client.call('chat.start', { text: 'long' });
        expect([main, child, result.usage.calls]).toEqual([24, 11, 35]);
        expect(result.text).toBe('finished');
        expect(
            events
                .filter((e) => e.name === 'agent.text.delta')
                .map((e) => e.data.text)
                .join(''),
        ).toBe('finished');
        expect(events.filter((e) => e.name === 'model.call.finished')).toHaveLength(35);
    });
    test('branches have independent directories, input ordering, separate history and only exec', async () => {
        const gate = Promise.withResolvers<void>();
        let taskCount = 0,
            peak = 0;
        await mock.configure({ agents: { concurrency: 2 } });
        mock.handler = async (input) => {
            const { messages, tools } = input,
                last = messages.at(-1)!;
            if (tools?.length === 2) {
                if (last.role === 'user') return mock.tool('cluster', { tasks: ['one', 'two', 'three'] }, 'batch');
                return mock.answer('complete');
            }
            if (last.role === 'tool') return mock.answer(messages[1]!.content + ' summary');
            taskCount++;
            peak = Math.max(peak, taskCount);
            if (taskCount === 2) gate.resolve();
            await gate.promise;
            taskCount--;
            if (last.content === 'two') return mock.tool('cluster', { tasks: ['nested'] }, 'forbidden');
            return mock.tool('exec', { cwd: last.content === 'one' ? 'part' : '.' });
        };
        const output = await client.call('chat.start', { text: 'dispatch' });
        expect(output.cwd).toBe(await realpath(mock.cwd));
        expect(peak).toBe(2);
        const childCalls = mock.calls.filter((m) => m.tools?.length === 1);
        expect(childCalls.every((m) => m.tools![0]!.function.name === 'exec')).toBe(true);
        expect(childCalls.some((m) => m.messages.at(-1)?.content.includes('Unavailable tool'))).toBe(true);
        const after = childCalls.filter((m) => m.messages.at(-1)?.role === 'tool');
        expect(after.find((m) => m.messages[1]?.content === 'one')!.messages[0]!.content).toContain('PART_GUIDE');
        expect(after.find((m) => m.messages[1]?.content === 'three')!.messages[0]!.content).not.toContain('PART_GUIDE');
        const results = JSON.parse(mock.calls.at(-1)!.messages.at(-1)!.content);
        expect(results.map((item: { task: string }) => item.task)).toEqual(['one', 'two', 'three']);
        expect(events.filter((e) => e.name === 'agent.child.finished')).toHaveLength(3);
        expect(new Set(events.filter((e) => e.name === 'agent.child.started').map((e) => e.agent)).size).toBe(3);
    });
    test('one failed child does not discard sibling observations', async () => {
        mock.handler = (input) => {
            const last = input.messages.at(-1)!;
            if (input.tools?.length === 1)
                return last.content === 'second' ? mock.stream(['incomplete'], false) : mock.answer('passed');
            return last.role === 'user' ? mock.tool('cluster', { tasks: ['first', 'second'] }) : mock.answer('noted');
        };
        await client.call('chat.start', { text: 'check' });
        const result = JSON.parse(mock.calls.at(-1)!.messages.at(-1)!.content);
        expect(result[0].summary).toBe('passed');
        expect(result[1].error).toContain('completion');
        expect(events.filter((e) => e.name === 'agent.child.failed')).toHaveLength(1);
    });
    test('keeps completed usage when a child subsequently loses its model stream', async () => {
        mock.handler = (input) => {
            const last = input.messages.at(-1)!;
            if (input.tools?.length === 1) {
                if (last.role === 'tool') return mock.stream(['broken'], false);
                return last.content === 'second' ? mock.tool('exec', { cwd: '.' }, 'go') : mock.answer('passed');
            }
            return last.role === 'user'
                ? mock.tool('cluster', { tasks: ['first', 'second'] })
                : mock.answer('complete');
        };
        const answer = await client.call('chat.start', { text: 'dispatch' });
        const results = JSON.parse(mock.calls.at(-1)!.messages.at(-1)!.content);
        expect(results[0].summary).toBe('passed');
        expect(results[1].error).toContain('completion');
        expect(results[1].usage).toEqual({ calls: 1, input: 50, output: 4, unknown: 0 });
        expect(answer.usage).toEqual({ calls: 4, input: 220, output: 14, unknown: 0 });
        expect(events.filter((e) => e.name === 'agent.child.failed')).toHaveLength(1);
        const partial = events.find((e) => e.name === 'agent.child.partial')!;
        expect(partial.data).toEqual(results[1].usage);
        expect(
            events.filter((e) => e.span === partial.span && e.name.startsWith('agent.child.')).map((e) => e.name),
        ).toEqual(['agent.child.started', 'agent.child.partial', 'agent.child.failed']);
        expect(
            events.some((e) => e.name === 'cluster.run.finished' && e.span === partial.parent && e.data.errors === 1),
        ).toBe(true);
    });
    test('a truncated child reports usage without executing its incomplete tool call', async () => {
        mock.handler = ({ messages, tools }) =>
            tools?.length === 1
                ? mock.tool('exec', { cwd: 'part' }, 'bad', 'length')
                : messages.at(-1)!.role === 'user'
                  ? mock.tool('cluster', { tasks: ['only'] })
                  : mock.answer('noted');
        const r = await client.call('chat.start', { text: 'truncate' });
        expect(r.usage).toEqual({ calls: 3, input: 160, output: 11, unknown: 0 });
        expect(events.some((e) => e.name === 'exec.run.started' || e.name === 'project.change.started')).toBe(false);
        const bad = JSON.parse(mock.calls.at(-1)!.messages.at(-1)!.content)[0];
        expect(bad.error).toContain('output limit');
        expect(bad.usage).toEqual({ calls: 1, input: 50, output: 4, unknown: 0 });
        expect(events.filter((e) => e.name === 'agent.child.partial').map((e) => e.data)).toEqual([bad.usage]);
    });
    test('keeps a valid, UTF-8 safe entry for every child when the combined batch exceeds the model limit', async () => {
        const tasks = Array.from({ length: 8 }, (_, i) => 'item ' + i);
        mock.handler = ({ messages, tools }) => {
            const last = messages.at(-1)!;
            if (tools?.length === 1) return mock.answer(last.content + ' ' + '🍀'.repeat(5000));
            return last.role === 'user' ? mock.tool('cluster', { tasks }) : mock.answer('all');
        };
        const r = await client.call('chat.start', { text: 'large child batch' });
        const content = mock.calls.at(-1)!.messages.at(-1)!.content;
        expect(Buffer.byteLength(content)).toBeLessThanOrEqual(131072);
        const children = JSON.parse(content);
        expect(Array.isArray(children)).toBe(true);
        expect(children.map((item: { task: string }) => item.task)).toEqual(tasks);
        for (const [i, item] of children.entries()) {
            expect(item.summary.startsWith(tasks[i])).toBe(true);
            expect(item.summary.isWellFormed()).toBe(true);
            expect(item.summary).not.toContain('�');
            expect(item.truncated).toBe(true);
            expect(item.usage.calls).toBe(1);
        }
        expect(
            events.filter((e) => e.name === 'agent.child.finished').every((e) => e.data.summary.isWellFormed()),
        ).toBe(true);
        expect(events.find((e) => e.name === 'tool.call.finished')?.data.truncated).toBe(true);
        expect(events.find((e) => e.name === 'context.preview')?.data.retained).toBe(true);
        expect(events.filter((e) => e.name === 'agent.child.finished' && e.data.truncated)).toHaveLength(8);
        expect(r.usage.calls).toBe(10);
    });
    test('L2 keeps all eight outcomes after L1, including a failed child, and archives the intact batch', async () => {
        await mock.configure({
            context: { triggerRatio: 0.1, targetRatio: 0.09, toolResultLimit: 2048, archiveThreshold: 1024 },
        });
        const tasks = Array.from({ length: 8 }, (_, i) => 'agent-' + i);
        mock.handler = ({ messages, tools }) => {
            const last = messages.at(-1)!;
            if (tools?.length === 1)
                return last.content === tasks[5]
                    ? mock.stream(['partial'], false)
                    : mock.answer(last.content + '🍃'.repeat(1900) + '末尾');
            if (!tools?.length) return mock.answer('summary');
            if (last.role === 'user') return mock.tool('cluster', { tasks }, 'batch');
            if (last.tool_call_id === 'batch') return mock.tool('exec', { cwd: '.' }, 'recent');
            return mock.answer('checked');
        };
        const result = await client.call('chat.start', { text: 'two groups' });
        expect(result.text).toBe('checked');
        const notice = events.find((e) => e.name === 'context.batch')!;
        expect(notice.data.count).toBe(8);
        expect(notice.data.errors).toBe(1);
        expect(notice.data.previewBytes).toBeLessThanOrEqual(512);
        expect(events.filter((e) => e.span === notice.span).map((e) => e.name)).toEqual([
            'context.archive.started',
            'context.batch',
            'context.archive.finished',
        ]);
        expect(events.find((e) => e.name === 'context.preview')?.data.retained).toBe(true);
        const message = mock.calls.at(-1)!.messages.find((m) => m.tool_call_id === 'batch')!;
        const marker = JSON.parse(message.content);
        expect(Buffer.byteLength(JSON.stringify(marker.preview))).toBe(notice.data.previewBytes);
        const stored = await readFile(marker.artifact, 'utf8');
        expect(Buffer.byteLength(stored)).toBe(marker.bytes);
        const original = JSON.parse(stored);
        expect(original.map((row: { task: string }) => row.task)).toEqual(tasks);
        expect(marker.preview).toHaveLength(tasks.length);
        for (const [i, entry] of marker.preview.entries()) {
            if (i === 5) {
                expect(entry.error).toBeTruthy();
                expect(original[i].error.startsWith(entry.error)).toBe(true);
            } else {
                expect(entry.summary.startsWith(tasks[i])).toBe(true);
                expect(entry.summary.isWellFormed()).toBe(true);
                expect(original[i].summary.endsWith('末尾')).toBe(true);
            }
        }
    });
    test('concurrent child archives, summary failure and usage stay isolated on the public wire', async () => {
        const tasks = ['north', 'south'];
        const originals = tasks.map((label) => label + '-'.repeat(10_000) + label);
        for (const [index, label] of tasks.entries())
            await writeFile(join(mock.cwd, label + '.txt'), originals[index]!);
        await mock.configure({
            agents: { concurrency: 2 },
            context: { triggerRatio: 0.012, targetRatio: 0.008, toolResultLimit: 512, archiveThreshold: 512 },
        });
        const summaries: string[] = [];
        const both = Promise.withResolvers<void>();
        mock.handler = async ({ messages, tools }) => {
            const last = messages.at(-1)!;
            if (tools?.length === 2)
                return last.role === 'user' ? mock.tool('cluster', { tasks }, 'batch') : mock.answer('combined');
            if (tools?.length === 1) {
                if (last.role === 'user')
                    return mock.tool(
                        'exec',
                        { command: (process.platform === 'win32' ? 'type ' : 'cat ') + last.content + '.txt' },
                        'read',
                    );
                if (last.tool_call_id === 'read') return mock.tool('exec', { cwd: '.' }, 'recent');
                return mock.answer('north done');
            }
            summaries.push(last.content);
            if (summaries.length === 2) both.resolve();
            await both.promise;
            return last.content.includes('south.txt') ? mock.stream(['interrupted'], false) : mock.answer('north memo');
        };
        const result = await client.call('chat.start', { text: 'parallel compression' });
        expect(result.text).toBe('combined');
        expect(result.usage).toEqual({ calls: 8, input: 430, output: 29, unknown: 0 });
        expect(summaries).toHaveLength(2);
        const children = events.filter((e) => e.name === 'agent.child.started');
        expect(children).toHaveLength(2);
        const archives = new Set<string>();
        for (const child of children) {
            const { index, task } = child.data;
            const local = events.filter((e) => e.agent === child.agent);
            const file = local.find((e) => e.name === 'context.archive.finished')!.data.artifact;
            archives.add(file);
            expect(file).toContain(join(result.turn, child.agent!));
            expect(JSON.parse(await readFile(file, 'utf8')).stdout).toBe(originals[index]!);
            expect(local.filter((e) => e.name === 'context.preview' && e.data.retained)).toHaveLength(1);
            expect(local.filter((e) => e.name === 'model.call.started' && e.data.role === 'summary')).toHaveLength(1);
            const source = summaries.find((text) => text.includes(task + '.txt'))!;
            expect(source).not.toContain(tasks[1 - index]! + '.txt');
            expect(source).not.toContain('-'.repeat(1000));
            expect(local.some((e) => e.name === 'context.rollback')).toBe(index === 1);
            expect(local.some((e) => e.name === 'agent.child.failed')).toBe(index === 1);
            expect(local.some((e) => e.name === 'agent.child.finished')).toBe(index === 0);
        }
        expect(archives.size).toBe(2);
        const main = mock.calls.at(-1)!.messages.at(-1)!;
        const observed = JSON.parse(main.content);
        expect(observed[0]).toMatchObject({ task: 'north', summary: 'north done', usage: { calls: 4 } });
        expect(observed[1]).toMatchObject({ task: 'south', usage: { calls: 2 } });
        expect(observed[1].error).toBeTruthy();
        expect(main.content).not.toContain('north memo');
        expect((await client.call('chat.history', {})).messages.map((m) => m.content)).toEqual([
            'parallel compression',
            'combined',
        ]);
        const replay = await client.replay(0, undefined, { turn: result.turn, layers: ['business', 'diagnostic'] }, 7);
        expect(replay.events.map((e) => e.id)).toEqual(events.filter((e) => e.turn === result.turn).map((e) => e.id));
    });
    test('cancels queued and running children with one terminal per span, no cross-connection access', async () => {
        const ready = Promise.withResolvers<void>();
        const other = await Client.connect(kernel.info);
        others.push(other);
        await mock.configure({ agents: { concurrency: 1 } });
        mock.handler = (input) => {
            if (input.tools?.length === 1) {
                if (input.messages.at(-1)?.role === 'user') return mock.tool('exec', { cwd: '.' });
                ready.resolve();
                return mock.streamPending();
            }
            return mock.tool('cluster', { tasks: ['a', 'b', 'c'] });
        };
        const pending = client.call('chat.start', { text: 'test' });
        const terminated = pending.then(
            () => null,
            (error) => error,
        );
        await ready.promise;
        expect((await other.call('chat.cancel', {})).cancelled).toBe(false);
        expect((await other.call('chat.history', {})).messages).toEqual([]);
        await expect(client.call('chat.reset', {})).rejects.toMatchObject({ code: 'TURN_ACTIVE' });
        await expect(client.call('chat.start', { text: 'duplicate' })).rejects.toMatchObject({ code: 'TURN_ACTIVE' });
        expect((await client.call('chat.cancel', {})).cancelled).toBe(true);
        expect(await terminated).toMatchObject({ code: 'CANCELLED' });
        expect((await client.call('chat.history', {})).messages).toEqual([]);
        expect(events.filter((e) => e.name === 'agent.child.cancelled')).toHaveLength(3);
        const partial = events.filter((e) => e.name === 'agent.child.partial');
        expect(partial).toHaveLength(1);
        expect(partial[0]!.data).toEqual({ calls: 1, input: 50, output: 4, unknown: 0 });
        expect(
            events.some(
                (e) => e.name === 'agent.child.cancelled' && e.id > partial[0]!.id && e.span === partial[0]!.span,
            ),
        ).toBe(true);
        expect(events.filter((e) => e.name === 'cluster.assigned')).toHaveLength(1);
        expect(events.filter((e) => e.name === 'cluster.run.cancelled')).toHaveLength(1);
        expect(events.filter((e) => e.name === 'agent.turn.cancelled')).toHaveLength(1);
        const closed = events.filter((e) => e.name.endsWith('.cancelled')).map((e) => e.span);
        expect(new Set(closed).size).toBe(closed.length);
    });
    test('one-off cwd does not change the agent, explicit change persists across model failure until reset', async () => {
        const cwd = await realpath(mock.cwd);
        expect(await client.call('chat.history', {})).toEqual({ cwd, messages: [] });
        const pwd = process.platform === 'win32' ? 'cd' : 'pwd';
        mock.handler = (input) => {
            const last = input.messages.at(-1)!;
            if (last.role === 'user') return mock.tool('exec', { command: pwd, cwd: 'part' }, 'once');
            if (last.tool_call_id === 'once') return mock.tool('exec', { cwd: 'part' }, 'move');
            return mock.stream(['partial'], false);
        };
        await rejects(client.call('chat.start', { text: 'move' }), { code: 'INTERNAL_ERROR' });
        expect(mock.calls[1]!.messages[0]!.content).not.toContain('PART_GUIDE');
        expect(mock.calls[2]!.messages[0]!.content).toContain('PART_GUIDE');
        expect(await client.call('chat.history', {})).toEqual({ cwd: join(cwd, 'part'), messages: [] });
        await client.call('chat.reset', {});
        expect(await client.call('chat.history', {})).toEqual({ cwd, messages: [] });
    });
    test('never executes incomplete tool calls and does not replay an interrupted command', async () => {
        mock.handler = () => mock.tool('exec', { command: 'echo unwanted' }, 'truncated', 'length');
        await expect(client.call('chat.start', { text: 'test' })).rejects.toThrow();
        expect(events.some((e) => e.name === 'exec.run.started')).toBe(false);
        mock.handler = (input) =>
            input.messages.at(-1)?.role === 'user'
                ? mock.tool('exec', { command: 'echo once' })
                : mock.stream(['partial'], false);
        await expect(client.call('chat.start', { text: 'test' })).rejects.toThrow();
        expect(events.filter((e) => e.name === 'exec.run.started')).toHaveLength(1);
        expect(mock.calls.length).toBe(3);
    });
    test('exposes redacted public content only, reloads rules, and isolates model identity changes', async () => {
        mock.handler = () => mock.stream(['prefix ', mock.secret.slice(0, 8), mock.secret.slice(8), ' end']);
        const first = await client.call('chat.start', { text: 'password=do-not-echo' });
        expect(first.text).toBe('prefix [redacted] end');
        expect(JSON.stringify(events)).not.toContain(mock.secret);
        const publicView = JSON.stringify(await client.call('chat.history', {}));
        expect(publicView).not.toContain('do-not-echo');
        expect(publicView).not.toContain(mock.secret);
        await writeFile(join(mock.cwd, 'AGENTS.md'), 'FRESH_RULES');
        mock.handler = () => mock.answer('next');
        await client.call('chat.start', { text: 'second' });
        expect(mock.calls.at(-1)!.messages[0]!.content).toContain('FRESH_RULES');
        expect(mock.calls.at(-1)!.messages.length).toBeGreaterThan(2);
        await mock.configure({
            model: {
                protocol: 'openai',
                id: 'different',
                baseUrl: 'http://127.0.0.1:' + mock.server.port + '/v1',
                apiKey: mock.secret,
            },
        });
        await client.call('chat.start', { text: 'after' });
        expect(mock.calls.at(-1)!.messages.length).toBe(2);
        expect((await client.call('chat.history', {})).messages).toHaveLength(2);
    });
    test('external decision and agent schemas reject ambiguous batches, recursive work and malformed arguments', async () => {
        const steps = [
            mock.tool('exec', '{bad'),
            mock.tool('cluster', { tasks: ['a'], decisions: [] }),
            mock.tool('cluster', { tasks: Array(9).fill('x') }),
            mock.tool('unknown', {}),
        ];
        mock.handler = () => steps.shift() ?? mock.answer('recovered');
        const output = await client.call('chat.start', { text: 'invalid calls' });
        expect(output.text).toBe('recovered');
        expect(events.filter((e) => e.name === 'tool.call.failed')).toHaveLength(4);
        expect(events.some((e) => e.name === 'agent.child.started' || e.name === 'exec.run.started')).toBe(false);
    });

    test('does not commit an oversized final result or report success before a transport failure', async () => {
        mock.handler = () => mock.answer('x'.repeat(1048576));
        await expect(client.call('chat.start', { text: 'large' })).rejects.toMatchObject({ code: 'OUTPUT_LIMIT' });
        expect(events.filter((e) => e.name === 'agent.turn.failed')).toHaveLength(1);
        expect(events.some((e) => e.name === 'agent.turn.finished')).toBe(false);
        expect((await client.call('chat.history', {})).messages).toEqual([]);
    });
});
