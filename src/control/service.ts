import { Component, Inject, Singleton } from '../container';
import { AgentService } from '../agent';
import { EventCenter, type EventFilter, type Scope } from '../event';
import { ModelCatalog, ModelService } from '../model';
import { Config } from '../config';
import type { Method, Params } from '../socket/contract';

export interface ClientContext {
    scope: Scope & { session: string };
    signal: AbortSignal;
    track: (filter: EventFilter) => string;
    untrack: (subscription: string) => boolean;
}

@Component()
@Singleton()
export class Control {
    @Inject() public agent!: AgentService;
    @Inject() public events!: EventCenter;
    @Inject() public catalog!: ModelCatalog;
    @Inject() public model!: ModelService;
    @Inject() public config!: Config;
    public constructor() {}
    public async invoke(method: Method, params: Record<string, unknown>, client: ClientContext) {
        const { scope, signal } = client;
        switch (method) {
            case 'chat.start':
                return this.agent.start(scope, params as Params<'chat.start'>);
            case 'chat.cancel':
                return this.agent.cancel(scope.session);
            case 'chat.reset':
                return this.agent.reset(scope);
            case 'chat.history':
                return this.agent.history(scope);
            case 'model.describe':
                return this.model.describe((await this.config.load(scope, signal)).model, signal, scope);
            case 'models.list':
                return this.catalog.list((await this.config.load(scope, signal)).model, signal, scope);
            case 'models.get':
                return this.catalog.get(
                    (await this.config.load(scope, signal)).model,
                    params.id as string,
                    signal,
                    scope,
                );
            case 'events.subscribe': {
                const filter = this.scoped(scope.session, params.filter as EventFilter);
                const op = this.events.begin('subscription.create', { layers: filter.layers ?? ['business'] }, scope);
                try {
                    const until = this.events.cursor;
                    const result = { subscription: client.track(filter), until };
                    op.finish(result);
                    return result;
                } catch (error) {
                    op.fail(error);
                    throw error;
                }
            }
            case 'events.unsubscribe': {
                const subscription = params.subscription as string;
                const op = this.events.begin('subscription.remove', { subscription }, scope);
                try {
                    const result = { removed: client.untrack(subscription) };
                    op.finish(result);
                    return result;
                } catch (error) {
                    op.fail(error);
                    throw error;
                }
            }
            case 'events.replay': {
                const { since = 0, limit, until, filter } = params as Params<'events.replay'>;
                const op = this.events.begin('subscription.replay', { since }, scope);
                try {
                    const page = this.events.replay({
                        since,
                        limit,
                        until,
                        filter: this.scoped(scope.session, filter),
                    });
                    op.finish({ count: page.events.length, cursor: page.cursor, gap: page.gap });
                    return page;
                } catch (error) {
                    op.fail(error);
                    throw error;
                }
            }
            default:
                throw new Error('Unknown control method');
        }
    }
    private scoped(session: string, filter: EventFilter = {}): EventFilter {
        if (filter.session !== undefined && filter.session !== session)
            throw new RangeError('Event filter must match the current connection');
        return { ...filter, session };
    }
}
