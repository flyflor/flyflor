import { Component, Singleton } from '../container';
import type { TraceEvent } from '../event';

export interface Request {
    type: 'request';
    id: string;
    method: string;
    params: Record<string, unknown>;
    trace?: { turn: string; span: string; parent?: string };
}

export interface Result {
    type: 'result';
    id: string;
    result: unknown;
}

export interface Event {
    type: 'event';
    id: string;
    event: TraceEvent;
}

export interface Notify {
    type: 'notify';
    subscription: string;
    event: TraceEvent;
}

export interface Failure {
    type: 'error';
    id: string | null;
    error: { code: string; message: string };
}

export type Message = Result | Event | Notify | Failure;

export class ProtocolError extends Error {
    public readonly code: string;
    public readonly request: string | null;

    public constructor(code: string, message: string, request: string | null = null) {
        super(message);
        this.name = 'ProtocolError';
        this.code = code;
        this.request = request;
    }
}

@Component()
@Singleton()
export class Protocol {
    public static readonly limit = 1024 * 1024;

    public constructor() {}

    public decode(raw: string | Buffer): Request {
        if (Buffer.byteLength(raw) > Protocol.limit) {
            throw new ProtocolError('MESSAGE_LIMIT', 'Message exceeds one MiB');
        }
        let value: unknown;
        try {
            value = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
        } catch {
            throw new ProtocolError('INVALID_JSON', 'Expected a JSON request');
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new ProtocolError('INVALID_REQUEST', 'Expected a request object');
        }
        const record = value as Record<string, unknown>;
        if (
            Object.keys(record).some((key) => !['type', 'id', 'method', 'params', 'trace'].includes(key)) ||
            record.type !== 'request' ||
            typeof record.id !== 'string' ||
            !record.id.length ||
            record.id.length > 128 ||
            typeof record.method !== 'string' ||
            !record.method.length ||
            record.method.length > 96
        ) {
            throw new ProtocolError(
                'INVALID_REQUEST',
                'Expected type, id and method',
                typeof record.id === 'string' && record.id.length <= 128 && record.id ? record.id : null,
            );
        }
        if (
            record.params !== undefined &&
            (!record.params || typeof record.params !== 'object' || Array.isArray(record.params))
        ) {
            throw new ProtocolError('INVALID_PARAMS', 'params must be an object', record.id);
        }
        let trace: Request['trace'];
        if (record.trace !== undefined) {
            const t = record.trace as Record<string, unknown>;
            const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
            if (
                !t ||
                Object.keys(t).some((key) => !['turn', 'span', 'parent'].includes(key)) ||
                typeof t.turn !== 'string' ||
                typeof t.span !== 'string' ||
                !uuid.test(t.turn) ||
                !uuid.test(t.span) ||
                (t.parent !== undefined && (typeof t.parent !== 'string' || !uuid.test(t.parent)))
            )
                throw new ProtocolError('INVALID_TRACE', 'Expected trace UUIDs', record.id);
            trace = { turn: t.turn, span: t.span, ...(t.parent === undefined ? {} : { parent: t.parent }) };
        }
        return {
            type: 'request',
            id: record.id,
            method: record.method,
            ...(trace ? { trace } : {}),
            params: (record.params ?? {}) as Record<string, unknown>,
        };
    }

    public failure(id: string | null, cause: unknown): Failure {
        let code = 'INTERNAL_ERROR';
        if (cause instanceof ProtocolError) code = cause.code;
        else if (cause instanceof Error && cause.name === 'AbortError') code = 'CANCELLED';
        else if (cause instanceof TypeError || cause instanceof RangeError) code = 'INVALID_PARAMS';
        else if (cause instanceof Error && 'code' in cause && typeof cause.code === 'string') code = cause.code;
        return {
            type: 'error',
            id,
            error: { code, message: cause instanceof Error ? cause.message.slice(0, 2048) : 'Unexpected failure' },
        };
    }
}
