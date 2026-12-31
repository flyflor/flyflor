import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { Component, Init, Inject, Singleton } from '../container';
import { Config, type Configuration } from '../config';
import { Context, type Calibration } from '../context';
import { EventCenter, type Scope, type Operation } from '../event';
import { ModelService, type Completion, type Message, type ModelDescription, type ToolCall } from '../model';
import { Project, type Workspace } from '../project';
import { Prompt, type Templates } from '../prompt';
import { Resource, ImageService } from '../resource';
import { Exec, Cluster, type Usage } from '../tool';
import type { Params, ResponseData } from '../socket/contract';

type Local = Scope & { session: string };
export type TurnResult = ResponseData<'chat.start'>;
interface Active {
    controller: AbortController;
    op: Operation<'agent.turn'>;
    done: Promise<void>;
}
export interface Conversation {
    agent: string;
    cwd: string;
    messages: Message[];
    calibration: Calibration;
    identity?: string;
    active?: Active;
    workspace?: Workspace;
}
interface Run {
    config: Configuration;
    templates: Templates;
    description: ModelDescription;
    signal: AbortSignal;
    scope: Scope;
    workspace: Workspace;
    messages: Message[];
    calibration: Calibration;
    role: 'main' | 'child';
    usage: Usage;
}
@Component()
@Singleton()
export class AgentService {
    @Inject() public events!: EventCenter;
    @Inject() public project!: Project;
    @Inject() public prompt!: Prompt;
    @Inject() public config!: Config;
    @Inject() public resource!: Resource;
    @Inject() public model!: ModelService;
    @Inject() public context!: Context;
    @Inject() public image!: ImageService;
    @Inject() public exec!: Exec;
    @Inject() public cluster!: Cluster;
    private readonly sessions: Map<string, Conversation>;
    private readonly closing: Map<string, Promise<void>>;
    private launchDirectory!: string;
    public constructor() {
        this.sessions = new Map();
        this.closing = new Map();
    }
    @Init()
    private async initialize() {
        // Use the same canonical form as project discovery, including Windows short paths.
        this.launchDirectory = await realpath(process.cwd());
    }
    public open(session: string, parent: Scope = {}) {
        const op = this.events.begin('session.open', {}, { ...parent, session });
        try {
            if (this.sessions.has(session) || this.closing.has(session)) throw new Error('Session already exists');
            const cwd = this.launchDirectory;
            this.sessions.set(session, { agent: crypto.randomUUID(), cwd, messages: [], calibration: { ratio: 3 } });
            op.finish({ cwd });
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
    public reset(scope: Local) {
        const op = this.events.begin('session.reset', {}, scope);
        try {
            const state = this.get(scope.session);
            if (state.active) throw this.busy();
            state.messages = [];
            state.identity = undefined;
            state.workspace = undefined;
            state.cwd = this.launchDirectory;
            state.calibration = { ratio: 3 };
            op.finish({});
            return { reset: true };
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
    public history(scope: Local) {
        const op = this.events.begin('session.history', {}, scope);
        try {
            const state = this.get(scope.session);
            const messages = state.messages.flatMap((m) =>
                m.role === 'tool' || m.memory || m.calls?.length
                    ? []
                    : [{ role: m.role, content: this.events.privacy.clean(m.content) }],
            );
            op.finish({ count: messages.length });
            return { messages, cwd: this.events.privacy.clean(state.cwd) };
        } catch (error) {
            op.fail(error);
            throw error;
        }
    }
    public cancel(session: string) {
        const active = this.sessions.get(session)?.active;
        if (!active || active.controller.signal.aborted) return { cancelled: false };
        active.op.note('agent.turn.cancelling', {});
        active.controller.abort();
        return { cancelled: true };
    }
    public close(session: string) {
        const existing = this.closing.get(session);
        if (existing) return existing;
        const state = this.sessions.get(session);
        if (!state) return Promise.resolve();
        const op = this.events.begin('session.close', {}, { session });
        this.cancel(session);
        this.sessions.delete(session);
        const done = Promise.resolve(state.active?.done)
            .then(() => {
                state.messages.length = 0;
                op.finish({});
            })
            .finally(() => this.closing.delete(session));
        this.closing.set(session, done);
        return done;
    }
    public async dispose() {
        await Promise.all([
            ...Array.from(this.sessions.keys(), (session) => this.close(session)),
            ...this.closing.values(),
        ]);
    }
    public async start(scope: Local, input: Params<'chat.start'>): Promise<TurnResult> {
        const state = this.get(scope.session);
        if (state.active) throw this.busy();
        if (!input.text.trim()) throw new TypeError('Expected a nonempty message');
        const controller = new AbortController(),
            signal = controller.signal;
        const turn = scope.turn ?? crypto.randomUUID(),
            agent = state.agent;
        const op = this.events.begin('agent.turn', { images: input.images?.length ?? 0 }, { ...scope, turn, agent });
        const done = Promise.withResolvers<void>();
        state.active = { controller, op, done: done.promise };
        try {
            const config = await this.config.load(op.scope, signal);
            const templates = await this.prompt.load(op.scope, signal);
            const workspace = await this.project.discover(state.cwd, op.scope, signal, state.workspace);
            state.workspace = workspace;
            const description = await this.model.describe(config.model, signal, op.scope);
            const identity = JSON.stringify([config.model.baseUrl, config.model.id, description.protocol]);
            const messages = identity === state.identity ? [...state.messages] : [];
            const calibration = identity === state.identity ? { ...state.calibration } : { ratio: 3 };
            const user: Message = { role: 'user', content: input.text };
            for (const path of input.images ?? []) {
                const { mediaType, data } = await this.image.read({ path }, workspace.cwd, signal, op.scope);
                (user.images ??= []).push({ mediaType, data });
            }
            messages.push(user);
            const usage: Usage = { calls: 0, input: 0, output: 0, unknown: 0 };
            const text = await this.loop({
                workspace,
                config,
                templates,
                description,
                messages,
                calibration,
                role: 'main',
                scope: op.scope,
                signal,
                usage,
            });
            signal.throwIfAborted();
            const result = {
                turn,
                agent,
                cwd: this.events.privacy.clean(workspace.cwd),
                text: this.events.privacy.clean(text),
                usage,
            };
            if (Buffer.byteLength(JSON.stringify(result)) > 1048576 - 1024)
                throw Object.assign(new Error('Final response exceeds the message limit'), { code: 'OUTPUT_LIMIT' });
            state.identity = identity;
            state.messages = messages;
            state.calibration = calibration;
            op.finish({ ...usage, bytes: Buffer.byteLength(result.text) });
            return result;
        } catch (error) {
            op.fail(error, signal);
            signal.throwIfAborted();
            throw error;
        } finally {
            if (state.workspace) state.cwd = state.workspace.cwd;
            state.active = undefined;
            done.resolve();
        }
    }
    private async loop(run: Run): Promise<string> {
        const { config, scope, workspace, messages, templates, signal, description, calibration, role, usage } = run;
        const tools = templates.tools.filter((t) => role === 'main' || t.name === 'exec');
        this.events.emit('tool.available', { tools: tools.map((t) => t.name) }, scope);
        const record = (completion: Completion) => {
            usage.calls++;
            if (completion.usage) {
                usage.input += completion.usage.input;
                usage.output += completion.usage.output;
            } else usage.unknown++;
        };
        for (let round = 1; ; round++) {
            signal.throwIfAborted();
            if (role === 'main') this.events.emit('agent.turn.progress', { round }, scope);
            const pack = this.prompt.render(templates, role, workspace, scope);
            const bytes = await this.context.fit({
                pack,
                messages,
                tools,
                description,
                config,
                signal,
                scope,
                calibration,
                usage: record,
                artifacts: {
                    directory: join(this.resource.root, 'artifacts', scope.session!, scope.turn!, scope.agent!),
                },
            });
            const completion = await this.model.complete(
                config.model,
                { system: pack.system, messages, tools },
                () => {},
                signal,
                description,
                scope,
                role,
                round,
                record,
            );
            signal.throwIfAborted();
            this.context.observe(
                calibration,
                bytes + Buffer.byteLength(pack.system),
                completion.usage?.input,
                messages.some((m) => m.images?.length),
                scope,
            );
            const { text, calls } = completion;
            if (completion.stop === 'length' || completion.stop === 'max_tokens')
                throw new Error('Model output limit reached');
            if (!calls.length && !text.trim()) throw new Error('Empty model reply');
            if (new Set(calls.map((c) => c.id)).size !== calls.length) throw new Error('Duplicate tool call id');
            messages.push({ role: 'assistant', content: text, ...(calls.length ? { calls } : {}) });
            if (!calls.length) return text;
            for (const call of calls) {
                signal.throwIfAborted();
                const observation = await this.tool(call, run);
                messages.push({ role: 'tool', call: call.id, ...observation });
            }
        }
    }
    private async tool(call: ToolCall, run: Run): Promise<Pick<Message, 'content' | 'batch'>> {
        const { scope, signal, workspace, config, role, usage } = run;
        const op = this.events.begin('tool.call', { tool: call.name, call: call.id }, scope);
        try {
            const input = JSON.parse(call.arguments);
            if (!input || typeof input !== 'object' || Array.isArray(input))
                throw new TypeError('Expected an argument object');
            let result: unknown;
            let children = false;
            if (call.name === 'exec') {
                const command = this.exec.validate(input);
                op.note('tool.validated', { tool: call.name });
                result = await this.exec.run(command, workspace, op.scope, signal);
            } else if (call.name === 'cluster' && role === 'main') {
                const batch = this.cluster.validate(input, config);
                children = 'tasks' in batch;
                op.note('tool.validated', { tool: call.name });
                result = await this.cluster.run(
                    batch,
                    config,
                    workspace.cwd,
                    op.scope,
                    signal,
                    async (task, childScope, stats) => {
                        try {
                            const child = await this.project.discover(workspace.cwd, childScope, signal);
                            const summary = await this.loop({
                                ...run,
                                role: 'child',
                                scope: childScope,
                                workspace: child,
                                messages: [{ role: 'user', content: task }],
                                calibration: { ratio: 3 },
                                usage: stats,
                            });
                            return summary;
                        } finally {
                            usage.calls += stats.calls;
                            usage.input += stats.input;
                            usage.output += stats.output;
                            usage.unknown += stats.unknown;
                        }
                    },
                );
            } else throw new TypeError('Unavailable tool');
            signal.throwIfAborted();
            const content = JSON.stringify(result, (_key, value) =>
                    typeof value === 'string' ? this.events.privacy.clean(value) : value,
                ),
                bytes = Buffer.byteLength(content);
            const limit = role === 'main' ? 131072 : 32768;
            const truncated =
                bytes > limit || (children && Array.isArray(result) && result.some((child) => child.truncated));
            const observation =
                bytes <= limit
                    ? content
                    : children
                      ? this.context.results(JSON.parse(content), limit)
                      : this.truncate(content, limit, bytes);
            op.finish({ bytes, truncated, preview: this.events.privacy.preview(observation, 4096) });
            return children ? { content: observation, batch: true } : { content: observation };
        } catch (error) {
            const failure = error instanceof SyntaxError ? new TypeError('Invalid tool JSON') : error;
            op.fail(failure, signal);
            signal.throwIfAborted();
            return {
                content: JSON.stringify({
                    error: this.events.privacy.preview(failure instanceof Error ? failure.message : 'Tool error', 2000),
                }),
            };
        }
    }
    private truncate(content: string, limit: number, bytes: number) {
        const source = Buffer.from(content);
        let length = limit - 128;
        for (;;) {
            const result = JSON.stringify({
                truncated: true,
                bytes,
                preview: new TextDecoder().decode(source.subarray(0, length), { stream: true }),
            });
            if (Buffer.byteLength(result) <= limit) return result;
            length = Math.floor(length * 0.8);
        }
    }
    private get(session: string) {
        const state = this.sessions.get(session);
        if (!state) throw new Error('Unknown session');
        return state;
    }
    private busy() {
        return Object.assign(new Error('A turn is already active'), { code: 'TURN_ACTIVE' });
    }
}
