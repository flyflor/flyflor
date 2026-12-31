import { EventCenter, type Scope, type Operation } from '../event';
import { Component, Inject, Singleton } from '../container';
import type { ModelConfiguration } from '../config';
import { ModelCatalog } from './catalog';
import { Openai } from './openai';
import { Anthropic } from './anthropic';
import type { Completion, CompletionRequest, ModelDescription, ModelEntry, Protocol, TextListener } from './types';

@Component()
@Singleton()
export class ModelService {
    @Inject() public events!: EventCenter;
    @Inject()
    public catalog!: ModelCatalog;

    @Inject()
    public openai!: Openai;

    @Inject()
    public anthropic!: Anthropic;

    public constructor() {}

    public async describe(
        config: ModelConfiguration,
        signal?: AbortSignal,
        scope: Scope = {},
    ): Promise<ModelDescription> {
        const op = this.events.begin('model.describe', { model: config.id }, scope);
        try {
            signal?.throwIfAborted();
            const result = await this.description(config, signal, op.scope);
            op.finish({
                protocol: result.protocol,
                source: result.source,
                displayName: result.displayName ?? null,
                overrides: Object.keys(result.declared ?? {}),
            });
            return result;
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
    private async description(
        config: ModelConfiguration,
        signal: AbortSignal | undefined,
        scope: Scope,
    ): Promise<ModelDescription> {
        if (!config.id.trim()) throw new Error('Set model.id in config.jsonc before using the model');
        const base = this.base(config.baseUrl);
        let protocol: Protocol | undefined = config.protocol === 'auto' ? undefined : config.protocol;
        if (!protocol && base.hostname === 'api.openai.com') protocol = 'openai';
        if (!protocol && base.hostname === 'api.anthropic.com') protocol = 'anthropic';
        let entry: ModelEntry | null = null;
        try {
            entry = await this.catalog.get(config, config.id, signal, scope);
        } catch {
            signal?.throwIfAborted();
        }
        protocol = protocol ?? entry?.protocol ?? undefined;
        if (!protocol)
            throw new Error(
                "Cannot detect this endpoint's protocol from model metadata; set model.protocol to openai or anthropic",
            );
        const declared: NonNullable<ModelDescription['declared']> = {};
        for (const key of ['contextWindow', 'maxInputTokens', 'maxOutputTokens'] as const)
            if (config[key] !== undefined) declared[key] = entry?.[key] ?? null;
        if (config.modalities !== undefined) declared.modalities = entry?.modalities ?? null;
        const configured = Object.keys(declared).length > 0;
        return {
            protocol,
            id: config.id,
            ...(entry?.displayName ? { displayName: entry.displayName } : {}),
            ...(configured ? { declared } : {}),
            streaming: entry?.streaming ?? null,
            maxInputTokens: config.maxInputTokens ?? entry?.maxInputTokens ?? null,
            contextWindow: config.contextWindow ?? entry?.contextWindow ?? null,
            maxOutputTokens: config.maxOutputTokens ?? entry?.maxOutputTokens ?? null,
            modalities: config.modalities ? [...config.modalities] : (entry?.modalities ?? null),
            outputModalities: entry?.outputModalities ?? null,
            source: configured ? (entry ? 'provider + config' : 'config') : entry ? 'provider' : 'unavailable',
        };
    }

    public async complete(
        config: ModelConfiguration,
        request: CompletionRequest,
        onText: TextListener,
        signal?: AbortSignal,
        known?: ModelDescription,
        scope: Scope = {},
        role: 'main' | 'child' | 'summary' = 'main',
        round = 1,
        account?: (completion: Completion) => void,
    ): Promise<Completion> {
        const op = this.events.begin(
            'model.call',
            { model: config.id, role, messages: request.messages.length },
            scope,
        );
        let reply: Operation<'agent.text'> | undefined,
            sequence = 0;
        const publish = (text: string) => {
            for (let i = 0; i < text.length;) {
                let end = Math.min(text.length, i + 4096);
                if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
                reply?.note('agent.text.delta', { sequence: sequence++, text: text.slice(i, end) });
                i = end;
            }
        };
        const output = this.events.privacy.stream(publish);
        try {
            signal?.throwIfAborted();
            const completion = await this.request(
                config,
                request,
                async (text) => {
                    if (role === 'main' && scope.session && text) {
                        reply ??= this.events.begin('agent.text', { round }, op.scope);
                        output.push(text);
                    }
                    await onText(text);
                },
                signal,
                known,
                op.scope,
            );
            signal?.throwIfAborted();
            const truncated = completion.stop === 'length' || completion.stop === 'max_tokens';
            output.end(truncated);
            const bytes = Buffer.byteLength(completion.text);
            op.note('model.usage', {
                input: completion.usage?.input ?? 0,
                output: completion.usage?.output ?? 0,
                known: !!completion.usage,
            });
            account?.(completion);
            if (truncated) throw new Error('Model output limit reached');
            reply?.finish({ bytes });
            op.finish({ bytes, calls: completion.calls.length, stop: completion.stop ?? '' });
            return completion;
        } catch (error) {
            reply?.fail(error, signal);
            op.fail(error, signal);
            signal?.throwIfAborted();
            throw error;
        }
    }
    private async request(
        config: ModelConfiguration,
        request: CompletionRequest,
        onText: TextListener,
        signal: AbortSignal | undefined,
        known: ModelDescription | undefined,
        scope: Scope,
    ): Promise<Completion> {
        const description = known ?? (await this.describe(config, signal, scope));
        if (
            request.messages.some((message) => message.images?.length) &&
            description.modalities !== null &&
            !description.modalities.includes('image')
        )
            throw new Error('The selected model does not accept images');
        const adapter = description.protocol === 'openai' ? this.openai : this.anthropic;
        const maximum = description.maxOutputTokens ?? 4096;
        const payload = adapter.body(config.id, request, maximum);
        if (config.thinking) {
            payload.thinking = { type: config.thinking };
            payload.max_tokens = maximum;
            delete payload.max_completion_tokens;
        }
        if (config.stream === 'off' || (config.stream !== 'on' && description.streaming === false)) {
            payload.stream = false;
            delete payload.stream_options;
        }
        const body = JSON.stringify(payload);
        if (Buffer.byteLength(body) > 8_388_608) throw new Error('Model request exceeds eight MiB');
        const control: AbortSignal = signal ?? new AbortController().signal;
        const endpoint = description.protocol === 'openai' ? 'chat/completions' : 'messages';
        const response = await fetch(new URL(endpoint, this.base(config.baseUrl)), {
            method: 'POST',
            headers: this.headers(config, description.protocol),
            body,
            signal: control,
            redirect: 'error',
        });
        if (!response.ok) {
            await response.body?.cancel();
            throw new Error('Model request failed (' + description.protocol + ', HTTP ' + response.status + ')');
        }
        return adapter.read(response, onText, control);
    }

    private headers(config: ModelConfiguration, protocol: Protocol): Record<string, string> {
        let key = config.apiKey;
        if (!key && config.apiKeyEnv) key = process.env[config.apiKeyEnv];
        if (!key && !config.apiKeyEnv)
            key = process.env[protocol === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'];
        const headers: Record<string, string> = {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
        };
        if (key && protocol !== 'anthropic') headers.authorization = 'Bearer ' + key;
        if (protocol !== 'openai') {
            headers['anthropic-version'] = '2023-06-01';
            if (key) headers['x-api-key'] = key;
        }
        return headers;
    }

    private base(value: string): URL {
        let url: URL;
        try {
            url = new URL(value.endsWith('/') ? value : value + '/');
        } catch {
            throw new Error('Invalid model.baseUrl');
        }
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
            throw new Error('model.baseUrl must be an HTTP(S) API base URL without credentials, query or fragment');
        return url;
    }
}
