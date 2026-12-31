import { EventCenter, type Scope, type Operation } from '../event';
import { Component, Inject, Singleton } from '../container';
import type { ModelConfiguration } from '../config';
import { Stream } from './stream';
import type { Modality, ModelEntry, ModelList, Protocol } from './types';

interface Memo {
    at: number;
    value: ModelEntry | ModelList;
}

@Component()
@Singleton()
export class ModelCatalog {
    @Inject() public events!: EventCenter;
    @Inject()
    public stream!: Stream;

    private readonly ttl: number;
    private readonly cache: Map<string, Memo>;

    public constructor(ttl: number = 300_000) {
        this.ttl = ttl;
        this.cache = new Map();
    }

    public async list(config: ModelConfiguration, signal?: AbortSignal, scope: Scope = {}): Promise<ModelList> {
        const base = this.base(config.baseUrl);
        const protocol = this.hint(config, base);
        return this.listed(config, base, protocol, this.control(signal), scope);
    }

    public async get(
        config: ModelConfiguration,
        id: string,
        signal?: AbortSignal,
        scope: Scope = {},
    ): Promise<ModelEntry> {
        if (!id.trim()) throw new Error('A model id is required to read model metadata');
        const base = this.base(config.baseUrl);
        const protocol = this.hint(config, base);
        const key = this.key(base, protocol, id);
        const cached = this.cached(key);
        this.events.emit('model.cache', { hit: !!cached }, scope);
        if (cached && this.isEntry(cached)) return { ...structuredClone(cached), source: 'cache' };
        const control = this.control(signal);
        let failure = 'the model endpoint returned no matching metadata';
        try {
            const value = await this.single(config, base, protocol, id, control, scope);
            if (value) {
                const entry = this.entry(id, value, protocol ?? this.detect(value), 'provider');
                this.cache.set(key, { at: Date.now(), value: structuredClone(entry) });
                return entry;
            }
        } catch (error) {
            signal?.throwIfAborted();
            failure = error instanceof Error ? error.message : failure;
        }
        try {
            const list = await this.listed(config, base, protocol, control, scope);
            const match = list.models.find((model) => model.id === id);
            if (!match) throw new Error('Model "' + id + '" is not listed by the provider');
            const entry: ModelEntry = { ...match, source: 'provider' };
            this.cache.set(key, { at: Date.now(), value: structuredClone(entry) });
            return entry;
        } catch (error) {
            signal?.throwIfAborted();
            const reason = error instanceof Error ? error.message : 'the model list request failed';
            throw new Error('Model metadata is unavailable (' + failure + '; ' + reason + ')');
        }
    }

    public invalidate(): void {
        this.cache.clear();
    }

    public get cacheSize(): number {
        return this.cache.size;
    }

    private async listed(
        config: ModelConfiguration,
        base: URL,
        protocol: Protocol | null,
        control: AbortSignal,
        scope: Scope,
    ): Promise<ModelList> {
        const key = this.key(base, protocol, '');
        const cached = this.cached(key);
        this.events.emit('model.cache', { hit: !!cached }, scope);
        if (cached && this.isList(cached))
            return {
                ...cached,
                source: 'cache',
                models: structuredClone(cached.models).map((model) => ({ ...model, source: 'cache' })),
            };
        const value = this.record(await this.request(config, base, protocol, 'models', 'Model list', control, scope));
        if (!value) throw new Error('Model list response is not a JSON object');
        const detected = protocol ?? this.detectList(value);
        const result: ModelList = {
            protocol: detected,
            source: 'provider',
            fetchedAt: new Date().toISOString(),
            models: this.models(value, detected),
        };
        this.cache.set(key, { at: Date.now(), value: structuredClone(result) });
        return result;
    }

    private async single(
        config: ModelConfiguration,
        base: URL,
        protocol: Protocol | null,
        id: string,
        control: AbortSignal,
        scope: Scope,
    ): Promise<Record<string, unknown> | null> {
        const path = 'models/' + encodeURIComponent(id);
        const value = await this.request(config, base, protocol, path, 'Model metadata', control, scope);
        if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
        const record = value as Record<string, unknown>;
        return record.id === id ? record : null;
    }

    private models(value: Record<string, unknown>, protocol: Protocol | null): ModelEntry[] {
        if (!Array.isArray(value.data)) throw new Error('Model list response is missing its data array');
        return value.data.map((item) => {
            const record = this.record(item);
            if (!record) throw new Error('Model list response contains an invalid entry');
            if (typeof record.id !== 'string' || !record.id)
                throw new Error('Model list response contains an entry without an id');
            return this.entry(record.id, record, protocol ?? this.detect(record), 'provider');
        });
    }

