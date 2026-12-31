import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { protocol, version, type Startup } from '../../docs/protocol/types';
import { Access } from './access';
import { Tunnel, type Link } from './tunnel';

interface Options {
    assets: string;
    origin?: string;
    port?: number;
    demo?: boolean;
    configured?: boolean | (() => Promise<boolean>);
}
export class Gateway {
    private readonly server: Bun.Server<Link>;
    private readonly access: Access;
    public readonly origin: string;
    private constructor(
        access: Access,
        destination: Startup | string,
        options: Options,
        files: Map<string, Uint8Array>,
    ) {
        this.access = access;
        if (options.origin && new URL(options.origin).protocol !== 'https:') throw new Error('HTTPS origin required');
        const tunnel = new Tunnel(destination);
        const websocket = tunnel.handlers();
        const open = websocket.open!;
        const pending = new WeakMap<Link, Set<() => void>>();
        websocket.open = (socket) => {
            const set = pending.get(socket.data);
            if (!set) return tunnel.drop(socket, 1008);
            const end = () => tunnel.drop(socket, 1008);
            set.add(end);
            socket.data.release = () => set.delete(end);
            open(socket);
        };
        this.server = Bun.serve<Link>({
            hostname: '127.0.0.1',
            port: options.port ?? 0,
            idleTimeout: 0,
            maxRequestBodySize: 4096,
            websocket,
            fetch: async (request, server) => {
                const url = new URL(request.url),
                    origin = this.origin;
                const headers = new Headers({
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer',
                    'Cross-Origin-Resource-Policy': 'same-origin',
                    'X-Frame-Options': 'DENY',
                    'Content-Security-Policy':
                        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' " +
                        origin.replace(/^http/, 'ws') +
                        "; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
                });
                const reply = (status: number) => new Response(null, { status, headers });
                if (
                    request.headers.get('host') !== new URL(origin).host ||
                    url.search ||
                    request.headers.get('sec-fetch-site') === 'cross-site'
                )
                    return reply(403);
                const key = access.key(request),
                    session = access.get(key);
                const path = url.pathname;
                if (request.method === 'POST') {
                    if (request.headers.get('origin') !== origin || request.headers.get('x-flyflor') !== 'web')
                        return reply(403);
                    if (path === '/login') {
                        const ip = options.origin
                            ? (request.headers.get('x-real-ip') ?? 'unknown')
                            : (server.requestIP(request)?.address ?? 'localhost');
                        const login = await access.login(request, ip);
                        if (login.cookie) headers.set('Set-Cookie', login.cookie);
                        return reply(login.status);
                    }
                    if (!session) return reply(401);
                    if (path === '/logout') {
                        headers.set('Set-Cookie', access.logout(key));
                        return reply(204);
                    }
                    if (path === '/connect')
                        return Response.json(
                            {
                                protocol,
                                version,
                                demo: !!options.demo,
                                remote: !!options.origin,
                                configured:
                                    typeof options.configured === 'function'
                                        ? await options.configured()
                                        : (options.configured ?? true),
                            },
                            { headers },
                        );
                    return reply(404);
                }
                if (request.method !== 'GET') return reply(405);
                if (path === '/socket') {
                    if (!session) return reply(401);
                    if (request.headers.get('origin') !== origin) return reply(403);
                    if (session.close.size >= 16) return reply(429);
                    const data = { active: () => access.get(key) === session };
                    pending.set(data, session.close);
                    if (!server.upgrade(request, { data })) return reply(426);
                    return;
                }
                const file = path === '/' ? (session ? 'main.html' : 'login.html') : path.slice(1);
                if (!session && !file.startsWith('login.')) return reply(401);
                const resource = files.get(file);
                if (!resource) return reply(404);
                headers.set(
                    'Content-Type',
                    (file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript') +
                        '; charset=utf-8',
                );
                return new Response(resource as BodyInit, { headers });
            },
        });
        this.origin = options.origin ?? 'http://127.0.0.1:' + this.server.port;
    }
    public static async start(access: Access, destination: Startup | string, options: Options) {
        const files = new Map<string, Uint8Array>();
        for (const entry of ['login', 'main'])
            for (const ext of ['html', 'css', 'js']) {
                const file = entry + '.' + ext;
                files.set(file, await readFile(join(options.assets, file)));
            }
        return new Gateway(access, destination, options, files);
    }
    public async stop() {
        this.access.dispose();
        await this.server.stop(true);
    }
}
