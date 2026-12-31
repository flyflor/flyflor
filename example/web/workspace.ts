import type { KernelEvent } from '../../docs/protocol/types';
import { measure, type Reading } from './context';

interface Directory {
    cwd: string;
    project: string;
}
export interface Group<T> {
    directory: string;
    label: string;
    threads: T[];
}

// The kernel owns the absolute working directory. Never merge paths using
// the browser host's filesystem conventions or just the final directory name.
export function workspaces<T extends Directory>(threads: readonly T[]): Group<T>[] {
    const folders = new Map<string, Group<T>>();
    const labels = new Set<string>();
    const collisions = new Set<string>();
    for (const thread of threads) {
        const path = thread.cwd;
        let group = folders.get(path);
        if (!group) {
            const label = thread.project;
            group = { directory: path, label, threads: [] };
            folders.set(path, group);
            if (labels.has(label)) collisions.add(label);
            labels.add(label);
        }
        group.threads.push(thread);
    }
    for (const group of folders.values()) {
        if (collisions.has(group.label)) group.label = group.directory || group.label;
    }
    return Array.from(folders.values());
}

export interface Focus {
    agent: string;
    turn: string;
}
export interface Member extends Focus {
    task: string;
    reading?: Reading;
    usage?: KernelEvent<'agent.child.partial'>['data'];
    index: number;
    span: string;
    state: 'queued' | 'running' | 'finished' | 'failed' | 'cancelled' | 'unknown';
}

// Keep a projection of the latest task batch. A long tool stream can evict
// the original start events. This projection never holds raw output or summaries.
export interface Batch {
    turn: string;
    span: string;
    total?: number;
    workers: Member[];
}

export function settle(batch?: Batch): Batch | undefined {
    if (!batch || !batch.workers.some((w) => w.state === 'running' || w.state === 'queued')) return batch;
    return {
        ...batch,
        workers: batch.workers.map((w) =>
            w.state === 'running' || w.state === 'queued' ? { ...w, state: 'unknown' } : w,
        ),
    };
}

// Called once per unique live event in wire order. For mixed replay/live data
// use members() below after merging by instance and event id.
export function track(batch: Batch | undefined, e: KernelEvent): Batch | undefined {
    if (!e.turn) return batch;
    if (e.name === 'cluster.run.started' && e.data.kind === 'tasks') {
        if (batch?.span === e.span) return batch;
        return { turn: e.turn, span: e.span, total: e.data.count, workers: [] };
    }
    if (e.name === 'agent.child.started' && e.agent && e.parent) {
        const group = batch?.span === e.parent ? batch : { turn: e.turn, span: e.parent, workers: [] };
        if (group.workers.some((w) => w.span === e.span)) return batch;
        const worker: Member = {
            turn: e.turn,
            agent: e.agent,
            task: e.data.task,
            index: e.data.index,
            span: e.span,
            state: 'queued',
        };
        return { ...group, workers: [...group.workers, worker].sort((a, b) => a.index - b.index) };
    }
    if (!batch || batch.turn !== e.turn) return batch;
    if (
        e.name === 'agent.turn.finished' ||
        e.name === 'agent.turn.cancelled' ||
        e.name === 'agent.turn.failed' ||
        (e.span === batch.span &&
            (e.name === 'cluster.run.finished' ||
                e.name === 'cluster.run.failed' ||
                e.name === 'cluster.run.cancelled'))
    )
        return settle(batch);
    if (
        e.name === 'context.estimate' ||
        e.name === 'context.compact.finished' ||
        e.name === 'model.call.started' ||
        e.name === 'model.usage'
    ) {
        const row = batch.workers.find((w) => w.agent === e.agent && w.state === 'running');
        if (!row) return batch;
        const reading = measure(row.reading, e, 'child');
        if (reading === row.reading) return batch;
        return { ...batch, workers: batch.workers.map((w) => (w === row ? { ...w, reading } : w)) };
    }
    let state: Member['state'] | undefined;
    if (e.name === 'cluster.assigned' && e.span === batch.span) state = 'running';
    else if (e.name === 'agent.child.finished') state = 'finished';
    else if (e.name === 'agent.child.cancelled') state = 'cancelled';
    else if (e.name === 'agent.child.failed') state = 'failed';
    else if (e.name !== 'agent.child.partial') return batch;
    const row = batch.workers.find((w) =>
        e.name === 'cluster.assigned' ? e.data.child === w.agent : e.span === w.span,
    );
    if (!row || (row.state !== 'queued' && row.state !== 'running') || row.state === state) return batch;
    const updated = { ...row, state: state ?? row.state };
    if (e.name === 'agent.child.partial' || e.name === 'agent.child.finished') {
        const { calls, input, output, unknown } = e.data;
        updated.usage = { calls, input, output, unknown };
    }
    return { ...batch, workers: batch.workers.map((w) => (w === row ? updated : w)) };
}

export function members(events: readonly KernelEvent[], done: boolean): Member[] {
    const batch = [...events].sort((a, b) => a.id - b.id).reduce<Batch | undefined>(track, undefined);
    return (done ? settle(batch) : batch)?.workers ?? [];
}

export function active(workers: readonly Member[], turn?: string) {
    return workers.filter(
        (worker) => worker.turn === turn && (worker.state === 'running' || worker.state === 'queued'),
    );
}

export function progress(batch: Batch | undefined, turn?: string) {
    if (!batch || batch.turn !== turn) return;
    const jobs = active(batch.workers, turn);
    if (!jobs.length) return;
    const count = (state: Member['state']) => batch.workers.filter((w) => w.state === state).length;
    return {
        total: batch.total,
        finished: count('finished'),
        failed: count('failed'),
        cancelled: count('cancelled'),
        running: count('running'),
        queued: count('queued'),
        jobs,
    };
}