    private entry(id: string, value: Record<string, unknown>, protocol: Protocol | null, source: string): ModelEntry {
        const displayName = [value.display_name, value.name]
            .map((label) => (typeof label === 'string' ? label.trim() : ''))
            .find(
                (label) =>
                    label.length > 0 &&
                    label.length <= 128 &&
                    label.isWellFormed() &&
                    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label) &&
                    this.events.privacy.clean(label) === label,
            );
        return {
            id,
            ...(displayName ? { displayName } : {}),
            protocol,
            contextWindow: this.positive(value.context_window) ?? this.positive(value.context_length),
            maxInputTokens: this.positive(value.max_input_tokens),
            maxOutputTokens: this.positive(value.max_tokens) ?? this.positive(value.max_output_tokens),
            streaming: typeof value.streaming === 'boolean' ? value.streaming : null,
            modalities: this.input(value),
            outputModalities: this.output(value),
            source,
        };
    }

    private input(value: Record<string, unknown>): Modality[] | null {
        const shared = this.record(value.modalities);
        let modalities = this.declared(value.input_modalities ?? (shared ? shared.input : value.modalities));
        const capabilities = this.record(value.capabilities);
        const image = this.supported(capabilities ? capabilities.image_input : undefined);
        if (image !== null) modalities = image ? ['text', 'image'] : ['text'];
        return modalities;
    }

    private output(value: Record<string, unknown>): Modality[] | null {
        const shared = this.record(value.modalities);
        let modalities = this.declared(value.output_modalities ?? (shared ? shared.output : undefined));
        const capabilities = this.record(value.capabilities);
        const image = this.supported(capabilities ? capabilities.image_output : undefined);
        if (image !== null) modalities = image ? ['text', 'image'] : ['text'];
        return modalities;
    }

    private declared(value: unknown): Modality[] | null {
        if (!Array.isArray(value) || !value.includes('text')) return null;
        return value.includes('image') ? ['text', 'image'] : ['text'];
    }

    private supported(value: unknown): boolean | null {
        const record = this.record(value);
        return record && typeof record.supported === 'boolean' ? record.supported : null;
    }

    private hint(config: ModelConfiguration, base: URL): Protocol | null {
        if (config.protocol !== 'auto') return config.protocol;
        if (base.hostname === 'api.openai.com') return 'openai';
        if (base.hostname === 'api.anthropic.com') return 'anthropic';
        return null;
    }

    private detect(value: unknown): Protocol | null {
        const record = this.record(value);
        if (!record) return null;
        if (record.type === 'model') return 'anthropic';
        if (record.object === 'model') return 'openai';
        return null;
    }

    private detectList(value: Record<string, unknown>): Protocol | null {
        if (Array.isArray(value.data))
            for (const item of value.data) {
                const protocol = this.detect(item);
                if (protocol) return protocol;
            }
        if (value.object === 'list') return 'openai';
        return null;
    }

    private cached(key: string): ModelEntry | ModelList | undefined {
        const memo = this.cache.get(key);
        if (!memo) return undefined;
        if (Date.now() - memo.at < this.ttl) return memo.value;
        this.cache.delete(key);
        return undefined;
    }

    private isEntry(value: ModelEntry | ModelList): value is ModelEntry {
        return !Array.isArray((value as ModelList).models);
    }

    private isList(value: ModelEntry | ModelList): value is ModelList {
        return Array.isArray((value as ModelList).models);
    }

    private key(base: URL, protocol: Protocol | null, id: string): string {
        return JSON.stringify([protocol ?? 'auto', base.toString(), id]);
    }

    private control(signal?: AbortSignal): AbortSignal {
        return signal ?? new AbortController().signal;
    }

    private async request(
        config: ModelConfiguration,
        base: URL,
        protocol: Protocol | null,
        path: string,
        label: string,
        control: AbortSignal,
        scope: Scope,
    ): Promise<unknown> {
        const op = this.events.begin('model.metadata', { kind: path === 'models' ? 'list' : 'get' }, scope);
        try {
            control.throwIfAborted();
            const headers = this.headers(config, protocol);
            let response: Response;
            try {
                response = await fetch(new URL(path, base), { headers, signal: control, redirect: 'error' });
            } catch {
                throw new Error(label + ' request failed before receiving a response');
            }
            if (!response.ok) {
                await response.body?.cancel();
                throw new Error(label + ' request failed (HTTP ' + response.status + ')');
            }
            const value = await this.stream.json(response, control);
            control.throwIfAborted();
            op.finish({ status: response.status });
            return value;
        } catch (error) {
            op.fail(error, control);
            control.throwIfAborted();
            throw error;
        }
    }

    private headers(config: ModelConfiguration, protocol: Protocol | null): Record<string, string> {
        let key = config.apiKey;
        if (!key && config.apiKeyEnv) key = process.env[config.apiKeyEnv];
        if (!key && !config.apiKeyEnv) {
            if (protocol) key = process.env[protocol === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'];
            else {
                const openai = process.env.OPENAI_API_KEY;
                const anthropic = process.env.ANTHROPIC_API_KEY;
                if (openai && anthropic)
                    throw new Error('Set model.apiKeyEnv to choose credentials for automatic protocol detection');
                key = openai || anthropic;
            }
        }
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

    private record(value: unknown): Record<string, unknown> | null {
        return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    }

    private positive(value: unknown): number | null {
        return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
    }
}
