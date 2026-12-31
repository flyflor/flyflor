import assert from 'node:assert/strict';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import Zip from 'adm-zip';
import metadata from '../package.json';
import typescript from '../tsconfig.json';
import { version } from '../docs/protocol/types';

// Package only this public surface. Never walk the working copy, a local
// installation or the credentials directory to decide what to distribute.
const dependencies = [
    '@types/bun',
    '@vue/compiler-sfc',
    'lucide-vue-next',
    'markdown-it',
    'sass',
    'typescript',
    'vue',
    'vue-tsc',
] as const;
const sources = [
    'docs/index.ts',
    'docs/client/index.ts',
    'docs/event/index.ts',
    'docs/protocol/index.ts',
    'docs/protocol/types.ts',
    'docs/protocol/schema.json',
    'docs/overview.md',
    'example/index.ts',
    'example/client.ts',
    'example/launcher.ts',
    'example/connection.ts',
    'example/mock.ts',
    'example/test.ts',
    'example/models.json',
    'example/cases.json',
    ...[
        'access',
        'buffer',
        'build',
        'context',
        'demo',
        'feed',
        'filter',
        'gateway',
        'index',
        'login',
        'main',
        'markdown',
        'server',
        'session',
        'tree',
        'tunnel',
        'workspace',
    ].map((name) => 'example/web/' + name + '.ts'),
    ...[
        'activity',
        'app',
        'branch',
        'composer',
        'copy',
        'dialog',
        'exchange',
        'inspector',
        'login',
        'mark',
        'threads',
    ].map((name) => 'example/web/' + name + '.vue'),
    'example/web/page.html',
];

type Lock = { workspaces: { '': { name: string } }; packages: Record<string, unknown> };
const json = (value: unknown) => JSON.stringify(value, null, 4) + '\n';

async function run(cwd: string, ...args: string[]) {
    const command = Bun.spawn([process.execPath, ...args], {
        cwd,
        stdin: 'ignore',
        stdout: 'inherit',
        stderr: 'inherit',
        env: {
            ...process.env,
            FLYFLOR_PROJECT: undefined,
            FLYFLOR_PASSWORD: undefined,
            FLYFLOR_PORT: undefined,
            NODE_PATH: undefined,
        },
    });
    assert.equal(await command.exited, 0, 'Client kit failed during ' + args.join(' '));
}

async function lockfile(folder: string, manifest: string) {
    // Ask this project's Bun to prune an existing graph, then ensure that
    // neither a new resolution nor a platform-specific substitution slipped in.
    const seed = Bun.JSONC.parse(await readFile('bun.lock', 'utf8')) as Lock;
    seed.workspaces[''].name = JSON.parse(manifest).name;
    await writeFile(join(folder, 'package.json'), manifest);
    await writeFile(join(folder, 'bun.lock'), json(seed));
    await run(folder, 'install', '--lockfile-only', '--ignore-scripts');
    const text = await readFile(join(folder, 'bun.lock'), 'utf8');
    const lock = Bun.JSONC.parse(text) as Lock;
    assert.deepEqual(lock.workspaces[''], {
        name: seed.workspaces[''].name,
        devDependencies: JSON.parse(manifest).devDependencies,
    });
    // Removing a dependency can hoist a formerly nested version. Match the
    // complete descriptor (including integrity), not its former install path.
    const pinned = new Set(Object.values(seed.packages).map((entry) => JSON.stringify(entry)));
    for (const [name, entry] of Object.entries(lock.packages))
        assert.ok(pinned.has(JSON.stringify(entry)), 'Resolution drift for ' + name);
    return text;
}

