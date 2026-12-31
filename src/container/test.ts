import { describe, expect, test } from 'bun:test';
import { Component, Container, Init, Inject, Provide, Singleton } from './index';

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((accept) => {
        resolve = accept;
    });
    return { promise, resolve };
}

describe('Container', () => {
    test('infers property types and completes dependency initialization first', async () => {
        const events: string[] = [];

        @Singleton()
        @Component()
        class Dependency {
            public ready: boolean;

            public constructor() {
                this.ready = false;
            }

            @Init()
            public async initialize(): Promise<void> {
                await Promise.resolve();
                this.ready = true;
                events.push('dependency');
            }
        }

        @Component()
        class Root {
            @Inject()
            public dependency!: Dependency;

            public constructor() {
                events.push(this.dependency === undefined ? 'constructed' : 'premature');
            }

            @Init()
            public initialize(): void {
                expect(this.dependency.ready).toBe(true);
                events.push('root');
            }
        }

        const container = new Container();
        const root = await container.resolve(Root);
        expect(root.dependency).toBeInstanceOf(Dependency);
        expect(events).toEqual(['constructed', 'dependency', 'root']);
        await container.dispose();
    });

    test('deduplicates concurrent singleton initialization within each container', async () => {
        let constructions = 0;
        let initializations = 0;
        const started = deferred();
        const gate = deferred();

        @Component()
        @Singleton()
        class Shared {
            public constructor() {
                constructions += 1;
            }

            @Init()
            public async initialize(): Promise<void> {
                started.resolve();
                await gate.promise;
                initializations += 1;
            }
        }

        const first = new Container();
        const second = new Container();
        const pending = Array.from({ length: 20 }, () => first.resolve(Shared));
        await started.promise;
        expect(initializations).toBe(0);
        gate.resolve();
        const instances = await Promise.all(pending);
        const isolated = await second.resolve(Shared);
        expect(new Set(instances).size).toBe(1);
        expect(isolated).not.toBe(instances[0]);
        expect(constructions).toBe(2);
        expect(initializations).toBe(2);
        await Promise.all([first.dispose(), second.dispose()]);
    });

    test('creates fresh transient instances', async () => {
        @Component()
        class Transient {
            public constructor() {}
        }

        const container = new Container();
        const [first, second] = await Promise.all([container.resolve(Transient), container.resolve(Transient)]);
        expect(first).not.toBe(second);
        await container.dispose();
    });

    test('normalizes an abstract binding and its implementation to one singleton', async () => {
        abstract class Port {
            public abstract read(): string;
        }

        @Provide(Port)
        @Singleton()
        @Component()
        class Adapter extends Port {
            public constructor() {
                super();
            }

            public read(): string {
                return 'bound';
            }
        }

        @Component()
        class Root {
            @Inject()
            public port!: Port;

            @Inject()
            public adapter!: Adapter;

            public constructor() {}
        }

        const container = new Container();
        const root = await container.resolve(Root);
        expect(root.port).toBe(root.adapter);
        expect(root.port.read()).toBe('bound');
        expect(await container.resolve(Port)).toBe(root.port);
        await container.dispose();
    });

    test('rejects duplicate providers', async () => {
        abstract class Port {}

        @Component()
        @Provide(Port)
        class First extends Port {
            public constructor() {
                super();
            }
        }

        @Provide(Port)
        @Component()
        class Second extends Port {
            public constructor() {
                super();
            }
        }

        void First;
        void Second;
        const container = new Container();
        await expect(container.resolve(Port)).rejects.toThrow('Duplicate providers');
    });

    test('rejects missing runtime type metadata', async () => {
        @Component()
        class Invalid {
            @Inject()
            public dependency!: { read(): void };

            public constructor() {}
        }

        const container = new Container();
        await expect(container.resolve(Invalid)).rejects.toThrow('design:type');
    });

    test('rejects unregistered dependencies before constructing anything', async () => {
        let constructed = false;
        class Missing {
            public constructor() {}
        }

        @Component()
        class Root {
            @Inject()
            public missing!: Missing;

            public constructor() {
                constructed = true;
            }
        }

        const container = new Container();
        await expect(container.resolve(Root)).rejects.toThrow('No @Component provider');
        expect(constructed).toBe(false);
    });

    test('diagnoses cycles before singleton promises can deadlock', async () => {
        abstract class Port {}
        let constructions = 0;

        @Component()
        @Singleton()
        class First {
            @Inject()
            public port!: Port;

            public constructor() {
                constructions += 1;
            }
        }

        @Provide(Port)
        @Singleton()
        @Component()
        class Second extends Port {
            @Inject()
            public first!: First;

            public constructor() {
                super();
                constructions += 1;
            }
        }

        void Second;
        const container = new Container();
        await expect(container.resolve(First)).rejects.toThrow('First -> Second -> First');
        expect(constructions).toBe(0);
    });

    test('cleans up a failed initializer and its dependencies in reverse order', async () => {
        const events: string[] = [];

        @Component()
        class Dependency {
            public constructor() {}

            @Init()
            public initialize(): void {
                events.push('dependency.init');
            }

            public async dispose(): Promise<void> {
                await Promise.resolve();
                events.push('dependency.dispose');
            }
        }

        @Component()
        class Broken {
            @Inject()
            public dependency!: Dependency;

            public constructor() {}

            @Init()
            public initialize(): void {
                events.push('broken.init');
                throw new Error('startup failed');
            }

            public dispose(): void {
                events.push('broken.dispose');
            }
        }

        const container = new Container();
        await expect(container.resolve(Broken)).rejects.toThrow('startup failed');
        expect(events).toEqual(['dependency.init', 'broken.init', 'broken.dispose', 'dependency.dispose']);
        await container.dispose();
        await expect(container.resolve(Broken)).rejects.toThrow('disposed');
        expect(events).toHaveLength(4);
    });

    test('continues disposal after one component fails and never disposes twice', async () => {
        const events: string[] = [];

        @Component()
        class Dependency {
            public constructor() {}

            public dispose(): void {
                events.push('dependency');
            }
        }

        @Component()
        class Root {
            @Inject()
            public dependency!: Dependency;

            public constructor() {}

            public dispose(): void {
                events.push('root');
                throw new Error('cleanup failed');
            }
        }

        const container = new Container();
        await container.resolve(Root);
        await expect(container.dispose()).rejects.toThrow('Component cleanup failed');
        await expect(container.dispose()).rejects.toThrow('Component cleanup failed');
        expect(events).toEqual(['root', 'dependency']);
    });

    test('waits for an in-flight initializer before disposal', async () => {
        let release!: () => void;
        let started!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const beginning = new Promise<void>((resolve) => {
            started = resolve;
        });
        const events: string[] = [];

        @Component()
        class Slow {
            public constructor() {}

            @Init()
            public async initialize(): Promise<void> {
                started();
                await gate;
                events.push('initialized');
            }

            public dispose(): void {
                events.push('disposed');
            }
        }

        const container = new Container();
        const resolution = container.resolve(Slow).then(
            () => undefined,
            (error: unknown) => error,
        );
        await beginning;
        const disposal = container.dispose();
        expect(events).toEqual([]);
        release();
        const [, failure] = await Promise.all([disposal, resolution]);
        expect(failure).toBeInstanceOf(Error);
        expect((failure as Error).message).toContain('disposing');
        expect(events).toEqual(['initialized', 'disposed']);
    });

    test('inherits property and lifecycle metadata without inheriting Component registration', async () => {
        @Component()
        class Dependency {
            public constructor() {}
        }

        class Base {
            @Inject()
            public dependency!: Dependency;

            public ready: boolean;

            public constructor() {
                this.ready = false;
            }

            @Init()
            public initialize(): void {
                this.ready = this.dependency instanceof Dependency;
            }
        }

        @Component()
        class Derived extends Base {
            public constructor() {
                super();
            }
        }

        class Undeclared extends Derived {
            public constructor() {
                super();
            }
        }

        const container = new Container();
        expect((await container.resolve(Derived)).ready).toBe(true);
        await container.dispose();
        const invalid = new Container();
        await expect(invalid.resolve(Undeclared)).rejects.toThrow('No @Component provider');
    });

    test('rejects multiple initializers', async () => {
        @Component()
        class Invalid {
            public constructor() {}

            @Init()
            public first(): void {}

            @Init()
            public second(): void {}
        }

        const container = new Container();
        await expect(container.resolve(Invalid)).rejects.toThrow('more than one @Init');
    });
});
