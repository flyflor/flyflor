import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { readFile, writeFile, stat, realpath } from 'node:fs/promises';
import { version } from '../package.json';
import { assemble } from './package';
import { digest } from './models';
import { launch } from './client';
import { Mock } from './mock';

export async function verify() {
    const release = resolve('dist', 'flyflor-' + version + '-' + process.platform + '-' + process.arch);
    const manifest = JSON.parse(await readFile(join(release, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, version);
    assert.equal(manifest.platform, process.platform);
    assert.equal(manifest.arch, process.arch);
    const binary = process.platform === 'win32' ? 'app.exe' : 'app';
    assert.ok(manifest.hashes[binary] && manifest.hashes['runtime/worker.js'] && manifest.hashes['config.jsonc']);
    for (const [name, checksum] of Object.entries(manifest.hashes)) {
        assert.equal(await digest(join(release, name)), checksum, 'Changed release file ' + name);
    }
    assert.equal(await digest(join(release, 'config.jsonc')), await digest('example/config.jsonc'));
    const image = await readFile(join(release, binary));
    for (const file of new Bun.Glob('prompts/**/*.md').scanSync({ onlyFiles: true })) {
        const content = (await readFile(file, 'utf8')).split('\n')[0]!.trim();
        assert.ok(!content || !image.includes(content), 'Embedded prompt in executable');
    }
    for (const name of ['exec', 'cluster']) {
        const definition = Bun.JSONC.parse(await readFile('prompts/tool/' + name + '.jsonc', 'utf8')) as {
            description: string;
        };
        assert.ok(!image.includes(definition.description), 'Embedded tool description');
    }
    const mock = await Mock.create();
    try {
        const prompt = join(mock.root, 'prompts/system/core.md');
        await writeFile(prompt, 'A preserved local template.\n<!-- 保留本机模板。 -->');
        const previous = await Promise.all([digest(prompt), digest(join(mock.root, 'config.jsonc'))]);
        await assemble(mock.root, true);
        assert.deepEqual(await Promise.all([digest(prompt), digest(join(mock.root, 'config.jsonc'))]), previous);
        const app = join(mock.root, binary);
        assert.equal(await digest(app), manifest.hashes[binary]);
        if (process.platform === 'darwin') {
            const check = Bun.spawn(['/usr/bin/codesign', '--verify', '--strict', app], { stderr: 'inherit' });
            assert.equal(await check.exited, 0, 'Invalid signature on installed executable');
        }
        if (process.platform !== 'win32') assert.ok((await stat(app)).mode & 0o100);
        mock.handler = () => mock.answer('installed');
        const client = await launch([app], { cwd: mock.cwd });
        try {
            const output = await client.call('chat.start', { text: 'verify' });
            assert.equal(output.text, 'installed');
            assert.ok(mock.calls[0]?.messages[0]?.content.includes('A preserved local template.'));
            assert.equal(output.cwd, await realpath(mock.cwd));
        } finally {
            await client.dispose();
        }
    } finally {
        await mock.dispose();
    }
    console.log(
        'Verified package hashes, external prompts, standalone runtime, caller cwd and configuration preservation.',
    );
}
if (import.meta.main) await verify();
