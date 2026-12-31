import { expect, test } from 'bun:test';
import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { link, source } from './link';
import { hostname, templates } from './prepare';

test('site packaging supplies one validated host to the gateway and reverse proxy without changing templates', async () => {
    const host = 'agent.example.com';
    const site = await templates('https://' + host);
    expect(site.get('web.service')).toContain('Environment=FLYFLOR_ORIGIN=https://' + host + '\n');
    expect(site.get('site.caddy')).toStartWith(host + ' {');
    for (const [name, text] of site) {
        expect(text).not.toContain('{{host}}');
        const source = await readFile(join(import.meta.dir, name), 'utf8');
        expect(source).toBe(text.replace(host, '{{host}}'));
    }
});

test('invalid deployment origins are rejected without echoing private input', async () => {
    for (const value of [
        undefined,
        '',
        'http://example.com',
        'https://localhost',
        'https://127.0.0.1',
        'https://name@example.com',
        'https://example.com:443',
        'https://example.com/',
        'https://example.com/path',
        'https://example.com?data',
        'https://example.com#part',
        'https://example.com\nextra',
        'https://*.example.com',
        'https://a..test',
        'https://-invalid.test',
        'https://example.com' + '\n',
        'https://' + 'a'.repeat(64) + '.example.com',
    ])
        expect(() => hostname(value)).toThrow(/^Set FLYFLOR_ORIGIN to an HTTPS origin with a lowercase DNS hostname$/);
    await expect(templates(undefined)).rejects.toThrow('FLYFLOR_ORIGIN');
});

test('the local relay requires exactly one resolved CC Switch or dsh reference and an HTTPS provider', () => {
    const model = {
        baseUrl: 'https://example.test/v1',
        protocol: 'openai' as const,
        id: 'demo',
        apiKey: crypto.randomUUID(),
    };
    expect(source({ ...model, switch: 'demo' })).toBe(model.apiKey);
    expect(source({ ...model, dsh: 'DEMO_KEY' })).toBe(model.apiKey);
    for (const patch of [
        {},
        { apiKeyEnv: 'DEMO_KEY' },
        { dsh: 'DEMO_KEY', switch: 'demo' },
        { dsh: 'DEMO_KEY', apiKey: undefined },
        { dsh: 'DEMO_KEY', baseUrl: 'http://example.test' },
        { switch: 'demo', protocol: 'anthropic' as const },
    ]) {
        expect(() => source({ ...model, ...patch })).toThrow('reference');
    }
});

test('rejects unsafe SSH aliases before loading local configuration', async () => {
    for (const name of ['', '-L', 'host with space', 'user@host', 'host\ncommand'])
        await expect(link(name)).rejects.toThrow('trusted SSH alias');
});

const python = process.platform !== 'win32' && Bun.which('python3');
const entry = `
import os, runpy, sys
from pathlib import Path
publish = runpy.run_path(sys.argv[1])['publish']
root = Path(sys.argv[2])
publish(root / sys.argv[3], root / "link", os.getuid(), os.getgid(), root / "credential")
`;
test.skipIf(!python)(
    'private model link rejects concurrent owners, recovers stale sockets and cleans up only its own listener',
    async () => {
        const root = await mkdtemp('/tmp/ff-');
        const target = join(root, 'link/provider.sock');
        const peers = new Set<Bun.Subprocess>();
        const servers: Bun.Server<undefined>[] = [];
        function create(name: string) {
            const server = Bun.serve<undefined>({ unix: join(root, name), fetch: () => new Response(name) });
            servers.push(server);
            return server;
        }
        async function start(name: string) {
            create(name);
            const child = Bun.spawn(['python3', '-I', '-c', entry, join(import.meta.dir, 'relay.py'), root, name], {
                stdin: 'pipe',
                stdout: 'pipe',
                stderr: 'pipe',
            });
            peers.add(child);
            const ready = await child.stdout.getReader().read();
            if (ready.done) throw new Error(await new Response(child.stderr).text());
            expect(new TextDecoder().decode(ready.value).trim()).toBe('Flyflor model link ready');
            return child;
        }
        async function denied(name: string) {
            create(name);
            const child = Bun.spawn(['python3', '-I', '-c', entry, join(import.meta.dir, 'relay.py'), root, name], {
                stdin: 'ignore',
                stdout: 'pipe',
                stderr: 'pipe',
            });
            expect(await child.exited).not.toBe(0);
            expect(await lstat(join(root, name)).catch(() => null)).toBeNull();
            return new Response(child.stderr).text();
        }
        const request = async () => (await fetch('http://localhost/', { unix: target, keepalive: false })).text();
        try {
            const one = await start('one');
            expect((await lstat(target)).mode & 0o777).toBe(0o600);
            expect((await lstat(join(root, 'link'))).mode & 0o777).toBe(0o710);
            expect(await request()).toBe('one');
            expect(await denied('duplicate')).toContain('already active');
            expect(await request()).toBe('one');
            one.kill('SIGKILL');
            await one.exited;
            expect(await denied('live')).toContain('already active');
            expect(await request()).toBe('one');
            await servers[0]!.stop(true);
            expect((await lstat(target)).isSocket()).toBe(true);
            const two = await start('two');
            expect(await request()).toBe('two');
            two.stdin.end();
            expect(await two.exited).toBe(0);
            expect(await lstat(target).catch(() => null)).toBeNull();
            await writeFile(target, 'keep');
            expect(await denied('file')).toContain('unexpected relay file');
            expect(await readFile(target, 'utf8')).toBe('keep');
            await rm(target);
            await symlink(join(root, 'missing'), target);
            expect(await denied('symbolic')).toContain('unexpected relay file');
            expect((await lstat(target)).isSymbolicLink()).toBe(true);
            await rm(target);
            await writeFile(join(root, 'credential'), 'configured');
            expect(await denied('second')).toContain('already has a model credential');
            await rm(join(root, 'credential'));
            await chmod(join(root, 'link'), 0o777);
            expect(await denied('directory')).toContain('Unsafe relay directory');
            await chmod(join(root, 'link'), 0o710);
            const third = await start('third');
            await rm(target);
            await writeFile(target, 'replacement');
            third.stdin.end();
            expect(await third.exited).toBe(0);
            expect(await readFile(target, 'utf8')).toBe('replacement');
        } finally {
            for (const child of peers) if (child.exitCode === null && !child.killed) child.kill();
            await Promise.all([...peers].map((p) => p.exited));
            await Promise.all(servers.map((s) => s.stop(true)));
            await rm(root, { force: true, recursive: true });
        }
    },
);
