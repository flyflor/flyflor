import { protocol, type Startup } from '../docs/protocol/types';

export class Launcher {
    public readonly info: Startup;
    private readonly child: Bun.Subprocess;
    private constructor(child: Bun.Subprocess, info: Startup) {
        this.info = info;
        this.child = child;
    }
    public static async start(command: string[], options: { cwd?: string; root?: string } = {}) {
        const child = Bun.spawn([...command, '--serve'], {
            cwd: options.cwd,
            env: {
                ...process.env,
                FLYFLOR_PASSWORD: undefined,
                NOTIFY_SOCKET: undefined,
                FLYFLOR_PROJECT: options.root,
            },
            stdout: 'pipe',
            stdin: 'ignore',
            stderr: 'inherit',
        });
        const reader = child.stdout.getReader();
        try {
            let text = '';
            for (;;) {
                const part = await reader.read();
                if (part.done || text.length + part.value.length > 4096) throw new Error('Invalid kernel startup line');
                text += new TextDecoder().decode(part.value);
                if (text.includes('\n')) break;
            }
            const info = JSON.parse(text.split('\n')[0]!) as Startup;
            if (info.protocol !== protocol || !info.url || !info.token || !info.instance)
                throw new Error('Invalid kernel version');
            return new Launcher(child, info);
        } catch (error) {
            if (child.exitCode === null) child.kill('SIGTERM');
            await child.exited;
            throw error;
        } finally {
            reader.releaseLock();
        }
    }
    public get exited() {
        return this.child.exited;
    }
    public async dispose() {
        if (this.child.exitCode === null) this.child.kill('SIGTERM');
        await this.child.exited;
    }
}
