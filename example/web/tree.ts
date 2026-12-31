import type { KernelEvent } from '../../docs/protocol/types';
export interface Branch {
    first: KernelEvent;
    items: KernelEvent[];
    children: Branch[];
    queued?: boolean;
}
export function branches(events: KernelEvent[]) {
    const nodes = new Map<string, Branch>(),
        roots: Branch[] = [];
    for (const item of [...events].sort((a, b) => a.id - b.id)) {
        const node = nodes.get(item.span) ?? ({ first: item, items: [], children: [] } as Branch);
        node.items.push(item);
        nodes.set(item.span, node);
    }
    for (const node of nodes.values()) {
        const parent = node.first.parent && nodes.get(node.first.parent);
        if (parent && parent.first.id < node.first.id) {
            parent.children.push(node);
            if (node.first.name === 'agent.child.started') {
                const { index } = node.first.data;
                node.queued =
                    parent.items.some((e) => e.name === 'cluster.queued' && e.data.index === index) &&
                    !parent.items.some((e) => e.name === 'cluster.assigned' && e.data.child === node.first.agent) &&
                    !node.items.some((e) => /[.](finished|failed|cancelled)$/.test(e.name));
            }
        } else roots.push(node);
    }
    return roots;
}
