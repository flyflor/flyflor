import { Type as T, type TSchema, type TProperties } from '@sinclair/typebox';
import { actions, signals, type Name, type Layer } from '../src/event/contract';
import { methods, identifier, uuid, layer, level, trace, startup, filter, type Method } from '../src/socket/contract';
import { protocol, release } from '../src/version';

const count = T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const text = T.String({ maxLength: 8192 });
const scalars: Record<string, TSchema> = {
    s: text,
    b: T.Boolean(),
    n: count,
    ratio: T.Number({ minimum: 1.5, maximum: 6 }),
    list: T.Array(text, { maxItems: 128 }),
    scores: T.Array(T.Number({ minimum: 0, maximum: 1 }), { minItems: 2, maxItems: 10 }),
    exit: T.Union([T.Integer(), T.Null()]),
    signal: T.Union([text, T.Null()]),
    stream: T.Union([T.Literal('stdout'), T.Literal('stderr')]),
    stage: T.Union(['l1', 'l2', 'l3', 'l4'].map((value) => T.Literal(value))),
};
const object = (fields: TProperties) => T.Object(fields, { additionalProperties: false });
const ref = (key: string) => T.Unsafe({ $ref: '#/definitions/' + key });
export interface Entry {
    name: Name;
    fields: Record<string, string>;
    layer: Layer;
    purpose: string;
    schema: TSchema;
    action?: string;
}
export const entries: Entry[] = [];
function event(name: Name, layer: Layer, purpose: string, fields: Record<string, string>, action?: string) {
    const properties = Object.fromEntries(Object.entries(fields).map(([key, format]) => [key, scalars[format]!]));
    entries.push({ name, fields, layer, purpose, schema: object(properties), action });
}
for (const [action, [layer, purpose, start, finish]] of Object.entries(actions)) {
    event((action + '.started') as Name, layer, purpose, start, action);
    event((action + '.finished') as Name, layer, purpose, { ...finish, ms: 'n' }, action);
    for (const status of ['failed', 'cancelled'])
        event((action + '.' + status) as Name, layer, purpose, { ms: 'n', code: 's', message: 's' }, action);
}
for (const [name, [layer, purpose, fields]] of Object.entries(signals)) event(name as Name, layer, purpose, fields);

const envelope = object({
    version: T.Literal(protocol),
    id: T.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    at: count,
    name: T.String(),
    level,
    layer,
    scope: T.Union([T.Literal('session'), T.Literal('kernel')]),
    session: T.Optional(uuid),
    request: T.Optional(identifier),
    turn: T.Optional(uuid),
    agent: T.Optional(uuid),
    span: uuid,
    parent: T.Optional(uuid),
    data: T.Object({}),
});
const kernelEvent = {
    ...envelope,
    allOf: [
        {
            if: { properties: { scope: { const: 'session' } } },
            then: { required: ['session'] },
            else: { not: { required: ['session'] } },
        },
        {
            anyOf: entries.map((e) => ({
                properties: { name: { const: e.name }, layer: { const: e.layer }, data: e.schema },
            })),
        },
    ],
};
const definitions: Record<string, TSchema> = {
    Startup: startup,
    KernelEvent: kernelEvent,
    Filter: filter,
    Trace: trace,
    Event: object({ type: T.Literal('event'), id: identifier, event: ref('KernelEvent') }),
    Notify: object({ type: T.Literal('notify'), subscription: uuid, event: ref('KernelEvent') }),
    Failure: object({
        type: T.Literal('error'),
        id: T.Union([identifier, T.Null()]),
        error: object({ code: T.String({ minLength: 1 }), message: T.String({ maxLength: 2048 }) }),
    }),
};
const requests: TSchema[] = [],
    results: TSchema[] = [];
for (const [method, [params, result]] of Object.entries(methods)) {
    definitions['params.' + method] = params;
    definitions['result.' + method] = result;
    const parameters = ref('params.' + method);
    definitions['request.' + method] = object({
        type: T.Literal('request'),
        id: identifier,
        method: T.Literal(method),
        params: params.required?.length ? parameters : T.Optional(parameters),
        trace: T.Optional(trace),
    });
    definitions['response.' + method] = object({
        type: T.Literal('result'),
        id: identifier,
        result: ref('result.' + method),
    });
    requests.push(ref('request.' + method));
    results.push(ref('response.' + method));
}
definitions.Request = T.Union(requests);
definitions.Result = T.Union(results);
export const schema = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Flyflor ' + release,
    definitions,
    anyOf: ['Startup', 'Request', 'Result', 'Event', 'Notify', 'Failure', 'KernelEvent'].map(ref),
};

export function printType(value: TSchema): string {
    if (value.$ref) return String(value.$ref).split('/').at(-1)!;
    if ('const' in value) return JSON.stringify(value.const);
    if (value.anyOf) return value.anyOf.map(printType).join(' | ');
    if (value.type === 'integer') return 'number';
    if (value.type === 'array') return 'Array<' + printType(value.items) + '>';
    if (value.type === 'object') {
        const fields = Object.entries(value.properties ?? {}).map(
            ([key, field]) => key + (value.required?.includes(key) ? '' : '?') + ': ' + printType(field as TSchema),
        );
        return fields.length ? '{ ' + fields.join('; ') + ' }' : 'Record<string, never>';
    }
    if (['number', 'string', 'boolean', 'null'].includes(value.type)) return value.type;
    throw new Error('Unknown schema ' + JSON.stringify(value));
}
export function publicTypes() {
    const lines = [
        '// Generated from the event and RPC contracts. No kernel dependencies.',
        'export const version = ' + JSON.stringify(release) + ' as const;',
        'export const protocol = ' + protocol + ' as const;',
    ];
    for (const key of ['Startup', 'Filter', 'Trace', 'Event', 'Notify', 'Failure'])
        lines.push('export type ' + key + ' = ' + printType(definitions[key]!) + ';');
    lines.push('export interface Data {');
    for (const entry of entries) lines.push(JSON.stringify(entry.name) + ': ' + printType(entry.schema) + ';');
    lines.push('}', 'export type Name = keyof Data;');
    const base = { ...envelope, properties: { ...envelope.properties } };
    delete base.properties.name;
    delete base.properties.data;
    delete base.properties.layer;
    lines.push('export type Envelope = ' + printType(base) + ';');
    lines.push('export type Layers = {');
    for (const entry of entries) lines.push(JSON.stringify(entry.name) + ': ' + JSON.stringify(entry.layer) + ';');
    lines.push(
        '};',
        'export type KernelEvent<N extends Name=Name> = {[K in N]: Envelope & {name:K; layer:Layers[K]; data:Data[K]}}[N];',
    );
    for (const [name, index] of [
        ['Inputs', 0],
        ['Outputs', 1],
    ] as const) {
        lines.push('export interface ' + name + ' {');
        for (const method of Object.keys(methods) as Method[])
            lines.push(JSON.stringify(method) + ': ' + printType(methods[method][index]) + ';');
        lines.push('}');
    }
    lines.push(
        'export type Method=keyof Inputs;',
        "export type Request<M extends Method=Method> = {[K in M]: {type:'request'; id:string; method:K; trace?:Trace} & ({} extends Inputs[K] ? {params?:Inputs[K]} : {params:Inputs[K]})}[M];",
        "export type Result<M extends Method=Method> = {type:'result'; id:string; result:Outputs[M]};",
        'export type Message=Result|Event|Notify|Failure;',
        "export type Page=Outputs['events.replay'];",
    );
    return lines.join('\n');
}
