import type { KernelEvent } from '../../docs/protocol/types';

interface RecordView {
    events: readonly KernelEvent[];
    agent?: string;
    reading?: Reading;
    error?: string;
}
type Stage = KernelEvent<'context.stage'>;
interface Change {
    event: Stage;
    child: boolean | undefined;
    branch?: Pick<KernelEvent<'agent.child.started'>['data'], 'index' | 'task'>;
    skipped?: KernelEvent<'context.skipped'>['data'];
    state: 'pending' | 'committed' | 'discarded' | 'unknown';
}
interface Estimate {
    tokens: number;
    limit: number;
    observed?: number;
}

// Only numeric data and the last call span survive eviction from the raw
// timeline. An estimate belongs to exactly one subsequent generation.
export interface Reading {
    next?: Estimate;
    estimate?: Estimate;
    span?: string;
}
export function measure(previous: Reading | undefined, e: KernelEvent, role: 'main' | 'child'): Reading | undefined {
    if (e.name === 'context.estimate') return { ...previous, next: { ...e.data } };
    if (e.name === 'context.compact.finished' && previous?.next)
        return { ...previous, next: { ...previous.next, tokens: e.data.after } };
    if (e.name === 'model.call.started' && e.data.role === role) return { span: e.span, estimate: previous?.next };
    if (e.name === 'model.usage' && e.span === previous?.span && e.data.known && previous.estimate)
        return { ...previous, estimate: { ...previous.estimate, observed: e.data.input } };
    return previous;
}

// A child and its parent can compact at the same time. Only the main model's
// next call determines the conversation gauge. Never count a summary invocation.
export function contextReport(turns: readonly RecordView[]) {
    let latest: Estimate | undefined;
    const changes: Change[] = [];
    for (const turn of turns) {
        const main = turn.agent ?? turn.events.find((e) => e.name === 'agent.turn.started')?.agent;
        const groups = new Map<string, Change['state']>();
        const pending: Stage[] = [];
        const branches = new Map<string, KernelEvent<'agent.child.started'>['data']>();
        const retained = new Map<string, KernelEvent<'context.skipped'>['data']>();
        const failed = new Set<string>();
        let reading = turn.reading;
        let discarded = !!turn.error;
        for (const e of turn.events) {
            if (e.name === 'context.compact.started') groups.set(e.span, 'pending');
            else if (e.name === 'context.compact.finished') groups.set(e.span, 'committed');
            else if (
                e.name === 'context.rollback' ||
                e.name === 'context.compact.cancelled' ||
                e.name === 'context.compact.failed'
            )
                groups.set(e.span, 'discarded');
            else if (e.name === 'agent.child.started' && e.agent) branches.set(e.agent, e.data);
            else if (e.name === 'context.skipped') retained.set(e.span, e.data);
            else if (e.name === 'context.stage') pending.push(e);
            else if (e.name === 'agent.turn.cancelled' || e.name === 'agent.turn.failed') discarded = true;
            else if ((e.name === 'agent.child.failed' || e.name === 'agent.child.cancelled') && e.agent)
                failed.add(e.agent);
            if (!turn.reading && main && e.agent === main) reading = measure(reading, e, 'main');
        }
        if (!discarded && reading?.span) latest = reading.estimate;
        for (const event of pending) {
            const branch = event.agent ? branches.get(event.agent) : undefined;
            // Batch indices repeat. Use the agent to identify the task, then
            // associate skipped candidates only with L3 of the matching operation.
            changes.push({
                event,
                branch: branch && { index: branch.index, task: branch.task },
                child: branch ? true : main && event.agent ? main !== event.agent : undefined,
                skipped: event.data.stage === 'l3' ? retained.get(event.span) : undefined,
                state:
                    discarded || (event.agent && failed.has(event.agent))
                        ? 'discarded'
                        : (groups.get(event.span) ?? 'unknown'),
            });
        }
    }
    return { latest, changes };
}
