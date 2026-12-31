import type { Startup } from '../../docs/protocol/types';

export interface Link {
    active: () => boolean;
    release?: () => void;
    upstream?: WebSocket;
    ready?: boolean;
}
type Peer = Bun.ServerWebSocket<Link>;
const limit = 1024 * 1024;
export class Tunnel {
    private readonly destination: Startup | string;
    public constructor(destination: Startup | string) {
        this.destination = destination;
    }
    public handlers(): Bun.WebSocketHandler<Link> {
        return {
            maxPayloadLength: limit,
            backpressureLimit: 4 * limit,
            closeOnBackpressureLimit: true,
            idleTimeout: 0,
            open: (socket) => this.start(socket),
            message: (socket, raw) => {
                if (!socket.data.active()) return this.drop(socket, 1008);
                const next = socket.data.upstream;
                if (!socket.data.ready || typeof raw !== 'string' || next?.readyState !== WebSocket.OPEN)
                    return this.drop(socket, 1008);
                if (next.bufferedAmount + Buffer.byteLength(raw) > 4 * limit) return this.drop(socket, 1013);
                try {
                    next.send(raw);
                } catch {
                    this.drop(socket, 1011);
                }
            },
            close: (socket) => {
                socket.data.release?.();
                socket.data.upstream?.close();
            },
        };
    }
    public drop(socket: Peer, code: number) {
        socket.data.upstream?.close();
        if (socket.readyState === 1) socket.close(code);
    }
    private start(socket: Peer) {
        if (!socket.data.active()) return this.drop(socket, 1008);
        const destination = this.destination;
        const upstream = (socket.data.upstream = new WebSocket(
            typeof destination === 'string' ? destination : destination.url,
        ));
        upstream.onopen = () => {
            if (!socket.data.active() || socket.readyState !== 1) return this.drop(socket, 1008);
            if (typeof destination !== 'string')
                upstream.send(
                    JSON.stringify({
                        type: 'request',
                        id: '0',
                        method: 'authenticate',
                        params: { token: destination.token },
                    }),
                );
        };
        upstream.onmessage = ({ data }) => {
            if (!socket.data.active()) return this.drop(socket, 1008);
            if (socket.readyState !== 1) return;
            const size = typeof data === 'string' ? Buffer.byteLength(data) : Infinity;
            if (!socket.data.ready) {
                if (size > limit) return this.drop(socket, 1013);
                try {
                    const frame = JSON.parse(data);
                    if (
                        frame.id !== '0' ||
                        frame.type !== 'result' ||
                        !frame.result?.authenticated ||
                        (typeof destination !== 'string' && frame.result.instance !== destination.instance)
                    )
                        return this.drop(socket, 1008);
                    socket.data.ready = true;
                } catch {
                    return this.drop(socket, 1008);
                }
            }
            if (size > limit || socket.getBufferedAmount() + size > 4 * limit || socket.send(data) === 0)
                this.drop(socket, 1013);
        };
        upstream.onerror = () => this.drop(socket, 1011);
        upstream.onclose = (event) =>
            this.drop(socket, [1000, 1001, 1008, 1009, 1013].includes(event.code) ? event.code : 1011);
    }
}
