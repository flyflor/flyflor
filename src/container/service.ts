import { Startup, lifecycle } from './lifecycle';
import { metadata, type Definition, type Token } from './metadata';

type State = 'active' | 'failed' | 'disposing' | 'disposed';

export class Container {
    private readonly startup: Startup;
    private readonly singletons: Map<Token, Promise<object>>;
    private readonly pending: Set<Promise<object>>;
    private readonly initialized: object[];
    private readonly interrupt: () => void;
    private readonly terminate: () => void;
    private readonly finish: () => void;
    private state: State;
    private disposal: Promise<void> | undefined;
    private listening: boolean;

    public constructor() {
        this.startup = new Startup();
        this.singletons = new Map();
        this.pending = new Set();
        this.initialized = [];
        this.interrupt = () => void this.shutdown(130);
        this.terminate = () => void this.shutdown(143);
        this.finish = () => void this.shutdown();
        this.state = 'active';
        this.disposal = undefined;
        this.listening = false;
    }

    public static async run<T extends object>(token: Token<T>): Promise<T> {
        const container = new Container();
        container.listen();
        try {
            const instance = await container.resolve(token);
            const completion = Reflect.get(instance, 'completed');
            if (completion instanceof Promise) {
                try {
                    await completion;
                } finally {
                    await container.dispose();
                }
            }
            return instance;
        } catch (error) {
            process.exitCode = 1;
            throw error;
        }
    }

    public async resolve<T extends object>(token: Token<T>): Promise<T> {
        this.assertActive();
        const task = Promise.resolve().then(() => {
            const done = this.startup.begin('validate', metadata.name(token));
            try {
                this.validate(token, [], new Set());
                done();
            } catch (error) {
                done(true);
                throw error;
            }
            return this.create(token, []);
        });
        this.pending.add(task);
        try {
            const instance = await task;
            this.assertActive();
            return instance as T;
        } catch (error) {
            if (this.state === 'active') {
                this.state = 'failed';
            }
            this.pending.delete(task);
            try {
                await this.dispose();
            } catch (cleanup) {
                throw new AggregateError([error, cleanup], 'Dependency initialization and cleanup failed.');
            }
            throw error;
        } finally {
            this.pending.delete(task);
        }
    }

    public dispose(): Promise<void> {
        if (this.disposal !== undefined) {
            return this.disposal;
        }
        this.state = 'disposing';
        this.disposal = Promise.resolve().then(() => this.close());
        return this.disposal;
    }

    private validate(token: Token, path: Token[], visited: Set<Token>): void {
        const definition = metadata.describe(token);
        const implementation = definition.implementation;
        this.assertAcyclic(implementation, path);
        if (visited.has(implementation)) {
            return;
        }
        const chain = [...path, implementation];
        for (const injection of definition.injections) {
            this.validate(injection.token as Token, chain, visited);
        }
        visited.add(implementation);
    }

    private create(token: Token, path: Token[]): Promise<object> {
        this.assertActive();
        const definition = metadata.describe(token);
        const implementation = definition.implementation;
        this.assertAcyclic(implementation, path);

        const existing = this.singletons.get(implementation);
        if (definition.singleton && existing !== undefined) {
            return existing;
        }

        const task = Promise.resolve().then(() => this.construct(definition, [...path, implementation]));
        if (definition.singleton) {
            this.singletons.set(implementation, task);
            void task.catch(() => {
                if (this.singletons.get(implementation) === task) {
                    this.singletons.delete(implementation);
                }
            });
        }
        return task;
    }

    private async construct(definition: Definition, path: Token[]): Promise<object> {
        this.assertActive();
        const Constructor = definition.implementation as new () => object;
        const name = metadata.name(Constructor);
        const built = this.startup.begin('construct', name);
        let instance: object;
        try {
            instance = new Constructor();
            built();
        } catch (error) {
            built(true);
            throw error;
        }

        for (const injection of definition.injections) {
            const dependency = await this.create(injection.token as Token, path);
            this.assertActive();
            const set = this.startup.begin('inject', name, String(injection.property));
            try {
                if (!Reflect.set(instance, injection.property, dependency)) {
                    throw new TypeError('Cannot inject property ' + String(injection.property) + '.');
                }
                set();
            } catch (error) {
                set(true);
                throw error;
            }
        }

        this.assertActive();
        this.initialized.push(instance);
        if (definition.initializer !== undefined) {
            const initialize: unknown = Reflect.get(instance, definition.initializer);
            if (typeof initialize !== 'function') {
                throw new TypeError('@Init method is not callable: ' + String(definition.initializer));
            }
            const started = this.startup.begin('init', name);
            try {
                await initialize.call(instance);
                started();
            } catch (error) {
                started(true);
                throw error;
            }
        }
        this.startup.attach(instance);
        return instance;
    }

    private async close(): Promise<void> {
        await Promise.allSettled([...this.pending]);
        const errors: unknown[] = [];
        for (const instance of [...this.initialized]
            .reverse()
            .sort((a, b) => Number(lifecycle in a) - Number(lifecycle in b))) {
            const done = this.startup.begin('dispose', metadata.name(instance.constructor));
            try {
                const dispose: unknown = Reflect.get(instance, 'dispose');
                if (typeof dispose === 'function') {
                    await dispose.call(instance);
                }
                done();
            } catch (error) {
                done(true);
                errors.push(error);
            }
        }
        this.startup.close();
        this.initialized.length = 0;
        this.singletons.clear();
        this.pending.clear();
        this.state = 'disposed';
        this.unlisten();
        if (errors.length > 0) {
            throw new AggregateError(errors, 'Component cleanup failed.');
        }
    }

    private assertActive(): void {
        if (this.state !== 'active') {
            throw new Error('Container is ' + this.state + '.');
        }
    }

    private assertAcyclic(implementation: Token, path: Token[]): void {
        if (path.includes(implementation)) {
            const chain = [...path, implementation].map((token) => metadata.name(token)).join(' -> ');
            throw new Error('Circular dependency: ' + chain);
        }
    }

    private listen(): void {
        process.on('SIGINT', this.interrupt);
        process.on('SIGTERM', this.terminate);
        process.once('beforeExit', this.finish);
        this.listening = true;
    }

    private unlisten(): void {
        if (!this.listening) {
            return;
        }
        process.off('SIGINT', this.interrupt);
        process.off('SIGTERM', this.terminate);
        process.off('beforeExit', this.finish);
        this.listening = false;
    }

    private async shutdown(code?: number): Promise<void> {
        if (code !== undefined) {
            process.exitCode = code;
        }
        try {
            await this.dispose();
        } catch (error) {
            process.exitCode = 1;
        }
    }
}
