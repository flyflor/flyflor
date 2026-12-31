import { Component, Singleton, Inject, Init } from '../container';
import { SocketServer } from '../socket';
import { Terminal } from '../terminal';
import { EventCenter } from '../event';

@Component()
@Singleton()
export class Application {
    @Inject() public events!: EventCenter;
    @Inject() public socket!: SocketServer;
    @Inject() public terminal!: Terminal;
    public completed?: Promise<void>;
    public constructor() {}
    @Init()
    public initialize() {
        const args = process.argv.slice(2);
        const mode = args.includes('--serve') ? 'serve' : 'terminal';
        const op = this.events.begin('kernel.start', { mode });
        try {
            if (args.some((arg) => arg !== '--serve')) throw new Error('Usage: app [--serve]');
            if (mode === 'serve') process.stdout.write(JSON.stringify(this.socket.start(op.scope)) + '\n');
            else
                this.completed = this.terminal.start(op.scope).catch((error) => {
                    this.events.emit('kernel.error', { message: 'Terminal failed' }, undefined, 'error');
                    throw error;
                });
            op.note('kernel.ready', { mode });
            op.finish({ ready: true });
        } catch (error) {
            op.note('kernel.error', { message: 'Kernel startup failed' });
            op.fail(error);
            throw error;
        }
    }
    public async dispose() {
        const op = this.events.begin('kernel.stop', {});
        try {
            await Promise.all([this.terminal.dispose(), this.socket.dispose()]);
            op.finish({});
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
}
