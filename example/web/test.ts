import { beforeEach, afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Container } from '../../src/container';
import { SocketServer } from '../../src/socket';
import { Access } from './access';
import { Gateway } from './gateway';
import { Tunnel, type Link } from './tunnel';
import { protocol, version, type Startup, type Message } from '../../docs/protocol/types';
import { Mock } from '../mock';
import { format } from './markdown';
import { provider, available } from './provider';
const password = crypto.randomUUID();
const digest = await Bun.password.hash(password, { algorithm: 'argon2id', memoryCost: 8192, timeCost: 2 });
let gateway: Gateway,
    assets: string,
    access: Access,
    kernel: Startup,
    container: Container,
    service: SocketServer,
    mock: Mock;
beforeEach(async () => {
    mock = await Mock.create();
    const previous = process.env.FLYFLOR_PROJECT;
    process.env.FLYFLOR_PROJECT = mock.root;
    try {
        container = new Container();
        service = await container.resolve(SocketServer);
        kernel = service.start() as Startup;
    } finally {
        if (previous === undefined) delete process.env.FLYFLOR_PROJECT;
        else process.env.FLYFLOR_PROJECT = previous;
    }
    assets = await mkdtemp(join(tmpdir(), 'flyflor-web-'));
    for (const name of ['main', 'login'])
        for (const ext of ['js', 'css', 'html']) await writeFile(join(assets, name + '.' + ext), name + ' file');
    access = new Access(digest, false);
    gateway = await Gateway.start(access, kernel, { assets });
});
afterEach(async () => {
    await gateway?.stop();
    await container.dispose();
    await mock.dispose();
    await rm(assets, { recursive: true, force: true });
});
function post(path: string, cookie = '', data?: unknown, origin = gateway.origin) {
    return fetch(gateway.origin + path, {
        method: 'POST',
        headers: { origin, cookie, 'x-flyflor': 'web', 'content-type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data),
    });
}
async function login() {
    const result = await post('/login', '', { password });
    expect(result.status).toBe(204);
    const cookie = result.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Max-Age=43200');
    return cookie.split(';')[0]!;
}
function channel(cookie: string) {
    const Transport = WebSocket as typeof WebSocket & { new (url: string, options: Bun.WebSocketOptions): WebSocket };
    const socket = new Transport(gateway.origin.replace('http:', 'ws:') + '/socket', {
        headers: { Cookie: cookie, Origin: gateway.origin },
    });
    const frames: Message[] = [];
    const authenticated = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<number>();
    const done = Promise.withResolvers<void>();
    socket.onclose = (event) => {
        closed.resolve(event.code);
        authenticated.reject(new Error('Closed before authentication'));
        done.resolve();
    };
    socket.onmessage = (event) => {
        const frame = JSON.parse(String(event.data)) as Message;
        frames.push(frame);
        if (frame.type === 'result' && frame.id === '0') authenticated.resolve();
        if (frame.type === 'result' && frame.id === 'run') done.resolve();
    };
    return { socket, frames, authenticated: authenticated.promise, closed: closed.promise, done: done.promise };
}
test('serves login only, protects assets, rejects foreign origins and limits unsuccessful logins', async () => {
    const res = await fetch(gateway.origin + '/');
    expect(await res.text()).toBe('login file');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await fetch(gateway.origin + '/login.js')).status).toBe(200);
    for (const name of ['main.js', 'main.css', 'main.html', 'socket', 'config.jsonc']) {
        expect((await fetch(gateway.origin + '/' + name)).status).toBe(401);
    }
    expect((await post('/connect')).status).toBe(401);
    expect((await post('/login', '', { password }, 'https://invalid.test')).status).toBe(403);
    expect(
        (await fetch(gateway.origin + '/login', { method: 'POST', headers: { Origin: gateway.origin } })).status,
    ).toBe(403);
    for (let i = 0; i < 6; i++) expect((await post('/login', '', { password: 'wrong' })).status).toBe(401);
    expect((await post('/login', '', { password })).status).toBe(429);
});
test('grants only authenticated same-origin access and closes the kernel session on logout', async () => {
    const cookie = await login();
    expect(await (await fetch(gateway.origin + '/', { headers: { cookie } })).text()).toBe('main file');
    expect((await fetch(gateway.origin + '/main.js', { headers: { cookie } })).status).toBe(200);
    expect(
        (await fetch(gateway.origin + '/socket', { headers: { cookie, origin: 'https://invalid.test' } })).status,
    ).toBe(403);
    expect((await post('/connect', cookie)).status).toBe(200);
    expect(await (await post('/connect', cookie)).json()).toEqual({
        protocol,
        version,
        remote: false,
        demo: false,
        configured: true,
    });
    const client = channel(cookie);
    await client.authenticated;
    expect(client.frames[0]).toMatchObject({
        type: 'result',
        id: '0',
        result: { authenticated: true, instance: kernel.instance },
    });
    mock.handler = () => mock.stream(['hello', ' socket']);
    client.socket.send(JSON.stringify({ type: 'request', id: 'run', method: 'chat.start', params: { text: 'hello' } }));
    await client.done;
    expect(client.frames.some((m) => m.type === 'event' && m.event.name === 'agent.text.delta')).toBe(true);
    expect(client.frames.at(-1)).toMatchObject({ type: 'result', id: 'run', result: { text: 'hello socket' } });
    const frames = JSON.stringify(client.frames);
    for (const value of [kernel.token, mock.secret, cookie, password, digest]) expect(frames).not.toContain(value);
    const out = await post('/logout', cookie);
    expect(out.status).toBe(204);
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await client.closed).toBe(1008);
    expect((await post('/connect', cookie)).status).toBe(401);
});
test('a readiness check follows the current relay without invalidating an authenticated conversation', async () => {
    await gateway.stop();
    let online = false,
        checks = 0;
    gateway = await Gateway.start(access, kernel, {
        assets,
        configured: async () => {
            checks++;
            return online;
        },
    });
    const cookie = await login();
    const client = channel(cookie);
    await client.authenticated;
    try {
        expect((await post('/connect')).status).toBe(401);
        expect((await post('/connect', cookie, undefined, 'https://invalid.test')).status).toBe(403);
        expect(checks).toBe(0);
        for (const connected of [false, true, false, true]) {
            online = connected;
            const response = await post('/connect', cookie);
            expect(response.headers.get('cache-control')).toBe('no-store');
            expect((await response.json()).configured).toBe(online);
        }
        expect(checks).toBe(4);
        expect(mock.calls).toHaveLength(0);
        client.socket.send(
            JSON.stringify({ type: 'request', id: 'run', method: 'chat.start', params: { text: 'one' } }),
        );
        await client.done;
        expect(client.frames.at(-1)).toMatchObject({ type: 'result', result: { text: 'Ready' } });
        expect(mock.calls).toHaveLength(1);
    } finally {
        client.socket.close();
        await client.closed;
    }
});