async function collect(folder: string) {
    assert.equal(version, metadata.version, 'Run bun run generate first');
    const { name, engines, scripts, devDependencies } = metadata;
    const manifest = json({
        name: name + '-client',
        private: true,
        version,
        type: 'module',
        engines,
        scripts: {
            typecheck: scripts.typecheck,
            frontend: scripts.frontend,
            client: scripts.client,
            web: scripts.web + ' --binary',
            demo: scripts.demo + ' --binary',
            test: 'bun test ./example/test.ts',
        },
        devDependencies: Object.fromEntries(dependencies.map((key) => [key, devDependencies[key]])),
    });
    const files = new Map<string, string>([
        ['package.json', manifest],
        ['bun.lock', await lockfile(folder, manifest)],
        [
            'tsconfig.json',
            json({ ...typescript, include: ['index.ts', 'example/**/*.ts', 'example/**/*.vue', 'docs/**/*.ts'] }),
        ],
        ['index.ts', "export { Client, Timeline, type Node } from './example';\n"],
        [
            'README.md',
            '# Flyflor 独立客户端\n\n[安装与验证](docs/client/package.md) · [客户端手册](docs/overview.md) · [协议类型](docs/protocol/types.ts) · [JSON Schema](docs/protocol/schema.json) · [Vue 页面](example/web/app.vue)\n',
        ],
    ]);
    const root = await realpath('.');
    const pending = new Set(sources);
    const links = new Set<string>();
    function follow(path: string, text: string) {
        for (const [, href] of text.replace(/\x60{3}[\s\S]*?\x60{3}/g, '').matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
            if (!href || /^(?:https?:|#)/.test(href)) continue;
            const target = posix.join(posix.dirname(path), href.split('#')[0]!);
            links.add(target);
            if (/^docs\/(?:client\/|event\/|protocol\/)?[a-z]+\.md$/.test(target)) pending.add(target);
        }
    }
    follow('README.md', files.get('README.md')!);
    for (const path of pending) {
        assert.ok(
            (await lstat(path)).isFile() && (await realpath(path)) === join(root, path),
            'Invalid client resource ' + path,
        );
        let text = await readFile(path, 'utf8');
        if (path === 'docs/client/web.md') text = text.split('## 隔离部署')[0]!.trimEnd() + '\n';
        if (path.endsWith('.md')) follow(path, text);
        if (/\.(?:vue|ts)$/.test(path))
            assert.doesNotMatch(text, /\b(?:from|import|require)\s*\(?\s*['"][^'"]*\/(src|deploy)\//);
        files.set(path, text);
    }
    for (const path of links) assert.ok(files.has(path), 'Unpackaged client link ' + path);
    for (const path of files.keys())
        assert.ok(files.has(posix.join(posix.dirname(path), 'index.ts')), 'Missing index for ' + path);
    return files;
}

async function verify(archive: Zip, folder: string) {
    await mkdir(folder);
    archive.extractAllTo(folder);
    // Build with nothing from the kernel in the tree or on the resolution path.
    await run(folder, 'install', '--frozen-lockfile', '--ignore-scripts');
    await run(folder, 'run', 'typecheck');
    await run(folder, 'run', 'frontend');
    const app = process.platform === 'win32' ? 'app.exe' : 'app';
    await copyFile(resolve(app), join(folder, app));
    await cp('prompts', join(folder, 'prompts'), { recursive: true, filter: (path) => !path.endsWith('.ts') });
    await run(folder, 'run', 'test');
}

export async function kit(check: boolean) {
    const temp = await mkdtemp(join(tmpdir(), 'flyflor-kit-'));
    const output = join('dist', 'flyflor-client-' + metadata.version + '.zip');
    const staging = output + '.' + crypto.randomUUID();
    try {
        const files = await collect(temp);
        const zip = new Zip();
        for (const path of [...files.keys()].sort()) {
            const member = zip.addFile(path, Buffer.from(files.get(path)!));
            member.header.time = new Date(2000, 0, 1);
        }
        await mkdir('dist', { recursive: true });
        await writeFile(staging, zip.toBuffer(), { flag: 'wx', mode: 0o600 });
        const archive = new Zip(staging);
        assert.equal(archive.getEntries().length, files.size);
        for (const [path, content] of files)
            assert.ok(archive.readFile(path)?.equals(Buffer.from(content)), 'Invalid ZIP content ' + path);
        if (check) await verify(archive, join(temp, 'client'));
        await rename(staging, output);
        console.log('Flyflor ' + metadata.version + ' · ' + files.size + ' client files · ' + output);
    } finally {
        await rm(staging, { force: true });
        await rm(temp, { recursive: true, force: true });
    }
}
if (import.meta.main) await kit(process.argv.includes('--verify'));
