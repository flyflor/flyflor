import { metadata, type Token } from './metadata';

export function Component(): ClassDecorator {
    return (target) => metadata.component(target);
}

export function Singleton(): ClassDecorator {
    return (target) => metadata.singleton(target);
}

export function Provide<T extends object>(token: Token<T>): ClassDecorator {
    return (target) => metadata.provide(token, target);
}

export function Inject(): PropertyDecorator {
    return (target, property) => {
        if (typeof target === 'function') {
            throw new TypeError('@Inject is only valid on instance properties.');
        }
        metadata.inject(target, property);
    };
}

export function Init(): MethodDecorator {
    return (target, property, descriptor) => {
        if (typeof target === 'function' || typeof descriptor.value !== 'function') {
            throw new TypeError('@Init is only valid on instance methods.');
        }
        if (descriptor.value.length !== 0) {
            throw new TypeError('@Init methods must not require arguments.');
        }
        metadata.initialize(target, property);
    };
}
