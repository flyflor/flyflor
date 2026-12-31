import { createInterface, type Interface } from 'node:readline';
import { Component, Inject, Singleton } from '../container';
import { AgentService } from '../agent';
import { EventCenter, type Scope, type TraceEvent } from '../event';

@Component()
@Singleton()
export class Terminal {
    @Inject() public events!: EventCenter;
    @Inject() public agent!: AgentService;
    private readonly session: string;
    private input?: Interface;
    private off?: () => void;
    private closed: boolean;
    private active: boolean;
    private pending: Promise<void>;
    public constructor() {
        this.session = crypto.randomUUID();
        this.closed = false;
        this.active = false;
        this.pending = Promise.resolve();
    }
    public start(scope: Scope): Promise<void> {
        this.agent.open(this.session, scope);
        this.off = this.events.subscribe({ session: this.session }, (event) => this.render(event));
        const interactive = !!process.stdin.isTTY;
        const lines = (this.input = createInterface({
            input: process.stdin,
            output: process.stdout,
            terminal: interactive,
            prompt: 'flyflor › ',
        }));
        if (interactive) lines.prompt();
        return new Promise<void>((resolve, reject) => {
            lines.on('SIGINT', () => {
                if (!this.agent.cancel(this.session).cancelled) lines.close();
            });
            lines.on('line', (line) => {
                const text = line.trim();
                if (text === '/stop') {
                    this.agent.cancel(this.session);
                    return;
                }
                if (text === '/exit' || text === '/quit') {
                    if (interactive) this.agent.cancel(this.session);
                    lines.close();
                    return;
                }
                this.pending = this.pending.then(async () => {
                    if (this.closed) return;
                    try {
                        await this.execute(text);
                    } catch (error) {
                        if (error instanceof Error && error.name !== 'AbortError')
                            process.exitCode = interactive ? 0 : 1;
                        process.stderr.write(
                            this.safe(
                                this.events.privacy.clean(error instanceof Error ? error.message : 'Request failed'),
                            ) + '\n',
                        );
                    } finally {
                        this.active = false;
                        if (interactive && !this.closed) lines.prompt();
                    }
                });
            });
            lines.once('error', reject);
            lines.once('close', () => {
                this.pending.then(resolve, reject);
            });
        });
    }
    public async dispose() {
        if (this.closed) return;
        this.closed = true;
        this.input?.close();
        await this.agent.close(this.session);
        this.off?.();
    }
    private async execute(text: string) {
        if (!text) return;
        const scope = { session: this.session, request: crypto.randomUUID() };
        if (text === '/reset') {
            this.agent.reset(scope);
            return;
        }
        if (text === '/help') {
            process.stdout.write('/reset  /stop  /exit  /help\n');
            return;
        }
        this.active = true;
        await this.agent.start(scope, { text });
    }
    private render(event: TraceEvent) {
        if (!this.active) return;
        switch (event.name) {
            case 'agent.text.delta':
                process.stdout.write(this.safe(event.data.text));
                break;
            case 'agent.text.finished':
                process.stdout.write('\n');
                break;
            case 'exec.run.started':
                process.stderr.write('$ ' + this.safe(event.data.command) + '\n');
                break;
            case 'exec.output':
                process.stderr.write(this.safe(event.data.text));
                break;
            case 'exec.truncated':
                process.stderr.write('\n[output truncated]\n');
                break;
            case 'exec.run.finished':
                process.stderr.write('\n[exit ' + (event.data.exitCode ?? event.data.signal) + ']\n');
                break;
            case 'agent.child.started':
                process.stderr.write('[child ' + (event.data.index + 1) + '] ' + this.safe(event.data.task) + '\n');
                break;
            case 'agent.child.finished':
                process.stderr.write(this.safe(event.data.summary) + '\n');
                break;
            case 'decision.result':
                process.stderr.write('[decision] ' + this.safe(event.data.choice ?? 'uncertain') + '\n');
                break;
            case 'tool.call.failed':
                process.stderr.write('[tool] ' + this.safe(event.data.message) + '\n');
                break;
        }
    }
    private safe(text: string) {
        return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
    }
}