test('expired sessions invalidate open connections and cannot fetch protected files', async () => {
    const cookie = await login();
    const client = channel(cookie);
    await client.authenticated;
    access.get(cookie.split('=')[1]!)!.expires = 0;
    expect((await fetch(gateway.origin + '/main.js', { headers: { cookie } })).status).toBe(401);
    expect(await client.closed).toBe(1008);
});
test('secure cookie has no domain and is rotated upon successful login', async () => {
    const enabled = new Access(digest, true);
    const request = (cookie: string) =>
        new Request('https://example.test/login', {
            method: 'POST',
            body: JSON.stringify({ password }),
            headers: { cookie },
        });
    const first = (await enabled.login(request(''), 'local')).cookie!;
    expect(first).toStartWith('__Host-flyflor=');
    expect(first).toContain('; Secure');
    expect(first).not.toContain('Domain');
    const key = enabled.key(request(first));
    const next = await enabled.login(request(first), 'local');
    expect(next.cookie).not.toBe(first);
    expect(enabled.get(key)).toBeUndefined();
    enabled.dispose();
});
test.skipIf(process.platform === 'win32')(
    'Unix bridge forwards one kernel authentication and no startup secrets',
    async () => {
        await gateway.stop();
        const path = join(assets, 'agent.sock');
        const server = Bun.serve<Link>({
            unix: path,
            websocket: new Tunnel(kernel).handlers(),
            fetch(r, s) {
                if (new URL(r.url).pathname !== '/socket' || !s.upgrade(r, { data: { active: () => true } }))
                    return new Response(null, { status: 400 });
            },
        });
        try {
            gateway = await Gateway.start(access, 'ws+unix://' + path + ':/socket', { assets });
            const cookie = await login();
            const client = channel(cookie);
            await client.authenticated;
            client.socket.send(JSON.stringify({ type: 'request', id: 'run', method: 'chat.history' }));
            await client.done;
            expect(client.frames.map((frame) => frame.type)).toEqual(['result', 'result']);
            expect(JSON.stringify(client.frames)).not.toContain(kernel.token);
            client.socket.close();
            await client.closed;
        } finally {
            await server.stop(true);
        }
    },
);
test('public Markdown rejects raw executable HTML and remote images', () => {
    const html = format('<script>alert("unsafe")</script>\n\n![private](https://example.test/x.png)\n\n**ok**');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('<strong>ok</strong>');
});

