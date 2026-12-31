import 'reflect-metadata';

export type Token<T extends object = object> = abstract new (...args: never[]) => T;

export interface Injection {
    property: string | symbol;
    token: unknown;
}

export interface Definition {
    implementation: Token;
    singleton: boolean;
    injections: Injection[];
    initializer: string | symbol | undefined;
}

interface Registration {
    component: boolean;
    singleton: boolean;
    injections: Map<string | symbol, Injection>;
    initializers: Set<string | symbol>;
}

export class Metadata {
    private readonly registrations: WeakMap<Function, Registration>;
    private readonly bindings: Map<Function, Set<Function>>;

    public constructor() {
        this.registrations = new WeakMap();
        this.bindings = new Map();
    }

    public component(target: Function): void {
        this.registration(target).component = true;
    }

    public singleton(target: Function): void {
        this.registration(target).singleton = true;
    }

    public provide(token: Function, implementation: Function): void {
        if (typeof token !== 'function' || token.prototype === undefined) {
            throw new TypeError('Provide requires a runtime class token.');
        }
        const providers = this.bindings.get(token) ?? new Set<Function>();
        providers.add(implementation);
        this.bindings.set(token, providers);
    }

    public inject(target: object, property: string | symbol): void {
        this.registration(target.constructor).injections.set(property, {
            property,
            token: Reflect.getOwnMetadata('design:type', target, property),
        });
    }

    public initialize(target: object, property: string | symbol): void {
        this.registration(target.constructor).initializers.add(property);
    }

    public describe(token: Token): Definition {
        if (typeof token !== 'function' || token.prototype === undefined) {
            throw new TypeError('A dependency token must be a runtime class.');
        }

        const bindings = this.bindings.get(token);
        const own = this.registrations.get(token);
        const providers = new Set(bindings);
        if (own?.component) {
            providers.add(token);
        }
        if (providers.size > 1) {
            throw new Error('Duplicate providers for ' + this.name(token) + '.');
        }

        const implementation = [...providers][0] ?? token;
        const registration = this.registrations.get(implementation);
        if (!registration?.component) {
            throw new Error('No @Component provider for ' + this.name(token) + '.');
        }
        if (implementation.length !== 0) {
            throw new Error(this.name(implementation) + ' must have a zero-argument constructor.');
        }

        const lineage: Function[] = [];
        let ancestor: Function | null = implementation;
        while (ancestor !== null && ancestor !== Function.prototype) {
            lineage.unshift(ancestor);
            ancestor = Object.getPrototypeOf(ancestor) as Function | null;
        }

        const injections = new Map<string | symbol, Injection>();
        const initializers = new Set<string | symbol>();
        for (const parent of lineage) {
            const inherited = this.registrations.get(parent);
            if (inherited === undefined) {
                continue;
            }
            for (const [property, injection] of inherited.injections) {
                injections.set(property, injection);
            }
            for (const initializer of inherited.initializers) {
                initializers.add(initializer);
            }
        }

        if (initializers.size > 1) {
            throw new Error(this.name(implementation) + ' has more than one @Init method.');
        }
        for (const injection of injections.values()) {
            const dependency = injection.token;
            if (
                typeof dependency !== 'function' ||
                dependency.prototype === undefined ||
                [Object, Function, String, Number, Boolean, Array, Promise].includes(dependency as typeof Object)
            ) {
                throw new TypeError(
                    'Cannot infer ' +
                        this.name(implementation) +
                        '.' +
                        String(injection.property) +
                        '; @Inject requires emitted design:type metadata for a runtime class.',
                );
            }
        }

        return {
            implementation: implementation as Token,
            singleton: registration.singleton,
            injections: [...injections.values()],
            initializer: [...initializers][0],
        };
    }

    public name(token: Function): string {
        return token.name || '<anonymous>';
    }

    private registration(target: Function): Registration {
        let registration = this.registrations.get(target);
        if (registration === undefined) {
            registration = {
                component: false,
                singleton: false,
                injections: new Map(),
                initializers: new Set(),
            };
            this.registrations.set(target, registration);
        }
        return registration;
    }
}

export const metadata = new Metadata();
