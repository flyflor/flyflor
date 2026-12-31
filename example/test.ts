import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { launch } from './client';
import { Mock } from './mock';
import { demo } from './web/demo';
import { active, members, workspaces, track, progress, type Batch } from './web/workspace';
import { agents, selectEvents } from './web/filter';
import { measure, contextReport, type Reading } from './web/context';
import { branches } from './web/tree';
import { ViewBuffer, reply, type Page } from './web/buffer';
import { useSession } from './web/session';
import { useFeed } from './web/feed';
import { effectScope, nextTick, ref } from 'vue';
import type { Data, Name } from '../docs/protocol/types';
import { test, expect } from 'bun:test';
import { Timeline, Client } from './connection';
import { version, protocol, type KernelEvent, type Startup } from '../docs/protocol/types';
import metadata from '../package.json';
const command = existsSync('app.ts')
    ? [process.execPath, resolve('app.ts')]
    : [resolve(process.platform === 'win32' ? 'app.exe' : 'app')];
const instance = crypto.randomUUID(),
    span = crypto.randomUUID(),
    turn = crypto.randomUUID();
function item(id: number, text = 'value'): KernelEvent {
    return {
        version: protocol,
        id,
        name: 'agent.text.delta',
        at: 0,
        turn,
        span,
        session: instance,
        scope: 'session',
        level: 'info',
        layer: 'business',
        data: { text, sequence: id },
    };
}
test('uses public version, rejects incompatible or non-loopback startup prior to connecting', async () => {
    expect(metadata.version).toBe(version);
    expect(Number(version.split('.')[0])).toBe(protocol);
    const info: Startup = { instance, version, protocol, token: 'f'.repeat(64), url: 'ws://127.0.0.1:1/socket' };
    for (const patch of [
        { version: '0.1.2' },
        { protocol: 0 },
        { url: 'ws://example.com/socket' },
        { instance: '' },
        { token: 'bad' },
    ])
        await expect(Client.connect({ ...info, ...patch } as Startup)).rejects.toThrow('descriptor');
});
test('merges out-of-order replay, parents and request/notify duplicates in an instance', () => {
    const timeline = new Timeline(instance);
    const parent = crypto.randomUUID();
    const child = { ...item(2), parent };
    expect(timeline.accept(child)).toBe(true);
    expect(timeline.accept(child)).toBe(false);
    expect(timeline.tree(turn)).toHaveLength(1);
    timeline.accept({ ...item(1), span: parent });
    expect(timeline.ordered().map((e) => e.id)).toEqual([1, 2]);
    expect(timeline.tree(turn)[0]!.children[0]!.events).toEqual([child]);
    expect(new Timeline(crypto.randomUUID()).accept(child)).toBe(true);
    expect(() => timeline.accept({ ...item(3), version: 0 } as unknown as KernelEvent)).toThrow('protocol');
});
test('client history is bounded by count and encoded size and signals the gap', () => {
    const timeline = new Timeline(instance);
    for (let i = 1; i <= 8193; i++) timeline.accept(item(i));
    expect(timeline.ordered()).toHaveLength(8192);
    expect(timeline.gap).toBe(true);
    expect(timeline.accept(item(1))).toBe(false);
    const large = new Timeline(instance);
    for (let i = 1; i <= 800; i++) large.accept(item(i, '界'.repeat(8192)));
    expect(large.gap).toBe(true);
    expect(large.ordered().length).toBeLessThan(800);
});

async function startSession(mock: Mock) {
    if (existsSync('app.ts')) await Bun.write(join(mock.cwd, 'tsconfig.json'), Bun.file('tsconfig.json'));
    return launch(command, { root: mock.root, cwd: mock.cwd });
}
function availability(configured: boolean, patch = {}) {
    return Response.json({ protocol, version, remote: true, demo: false, configured, ...patch });
}