test.skipIf(process.platform === 'win32')(
    'an unprovisioned gateway remains authenticated, names its state and never contacts a model',
    async () => {
        await gateway.stop();
        gateway = await Gateway.start(access, kernel, { assets, configured: false });
        expect((await post('/connect')).status).toBe(401);
        const cookie = await login();
        expect((await (await post('/connect', cookie)).json()).configured).toBe(false);
        const pipe = join(assets, 'test.sock');
        const stop = await provider(pipe, { baseUrl: 'https://example.invalid/v1', id: 'fixture' });
        try {
            const send = (model: string) =>
                fetch('http://localhost/v1/chat/completions', {
                    unix: pipe,
                    method: 'POST',
                    body: JSON.stringify({ model, messages: [] }),
                });
            expect((await send('other')).status).toBe(400);
            expect((await send('fixture')).status).toBe(503);
            expect((await fetch('http://localhost/v1/models', { unix: pipe })).status).toBe(503);
            expect((await fetch('http://localhost/other', { unix: pipe })).status).toBe(404);
        } finally {
            await stop();
        }
    },
);

test.skipIf(process.platform === 'win32')(
    'relay reports live availability and forwards only the configured model without credentials',
    async () => {
        const path = join(assets, 'link.sock');
        const target = join(assets, 'source.sock');
        const seen: string[] = [];
        const model = { id: 'fixture', baseUrl: 'https://example.invalid/v1' };
        const stop = await provider(path, model, undefined, target);
        const send = (id: string) =>
            fetch('http://localhost/v1/chat/completions', {
                unix: path,
                method: 'POST',
                headers: { authorization: 'private', cookie: 'private' },
                body: JSON.stringify({ model: id, messages: [] }),
            });
        expect(await available(target)).toBe(false);
        const backend = Bun.serve({
            unix: target,
            async fetch(req) {
                if (new URL(req.url).pathname === '/ready') return new Response(null, { status: 204 });
                seen.push(
                    req.headers.get('authorization') ?? '',
                    req.headers.get('cookie') ?? '',
                    (await req.json()).model,
                );
                return Response.json({ text: 'reply' }, { headers: { 'Set-Cookie': 'unwanted' } });
            },
        });
        try {
            expect(await available(target)).toBe(true);
            expect((await send('elsewhere')).status).toBe(400);
            expect((await fetch('http://localhost/v1/other', { unix: path })).status).toBe(404);
            expect(seen).toEqual([]);
            const result = await send(model.id);
            expect(await result.json()).toEqual({ text: 'reply' });
            expect(result.headers.get('set-cookie')).toBeNull();
            expect(seen).toEqual(['', '', model.id]);
            await expect(provider(path, model, 'unwanted', target)).rejects.toThrow('Invalid remote provider');
        } finally {
            await backend.stop(true);
            await stop();
        }
        expect(await available(target)).toBe(false);
    },
);
