export const lifecycle = Symbol('container.lifecycle');
export type Step = 'validate' | 'construct' | 'inject' | 'init' | 'dispose';
export interface Activity {
    step: Step;
    component: string;
    property?: string;
    span: string;
    at: number;
    ms?: number;
    failed?: boolean;
}
export interface Observer {
    [lifecycle](activity: Activity): void;
}
export class Startup {
    private readonly pending: Activity[];
    private observer?: Observer;
    public constructor() {
        this.pending = [];
    }
    public attach(instance: object): void {
        if (!(lifecycle in instance)) return;
        this.observer = instance as Observer;
        for (const item of this.pending) this.observer[lifecycle](item);
        this.pending.length = 0;
    }
    public begin(step: Step, component: string, property?: string) {
        const activity = { step, component, property, span: crypto.randomUUID(), at: Date.now() };
        this.send(activity);
        return (failed = false) => this.send({ ...activity, ms: Date.now() - activity.at, failed });
    }
    public close() {
        this.observer = undefined;
        this.pending.length = 0;
    }
    private send(activity: Activity) {
        if (this.observer) this.observer[lifecycle](activity);
        else if (this.pending.length < 8192) this.pending.push(activity);
    }
}
