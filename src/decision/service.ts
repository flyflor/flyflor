import { join, resolve } from 'node:path';
import { Component, Inject, Singleton } from '../container';
import { EventCenter, type Scope } from '../event';
import { Resource } from '../resource';
import type { DecisionConfiguration } from '../config';
import type { Advice, Question, Job, Reply, Layout, Settings } from './types';

@Component()
@Singleton()
export class Decision {
    @Inject() public events!: EventCenter;
    @Inject() public resource!: Resource;
    private worker?: Worker;
    private fingerprint?: string;
    private tail: Promise<void>;
    private stopped: boolean;
    public constructor() {
        this.tail = Promise.resolve();
        this.stopped = false;
    }
    public validate(input: unknown): Question[] {
        if (!Array.isArray(input) || !input.length || input.length > 16) throw new TypeError('Invalid decision count');
        return input.map((q) => {
            if (
                !q ||
                typeof q !== 'object' ||
                Array.isArray(q) ||
                Object.keys(q).some((key) => !['question', 'state', 'options', 'type'].includes(key)) ||
                !['choice', 'score', 'noul'].includes(q.type) ||
                typeof q.question !== 'string' ||
                !q.question.trim() ||
                q.question.length > 2048 ||
                typeof q.state !== 'string' ||
                q.state.length > 8192
            )
                throw new TypeError('Invalid decision');
            if (q.type === 'noul') {
                if ('options' in q) throw new TypeError('Judgments use a fixed option pair');
            } else if (
                !Array.isArray(q.options) ||
                q.options.length < 2 ||
                q.options.length > 10 ||
                new Set(q.options).size !== q.options.length ||
                q.options.some((v: unknown) => typeof v !== 'string' || !v.trim() || v.length > 256)
            )
                throw new TypeError('Invalid options');
            return q as Question;
        });
    }
    public async infer(
        questions: Question[],
        config: DecisionConfiguration | undefined,
        scope: Scope,
        signal: AbortSignal,
    ): Promise<Advice[]> {
        const op = this.events.begin('decision.infer', { count: questions.length }, scope);
        try {
            signal.throwIfAborted();
            if (!config || this.stopped) throw new Error('Local decision model unavailable');
            const cancel = new SharedArrayBuffer(4);
            let started = false;
            const task = this.tail.then(async () => {
                started = true;
                signal.throwIfAborted();
                await this.ensure(config, op.scope, signal);
                signal.throwIfAborted();
                const reply = await this.request({ kind: 'infer', questions, cancel });
                if (!reply || reply.length !== questions.length) throw new Error('Incomplete local result');
                return reply;
            });
            this.tail = task.then(
                () => {},
                () => {},
            );
            const cancelled = Promise.withResolvers<never>();
            const abort = () => {
                Atomics.store(new Int32Array(cancel), 0, 1);
                if (!started) cancelled.reject(signal.reason);
            };
            signal.addEventListener('abort', abort, { once: true });
            try {
                const results = await Promise.race([task, cancelled.promise]);
                signal.throwIfAborted();
                for (const result of results) op.note('decision.result', result);
                op.finish({ count: results.length, uncertain: results.filter((r) => r.uncertain).length });
                return results;
            } finally {
                signal.removeEventListener('abort', abort);
            }
        } catch (error) {
            op.fail(error, signal);
            signal.throwIfAborted();
            throw error;
        }
    }
    public async dispose() {
        this.stopped = true;
        await this.tail;
        await this.unload({});
    }
    private async ensure(config: DecisionConfiguration, scope: Scope, signal: AbortSignal) {
        const key = JSON.stringify(config);
        if (this.worker && this.fingerprint === key) return;
        await this.unload(scope);
        signal.throwIfAborted();
        const op = this.events.begin('decision.load', { model: config.model }, scope);
        try {
            const resolveFile = async (file: string) => {
                const entry = this.events.begin('resource.read', { resource: file }, op.scope);
                try {
                    signal.throwIfAborted();
                    const { path, bytes } = await this.resource.locate(file);
                    signal.throwIfAborted();
                    entry.finish({ bytes });
                    return path;
                } catch (error) {
                    entry.fail(error, signal);
                    throw error;
                }
            };
            const layout = (await this.resource.json('prompts/decision/input.jsonc', op.scope, signal)) as Layout;
            if (
                !layout ||
                typeof layout.head !== 'string' ||
                !layout.head.includes('{{type}}') ||
                !layout.head.includes('{{question}}') ||
                typeof layout.pair !== 'string' ||
                !layout.pair.includes('{{state}}') ||
                !layout.pair.includes('{{question}}') ||
                !Array.isArray(layout.noul) ||
                layout.noul.length !== 2 ||
                layout.noul.some((item) => typeof item !== 'string' || !item.trim())
            )
                throw new Error('Invalid decision template');
            const path =
                process.platform === 'darwin'
                    ? 'libonnxruntime.1.23.2.dylib'
                    : process.platform === 'win32'
                      ? 'onnxruntime.dll'
                      : 'libonnxruntime.so.1';
            const runtime = this.resource.compiled
                ? await resolveFile('runtime/' + path)
                : resolve(
                      import.meta.dir,
                      '../../node_modules/onnxruntime-node/bin/napi-v6',
                      process.platform,
                      process.arch,
                      path,
                  );
            const settings: Settings = {
                ...config,
                graph: await resolveFile(config.graph),
                tokenizer: await resolveFile(config.tokenizer),
                settings: await resolveFile(config.settings),
                runtime,
                layout,
            };
            if (config.external) await resolveFile(config.external);
            const script = this.resource.compiled
                ? await resolveFile('runtime/worker.js')
                : join(import.meta.dir, 'worker.ts');
            signal.throwIfAborted();
            this.worker = new Worker(script);
            await this.request({ kind: 'load', settings });
            signal.throwIfAborted();
            this.fingerprint = key;
            op.finish({ threads: config.threads });
        } catch (error) {
            this.destroy();
            const failure = new Error(
                'Local model could not be loaded' +
                    (error instanceof Error && error.message.startsWith('Invalid decision')
                        ? ': ' + error.message
                        : ''),
            );
            op.fail(failure, signal);
            signal.throwIfAborted();
            throw failure;
        }
    }
    private async request(job: Job): Promise<Advice[] | undefined> {
        const worker = this.worker;
        if (!worker) throw new Error('Local model unavailable');
        const result = Promise.withResolvers<Advice[] | undefined>();
        const message = (event: MessageEvent<Reply>) => {
            if (event.data.ok) result.resolve(event.data.result);
            else result.reject(new Error('Local ' + job.kind + ' failed'));
        };
        const error = (event: Event) => {
            event.preventDefault();
            this.destroy();
            result.reject(new Error('Local worker unavailable'));
        };
        worker.addEventListener('message', message);
        worker.addEventListener('error', error);
        worker.addEventListener('close', error);
        try {
            worker.postMessage(job);
            return await result.promise;
        } finally {
            worker.removeEventListener('message', message);
            worker.removeEventListener('error', error);
            worker.removeEventListener('close', error);
        }
    }
    private destroy() {
        this.worker?.terminate();
        this.worker = undefined;
        this.fingerprint = undefined;
    }
    private async unload(scope: Scope) {
        if (!this.worker) return;
        const op = this.events.begin('decision.unload', {}, scope);
        try {
            await this.request({ kind: 'unload' });
            op.finish({});
        } catch (error) {
            op.fail(error);
            throw error;
        } finally {
            this.destroy();
        }
    }
}
