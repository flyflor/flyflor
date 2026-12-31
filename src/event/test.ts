import { test, expect, beforeEach, afterEach } from 'bun:test';
import { Container } from '../container';
import { EventCenter } from './service';
import { Privacy } from './privacy';
import type { TraceEvent } from './contract';
import { version } from '../../package.json';
let container: Container, center: EventCenter;
beforeEach(async () => {
    container = new Container();
    center = await container.resolve(EventCenter);
});
afterEach(async () => {
    await container.dispose();
});
const id = () => crypto.randomUUID();
const session = id(),
    agent = id(),
    turn = id(),
    scope = { session, agent, turn };
test('container boot buffer, immutable objects, parents and unique final state', async () => {
    const boot = center.snapshot();
    expect(boot.length).toBeGreaterThan(2);
    expect(boot[0]?.id).toBe(1);
    expect(boot.some((e) => e.name === 'container.validate.started')).toBe(true);
    const op = center.begin('agent.turn', { images: 0 }, scope);
    const task = center.begin('exec.run', { command: 'pwd', cwd: '.', shell: 'sh' }, op.scope);
    task.note('exec.output', { sequence: 0, stream: 'stdout', text: 'ok', bytes: 2 });
    task.finish({ bytes: 2, exitCode: 0, signal: null, truncated: false });
    task.fail(new Error('late'));
    op.fail(new Error('stop'), AbortSignal.abort());
    expect(() => task.note('exec.truncated', { limit: 1 })).toThrow('ended');
    const events = center.replay({ filter: { session } }).events;
    expect(events.map((e) => e.name)).toEqual([
        'agent.turn.started',
        'exec.run.started',
        'exec.output',
        'exec.run.finished',
        'agent.turn.cancelled',
    ]);
    expect(events[2]!.parent).toBe(events[0]!.span);
    expect(
        events.every(
            (e) => e.version === Number(version.split('.')[0]) && Object.isFrozen(e) && Object.isFrozen(e.data),
        ),
    ).toBe(true);
    await container.dispose();
    const all = center.snapshot();
    expect(all.at(-1)?.name).toBe('container.dispose.finished');
    for (const item of all.filter((e) => e.name.endsWith('.started'))) {
        expect(all.filter((e) => e.span === item.span && /\.(finished|failed|cancelled)$/.test(e.name))).toHaveLength(
            1,
        );
    }
});
test('prevents unregistered names at runtime and invalid payloads at type checking', () => {
    expect(() => center.emit('exec.run.dropped' as never, {} as never)).toThrow('Unknown');
    if (false) {
        // @ts-expect-error Unknown name.
        center.emit('session.missing', {});
        // @ts-expect-error Missing required fields.
        center.emit('exec.output', { sequence: 0 });
        // @ts-expect-error An empty data object has no other fields.
        center.emit('socket.closed', { debug: true });
        // @ts-expect-error Wrong stream.
        center.emit('exec.output', { stream: 'log', sequence: 1, text: '', bytes: 1 });
        // @ts-expect-error Incomplete operation result.
        center.begin('exec.run', { command: 'dir', cwd: '.', shell: 'sh' }).finish({ exitCode: 0 });
    }
});
test('filter intersection, exact references, isolated diagnostics, ordered reentrancy and failed handlers', () => {
    const delivered: TraceEvent[] = [];
    const other = { ...scope, session: id() };
    const filter = {
        session,
        turn,
        agent,
        prefix: 'agent.',
        names: ['agent.turn.progress'],
        levels: ['info'] as ['info'],
    };
    const stop = center.subscribe(filter, (e) => {
        if (e.name === 'agent.turn.progress' && e.data.round === 1)
            center.emit('agent.turn.progress', { round: 2 }, scope);
        throw new Error('listener failure');
    });
    center.subscribe(filter, (e) => delivered.push(e));
    filter.names.length = 0;
    const first = center.emit('agent.turn.progress', { round: 1 }, scope);
    stop();
    center.emit('agent.turn.progress', { round: 3 }, other);
    center.emit('agent.turn.progress', { round: 4 }, scope, 'warn');
    expect(delivered).toHaveLength(2);
    expect(delivered[0]).toBe(first);
    expect(delivered[1]!.id).toBe(first.id + 1);
    expect(center.failures()).toBe(2);
    expect(center.replay({ filter: { session, span: first.span } }).events[0]).toBe(first);
    center.emit('config.changed', { decision: false });
    center.emit('kernel.ready', { mode: 'serve' });
    const visible = center.replay({ filter: { session, layers: ['business', 'diagnostic'] } }).events;
    expect(visible.some((e) => e.name === 'kernel.ready')).toBe(true);
    expect(visible.some((e) => e.name === 'config.changed' || e.session === other.session)).toBe(false);
});
test('preserves a fixed inclusive cutover across pages and reports overwritten history', () => {
    for (let i = 1; i <= 8193; i++) center.emit('agent.turn.progress', { round: i }, scope);
    const until = center.cursor;
    const page = center.replay({ filter: { session }, until, limit: 10 });
    expect(page.gap).toBe(true);
    expect(page.hasMore).toBe(true);
    expect(page.events[0]!.id).toBe(page.earliest);
    center.emit('agent.turn.progress', { round: 8194 }, scope);
    let since = page.cursor;
    const result = [...page.events];
    for (;;) {
        const next = center.replay({ since, until, filter: { session }, limit: 1024 });
        expect(next.gap).toBe(false);
        result.push(...next.events);
        since = next.cursor;
        if (!next.hasMore) break;
    }
    expect(result).toHaveLength(8192);
    expect(result.at(-1)!.id).toBe(until);
    expect(new Set(result.map((e) => e.id)).size).toBe(8192);
    expect(center.replay({ filter: { agent: id() } }).cursor).toBe(center.cursor);
    for (const args of [
        { limit: 0 },
        { limit: 1025 },
        { until: center.cursor + 1 },
        { since: -1 },
        { since: 4, until: 3 },
    ])
        expect(() => center.replay(args)).toThrow();
});
test('enforces encoded bytes in the ring and replay, including non-ASCII and escaped payloads', () => {
    const text = '🪶\u0001'.repeat(2200);
    for (let i = 0; i < 900; i++) center.emit('agent.text.delta', { sequence: i, text }, scope);
    const page = center.replay({ filter: { session }, limit: 1024 });
    expect(page.hasMore).toBe(true);
    expect(page.gap).toBe(true);
    expect(page.events.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(JSON.stringify({ type: 'result', id: '\u0000'.repeat(128), result: page }))).toBeLessThan(
        1048576,
    );
    expect(center.snapshot().length).toBeLessThan(900);
});
test('redacts sensitive values at every possible stream cut, including one-character chunks', () => {
    const privacy = new Privacy();
    privacy.add('value-token-unique');
    const cases = [
        ['call --token "never expose" end', 'never expose'],
        ['do --api-key=not-public', 'not-public'],
        ['prefix Authorization: Bearer do.not.show', 'do.not.show'],
        ['Cookie: a=value; other=also-private', 'also-private'],
        ['Header Basic dXNlcjpwYXNz next', 'dXNlcjpwYXNz'],
        ['Authorization: Digest username=secret-login', 'secret-login'],
        ['{\n  "HOME": "/private/location",\n  "PATH": "private-path"\n}', 'private-path'],
        ['{"reasoning_content" : "internal thought"}', 'internal thought'],
        ['access_key  =  "one two three"', 'one two three'],
        ['{"apiKey":"never-show","extra":1}', 'never-show'],
        ['new\nDB_NAME=not-public\nPATH=private', 'not-public'],
        ['image data:image/png;base64,AAAA1111==', 'AAAA1111'],
        ['see iVBORw0KGgoAAABBBCCC111222==', 'AAABBBCCC'],
        ['token: value-token-unique', 'value-token-unique'],
        ['arbitrary value-token-unique text', 'value-token-unique'],
        ['sk-not_public_value', 'not_public_value'],
    ];
    for (const [input, secret] of cases) {
        for (let i = 0; i <= input.length; i++) {
            let result = '';
            const stream = privacy.stream((text) => (result += text));
            if (i === 0) for (const char of input) stream.push(char);
            else {
                stream.push(input.slice(0, i));
                stream.push(input.slice(i));
            }
            stream.end();
            expect(result).not.toContain(secret);
        }
    }
    expect(privacy.clean('x'.repeat(256))).toBe('x'.repeat(256));
    expect(privacy.data({ password: 'secret-value', env: 'sensitive' })).toEqual({
        password: '[redacted]',
        env: '[redacted]',
    });
});

