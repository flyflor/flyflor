import { homedir } from 'node:os';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { chmod, copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { weights, digest, type Candidate } from './models';
import { version } from '../package.json';

export async function assemble(destination: string, install = false) {
    const directory = resolve(destination);
    const config = Bun.JSONC.parse(await readFile('example/config.jsonc', 'utf8')) as {
        model: { apiKey?: string; switch?: string; baseUrl: string };
        decision: { model: string };
    };
    if ('apiKey' in config.model || 'dsh' in config.model || 'apiKeyEnv' in config.model || !config.model.switch)
        throw new Error('Only a credential-free example is allowed');
    const model = config.decision.model as Candidate;
    const catalog = await weights(model);
    if (JSON.stringify(catalog.decision) !== JSON.stringify(config.decision))
        throw new Error('Model configuration is out of sync');
    const binary = process.platform === 'win32' ? 'app.exe' : 'app';
    const lib =
        process.platform === 'win32'
            ? 'onnxruntime.dll'
            : process.platform === 'darwin'
              ? 'libonnxruntime.1.23.2.dylib'
              : 'libonnxruntime.so.1';
    const files = new Map<string, string>([
        [binary, binary],
        ['runtime/worker.js', 'runtime/worker.js'],
        ['runtime/' + lib, 'runtime/' + lib],
        ['config.jsonc', 'example/config.jsonc'],
    ]);
    for (const path of Object.keys(catalog.files)) {
        const file = join('models', model, path);
        files.set(file, file);
    }
    for (const file of new Bun.Glob('prompts/**/*').scanSync({ onlyFiles: true }))
        if (!file.endsWith('.ts')) files.set(file.replaceAll('\\', '/'), file);
    for (const file of ['onnx', 'apache', 'notices', 'bun'])
        files.set('licenses/' + file + '.txt', 'example/licenses/' + file + '.txt');
    for (const [file, path] of Object.entries({
        typebox: '@sinclair/typebox/license',
        metadata: 'reflect-metadata/LICENSE',
        tokenizers: '@huggingface/tokenizers/LICENSE',
    }))
        files.set('licenses/' + file + '.txt', 'node_modules/' + path);
    for (const file of files.values()) {
        if (!(await lstat(file)).isFile()) throw new Error('Expected a regular file ' + file);
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const canonical = await realpath(directory);
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('Refusing symbolic link destination');
    if (!install && (await readdir(directory)).length) throw new Error('Package directory must be empty');
    const hashes: Record<string, string> = {};
    for (const [file, source] of files) {
        const target = join(directory, file);
        let current = directory;
        for (const part of relative(directory, dirname(target)).split(sep).filter(Boolean)) {
            current = join(current, part);
            await mkdir(current, { mode: 0o700 }).catch((err) => {
                if (err.code !== 'EEXIST') throw err;
            });
            if (!(await lstat(current)).isDirectory()) throw new Error('Unexpected installation path');
        }
        const child = relative(canonical, await realpath(dirname(target)));
        if (isAbsolute(child) || child === '..' || child.startsWith('..' + sep)) throw new Error('Unsafe destination');
        if (install && (file === 'config.jsonc' || file.startsWith('prompts/'))) {
            try {
                await copyFile(source, target, constants.COPYFILE_EXCL);
                await chmod(target, 0o600);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            }
            continue;
        }
        const temp = target + '.' + randomUUID();
        try {
            await copyFile(source, temp, constants.COPYFILE_EXCL);
            await chmod(temp, file === binary ? 0o755 : 0o644);
            if (!install) hashes[file] = await digest(temp);
            await rename(temp, target);
        } finally {
            await rm(temp, { force: true });
        }
    }
    if (!install)
        await writeFile(
            join(directory, 'manifest.json'),
            JSON.stringify(
                { version, platform: process.platform, arch: process.arch, model, revision: catalog.revision, hashes },
                null,
                2,
            ) + '\n',
            { flag: 'wx' },
        );
    return directory;
}
if (import.meta.main) {
    const install = process.argv.includes('--install');
    const directory = install
        ? join(homedir(), '.flyflor')
        : join('dist', 'flyflor-' + version + '-' + process.platform + '-' + process.arch);
    if (!install) {
        const staging = directory + '.' + randomUUID();
        try {
            await assemble(staging);
            const old = directory + '.old.' + randomUUID();
            const backup = await rename(directory, old).then(
                () => true,
                (error) => {
                    if (error.code !== 'ENOENT') throw error;
                    return false;
                },
            );
            try {
                await rename(staging, directory);
            } catch (error) {
                if (backup) await rename(old, directory);
                throw error;
            }
            if (backup) await rm(old, { recursive: true, force: true });
        } finally {
            await rm(staging, { recursive: true, force: true });
        }
    } else await assemble(directory, true);
    console.log('Flyflor ' + version + ' · ' + directory);
}
