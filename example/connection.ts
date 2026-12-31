import {
    protocol,
    type Startup,
    type Method,
    type Inputs,
    type Outputs,
    type KernelEvent,
    type Message,
    type Filter,
    type Trace,
} from '../docs/protocol/types';

export interface Node {
    span: string;
    parent?: string;
    agent?: string;
    events: KernelEvent[];
    children: Node[];
}
export class Timeline {
    private readonly records: Map<number, { event: KernelEvent; size: number }>;
    private bytes: number;
    private floor: number;
    private high: number;
    private orderedIds: boolean;
    public readonly instance: string;
    public gap: boolean;
    public constructor(instance: string) {
        this.instance = instance;
        this.records = new Map();
        this.gap = false;
        this.bytes = 0;
        this.floor = 0;
        this.high = 0;
        this.orderedIds = true;
    }
    public accept(event: KernelEvent) {
        if (event.version !== protocol) throw new Error('Incompatible event protocol');
        const key = event.id;
        if (!Number.isSafeInteger(key) || key < 1) throw new Error('Invalid event sequence');
        if (key <= this.floor) {
            this.gap = true;
            return false;
        }
        if (this.records.has(key)) return false;
        const size = new TextEncoder().encode(JSON.stringify(event)).byteLength;
        this.orderedIds &&= key > this.high;
        this.high = Math.max(key, this.high);
        this.records.set(key, { event, size });
        this.bytes += size;
        while (this.records.size > 8192 || this.bytes > 16 * 1024 * 1024) {
            // The live path is already ordered. When a replay page arrives
            // behind live traffic, restore order once before the next eviction.
            if (!this.orderedIds) {
                const entries = [...this.records.entries()].sort(([a], [b]) => a - b);
                this.records.clear();
                for (const [id, record] of entries) this.records.set(id, record);
                this.orderedIds = true;
            }
            const earliest = this.records.keys().next().value!;
            this.bytes -= this.records.get(earliest)!.size;
            this.records.delete(earliest);
            this.floor = earliest;
            this.gap = true;
        }
        return this.records.has(key);
    }
    public ordered() {
        return [...this.records.values()].map((item) => item.event).sort((a, b) => a.id - b.id);
    }
    public tree(turn?: string) {
        const nodes = new Map<string, Node>(),
            roots: Node[] = [];
        for (const event of this.ordered()) {
            if (turn && event.turn !== turn) continue;
            if (!nodes.has(event.span))
                nodes.set(event.span, {
                    span: event.span,
                    parent: event.parent,
                    agent: event.agent,
                    events: [],
                    children: [],
                });
            nodes.get(event.span)!.events.push(event);
        }
        for (const node of nodes.values()) {
            const parent = node.parent ? nodes.get(node.parent) : undefined;
            if (parent && parent !== node) parent.children.push(node);
            else roots.push(node);
        }
        return roots;
    }
}
interface Waiting {
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
}
type Receive = (event: KernelEvent) => void;
type Frame = (message: Message) => void;
export class Client {
    private history?: Timeline;
    private lastClose?: number;
    public get closeCode() {
        return this.lastClose;
    }
    public get timeline() {
        if (!this.history) throw new Error('Not connected');
        return this.history;
    }
    public readonly session: Promise<string>;
    public readonly closed: Promise<void>;
    private readonly pending: Map<string, Waiting>;
    private readonly socket: WebSocket;
    private readonly render: Receive;
    private readonly stop?: () => Promise<void>;
    private serial: number;
    private constructor(info: Startup | undefined, render: Receive, frame: Frame, stop?: () => Promise<void>) {
        if (
            info &&
            (info.protocol !== protocol ||
                typeof info.version !== 'string' ||
                Number(info.version.split('.')[0]) !== protocol ||
                !/^ws:\/\/127[.]0[.]0[.]1:[0-9]+\/socket$/.test(info.url) ||
                !info.instance ||
                !/^[a-f0-9]{64}$/.test(info.token))
        )
            throw new Error('Invalid startup descriptor or unsupported protocol');
        if (info) this.history = new Timeline(info.instance);
        this.pending = new Map();
        this.serial = 0;
        this.stop = stop;
        this.render = render;
        const ready = Promise.withResolvers<void>(),
            closed = Promise.withResolvers<void>();
        this.closed = closed.promise;
        const handshake = info ? undefined : Promise.withResolvers<Outputs['authenticate']>();
        if (handshake)
            this.pending.set('0', {
                resolve: (data) => handshake.resolve(data as Outputs['authenticate']),
                reject: handshake.reject,
            });
        const ws = (this.socket = new WebSocket(
            info?.url ?? (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/socket',
        ));
        const reject = (error: Error) => {
            ready.reject(error);
            for (const item of this.pending.values()) item.reject(error);
            this.pending.clear();
        };
        ws.onopen = () => ready.resolve();
        ws.onerror = () => reject(new Error('Connection failed'));
        ws.onclose = (event) => {
            this.lastClose = event.code;
            reject(new Error('Disconnected (' + event.code + ')'));
            closed.resolve();
        };
        ws.onmessage = (event) => {
            try {
                const message = JSON.parse(String(event.data)) as Message;
                frame(message);
                if (message.type === 'event' || message.type === 'notify') {
                    this.receive(message.event);
                    return;
                }
                if (message.type === 'error' && message.id === null) {
                    reject(new Error(message.error.code));
                    ws.close();
                    return;
                }
                if (message.id === null) return;
                const waiting = this.pending.get(message.id);
                if (!waiting) return;
                this.pending.delete(message.id);
                if (message.type === 'error')
                    waiting.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
                else waiting.resolve(message.result);
            } catch (error) {
                reject(error instanceof Error ? error : new Error('Invalid frame'));
                ws.close();
            }
        };
        const authorized = info
            ? ready.promise.then(() => this.call('authenticate', { token: info.token }))
            : Promise.all([ready.promise, handshake!.promise]).then(([, auth]) => auth);
        this.session = authorized.then((auth) => {
            if ((info && auth.instance !== info.instance) || !auth.instance || !auth.authenticated)
                throw new Error('Unexpected kernel instance');
            this.history ??= new Timeline(auth.instance);
            return auth.session;
        });
    }
    public static async connect(
        info: Startup | undefined,
        render: Receive = () => {},
        frame: Frame = () => {},
        stop?: () => Promise<void>,
    ) {
        const client = new Client(info, render, frame, stop);
        try {
            await client.session;
            return client;
        } catch (error) {
            client.socket.close();
            throw error;
        }
    }
    public call<M extends Method>(method: M, params: Inputs[M], trace?: Trace): Promise<Outputs[M]> {
        if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Disconnected'));
        const id = String(++this.serial);
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve: (data) => resolve(data as Outputs[M]), reject });
            try {
                const frame = JSON.stringify({ type: 'request', id, method, params, trace });
                const bytes = new TextEncoder().encode(frame).byteLength;
                if (bytes > 1048576 || this.socket.bufferedAmount + bytes > 4194304)
                    throw new Error('Request or send queue exceeds protocol limits');
                this.socket.send(frame);
            } catch (error) {
                this.pending.delete(id);
                reject(error);
            }
        });
    }
    public async subscribe(filter: Filter = {}, since = 0, limit = 256) {
        const { subscription, until } = await this.call('events.subscribe', { filter });
        try {
            await this.replay(since, until, filter, limit);
            return { subscription, until };
        } catch (error) {
            await this.call('events.unsubscribe', { subscription }).catch(() => {});
            throw error;
        }
    }
    public async replay(since: number, until: number | undefined, filter: Filter = {}, limit = 256) {
        const events: KernelEvent[] = [];
        for (;;) {
            const page = await this.call('events.replay', { filter, since, until, limit });
            this.timeline.gap ||= page.gap;
            until = page.until;
            for (const item of page.events) {
                events.push(item);
                this.receive(item);
            }
            if (!page.hasMore) return { events, until };
            if (page.cursor <= since) throw new Error('Replay did not advance');
            since = page.cursor;
        }
    }
    public async dispose() {
        if (this.socket.readyState !== WebSocket.CLOSED) this.socket.close();
        await this.closed;
        await this.stop?.();
    }
    private receive(event: KernelEvent) {
        if (this.timeline.accept(event)) this.render(event);
    }
}
