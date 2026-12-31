import type { KernelEvent } from '../../docs/protocol/types';

export interface Selection {
    diagnostic: boolean;
    query: string;
    turn: string;
    agent: string;
    level: string;
}

export function agents(events: readonly KernelEvent[], turn: string) {
    const result = new Map<string, string>();
    for (const e of events) {
        if (!e.agent || (turn && e.turn !== turn)) continue;
        if (e.name === 'agent.turn.started') result.set(e.agent, '主 Agent');
        if (e.name === 'agent.child.started')
            result.set(e.agent, '子任务 ' + (e.data.index + 1) + ' · ' + e.data.task.slice(0, 48));
    }
    return result;
}
export function selectEvents(events: readonly KernelEvent[], selection: Selection) {
    const query = selection.query.trim().toLowerCase();
    return events
        .filter(
            (e) =>
                (selection.diagnostic || e.layer === 'business') &&
                (!selection.turn || e.turn === selection.turn) &&
                (!selection.agent || e.agent === selection.agent) &&
                (!selection.level || e.level === selection.level) &&
                (!query || e.name.includes(query) || e.span === query || e.parent === query),
        )
        .sort((a, b) => b.id - a.id);
}
