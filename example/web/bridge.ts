import { ready } from '../deploy';
import { chmod, unlink } from 'node:fs/promises';
import { Launcher } from '../launcher';
import { Tunnel, type Link } from './tunnel';

// Runs in the kernel's private network namespace. Only a Unix socket crosses it.
export async function bridge(root: string, pipe: string, provider: string) {
    const model = Bun.serve({
        hostname: '127.0.0.1',
        port: 24740,
        idleTimeout: 0,
        maxRequestBodySize: 8_388_608,
        async fetch(request) {
            const path = new URL(request.url).pathname;
            const method = request.method;
            if (!['GET', 'POST'].includes(method)) return new Response(null, { status: 405 });
            try {
                const upstream = await fetch('http://localhost' + path, {
                    unix: provider,
                    method,
                    body: method === 'POST' ? await request.arrayBuffer() : undefined,
                    signal: request.signal,
                    redirect: 'error',
                });
                return new Response(upstream.body, {
                    status: upstream.status,
                    headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' },
                });
            } catch {
                return new Response(null, { status: 502 });
            }
        },
    });
    const path = root + '/config.jsonc';
    const config = Bun.JSONC.parse(await Bun.file(path).text()) as { model: { baseUrl: string } };
    if (config.model.baseUrl !== 'http://127.0.0.1:24740/v1') throw new Error('Private endpoint is not configured');
    await unlink(pipe).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
    });
    const kernel = await Launcher.start([root + '/app'], { root });
    const tunnel = new Tunnel(kernel.info);
    const server = Bun.serve<Link>({
        unix: pipe,
        websocket: tunnel.handlers(),
        fetch(request, server) {
            if (
                new URL(request.url).pathname !== '/socket' ||
                !server.upgrade(request, { data: { active: () => true } })
            )
                return new Response(null, { status: 404 });
        },
    });
    await chmod(pipe, 0o660);
    ready();
    let closed: Promise<void> | undefined;
    const stop = () =>
        (closed ??= (async () => {
            await server.stop(true);
            await kernel.dispose();
            await model.stop(true);
        })());
    for (const event of ['SIGINT', 'SIGTERM'] as const) process.once(event, () => void stop());
    await kernel.exited;
    if (!closed) process.exitCode = 1;
    await stop();
}
if (import.meta.main) await bridge('/opt/flyflor', '/run/agent/client.sock', '/run/provider/model.sock');
