import { copyFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { name } from '../package.json';
class Build {
    public constructor() {}
    public async run() {
        if (Bun.version !== '1.4.2') throw new Error('Bun 1.4.2 required');
        const output = process.platform === 'win32' ? 'app.exe' : 'app';
        await mkdir('.flyflor', { recursive: true, mode: 0o700 });
        const staging = await mkdtemp(join('.flyflor', 'build-'));
        const target = join(staging, output);
        try {
            const child = Bun.spawn(
                [process.execPath, 'build', './app.ts', '--compile', '--minify', '--keep-names', '--outfile', target],
                { stdout: 'inherit', stderr: 'inherit' },
            );
            if ((await child.exited) !== 0) throw new Error('Binary compilation failed');
            if (process.platform === 'darwin') {
                // Compiling changes Bun's Mach-O contents. Sign only the new executable for local use.
                for (const args of [
                    ['--force', '--sign', '-', '--identifier', name, '--timestamp=none'],
                    ['--verify', '--strict'],
                ]) {
                    const step = Bun.spawn(['/usr/bin/codesign', ...args, target], {
                        stdout: 'inherit',
                        stderr: 'inherit',
                    });
                    if ((await step.exited) !== 0) throw new Error('macOS local code signature check failed');
                }
            }
            const worker = await Bun.build({
                entrypoints: ['src/decision/worker.ts'],
                outdir: 'runtime',
                target: 'bun',
                minify: true,
            });
            if (!worker.success) throw new AggregateError(worker.logs, 'Worker build failed');
            const file =
                process.platform === 'win32'
                    ? 'onnxruntime.dll'
                    : process.platform === 'darwin'
                      ? 'libonnxruntime.1.23.2.dylib'
                      : 'libonnxruntime.so.1';
            await mkdir('runtime', { recursive: true });
            await copyFile(
                join('node_modules/onnxruntime-node/bin/napi-v6', process.platform, process.arch, file),
                join('runtime', file),
            );
            await rename(target, output);
        } finally {
            await rm(staging, { recursive: true, force: true });
        }
    }
}
if (import.meta.main) await new Build().run();
