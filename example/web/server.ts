import { Access } from './access';
import { Gateway } from './gateway';
import { build } from './build';
import { join, resolve } from 'node:path';
import { Launcher } from '../launcher';
import type { Mock } from '../mock';

export class Web {
    private kernel?: Launcher;
    private server?: Gateway;
    private mock?: Mock;
    private stopping?: Promise<void>;
    public constructor() {}
    public async start(demo: boolean, binary: boolean) {
        const assets = resolve('dist/web');
        const access = await Access.local();
        await build(assets);
        const command = binary
            ? [resolve(process.platform === 'win32' ? 'app.exe' : 'app')]
            : [process.execPath, resolve('app.ts')];
        if (demo) {
            const { Mock } = await import('../mock');
            const fixture = (this.mock = await Mock.create());
            if (!binary) await Bun.write(join(fixture.cwd, 'tsconfig.json'), Bun.file('tsconfig.json'));
            const { demo } = await import('./demo');
            await demo(fixture);
        }
        const kernel = (this.kernel = await Launcher.start(command, { root: this.mock?.root, cwd: this.mock?.cwd }));
        this.server = await Gateway.start(access, kernel.info, {
            assets,
            demo,
            port: Number(process.env.FLYFLOR_PORT ?? 0),
        });
        void kernel.exited.then(() => this.stop());
        return this.server.origin;
    }
    public stop() {
        return (this.stopping ??= this.close());
    }
    private async close() {
        await this.server?.stop();
        await this.kernel?.dispose();
        await this.mock?.dispose();
    }
}
if (import.meta.main) {
    const web = new Web();
    for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => void web.stop());
    try {
        console.log(await web.start(process.argv.includes('--demo'), process.argv.includes('--binary')));
    } catch (error) {
        await web.stop();
        throw error;
    }
}