test('a lost relay preserves the draft, rechecks on the same connection and never replays a turn', async () => {
    const mock = await Mock.create();
    let online = false,
        connections = 0;
    const session = useSession(
        async () => availability(online),
        () => {
            connections++;
            return startSession(mock);
        },
    );
    try {
        await session.open();
        expect(session.status).toBe('ready');
        expect(session.configured).toBe(false);
        session.draft = '  first  ';
        session.images.push('photo.png');
        await session.send();
        expect(session.draft).toBe('  first  ');
        expect(session.images).toEqual(['photo.png']);
        expect(session.turns).toHaveLength(0);
        online = true;
        expect(await session.recheck()).toBe(true);
        expect(session.modelError).toBe('');
        expect(mock.calls).toHaveLength(0);
        expect(session.draft).toBe('  first  ');
        session.images = [];
        await Promise.all([session.send(), session.send()]);
        expect(session.last?.response?.text).toBe('Ready');
        expect(session.draft).toBe('');
        expect(mock.calls).toHaveLength(1);
        online = false;
        session.draft = 'second';
        await session.send();
        expect(session.configured).toBe(false);
        expect(session.draft).toBe('second');
        expect(mock.calls).toHaveLength(1);
        expect(session.turns).toHaveLength(1);
        online = true;
        await session.send();
        expect(session.turns).toHaveLength(2);
        expect(mock.calls).toHaveLength(2);
        expect(mock.calls[1]?.messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual([
            'first',
            'second',
        ]);
        expect(connections).toBe(1);
    } finally {
        await session.dispose();
        await mock.dispose();
    }
});

test('an in-flight check cannot submit changed input, fail open or resurrect a closed conversation', async () => {
    const mock = await Mock.create();
    let next = Promise.resolve(availability(true));
    let signal: AbortSignal | undefined;
    const session = useSession(
        (active) => {
            signal = active;
            return next;
        },
        () => startSession(mock),
    );
    try {
        await session.open();
        session.draft = 'original';
        for (const edit of [() => (session.draft = 'edited'), () => session.images.push('new.png')]) {
            const pending = Promise.withResolvers<Response>();
            next = pending.promise;
            const sending = session.send();
            expect(session.status).toBe('checking');
            expect(await session.recheck()).toBe(false);
            edit();
            pending.resolve(availability(true));
            await sending;
            expect(session.status).toBe('ready');
            expect(session.turns).toHaveLength(0);
        }
        const interrupted = Promise.withResolvers<Response>();
        next = interrupted.promise;
        const checking = session.send();
        await session.cancel();
        expect(signal?.aborted).toBe(true);
        interrupted.resolve(availability(true));
        await checking;
        expect(session.status).toBe('ready');
        expect(session.turns).toHaveLength(0);
        for (const response of [
            new Response(null, { status: 503 }),
            availability(true, { protocol: 0 }),
            availability(true, { configured: 'false' }),
            availability(true, { remote: false }),
        ]) {
            next = Promise.resolve(response);
            await session.send();
            expect(session.configured).toBe(false);
            expect(session.draft).toBe('edited');
            expect(session.images).toEqual(['new.png']);
            expect(session.turns).toHaveLength(0);
        }
        const late = Promise.withResolvers<Response>();
        next = late.promise;
        const sending = session.send();
        await session.dispose();
        expect(signal?.aborted).toBe(true);
        late.resolve(availability(true));
        await sending;
        expect(session.status).toBe('closed');
        expect(session.draft).toBe('edited');
        expect(mock.calls).toHaveLength(0);
        expect(session.turns).toHaveLength(0);
    } finally {
        await session.dispose();
        await mock.dispose();
    }
});

test('expired web tickets require sign-in and keep unsent content out of the protocol', async () => {
    const mock = await Mock.create();
    let expired = false;
    const session = useSession(
        async () => (expired ? new Response(null, { status: 401 }) : availability(true)),
        () => startSession(mock),
    );
    try {
        await session.open();
        session.draft = 'pending';
        expired = true;
        await session.send();
        expect(session.status).toBe('closed');
        expect(session.expired).toBe(true);
        expect(session.draft).toBe('pending');
        expect(session.turns).toHaveLength(0);
        expect(mock.calls).toHaveLength(0);
    } finally {
        await session.dispose();
        await mock.dispose();
    }
});

test('web burst delivery stores every fragment, redraws once per frame and flushes even on hidden tabs', () => {
    const frames = new Map<number, () => void>();
    let count = 0,
        published = 0;
    const buffer = new ViewBuffer(
        () => published++,
        (cb) => {
            frames.set(count, cb);
            return count++;
        },
        (id) => {
            frames.delete(id);
        },
    );
    const earlier = { events: [] as KernelEvent[], gap: false };
    const current = { events: [] as KernelEvent[], gap: false };
    const first = earlier.events;
    buffer.push(earlier, item(1));
    for (let id = 2; id <= 8421; id++) buffer.push(current, item(id));
    expect(frames.size).toBe(1);
    expect(earlier.gap).toBe(true);
    expect(current.events.length).toBe(8192);
    expect(current.events.at(0)?.id).toBe(230);
    expect(current.events.at(-1)?.id).toBe(8421);
    const frame = frames.get(0)!;
    frames.delete(0);
    frame();
    expect(published).toBe(1);
    expect(earlier.events).not.toBe(first);
    buffer.push(current, item(8422));
    buffer.flush();
    expect(published).toBe(2);
    expect(current.events.at(-1)?.id).toBe(8422);
    expect(frames.size).toBe(0);
    buffer.forget(current);
    expect(current.events).toHaveLength(0);
    const large = { events: [] as KernelEvent[], gap: false };
    const data = '字'.repeat(4096);
    for (let id = 1; id <= 1100; id++) buffer.push(large, item(id, data));
    expect(large.gap).toBe(true);
    expect(large.events.length).toBeLessThan(1024);
    buffer.reset();
    expect(frames.size).toBe(0);
});
test('interrupted public replies, task counts and prior blocks survive raw timeline eviction', () => {
    const buffer = new ViewBuffer(
        () => {},
        () => 0,
        () => {},
    );
    const page: Page = { events: [], gap: false };
    const child = crypto.randomUUID(),
        next = crypto.randomUUID();
    buffer.push(page, item(1, '正在核对。'));
    buffer.push(page, activity(2, 'agent.child.started', { index: 0, task: 'read', cwd: '.' }, child, child));
    buffer.push(
        page,
        activity(3, 'exec.run.started', { command: 'pwd', cwd: '.', shell: 'sh' }, child, crypto.randomUUID()),
    );
    buffer.push(page, activity(4, 'agent.text.started', { round: 2 }, instance, next));
    buffer.flush();
    expect(reply(page)).toEqual({ text: '正在核对。', clipped: false });
    const start = page.display;
    for (let i = 0; i < 8452; i++)
        buffer.push(
            page,
            activity(
                i + 5,
                'agent.text.delta',
                { sequence: i, text: i === 0 ? '首段' : i === 8451 ? '尾段' : '好。' },
                instance,
                next,
            ),
        );
    expect(page.display).toBe(start);
    buffer.flush();
    const text = '正在核对。\n\n首段' + '好。'.repeat(8450) + '尾段';
    expect(reply(page)).toEqual({ text, clipped: false });
    expect(page.events.length).toBe(8192);
    expect(page.gap).toBe(true);
    expect(page.display).toMatchObject({ children: 1, commands: 1, bytes: Buffer.byteLength(text) });
    expect(reply(page, '最终结果')).toEqual({ text: '正在核对。\n\n最终结果', clipped: false });
    buffer.forget(page);
    expect(reply(page)).toEqual({ text: '', clipped: false });
});

test('the display budget counts UTF-8, clips whole deltas and always reconciles the final answer', () => {
    const buffer = new ViewBuffer(
        () => {},
        () => 0,
        () => {},
    );
    const page: Page = { events: [], gap: false };
    const block = '🚀'.repeat(1024);
    for (let i = 1; i <= 256; i++) buffer.push(page, item(i, block));
    buffer.flush();
    expect(page.display?.bytes).toBe(1024 * 1024);
    expect(reply(page).clipped).toBe(false);
    buffer.push(page, item(257, '多余'));
    buffer.flush();
    expect(reply(page)).toEqual({ text: block.repeat(256), clipped: true });
    expect(reply(page, '结束。')).toEqual({ text: '结束。', clipped: false });
    const next = crypto.randomUUID();
    buffer.push(page, activity(258, 'agent.text.started', { round: 2 }, instance, next));
    buffer.push(page, activity(259, 'agent.text.delta', { sequence: 0, text: '另一轮' }, instance, next));
    buffer.flush();
    expect(page.display?.bytes).toBe(1024 * 1024);
    expect(reply(page, '完成。')).toEqual({ text: block.repeat(256) + '\n\n完成。', clipped: true });
});

test('feed follows replies across resize, respects manual reading and releases observers', async () => {
    const revision = ref(0);
    const scope = effectScope();
    let resize: () => void = () => {};
    let disconnected = 0;
    const view = scope.run(() =>
        useFeed(
            () => revision.value,
            (_, callback) => {
                resize = callback;
                return () => disconnected++;
            },
        ),
    )!;
    const element = { scrollHeight: 840, clientHeight: 400, scrollTop: 0 };
    view.feed.value = element as HTMLElement;
    await nextTick();
    resize();
    expect(element.scrollTop).toBe(840);
    element.scrollHeight += 796;
    resize();
    expect(element.scrollTop).toBe(1636);
    element.scrollTop = 50;
    view.position();
    revision.value++;
    await nextTick();
    resize();
    expect(element.scrollTop).toBe(50);
    expect(view.pinned.value).toBe(false);
    view.follow();
    await nextTick();
    expect(element.scrollTop).toBe(1636);
    element.scrollHeight = 1710;
    revision.value++;
    await nextTick();
    expect(element.scrollTop).toBe(1710);
    view.feed.value = undefined;
    await nextTick();
    expect(disconnected).toBe(1);
    view.feed.value = element as HTMLElement;
    await nextTick();
    scope.stop();
    expect(disconnected).toBe(2);
});

test('late replay pages evict the lowest id and preserve the newest live event across the ring boundary', () => {
    const timeline = new Timeline(instance);
    timeline.accept(item(8500));
    for (let id = 10; id <= 8205; id++) timeline.accept(item(id));
    expect(timeline.ordered()[0]!.id).toBe(15);
    expect(timeline.accept(item(4))).toBe(false);
    expect(timeline.accept(item(8433))).toBe(true);
    expect(timeline.accept(item(8501))).toBe(true);
    expect(
        timeline
            .ordered()
            .slice(-3)
            .map((e) => e.id),
    ).toEqual([8433, 8500, 8501]);
});
function activity<K extends Name>(
    id: number,
    name: K,
    data: Data[NoInfer<K>],
    agent: string,
    span: string,
    parent?: string,
) {
    return {
        ...item(id),
        name,
        data,
        agent,
        span,
        parent,
        layer: name === 'context.estimate' ? 'diagnostic' : 'business',
    } as KernelEvent<K>;
}
test('main gauge uses compacted size, ignores nested calls and returns to committed history after rollback', () => {
    const main = crypto.randomUUID(),
        child = crypto.randomUUID(),
        batch = crypto.randomUUID();
    const compact = crypto.randomUUID(),
        generation = crypto.randomUUID();
    const events: KernelEvent[] = [
        activity(1, 'agent.turn.started', { images: 0 }, main, turn),
        activity(2, 'context.estimate', { tokens: 8200, limit: 10000 }, main, turn),
        activity(3, 'context.compact.started', { before: 8200, target: 6000 }, main, compact, turn),
        activity(4, 'context.stage', { stage: 'l1', before: 8200, after: 3400, calls: 0 }, main, compact, turn),
        activity(5, 'context.compact.finished', { ms: 1, after: 3400 }, main, compact, turn),
        activity(6, 'model.call.started', { role: 'main', messages: 2, model: 'test' }, main, generation, turn),
        activity(7, 'model.usage', { input: 3288, output: 7, known: true }, main, generation, turn),
        activity(8, 'context.estimate', { tokens: 9500, limit: 10000 }, child, batch),
        activity(9, 'context.compact.started', { before: 9500, target: 6000 }, child, batch),
        activity(10, 'context.stage', { stage: 'l3', before: 9500, after: 9300, calls: 1 }, child, batch),
        activity(11, 'context.rollback', {}, child, batch),
        activity(12, 'model.usage', { input: 2200, output: 30, known: true }, child, batch),
    ];
    const report = contextReport([{ events }]);
    expect(report.latest).toEqual({ tokens: 3400, limit: 10000, observed: 3288 });
    expect(report.changes.map((s) => [s.child, s.state])).toEqual([
        [false, 'committed'],
        [true, 'discarded'],
    ]);
    const failed = [
        activity(13, 'context.estimate', { tokens: 9200, limit: 10000 }, main, turn),
        activity(14, 'model.call.started', { role: 'main', messages: 5, model: 'test' }, main, generation),
        activity(15, 'agent.turn.cancelled', { ms: 1, code: 'CANCELLED', message: 'cancelled' }, main, turn),
    ];
    expect(contextReport([{ events }, { events: failed, agent: main }]).latest).toEqual(report.latest);
    expect(contextReport([{ events, error: 'failed' }]).latest).toBeUndefined();
    expect(contextReport([{ events: events.slice(0, 4) }]).changes[0]?.state).toBe('pending');
    expect(contextReport([{ events: [events[3]!] }]).changes[0]?.state).toBe('unknown');
});
test('parallel input gauges separate summary traffic, discarded branch work and partial usage', () => {
    const left = crypto.randomUUID(),
        right = crypto.randomUUID(),
        batch = crypto.randomUUID();
    const first = crypto.randomUUID(),
        second = crypto.randomUUID(),
        summary = crypto.randomUUID();
    const events: KernelEvent[] = [
        activity(1, 'agent.turn.started', { images: 0 }, instance, turn),
        activity(2, 'agent.child.started', { index: 0, task: 'north', cwd: '/here' }, left, left, batch),
        activity(3, 'agent.child.started', { index: 1, task: 'south', cwd: '/here' }, right, right, batch),
        activity(4, 'cluster.assigned', { index: 0, child: left }, instance, batch),
        activity(5, 'cluster.assigned', { index: 1, child: right }, instance, batch),
        activity(6, 'context.estimate', { tokens: 1000, limit: 4000 }, left, left),
        activity(7, 'context.estimate', { tokens: 3200, limit: 4000 }, right, right),
        activity(8, 'context.stage', { stage: 'l1', before: 3200, after: 2500, calls: 0 }, right, span, right),
        activity(9, 'model.call.started', { model: 'demo', role: 'summary', messages: 1 }, right, summary, span),
        activity(10, 'model.call.started', { model: 'demo', role: 'child', messages: 2 }, left, first, left),
        activity(11, 'model.usage', { known: true, input: 1999, output: 9 }, right, summary),
        activity(12, 'context.compact.finished', { after: 1800, ms: 10 }, right, span, right),
        activity(13, 'model.call.started', { model: 'demo', role: 'child', messages: 3 }, right, second, right),
        activity(14, 'model.usage', { known: true, input: 939, output: 7 }, left, first),
        activity(15, 'agent.child.partial', { input: 1999, output: 9, unknown: 0, calls: 1 }, right, right, batch),
        activity(16, 'agent.child.failed', { code: 'FAILED', message: 'lost', ms: 15 }, right, right, batch),
        activity(
            17,
            'agent.child.finished',
            { summary: 'done', truncated: false, ms: 16, input: 939, output: 7, unknown: 0, calls: 1 },
            left,
            left,
            batch,
        ),
    ];
    const report = members(events, true);
    expect(report[0]?.reading?.estimate).toEqual({ tokens: 1000, limit: 4000, observed: 939 });
    expect(report[1]?.reading?.estimate).toEqual({ tokens: 1800, limit: 4000 });
    expect(report.map((r) => r.usage?.input)).toEqual([939, 1999]);
    expect(contextReport([{ events }]).changes[0]?.state).toBe('discarded');
    expect(contextReport([{ events }]).changes[0]?.branch).toEqual({ index: 1, task: 'south' });
    expect(
        contextReport([{ events: [events.find((e) => e.name === 'context.stage')!] }]).changes[0]?.child,
    ).toBeUndefined();
    expect(contextReport([{ events }]).latest).toBeUndefined();
});
test('web execution tree distinguishes waiting, assigned and cancelled children independently of notification order', () => {
    const root = crypto.randomUUID(),
        first = crypto.randomUUID(),
        second = crypto.randomUUID(),
        last = crypto.randomUUID();
    const child = (id: number, agent: string, index: number) =>
        activity(id, 'agent.child.started', { index, task: 'task', cwd: '.' }, agent, agent, root);
    const queue = (id: number, index: number) => activity(id, 'cluster.queued', { index }, instance, root);
    const entries = [
        activity(1, 'cluster.run.started', { kind: 'tasks', count: 3 }, instance, root),
        child(2, first, 0),
        queue(3, 0),
        child(4, second, 1),
        queue(5, 1),
        child(6, last, 2),
        queue(7, 2),
        activity(8, 'cluster.assigned', { index: 0, child: first }, instance, root),
        activity(9, 'agent.child.cancelled', { ms: 3, code: 'CANCELLED', message: 'stop' }, last, last, root),
    ];
    const tree = branches(entries.reverse());
    expect(tree[0]?.children.map((c) => c.first.agent)).toEqual([first, second, last]);
    expect(tree[0]?.children.map((c) => c.queued)).toEqual([false, true, false]);
});
test('timeline filters child streams by turn, span, name, diagnostic visibility and level without reordering the input', () => {
    const child = crypto.randomUUID(),
        parent = crypto.randomUUID();
    const events: KernelEvent[] = [
        activity(1, 'agent.turn.started', { images: 0 }, instance, turn),
        activity(2, 'agent.child.started', { task: 'read', index: 0, cwd: '.' }, child, parent, turn),
        activity(3, 'exec.output', { sequence: 0, bytes: 1, stream: 'stdout', text: 'a' }, child, span, parent),
        { ...activity(4, 'context.estimate', { tokens: 31, limit: 120 }, child, parent), level: 'trace' },
        {
            ...activity(5, 'agent.turn.started', { images: 0 }, instance, crypto.randomUUID()),
            turn: crypto.randomUUID(),
        },
    ];
    const filter = { turn, agent: child, level: '', diagnostic: false, query: '' };
    expect([...agents(events, turn).values()]).toEqual(['主 Agent', '子任务 1 · read']);
    expect(selectEvents(events, filter).map((e) => e.id)).toEqual([3, 2]);
    expect(selectEvents(events, { ...filter, agent: '', query: parent }).map((e) => e.id)).toEqual([3, 2]);
    expect(selectEvents(events, { ...filter, query: ' EXEC.Out ' }).map((e) => e.id)).toEqual([3]);
    expect(selectEvents(events, { ...filter, diagnostic: true, level: 'trace' }).map((e) => e.id)).toEqual([4]);
    expect(selectEvents(events, { ...filter, level: 'error' })).toEqual([]);
    expect(events.map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
});

test('groups conversations by absolute agent directory without merging same-name projects or reordering their threads', () => {
    const records = [
        { cwd: '/one/alpha', project: 'alpha', id: 7 },
        { cwd: '/two/alpha', project: 'alpha', id: 6 },
        { cwd: 'C:\\project\\code', project: 'code', id: 5 },
        { cwd: '/one/alpha', project: 'alpha', id: 4 },
        { cwd: '', project: '工作区', id: 3 },
    ];
    const sorted = workspaces(records);
    expect(sorted.map((g) => g.label)).toEqual(['/one/alpha', '/two/alpha', 'code', '工作区']);
    expect(sorted[0]!.threads.map((t) => t.id)).toEqual([7, 4]);
    expect(sorted.flatMap((g) => g.threads)).toHaveLength(records.length);
    records[0]!.cwd = '/two/alpha';
    expect(workspaces(records)[0]!.threads.map((t) => t.id)).toEqual([7, 6]);
    expect(workspaces([])).toEqual([]);
});

test('sidebar maps interleaved workers by span, skips decision batches and keeps partial usage non-terminal', () => {
    const workers = Array.from({ length: 5 }, () => crypto.randomUUID()),
        parent = crypto.randomUUID();
    const entries: KernelEvent[] = workers.map((id, index) => ({
        ...activity(index + 2, 'agent.child.started', { index, task: 'Task ' + index, cwd: '.' }, id, id, parent),
        turn,
    }));
    entries.push(
        {
            ...activity(1, 'agent.child.started', { index: 0, task: 'Previous', cwd: '.' }, 'old', 'old', 'earlier'),
            turn,
        },
        activity(8, 'cluster.assigned', { index: 1, child: workers[1]! }, instance, parent),
        activity(9, 'agent.child.partial', { input: 1, output: 1, calls: 1, unknown: 0 }, workers[1]!, workers[1]!),
        activity(
            10,
            'agent.child.finished',
            { summary: 'done', truncated: false, calls: 1, input: 9, output: 1, unknown: 0, ms: 15 },
            workers[2]!,
            workers[2]!,
        ),
        activity(
            11,
            'agent.child.failed',
            { ms: 55, code: 'FAILED', message: 'unavailable' },
            workers[3]!,
            workers[3]!,
        ),
        activity(
            12,
            'agent.child.cancelled',
            { ms: 57, code: 'CANCELLED', message: 'cancelled' },
            workers[4]!,
            workers[4]!,
        ),
        activity(13, 'cluster.run.started', { kind: 'decisions', count: 1 }, instance, crypto.randomUUID()),
    );
    entries.push(entries[0]!);
    const rows = members([...entries].reverse(), false);
    expect(rows.map((r) => r.state)).toEqual(['queued', 'running', 'finished', 'failed', 'cancelled']);
    expect(rows.map((r) => r.agent)).toEqual(workers);
    expect(rows.every((r) => r.turn === turn)).toBe(true);
    expect(members(entries, true).map((r) => r.state)).toEqual([
        'unknown',
        'unknown',
        'finished',
        'failed',
        'cancelled',
    ]);
    expect(members([], true)).toEqual([]);
});

test('active strip follows only this turn, never shows missing terminals as live after the batch closes', () => {
    const parent = crypto.randomUUID(),
        first = crypto.randomUUID(),
        second = crypto.randomUUID();
    const entries: KernelEvent[] = [
        activity(1, 'agent.child.started', { index: 0, task: 'A', cwd: '.' }, first, first, parent),
        activity(2, 'agent.child.started', { index: 1, task: 'B', cwd: '.' }, second, second, parent),
        activity(3, 'cluster.assigned', { index: 0, child: first }, instance, parent),
    ];
    const rows = members(entries, false);
    expect(active(rows, turn).map((row) => row.state)).toEqual(['running', 'queued']);
    expect(active(rows, crypto.randomUUID())).toEqual([]);
    expect(active(rows)).toEqual([]);
    entries.push(
        activity(4, 'agent.child.cancelled', { ms: 1, code: 'CANCELLED', message: 'cancelled' }, first, first, parent),
    );
    expect(active(members(entries, false), turn).map((row) => row.task)).toEqual(['B']);
    entries.push(
        activity(5, 'cluster.run.cancelled', { ms: 2, code: 'CANCELLED', message: 'cancelled' }, instance, parent),
    );
    const closed = members(entries.reverse(), false);
    expect(closed.map((row) => row.state)).toEqual(['cancelled', 'unknown']);
    expect(active(closed, turn)).toEqual([]);
});

test('a long burst of deltas leaves per-agent context visible after eviction and never counts summary inputs', () => {
    const main = crypto.randomUUID(),
        child = crypto.randomUUID(),
        parent = crypto.randomUUID(),
        generation = crypto.randomUUID();
    let reading: Reading | undefined, batch: Batch | undefined;
    function accept(e: KernelEvent) {
        if (e.agent === main) reading = measure(reading, e, 'main');
        batch = track(batch, e);
    }
    accept(activity(1, 'context.estimate', { tokens: 2000, limit: 5000 }, main, turn));
    accept(activity(2, 'context.compact.finished', { after: 1200, ms: 1 }, main, span));
    accept(activity(3, 'model.call.started', { role: 'main', messages: 1, model: 'example' }, main, generation));
    accept(activity(4, 'model.usage', { input: 1111, output: 8, known: true }, main, generation));
    accept(activity(5, 'agent.child.started', { index: 0, task: 'test', cwd: '.' }, child, child, parent));
    accept(activity(6, 'cluster.assigned', { index: 0, child }, main, parent));
    accept(activity(7, 'context.estimate', { tokens: 960, limit: 4500 }, child, child));
    accept(activity(8, 'model.call.started', { role: 'child', messages: 2, model: 'example' }, child, span));
    accept(activity(9, 'model.usage', { input: 905, output: 9, known: true }, child, span));
    const original = batch!;
    for (let id = 10; id < 8420; id++) accept({ ...item(id), agent: main });
    accept(activity(8420, 'model.call.started', { role: 'summary', model: 'example', messages: 1 }, child, instance));
    accept(activity(8421, 'model.usage', { input: 19, output: 1, known: true }, child, instance));
    expect(batch).toBe(original);
    expect(contextReport([{ events: [], reading, agent: main }]).latest).toEqual({
        tokens: 1200,
        limit: 5000,
        observed: 1111,
    });
    expect(contextReport([{ events: [], reading, agent: main, error: 'stopped' }]).latest).toBeUndefined();
    const worker = batch!.workers[0]!;
    expect(worker.reading?.estimate).toEqual({ tokens: 960, limit: 4500, observed: 905 });
    accept(
        activity(
            8422,
            'agent.child.finished',
            { summary: 'private details', truncated: false, calls: 2, unknown: 0, ms: 2, input: 924, output: 10 },
            child,
            child,
            parent,
        ),
    );
    expect(batch!.workers[0]!.usage).toEqual({ input: 924, output: 10, calls: 2, unknown: 0 });
    expect(JSON.stringify(batch)).not.toContain('private details');
    accept(activity(8423, 'model.call.started', { role: 'main', messages: 5, model: 'example' }, main, instance));
    expect(contextReport([{ events: [], reading, agent: main }]).latest).toBeUndefined();
    const earlier = { events: [], agent: main, reading: { span: turn, estimate: { tokens: 100, limit: 1000 } } };
    expect(contextReport([earlier, { events: [], reading, agent: main }]).latest).toBeUndefined();
    expect(contextReport([earlier, { events: [], reading, agent: main, error: 'failed' }]).latest).toEqual(
        earlier.reading.estimate,
    );
});

test('progress uses a whole dispatch, preserves finished rows and ignores unrelated events and old turns', () => {
    const group = crypto.randomUUID(),
        next = crypto.randomUUID();
    const ids = Array.from({ length: 6 }, () => crypto.randomUUID());
    let batch: Batch | undefined;
    function ingest(e: KernelEvent) {
        batch = track(batch, e);
    }
    ingest(activity(1, 'cluster.run.started', { kind: 'tasks', count: 6 }, instance, group));
    ids.forEach((id, index) =>
        ingest(activity(index + 2, 'agent.child.started', { index, task: 'task ' + index, cwd: '.' }, id, id, group)),
    );
    for (let index = 0; index < 4; index++)
        ingest(activity(8 + index, 'cluster.assigned', { index, child: ids[index]! }, instance, group));
    const success = activity(
        12,
        'agent.child.finished',
        { summary: 'done', truncated: false, calls: 1, input: 8, output: 1, unknown: 0, ms: 14 },
        ids[0]!,
        ids[0]!,
        group,
    );
    ingest(success);
    ingest(success);
    ingest(activity(13, 'cluster.assigned', { index: 4, child: ids[4]! }, instance, group));
    const original = batch!;
    for (let id = 14; id < 9000; id++) ingest(item(id));
    ingest(activity(9000, 'cluster.run.started', { kind: 'decisions', count: 7 }, instance, next));
    ingest({
        ...activity(
            9001,
            'agent.turn.finished',
            { ms: 1, input: 4, output: 1, unknown: 0, calls: 1, bytes: 2 },
            instance,
            span,
        ),
        turn: crypto.randomUUID(),
    });
    expect(batch).toBe(original);
    expect(progress(batch, turn)).toMatchObject({
        total: 6,
        finished: 1,
        running: 4,
        queued: 1,
        failed: 0,
        cancelled: 0,
    });
    expect(progress(batch, crypto.randomUUID())).toBeUndefined();
    ingest(activity(9002, 'agent.child.failed', { ms: 3, code: 'FAILED', message: 'closed' }, ids[1]!, ids[1]!, group));
    ingest(
        activity(
            9003,
            'agent.child.cancelled',
            { ms: 3, code: 'CANCELLED', message: 'cancelled' },
            ids[2]!,
            ids[2]!,
            group,
        ),
    );
    expect(progress(batch, turn)).toMatchObject({
        total: 6,
        finished: 1,
        running: 2,
        queued: 1,
        failed: 1,
        cancelled: 1,
    });
    ingest(
        activity(9004, 'cluster.run.cancelled', { ms: 8, code: 'CANCELLED', message: 'cancelled' }, instance, group),
    );
    expect(progress(batch, turn)).toBeUndefined();
    expect(batch!.workers.map((w) => w.state)).toEqual([
        'finished',
        'failed',
        'cancelled',
        'unknown',
        'unknown',
        'unknown',
    ]);
    ingest(activity(9005, 'cluster.run.started', { kind: 'tasks', count: 1 }, instance, next));
    ingest(activity(9006, 'agent.child.started', { index: 0, task: 'next', cwd: '.' }, instance, span, next));
    expect(progress(batch, turn)).toMatchObject({ total: 1, finished: 0, running: 0, queued: 1 });
    expect(batch!.workers.map((w) => w.task)).toEqual(['next']);
});

test('the web demo exercises independent exchange compression and archiving on the public protocol', async () => {
    const mock = await Mock.create();
    let client: Client | undefined;
    try {
        await demo(mock);
        await Bun.write(join(mock.cwd, 'tsconfig.json'), Bun.file('tsconfig.json'));
        const frames: { type: 'event' | 'notify'; event: KernelEvent }[] = [];
        client = await launch(command, {
            cwd: mock.cwd,
            root: mock.root,
            frame(message) {
                if (message.type === 'event' || message.type === 'notify') frames.push(message);
            },
        });
        await client.subscribe({ layers: ['diagnostic'] });
        const result = await client.call('chat.start', { text: '并行压缩测试' });
        const events = client.timeline.ordered().filter((e) => e.turn === result.turn);
        const streamed = frames.filter((f) => f.event.turn === result.turn);
        expect(streamed.some((f) => f.type === 'event' && f.event.name === 'agent.text.delta')).toBe(true);
        expect(streamed.some((f) => f.type === 'notify' && f.event.name === 'context.estimate')).toBe(true);
        expect(streamed.every((f) => (f.type === 'notify') === (f.event.layer === 'diagnostic'))).toBe(true);
        expect(streamed.map((f) => f.event.id)).toEqual(events.map((e) => e.id));
        const page = await client.replay(
            0,
            events.at(-1)!.id,
            { turn: result.turn, layers: ['business', 'diagnostic'] },
            7,
        );
        expect(page.events).toEqual(events);
        const children = events.filter((e) => e.name === 'agent.child.finished');
        expect(children).toHaveLength(2);
        expect(events.filter((e) => e.name === 'exec.run.finished')).toHaveLength(6);
        expect(result.text).toContain('首组原文保留，第二组已生成摘要。');
        expect(result.text).toContain('首组输出已归档，后续记录仍可读取。');
        const summary = events.find((e) => e.name === 'context.exchange.finished');
        const archived = events.find((e) => e.name === 'context.archive.finished');
        expect(summary?.agent).toBeTruthy();
        expect(archived?.agent).toBeTruthy();
        expect(archived?.agent).not.toBe(summary?.agent);
        expect(await Bun.file(archived!.data.artifact).text()).toContain('archive sample');
        expect(events.filter((e) => e.name === 'context.skipped').every((e) => e.agent === summary?.agent)).toBe(true);
        const group = events.filter((e) => e.name === 'context.skipped').find((e) => e.span === summary!.parent);
        expect(group?.data).toEqual({ oversized: 1, unchanged: 0 });
        const changes = contextReport([{ events }]).changes;
        const details = (stage: string) => changes.find((s) => s.event.data.stage === stage);
        expect(details('l3')?.branch).toEqual({ index: 0, task: '核对超出摘要窗口的记录' });
        expect(details('l3')?.skipped).toEqual(group?.data);
        expect(details('l2')?.branch).toEqual({ index: 1, task: '归档早期工具输出' });
        expect(details('l2')?.skipped).toBeUndefined();
        expect(details('l1')?.branch).toEqual(details('l2')?.branch);
        const report = members(events, true);
        expect(report.map((r) => r.usage?.calls)).toEqual([5, 4]);
        expect(result.usage.calls).toBe(11);
        expect(mock.calls).toHaveLength(0);
        const replay = await client.call('events.replay', {
            filter: { names: ['context.skipped'], layers: ['diagnostic'], turn: result.turn },
        });
        expect(replay.events).toEqual(events.filter((e) => e.name === 'context.skipped'));
        expect((await client.call('chat.reset', {})).reset).toBe(true);
        expect((await client.call('chat.history', {})).messages).toHaveLength(0);
    } finally {
        await client?.dispose();
        await mock.dispose();
    }
});

test('demo progress follows actual slot release, cancellation leaves finished siblings intact', async () => {
    const mock = await Mock.create();
    let client: Client | undefined;
    try {
        await demo(mock);
        await Bun.write(join(mock.cwd, 'tsconfig.json'), Bun.file('tsconfig.json'));
        const ready = Promise.withResolvers<void>();
        let batch: Batch | undefined;
        client = await launch(command, {
            cwd: mock.cwd,
            root: mock.root,
            render(e) {
                batch = track(batch, e);
                const p = progress(batch, e.turn);
                if (p?.finished === 1 && p.running === 4 && p.queued === 1) ready.resolve();
            },
        });
        await client.subscribe();
        const request = client
            .call('chat.start', { text: '并行进度测试' })
            .catch((e: Error & { code: string }) => e.code);
        expect(await Promise.race([ready.promise, request])).toBeUndefined();
        expect(batch!.workers.map((w) => w.state)).toEqual([
            'finished',
            'running',
            'running',
            'running',
            'running',
            'queued',
        ]);
        expect((await client.call('chat.cancel', {})).cancelled).toBe(true);
        expect(await request).toBe('CANCELLED');
        expect(batch!.workers.map((w) => w.state)).toEqual([
            'finished',
            'cancelled',
            'cancelled',
            'cancelled',
            'cancelled',
            'cancelled',
        ]);
        const page = await client.replay(0, undefined, { turn: batch!.turn }, 3);
        expect(members(page.events.reverse(), true)).toEqual(batch!.workers);
        expect((await client.call('chat.history', {})).messages).toHaveLength(0);
    } finally {
        await client?.dispose();
        await mock.dispose();
    }
});