test('does not publish an environment dump or confuse plain long words with image data', () => {
    const sample = JSON.stringify({ HOME: '/private/directory', PATH: 'not-for-delivery', SHELL: '/bin/sh' });
    const privacy = new Privacy();
    expect(privacy.clean(sample)).not.toContain('not-for-delivery');
    let text = '';
    const pipe = privacy.stream((chunk) => (text += chunk));
    for (const char of sample) pipe.push(char);
    pipe.end();
    expect(text).not.toContain('not-for-delivery');
    expect(privacy.clean('plain'.repeat(900))).toBe('plain'.repeat(900));
});

test('streams ordinary text before end even when it discusses credentials and token counts', () => {
    const privacy = new Privacy();
    privacy.add('sk-sensitive-fixture');
    for (const part of [
        'The token count is 100. ',
        'Basic authentication is available for task-specific checks. ',
        'Update the password dialog and remove cookies. ',
        'This task-specific change checks API keys and authorization rules. ',
        'Check secret references, then ' + 'plain text '.repeat(1700) + 'done. ',
    ]) {
        let result = '';
        const pipe = privacy.stream((text) => (result += text));
        const step = part.length > 1000 ? 13 : 1;
        for (let i = 0; i < part.length; i += step) pipe.push(part.slice(i, i + step));
        expect(result).toBe(part);
        pipe.end();
        expect(result).toBe(part);
    }
});
test('joins a split surrogate pair and conceals an unfinished secret on truncation', () => {
    const privacy = new Privacy();
    privacy.add('private-credential-12345');
    const output: string[] = [];
    const pipe = privacy.stream((s) => output.push(s));
    pipe.push('\ud83d');
    expect(output).toEqual([]);
    pipe.push('\udca1 private-cred');
    expect(output.join('')).toEqual('💡 ');
    pipe.end(true);
    expect(output.join('')).toEqual('💡 [redacted]');
});
