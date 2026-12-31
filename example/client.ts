import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import type { KernelEvent, Message } from '../docs/protocol/types';
import { Client, type Node } from './connection';
import { Launcher } from './launcher';
export { Client, Timeline, type Node } from './connection';
export async function launch(
    command: string[],
    options: {
        cwd?: string;
        root?: string;
        render?: (event: KernelEvent) => void;
        frame?: (message: Message) => void;
    } = {},
) {
    const kernel = await Launcher.start(command, options);
    try {
        return await Client.connect(kernel.info, options.render, options.frame, () => kernel.dispose());
    } catch (error) {
        await kernel.dispose();
        throw error;
    }
}
class ConsoleClient {
    public constructor() {}
    public async run() {
        const binary = process.argv[2] ?? resolve(process.platform === 'win32' ? 'app.exe' : 'app');
        const client = await launch([binary], { render: (event) => this.render(event) });
        let input: ReturnType<typeof createInterface> | undefined;
        let active: Promise<unknown> | undefined;
        try {
            await client.subscribe();
            // Creating readline starts consuming the pipe immediately. Attach its
            // iterator before yielding so a short script and its EOF cannot be lost.
            const lines = (input = createInterface({ input: process.stdin, output: process.stdout }));
            void client.closed.then(() => lines.close());
            lines.on('SIGINT', () => {
                if (active) void client.call('chat.cancel', {}).catch(() => {});
                else lines.close();
            });
            for await (const line of lines) {
                const text = line.trim();
                if (!text) continue;
                if (text === '/exit') {
                    if (active) await client.call('chat.cancel', {});
                    break;
                }
                if (text === '/stop') {
                    await client.call('chat.cancel', {});
                    continue;
                }
                if (text === '/tree') {
                    for (const root of client.timeline.tree()) this.show(root, 0);
                    continue;
                }
                if (active) {
                    process.stderr.write('Turn active. Use /stop.\n');
                    continue;
                }
                active = client
                    .call('chat.start', { text })
                    .catch((error) => process.stderr.write(error.message + '\n'))
                    .finally(() => {
                        active = undefined;
                    });
            }
            await active;
        } finally {
            input?.close();
            await client.dispose();
        }
    }
    private render(event: KernelEvent) {
        const clean = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
        if (event.name === 'agent.text.delta') process.stdout.write(clean(event.data.text));
        if (event.name === 'agent.text.finished') process.stdout.write('\n');
        if (event.name === 'exec.output') process.stderr.write(clean(event.data.text));
        if (event.name === 'exec.run.started') process.stderr.write('$ ' + clean(event.data.command) + '\n');
        if (event.name === 'exec.truncated') process.stderr.write('[output truncated]\n');
        if (event.name === 'agent.child.started')
            process.stderr.write('[child ' + event.data.index + '] ' + clean(event.data.task) + '\n');
        if (event.name === 'agent.child.finished') process.stderr.write(clean(event.data.summary) + '\n');
    }
    private show(node: Node, depth: number) {
        process.stdout.write('  '.repeat(depth) + node.events[0]!.name + ' ' + (node.agent ?? '') + '\n');
        for (const child of node.children) this.show(child, depth + 1);
    }
}
if (import.meta.main) await new ConsoleClient().run();
