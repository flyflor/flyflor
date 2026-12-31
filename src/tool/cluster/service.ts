import { Component, Inject, Singleton } from '../../container';
import { EventCenter, type Scope } from '../../event';
import type { Configuration } from '../../config';
import { Decision, type Question } from '../../decision';
export type Batch = { tasks: string[] } | { decisions: Question[] };
export interface Usage {
    calls: number;
    input: number;
    output: number;
    unknown: number;
}
export interface ChildResult {
    task: string;
    summary: string;
    usage: Usage;
    error?: string;
    truncated?: boolean;
}
export type Delegate = (task: string, scope: Scope, usage: Usage) => Promise<string>;

@Component()
@Singleton()
export class Cluster {
    @Inject() public events!: EventCenter;
    @Inject() public decision!: Decision;
    public constructor() {}
    public validate(input: Record<string, unknown>, config: Configuration): Batch {
        if (Object.keys(input).length !== 1) throw new TypeError('Expected exactly one batch');
        if ('decisions' in input) return { decisions: this.decision.validate(input.decisions) };
        const tasks = input.tasks;
        if (
            !Array.isArray(tasks) ||
            tasks.length < 1 ||
            tasks.length > config.agents.maxTasks ||
            tasks.some((t) => typeof t !== 'string' || !t.trim() || t.length > 8192)
        )
            throw new TypeError('Invalid task batch');
        return { tasks };
    }
    public async run(
        batch: Batch,
        config: Configuration,
        cwd: string,
        scope: Scope,
        signal: AbortSignal,
        delegate: Delegate,
    ) {
        const kind = 'tasks' in batch ? 'tasks' : 'decisions';
        const count = 'tasks' in batch ? batch.tasks.length : batch.decisions.length;
        const op = this.events.begin('cluster.run', { kind, count }, scope);
        try {
            signal.throwIfAborted();
            if ('decisions' in batch) {
                const result = await this.decision.infer(batch.decisions, config.decision, op.scope, signal);
                op.finish({ count, errors: 0 });
                return result;
            }
            const result: ChildResult[] = new Array(count);
            const children = batch.tasks.map((task, index) => {
                const agent = crypto.randomUUID();
                const child = this.events.begin('agent.child', { index, task, cwd }, { ...op.scope, agent });
                op.note('cluster.queued', { index });
                return { task, child, agent, index };
            });
            let next = 0;
            const run = async () => {
                while (next < count) {
                    const { task, child, agent, index } = children[next++]!;
                    const usage: Usage = { calls: 0, input: 0, output: 0, unknown: 0 };
                    try {
                        signal.throwIfAborted();
                        op.note('cluster.assigned', { index, child: agent });
                        const text = this.events.privacy.clean(await delegate(task, child.scope, usage));
                        signal.throwIfAborted();
                        const summary = this.events.privacy.preview(text, 8192);
                        const truncated = summary.length < text.length;
                        result[index] = { task, summary, usage, ...(truncated ? { truncated } : {}) };
                        child.finish({ summary, truncated, ...usage });
                    } catch (error) {
                        if (usage.calls) child.note('agent.child.partial', { ...usage });
                        child.fail(error, signal);
                        result[index] = {
                            task,
                            summary: '',
                            usage,
                            error: this.events.privacy.preview(
                                error instanceof Error ? error.message : 'Child failed',
                                2000,
                            ),
                        };
                    }
                }
            };
            await Promise.all(Array.from({ length: Math.min(config.agents.concurrency, count) }, run));
            signal.throwIfAborted();
            op.finish({ count, errors: result.filter((child) => child.error).length });
            return result;
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
}
