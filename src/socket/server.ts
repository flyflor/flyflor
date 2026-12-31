import { protocol as major, release } from '../version';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Component, Inject, Singleton } from '../container';
import { Control } from '../control';
import { EventCenter, type Scope, type Operation, type EventFilter } from '../event';
import { Protocol, ProtocolError, type Message, type Request } from './protocol';
import { methods, type Startup, type Method } from './contract';
import { Value } from '@sinclair/typebox/value';

interface Session {
    id: string;
    authenticated: boolean;
    active: Set<string>;
    subscriptions: Map<string, () => void>;
    controller: AbortController;
}
type Peer = Bun.ServerWebSocket<Session>;

@Component()
@Singleton()
export class SocketServer {
    @Inject() public events!: EventCenter;
    @Inject() public control!: Control;
    @Inject() public protocol!: Protocol;
    private server?: Bun.Server<Session>;
    private readonly token: string;
    private readonly connections: Set<Peer>;
    private readonly inflight: Set<Promise<void>>;
    private closing?: Promise<void>;
    public constructor() {
        this.token = randomBytes(32).toString('hex');
        this.connections = new Set();
        this.inflight = new Set();
    }
    public start(scope: Scope = {}): Startup {
        if (this.closing) throw new Error('Socket server is closing');
        this.events.privacy.add(this.token);
        if (!this.server) {
            const op = this.events.begin('socket.listen', {}, scope);
            try {
                this.server = Bun.serve<Session>({
                    hostname: '127.0.0.1',
                    port: 0,
                    fetch: (request, server) => this.upgrade(request, server),
                    websocket: {
                        maxPayloadLength: Protocol.limit,
                        backpressureLimit: 4 * Protocol.limit,
                        closeOnBackpressureLimit: true,
                        idleTimeout: 0,
                        open: (socket) => {
                            this.connections.add(socket);
                            this.events.emit('socket.connected', {}, { session: socket.data.id });
                        },
                        message: (socket, raw) => this.keep(this.receive(socket, raw)),
                        close: (socket) => this.keep(this.close(socket)),
                    },
                });
                op.finish({ port: this.server.port! });
            } catch (error) {
                op.fail(error);
                throw error;
            }
        }
        return {
            protocol: major,
            version: release,
            instance: this.events.instance,
            url: 'ws://127.0.0.1:' + this.server.port + '/socket',
            token: this.token,
        };
    }
    public dispose(): Promise<void> {
        return (this.closing ??= this.shutdown());
    }
    private keep(task: Promise<void>) {
        this.inflight.add(task);
        void task.then(
            () => this.inflight.delete(task),
            () => this.inflight.delete(task),
        );
    }
    private upgrade(request: globalThis.Request, server: Bun.Server<Session>) {
        if (this.closing || this.connections.size >= 64) return new Response('Unavailable', { status: 503 });
        if (new URL(request.url).pathname !== '/socket') return new Response('Not found', { status: 404 });
        if (
            !server.upgrade(request, {
                data: {
                    id: randomUUID(),
                    authenticated: false,
                    active: new Set(),
                    subscriptions: new Map(),
                    controller: new AbortController(),
                },
            })
        )
            return new Response('WebSocket required', { status: 426 });
    }
    private async receive(socket: Peer, raw: string | Buffer) {
        const session = socket.data;
        if (session.controller.signal.aborted) return;
        let id: string | null = null,
            op: Operation<'socket.request'> | undefined,
            unstream: (() => void) | undefined;
        let scope: Scope = { session: session.id };
        let registered = false;
        try {
            const request = this.protocol.decode(raw);
            if (session.active.has(request.id)) throw new ProtocolError('DUPLICATE_ID', 'Request id already active');
            id = request.id;
            if (session.active.size >= 32) throw new ProtocolError('REQUEST_LIMIT', 'Too many requests');
            session.active.add(id);
            registered = true;
            scope = {
                session: session.id,
                request: id,
                turn: request.trace?.turn ?? (request.method === 'chat.start' ? randomUUID() : undefined),
                span: request.trace?.span,
            };
            op = this.events.begin('socket.request', { method: request.method }, scope);
            let result: unknown;
            if (!session.authenticated) {
                if (request.method !== 'authenticate')
                    throw new ProtocolError('AUTH_REQUIRED', 'Authenticate before sending requests');
                result = this.authenticate(session, request, op.scope);
            } else {
                if (request.method === 'authenticate')
                    throw new ProtocolError('ALREADY_AUTHENTICATED', 'Already authenticated');
                if (!Object.hasOwn(methods, request.method))
                    throw new ProtocolError('METHOD_NOT_FOUND', 'Unknown method');
                const method = request.method as Method;
                if (!Value.Check(methods[method][0], request.params))
                    throw new ProtocolError('INVALID_PARAMS', 'Invalid parameters for ' + method);
                if (method === 'chat.start' || method === 'chat.reset') {
                    unstream = this.events.subscribe({ session: session.id }, (event) => {
                        if (event.request !== id || session.controller.signal.aborted) return;
                        try {
                            this.send(socket, { type: 'event', id: request.id, event });
                        } catch {
                            this.disconnect(socket);
                        }
                    });
                }
                result = await this.control.invoke(method, request.params, {
                    scope: { ...op.scope, session: session.id },
                    signal: session.controller.signal,
                    track: (filter) => this.track(socket, filter),
                    untrack: (subscription) => this.untrack(socket, subscription),
                });
            }
            const bytes = this.send(socket, { type: 'result', id, result });
            op.finish({ bytes });
        } catch (error) {
            let cause = error;
            if (id === null && cause instanceof ProtocolError) {
                if (cause.request !== null && session.active.has(cause.request))
                    cause = new ProtocolError('DUPLICATE_ID', 'Request id already active');
                else id = cause.request;
            }
            op?.fail(cause, session.controller.signal);
            const failure = this.protocol.failure(id, cause);
            failure.error.message = this.events.privacy.clean(failure.error.message);
            this.events.emit('socket.error', { code: failure.error.code }, op?.scope ?? scope, 'error');
            if (!session.controller.signal.aborted) {
                try {
                    this.send(socket, failure);
                } catch {
                    this.disconnect(socket);
                }
                if (['AUTH_FAILED', 'DUPLICATE_ID'].includes(failure.error.code)) {
                    session.controller.abort();
                    socket.close(1008, failure.error.code);
                }
            }
        } finally {
            unstream?.();
            if (registered && id !== null) session.active.delete(id);
        }
    }
    private authenticate(session: Session, request: Request, scope: Scope) {
        const op = this.events.begin('socket.auth', {}, scope);
        try {
            const token = request.params.token;
            if (
                !Value.Check(methods.authenticate[0], request.params) ||
                typeof token !== 'string' ||
                !timingSafeEqual(Buffer.from(token), Buffer.from(this.token))
            )
                throw new ProtocolError('AUTH_FAILED', 'Invalid credential');
            session.authenticated = true;
            this.control.agent.open(session.id, op.scope);
            op.finish({});
            return { authenticated: true, session: session.id, instance: this.events.instance };
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
    private track(socket: Peer, filter: EventFilter) {
        if (socket.data.subscriptions.size >= 32)
            throw new ProtocolError('SUBSCRIPTION_LIMIT', 'Too many subscriptions');
        const subscription = randomUUID();
        const stop = this.events.subscribe(filter, (event) => {
            if (socket.data.controller.signal.aborted) return;
            try {
                this.send(socket, { type: 'notify', subscription, event });
            } catch {
                this.untrack(socket, subscription);
                this.disconnect(socket);
                this.events.emit('subscription.delivery', { subscription }, { session: socket.data.id }, 'error');
            }
        });
        socket.data.subscriptions.set(subscription, stop);
        return subscription;
    }
    private disconnect(socket: Peer) {
        socket.data.controller.abort();
        socket.close(1013, 'Output unavailable');
        void this.control.agent.close(socket.data.id);
    }
    private untrack(socket: Peer, subscription: string) {
        const stop = socket.data.subscriptions.get(subscription);
        if (!stop) return false;
        stop();
        socket.data.subscriptions.delete(subscription);
        return true;
    }
    private send(socket: Peer, message: Message) {
        if (socket.readyState !== 1) throw new ProtocolError('CONNECTION_CLOSED', 'Connection closed');
        const encoded = JSON.stringify(message),
            bytes = Buffer.byteLength(encoded);
        if (bytes > Protocol.limit) throw new ProtocolError('OUTPUT_LIMIT', 'Response exceeds one MiB');
        if (socket.getBufferedAmount() + bytes > 4 * Protocol.limit || socket.send(encoded) === 0) {
            this.disconnect(socket);
            throw new ProtocolError('OUTPUT_LIMIT', 'Output queue full');
        }
        return bytes;
    }
    private async close(socket: Peer) {
        if (!this.connections.delete(socket)) return;
        socket.data.controller.abort();
        for (const stop of socket.data.subscriptions.values()) stop();
        socket.data.subscriptions.clear();
        await this.control.agent.close(socket.data.id);
        this.events.emit('socket.closed', {}, { session: socket.data.id });
    }
    private async shutdown() {
        const sockets = [...this.connections];
        for (const socket of sockets) {
            this.keep(this.close(socket));
            socket.close(1001, 'Kernel stopping');
        }
        await this.server?.stop(true);
        await Promise.allSettled([...this.inflight]);
        this.server = undefined;
    }
}
