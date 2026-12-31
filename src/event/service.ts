import { protocol } from '../version';
import { Component, Singleton, lifecycle, type Activity } from '../container';
import {
    actions,
    signals,
    type EventFilter,
    type TraceEvent,
    type KernelEvent,
    type Scope,
    type EventHandler,
    type Page,
    type ReplayOptions,
    type Name,
    type Action,
    type Start,
    type Finish,
    type Payload,
    type Signal,
    type EventLevel,
    type Layer,
} from './contract';
import { Privacy } from './privacy';

interface Subscription {
    filter: EventFilter;
    handler: EventHandler;
}
export class Operation<K extends Action> {
    public readonly scope: Scope & { span: string };
    private readonly at: number;
    private readonly center: EventCenter;
    private readonly name: K;
    private ended: boolean;
    public constructor(center: EventCenter, key: K, start: Start<K>, parent: Scope) {
        this.center = center;
        this.name = key;
        this.ended = false;
        this.at = Date.now();
        this.scope = Object.freeze({ ...parent, parent: parent.span, span: crypto.randomUUID() });
        center.emit((key + '.started') as Name, start as Payload<Name>, this.scope);
    }
    public finish(data: Finish<K>) {
        if (this.ended) return;
        this.ended = true;
        this.center.emit(
            (this.name + '.finished') as Name,
            { ...data, ms: Math.max(0, Date.now() - this.at) } as Payload<Name>,
            this.scope,
        );
    }
    public fail(error: unknown, signal?: AbortSignal) {
        if (this.ended) return;
        this.ended = true;
        const cancelled = signal?.aborted || (error instanceof Error && error.name === 'AbortError');
        const code = cancelled
            ? 'CANCELLED'
            : error instanceof Error && 'code' in error
              ? String(error.code)
              : 'FAILED';
        this.center.emit(
            (this.name + (cancelled ? '.cancelled' : '.failed')) as Name,
            {
                ms: Math.max(0, Date.now() - this.at),
                code,
                message: error instanceof Error ? error.message : 'Operation failed',
            },
            this.scope,
            cancelled ? 'warn' : 'error',
        );
    }
    public note<N extends Signal>(name: N, data: Payload<NoInfer<N>>) {
        if (this.ended) throw new Error('Operation has ended');
        return this.center.emit(name, data, this.scope);
    }
}
@Component()
@Singleton()
export class EventCenter {
    public static readonly buffer = 8192;
    public static readonly capacity = 16 * 1024 * 1024;
    public readonly instance: string;
    public readonly privacy: Privacy;
    private readonly ring: { event: TraceEvent; size: number }[];
    private readonly subscriptions: Set<Subscription>;
    private readonly queue: TraceEvent[];
    private sending: boolean;
    private next: number;
    private bytes: number;
    private failed: number;
    public constructor() {
        this.instance = crypto.randomUUID();
        this.ring = [];
        this.subscriptions = new Set();
        this.next = 1;
        this.bytes = 0;
        this.failed = 0;
        this.privacy = new Privacy();
        this.queue = [];
        this.sending = false;
    }
    public [lifecycle](a: Activity) {
        const status = a.ms === undefined ? 'started' : a.failed ? 'failed' : 'finished';
        const data =
            a.ms === undefined
                ? { component: a.component, ...(a.property ? { property: a.property } : {}) }
                : a.failed
                  ? { ms: a.ms, code: 'LIFECYCLE', message: 'Component ' + a.step + ' failed' }
                  : { ms: a.ms };
        this.emit(
            ('container.' + a.step + '.' + status) as Name,
            data,
            { span: a.span },
            a.failed ? 'error' : 'trace',
            a.at + (a.ms ?? 0),
        );
    }
    public begin<K extends Action>(name: K, data: Start<NoInfer<K>>, scope: Scope = {}): Operation<K> {
        return new Operation(this, name, data, scope);
    }
    public emit<K extends Name>(
        name: K,
        data: Payload<NoInfer<K>>,
        scope: Scope = {},
        level?: EventLevel,
        at = Date.now(),
    ): TraceEvent {
        const key = name.slice(0, name.lastIndexOf('.')) as Action;
        const layer = signals[name as Signal]?.[0] ?? actions[key]?.[0];
        if (!layer || (!Object.hasOwn(signals, name) && !/[.](started|finished|failed|cancelled)$/.test(name)))
            throw new TypeError('Unknown event');
        const body = this.privacy.data(data);
        const event = {
            ...scope,
            span: scope.span ?? crypto.randomUUID(),
            scope: scope.session ? 'session' : 'kernel',
            version: protocol,
            id: this.next++,
            at,
            name,
            level: level ?? (layer === 'diagnostic' ? 'trace' : 'info'),
            layer,
            data: body,
        } as TraceEvent;
        for (const field of Object.values(body as object)) if (Array.isArray(field)) Object.freeze(field);
        Object.freeze(body);
        Object.freeze(event);
        const size = Buffer.byteLength(JSON.stringify(event));
        this.bytes += size;
        this.ring.push({ event, size });
        while (this.ring.length > EventCenter.buffer || this.bytes > EventCenter.capacity)
            this.bytes -= this.ring.shift()!.size;
        this.queue.push(event);
        if (!this.sending) {
            this.sending = true;
            try {
                while (this.queue.length) {
                    const current = this.queue.shift()!;
                    for (const sub of [...this.subscriptions]) {
                        if (!this.matches(current, sub.filter)) continue;
                        try {
                            sub.handler(current);
                        } catch {
                            this.failed++;
                        }
                    }
                }
            } finally {
                this.sending = false;
            }
        }
        return event;
    }
    public get cursor() {
        return this.next - 1;
    }
    public failures() {
        return this.failed;
    }
    public snapshot() {
        return this.ring.map((item) => item.event);
    }
    public subscribe(filter: EventFilter, handler: EventHandler): () => void {
        const sub = { filter: structuredClone(filter), handler };
        this.subscriptions.add(sub);
        return () => {
            this.subscriptions.delete(sub);
        };
    }
    public replay({ filter = {}, since = 0, limit = 256, until = this.cursor }: ReplayOptions = {}): Page {
        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 1024 ||
            !Number.isSafeInteger(since) ||
            since < 0 ||
            !Number.isSafeInteger(until) ||
            until < since ||
            until > this.cursor
        )
            throw new RangeError('Invalid replay range');
        const earliest = this.ring[0]?.event.id ?? this.next;
        const events: TraceEvent[] = [];
        let bytes = 0,
            cursor = since,
            hasMore = false;
        for (const { event, size } of this.ring) {
            if (event.id <= since) continue;
            if (event.id > until) break;
            if (this.matches(event, filter)) {
                if (events.length >= limit || bytes + size + 1 > 1_040_000) {
                    hasMore = true;
                    break;
                }
                events.push(event);
                bytes += size + 1;
            }
            cursor = event.id;
        }
        return {
            events,
            cursor: hasMore ? cursor : until,
            earliest,
            until,
            hasMore,
            gap: since < earliest - 1 && since < until,
        };
    }
    private matches(event: KernelEvent, filter: EventFilter) {
        if (filter.session !== undefined && event.scope === 'session' && event.session !== filter.session) return false;
        if (event.scope === 'kernel' && filter.session !== undefined) {
            if (event.layer !== 'diagnostic' || !/^(?:kernel[.]|container[.]|socket[.]listen[.])/.test(event.name))
                return false;
        }
        if (!(filter.layers ?? (['business'] as Layer[])).includes(event.layer)) return false;
        if (filter.prefix && !event.name.startsWith(filter.prefix)) return false;
        if (filter.names && !filter.names.includes(event.name)) return false;
        if (filter.levels && !filter.levels.includes(event.level)) return false;
        return (['turn', 'agent', 'span'] as const).every(
            (key) => filter[key] === undefined || filter[key] === event[key],
        );
    }
}
