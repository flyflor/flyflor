import { chmod, unlink } from 'node:fs/promises';

// Enforce the single configured upstream outside the shell's user and network namespace.
export async function provider(pipe: string, model: { baseUrl: string; id: string }, key?: string, relay?: string) {
    const endpoint = new URL(model.baseUrl);
    if (
        (key !== undefined && relay !== undefined) ||
        endpoint.protocol !== 'https:' ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        (key !== undefined && (!key.trim() || /[\r\n]/.test(key)))
    )
        throw new Error('Invalid remote provider');
    await unlink(pipe).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
    });
    const shutdown = new AbortController();
    const server = Bun.serve({
        unix: pipe,
        maxRequestBodySize: 8_388_608,
        async fetch(request, server) {
            server.timeout(request, 0);
            const url = new URL(request.url),
                path = url.pathname;
            if (request.method === 'GET' && path === '/ready' && !url.search && key)
                return new Response(null, { status: 204 });
            const chat = request.method === 'POST' && path === '/v1/chat/completions';
            const metadata =
                request.method === 'GET' &&
                (path === '/v1/models' || path === '/v1/models/' + encodeURIComponent(model.id));
            if (url.search || (!chat && !metadata)) return new Response(null, { status: 404 });
            const body = chat ? await request.text() : undefined;
            if (chat) {
                try {
                    const payload = JSON.parse(body!);
                    if (payload?.model !== model.id || !Array.isArray(payload.messages))
                        return new Response(null, { status: 400 });
                } catch {
                    return new Response(null, { status: 400 });
                }
            }
            if (!key && !relay) return new Response(null, { status: 503 });
            const signal = AbortSignal.any([request.signal, shutdown.signal]);
            try {
                const options = { method: request.method, body, signal, redirect: 'error' as const };
                const result = relay
                    ? await fetch('http://localhost' + path, {
                          ...options,
                          unix: relay,
                          headers: { 'content-type': 'application/json' },
                      })
                    : await fetch(model.baseUrl.replace(/\/$/, '') + path.slice(3), {
                          ...options,
                          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
                      });
                if (!result.ok) {
                    await result.body?.cancel();
                    return new Response(null, { status: result.status });
                }
                return new Response(result.body, {
                    headers: { 'Content-Type': result.headers.get('content-type') ?? 'application/json' },
                });
            } catch {
                return new Response(null, { status: 502 });
            }
        },
    });
    await chmod(pipe, 0o660);
    return async () => {
        shutdown.abort();
        await server.stop(true);
    };
}

export async function available(relay: string) {
    try {
        const response = await fetch('http://localhost/ready', { unix: relay, redirect: 'error' });
        await response.body?.cancel();
        return response.status === 204;
    } catch {
        return false;
    }
}
