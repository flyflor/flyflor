import { join, resolve } from 'node:path';
import { mkdir, copyFile, cp, readFile, writeFile, chmod, unlink } from 'node:fs/promises';
import { version } from '../../package.json';
import { digest } from '../models';

export function hostname(origin: string | undefined) {
    const host = origin?.startsWith('https://') ? origin.slice(8) : '';
    const labels = host.split('.');
    if (
        host.length > 253 ||
        labels.length < 2 ||
        !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        !/^[a-z][a-z0-9-]+$/.test(labels.at(-1)!)
    )
        throw new Error('Set FLYFLOR_ORIGIN to an HTTPS origin with a lowercase DNS hostname');
    return host;
}

export async function templates(origin: string | undefined) {
    const host = hostname(origin);
    const files = new Map<string, string>();
    for (const name of ['web.service', 'site.caddy']) {
        const template = await readFile(join(import.meta.dir, name), 'utf8');
        const parts = template.split('{{host}}');
        if (parts.length !== 2) throw new Error('Expected one hostname placeholder in ' + name);
        files.set(name, parts.join(host));
    }
    return files;
}

export async function prepare() {
    if (process.platform !== 'linux' || process.arch !== 'x64')
        throw new Error('Build on the target Linux x64 platform');
    const site = await templates(process.env.FLYFLOR_ORIGIN);
    const folder = resolve('dist/site');
    const installed = resolve('dist', 'flyflor-' + version + '-linux-x64');
    const manifest = JSON.parse(await readFile(join(installed, 'manifest.json'), 'utf8'));
    if (manifest.version !== version) throw new Error('Package version mismatch');
    for (const [path, hash] of Object.entries(manifest.hashes)) {
        if ((await digest(join(installed, path))) !== hash) throw new Error('Package mismatch ' + path);
    }
    await mkdir(folder, { recursive: false });
    const kernel = join(folder, 'kernel');
    await cp(installed, kernel, { recursive: true });
    await cp('dist/web', join(folder, 'web'), { recursive: true });
    const build = await Bun.build({
        target: 'bun',
        entrypoints: ['example/web/bridge.ts', 'example/web/public.ts'],
        outdir: folder,
        minify: true,
    });
    if (!build.success) throw new AggregateError(build.logs, 'Gateway build failed');
    await copyFile(join(folder, 'bridge.js'), join(kernel, 'bridge.js'));
    await unlink(join(folder, 'bridge.js'));
    await unlink(join(kernel, 'manifest.json'));
    await copyFile(process.execPath, join(kernel, 'bun'));
    await chmod(join(kernel, 'bun'), 0o755);
    await mkdir(join(kernel, 'artifacts'));
    const config = Bun.JSONC.parse(await readFile('example/config.jsonc', 'utf8')) as {
        model: { apiKey?: string; switch?: string; baseUrl: string };
        decision: { model: string };
    };
    if ('apiKey' in config.model || 'dsh' in config.model || 'apiKeyEnv' in config.model || !config.model.switch)
        throw new Error('Only an example can be deployed');
    delete config.model.switch;
    await writeFile(join(folder, 'config.jsonc'), JSON.stringify({ model: config.model }, null, 2));
    config.model.baseUrl = 'http://127.0.0.1:24740/v1';
    await writeFile(join(kernel, 'config.jsonc'), JSON.stringify(config, null, 2));
    for (const [file, text] of site) await writeFile(join(folder, file), text, { flag: 'wx' });
    for (const file of ['kernel.service', 'install.sh', 'publish.sh'])
        await copyFile(join('example/deploy', file), join(folder, file));
}
if (import.meta.main) await prepare();
