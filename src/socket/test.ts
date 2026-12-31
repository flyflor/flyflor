import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Mock } from '../../example/mock';
import { Client } from '../../example/connection';
import type { Startup } from './contract';
import { Container } from '../container';
import { SocketServer } from './server';
import type { Message } from './protocol';

interface Waiting {
    match: (message: Message) => boolean;
    resolve: (message: Message) => void;
    reject: (reason: Error) => void;
}

const matchesId = (id: string) => (message: Message) => 'id' in message && message.id === id;

class Peer {
    public readonly socket: WebSocket;
    public readonly ended: Promise<{ code: number; reason: string }>;
    private readonly messages: Message[];
    private readonly waiting: Waiting[];
    private opening: { resolve: () => void; reject: (reason: Error) => void } | undefined;
    private closed: Error | undefined;

    public constructor(url: string) {
        this.socket = new WebSocket(url);
        this.messages = [];
        this.waiting = [];
        this.opening = undefined;
        this.closed = undefined;
        this.ended = new Promise((accept) => {
            this.socket.addEventListener('close', (event) => accept({ code: event.code, reason: event.reason }));
        });
        this.socket.addEventListener('message', (event) => this.receive(JSON.parse(String(event.data)) as Message));
        this.socket.addEventListener('open', () => {
            const opening = this.opening;
            this.opening = undefined;
            opening?.resolve();
        });
        this.socket.addEventListener('close', () => this.fail(new Error('Peer closed')));
        this.socket.addEventListener('error', () => this.fail(new Error('Connection failed')));
    }

    public connect(): Promise<void> {
        if (this.closed) return Promise.reject(this.closed);
        if (this.socket.readyState === WebSocket.OPEN) return Promise.resolve();
        return new Promise<void>((accept, reject) => {
            this.opening = { resolve: accept, reject };
        });
    }

    public request(id: string, method: string, params: unknown = {}): void {
        this.socket.send(JSON.stringify({ type: 'request', id, method, params }));
    }

    public next(match: (message: Message) => boolean): Promise<Message> {
        const index = this.messages.findIndex(match);
        if (index >= 0) return Promise.resolve(this.messages.splice(index, 1)[0]);
        if (this.closed) return Promise.reject(this.closed);
        return new Promise((accept, reject) => {
            this.waiting.push({ match, resolve: accept, reject });
        });
    }

    public drain(): Message[] {
        return this.messages.splice(0);
    }

    public dispose(): void {
        this.fail(new Error('Peer disposed'));
        this.socket.close();
    }

    private fail(error: Error): void {
        if (this.closed === undefined) this.closed = error;
        const opening = this.opening;
        this.opening = undefined;
        opening?.reject(error);
        for (const waiting of this.waiting.splice(0)) waiting.reject(error);
    }

    private receive(message: Message): void {
        const index = this.waiting.findIndex((waiting) => waiting.match(message));
        if (index >= 0) {
            const waiting = this.waiting.splice(index, 1)[0];
            waiting.resolve(message);
        } else {
            if (this.messages.length >= 256) throw new Error('Test output limit');
            this.messages.push(message);
        }
    }
}

