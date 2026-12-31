import { protocol as major, release } from '../version';
import { Type as T, type Static, type TProperties } from '@sinclair/typebox';
const obj = <P extends TProperties>(properties: P) => T.Object(properties, { additionalProperties: false });
const str = T.String(),
    count = T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
    bool = T.Boolean();
export const uuid = T.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' });
export const token = T.String({ pattern: '^[a-f0-9]{64}$' });
export const identifier = T.String({ minLength: 1, maxLength: 128 });
export const startup = obj({
    protocol: T.Literal(major),
    version: T.Literal(release),
    instance: uuid,
    url: T.String({ pattern: '^ws://127[.]0[.]0[.]1:[0-9]+/socket$' }),
    token,
});
export const trace = obj({ turn: uuid, span: uuid, parent: T.Optional(uuid) });
export const layer = T.Union([T.Literal('business'), T.Literal('diagnostic')]);
export const level = T.Union([T.Literal('trace'), T.Literal('info'), T.Literal('warn'), T.Literal('error')]);
export const filter = obj({
    names: T.Optional(T.Array(T.String({ minLength: 1, maxLength: 96 }), { maxItems: 256 })),
    prefix: T.Optional(T.String({ maxLength: 96 })),
    levels: T.Optional(T.Array(level, { maxItems: 4 })),
    layers: T.Optional(T.Array(layer, { maxItems: 2 })),
    session: T.Optional(uuid),
    turn: T.Optional(uuid),
    agent: T.Optional(uuid),
    span: T.Optional(uuid),
});
const usage = obj({ calls: count, input: count, output: count, unknown: count });
const text = T.String({ minLength: 1, maxLength: 262144 });
const model = T.String({ minLength: 1, maxLength: 512 });
const protocol = T.Union([T.Literal('openai'), T.Literal('anthropic')]);
const modality = T.Union([T.Array(T.Union([T.Literal('text'), T.Literal('image')])), T.Null()]);
const tokens = T.Union([count, T.Null()]);
const fields = {
    id: str,
    displayName: T.Optional(T.String({ minLength: 1, maxLength: 128 })),
    source: str,
    contextWindow: tokens,
    maxInputTokens: tokens,
    maxOutputTokens: tokens,
    streaming: T.Union([bool, T.Null()]),
    modalities: modality,
    outputModalities: modality,
};
// Presence, including a null value, identifies an explicit local override.
const declared = obj({
    contextWindow: T.Optional(tokens),
    maxInputTokens: T.Optional(tokens),
    maxOutputTokens: T.Optional(tokens),
    modalities: T.Optional(modality),
});
const entry = obj({ ...fields, protocol: T.Union([protocol, T.Null()]) });
const none = obj({});
export const methods = {
    authenticate: [obj({ token }), obj({ authenticated: T.Literal(true), session: uuid, instance: uuid })],
    'chat.start': [
        obj({ text, images: T.Optional(T.Array(T.String({ minLength: 1, maxLength: 4096 }), { maxItems: 4 })) }),
        obj({ turn: uuid, agent: uuid, cwd: str, text: str, usage }),
    ],
    'chat.cancel': [none, obj({ cancelled: bool })],
    'chat.reset': [none, obj({ reset: T.Literal(true) })],
    'chat.history': [
        none,
        obj({
            cwd: str,
            messages: T.Array(obj({ role: T.Union([T.Literal('user'), T.Literal('assistant')]), content: str })),
        }),
    ],
    'model.describe': [none, obj({ ...fields, protocol, declared: T.Optional(declared) })],
    'models.get': [obj({ id: model }), entry],
    'models.list': [
        none,
        obj({
            protocol: T.Union([protocol, T.Null()]),
            source: T.Union([T.Literal('provider'), T.Literal('unavailable'), T.Literal('cache')]),
            fetchedAt: str,
            models: T.Array(entry),
        }),
    ],
    'events.subscribe': [obj({ filter: T.Optional(filter) }), obj({ subscription: uuid, until: count })],
    'events.replay': [
        obj({
            filter: T.Optional(filter),
            since: T.Optional(count),
            until: T.Optional(count),
            limit: T.Optional(T.Integer({ minimum: 1, maximum: 1024 })),
        }),
        obj({
            events: T.Array(T.Unsafe<import('../event/contract').TraceEvent>({ $ref: '#/definitions/KernelEvent' }), {
                maxItems: 1024,
            }),
            cursor: count,
            earliest: count,
            until: count,
            hasMore: bool,
            gap: bool,
        }),
    ],
    'events.unsubscribe': [obj({ subscription: uuid }), obj({ removed: bool })],
} as const;
export type Method = keyof typeof methods;
export type Params<M extends Method> = Static<(typeof methods)[M][0]>;
export type ResponseData<M extends Method> = Static<(typeof methods)[M][1]>;
export type Startup = Static<typeof startup>;
export type Trace = Static<typeof trace>;