let container: Container, service: SocketServer, info: Startup, provider: Mock;
let peers: Peer[], clients: Client[];
beforeEach(async () => {
    provider = await Mock.create();
    peers = [];
    clients = [];
    const before = process.env.FLYFLOR_PROJECT;
    process.env.FLYFLOR_PROJECT = provider.root;
    try {
        container = new Container();
        service = await container.resolve(SocketServer);
        info = service.start();
    } finally {
        if (before === undefined) delete process.env.FLYFLOR_PROJECT;
        else process.env.FLYFLOR_PROJECT = before;
    }
});
afterEach(async () => {
    for (const peer of peers) peer.dispose();
    await Promise.all(clients.map((c) => c.dispose()));
    await container.dispose();
    await provider.dispose();
});
async function peer(auth = true) {
    const conn = new Peer(info.url);
    peers.push(conn);
    await conn.connect();
    if (auth) {
        conn.request('entry', 'authenticate', { token: info.token });
        expect(await conn.next(matchesId('entry'))).toMatchObject({
            type: 'result',
            result: { authenticated: true, instance: info.instance },
        });
    }
    return conn;
}
async function connect() {
    const client = await Client.connect(info as import('../../docs/protocol/types').Startup);
    clients.push(client);
    return client;
}
test('binds only a loopback endpoint and requires one-time authentication per connection', async () => {
    expect(info.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/socket$/);
    expect(info.protocol).toBe(1);
    expect(info.token).toMatch(/^[a-f0-9]{64}$/);
    expect(service.start()).toEqual(info);
    const base = info.url.replace('ws:', 'http:');
    expect((await fetch(base)).status).toBe(426);
    expect((await fetch(base + '/other')).status).toBe(404);
    const bad = await peer(false);
    bad.request('first', 'chat.history');
    expect(await bad.next(matchesId('first'))).toMatchObject({ type: 'error', error: { code: 'AUTH_REQUIRED' } });
    bad.request('wrong', 'authenticate', { token: '0'.repeat(64) });
    expect(await bad.next(matchesId('wrong'))).toMatchObject({ type: 'error', error: { code: 'AUTH_FAILED' } });
    expect((await bad.ended).code).toBe(1008);
    const current = await peer();
    current.request('again', 'authenticate', { token: info.token });
    expect(await current.next(matchesId('again'))).toMatchObject({
        type: 'error',
        error: { code: 'ALREADY_AUTHENTICATED' },
    });
    expect(JSON.stringify(service.events.snapshot())).not.toContain(info.token);
});
test('correlates malformed records and rejects removed tools, unknown keys and bad cursor ranges', async () => {
    const conn = await peer();
    conn.socket.send('{');
    expect(await conn.next(() => true)).toMatchObject({ type: 'error', id: null, error: { code: 'INVALID_JSON' } });
    for (const [method, params, code] of [
        ['fs.read', {}, 'METHOD_NOT_FOUND'],
        ['tool.list', {}, 'METHOD_NOT_FOUND'],
        ['exec', {}, 'METHOD_NOT_FOUND'],
        ['cluster', {}, 'METHOD_NOT_FOUND'],
        ['chat.start', { text: ' ' }, 'INVALID_PARAMS'],
        ['chat.history', { other: true }, 'INVALID_PARAMS'],
        ['chat.cancel', [], 'INVALID_PARAMS'],
        ['events.replay', { limit: 0 }, 'INVALID_PARAMS'],
        ['events.replay', { since: 9999999 }, 'INVALID_PARAMS'],
        ['events.subscribe', { filter: { layers: ['debug'] } }, 'INVALID_PARAMS'],
    ] as const) {
        conn.request('id', method, params);
        expect(await conn.next(matchesId('id'))).toMatchObject({ type: 'error', id: 'id', error: { code } });
    }
    for (const data of [{ trace: { turn: crypto.randomUUID() } }, { extra: 1 }]) {
        conn.socket.send(JSON.stringify({ type: 'request', method: 'chat.history', id: 'frame', ...data }));
        expect(await conn.next(matchesId('frame'))).toMatchObject({
            type: 'error',
            error: { code: 'trace' in data ? 'INVALID_TRACE' : 'INVALID_REQUEST' },
        });
    }
    expect(() => service.protocol.decode('字'.repeat(350000))).toThrow('MiB');
});
for (const malformed of [false, true]) {
    test('duplicate active id has an uncorrelated terminal even for invalid params ' + String(malformed), async () => {
        const conn = await peer();
        provider.handler = () => provider.streamPending();
        conn.request('same', 'chat.start', { text: 'work' });
        await conn.next((m) => m.type === 'event' && m.event.name === 'agent.turn.started');
        conn.request('same', 'chat.reset', malformed ? null : {});
        expect(await conn.next((m) => m.type === 'error')).toMatchObject({ id: null, error: { code: 'DUPLICATE_ID' } });
        expect((await conn.ended).code).toBe(1008);
        expect(conn.drain().filter((m) => m.type === 'error' || m.type === 'result')).toEqual([]);
    });
}
test('matches cutover pages, public business events and session-bound diagnostics', async () => {
    const a = await connect(),
        b = await connect();
    const sa = await a.session,
        sb = await b.session;
    expect(sa).not.toBe(sb);
    for (const method of ['events.replay', 'events.subscribe'] as const)
        await expect(a.call(method, { filter: { session: sb } })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    const { subscription, until } = await a.subscribe({}, 0, 1);
    const trace = { turn: crypto.randomUUID(), span: crypto.randomUUID(), parent: crypto.randomUUID() };
    const reply = await a.call('chat.start', { text: 'one' }, trace);
    expect(reply.turn).toBe(trace.turn);
    await b.call('chat.start', { text: 'another' });
    const business = a.timeline.ordered();
    expect(business.every((e) => e.session === sa && e.layer === 'business')).toBe(true);
    const history = await a.replay(until, undefined, { layers: ['diagnostic', 'business'] }, 2);
    expect(history.events.every((e) => e.scope === 'kernel' || e.session === sa)).toBe(true);
    expect(history.events.find((e) => e.turn === trace.turn && e.name === 'socket.request.started')?.parent).toBe(
        trace.span,
    );
    expect(history.events.filter((e) => e.layer === 'business')).toEqual(
        business.filter((e) => e.id > until).filter((e) => e.layer === 'business'),
    );
    expect((await b.call('events.unsubscribe', { subscription })).removed).toBe(false);
    expect((await a.call('events.unsubscribe', { subscription })).removed).toBe(true);
    expect((await a.call('events.unsubscribe', { subscription })).removed).toBe(false);
});
test('limits live subscriptions and frees capacity on unsubscribe', async () => {
    const client = await connect();
    const list = await Promise.all(Array.from({ length: 32 }, () => client.call('events.subscribe', {})));
    await expect(client.call('events.subscribe', {})).rejects.toMatchObject({ code: 'SUBSCRIPTION_LIMIT' });
    await client.call('events.unsubscribe', { subscription: list[0]!.subscription });
    expect((await client.call('events.subscribe', {})).subscription).toBeTruthy();
});
test('disconnect cancels active model work, clears history and produces one close', async () => {
    const client = await connect(),
        session = await client.session;
    const waiting = Promise.withResolvers<void>();
    provider.handler = () => {
        waiting.resolve();
        return provider.streamPending();
    };
    const closed = Promise.withResolvers<void>();
    const off = service.events.subscribe({ session, layers: ['diagnostic'], names: ['socket.closed'] }, () =>
        closed.resolve(),
    );
    const failed = client.call('chat.start', { text: 'work' }).then(
        () => false,
        () => true,
    );
    await waiting.promise;
    await client.dispose();
    await closed.promise;
    off();
    expect(await failed).toBe(true);
    const events = service.events.snapshot().filter((e) => e.session === session);
    for (const name of ['agent.turn.cancelled', 'model.call.cancelled', 'session.close.finished', 'socket.closed'])
        expect(events.filter((e) => e.name === name)).toHaveLength(1);
    const fresh = await connect();
    expect((await fresh.call('chat.history', {})).messages).toEqual([]);
});
test('stops with open connections, no history survives release', async () => {
    const client = await connect();
    await client.call('chat.start', { text: 'first' });
    await service.dispose();
    await client.closed;
    expect(() => service.start()).toThrow('closing');
    expect(service.events.snapshot().some((e) => e.name === 'session.close.finished')).toBe(true);
});
test('slow consumer closes at the send limit instead of dropping the event silently', () => {
    const controller = new AbortController();
    let code = 0,
        sends = 0;
    const socket = {
        readyState: 1,
        data: { controller, id: crypto.randomUUID() },
        getBufferedAmount: () => 4 * 1048576,
        close: (value: number) => (code = value),
        send: () => ++sends,
    };
    const send = Reflect.get(service, 'send') as (socket: unknown, frame: Message) => number;
    expect(() => send.call(service, socket, { type: 'result', id: 'x', result: {} })).toThrow('queue');
    expect(controller.signal.aborted).toBe(true);
    expect(code).toBe(1013);
    expect(sends).toBe(0);
});
