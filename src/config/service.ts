import { Component, Inject, Singleton } from '../container';
import { Resource } from '../resource';
import { Credential } from './credential';
import { EventCenter, type Scope } from '../event';
export interface ModelConfiguration {
    protocol: 'auto' | 'openai' | 'anthropic';
    baseUrl: string;
    id: string;
    apiKey?: string;
    apiKeyEnv?: string;
    dsh?: string;
    switch?: string;
    stream?: 'auto' | 'on' | 'off';
    thinking?: 'disabled';
    maxInputTokens?: number;
    contextWindow?: number;
    maxOutputTokens?: number;
    modalities?: ('text' | 'image')[];
}

export interface ContextConfiguration {
    triggerRatio: number;
    targetRatio: number;
    reserveTokens: number;
    keepRecentTurns: number;
    toolResultLimit: number;
    archiveThreshold: number;
    summaryMaxTokens: number;
    summaryCalls: number;
}

export interface AgentsConfiguration {
    concurrency: number;
    maxTasks: number;
}

export interface SummarizerConfiguration {
    model?: string;
}

export interface Configuration {
    model: ModelConfiguration;
    decision?: DecisionConfiguration;
    context: ContextConfiguration;
    agents: AgentsConfiguration;
    summarizer: SummarizerConfiguration;
}

export interface DecisionConfiguration {
    model: string;
    graph: string;
    tokenizer: string;
    settings: string;
    threads: number;
    threshold: number;
    maxTokens: number;
    external?: string;
    architecture: 'pair' | 'marker';
    temperature: [number, number, number];
    calibration?: Record<string, number>;
}
@Component()
@Singleton()
export class Config {
    @Inject() public events!: EventCenter;
    @Inject() public resource!: Resource;
    @Inject() public credential!: Credential;
    private digest?: string;
    public constructor() {}
    public async load(scope: Scope = {}, signal?: AbortSignal): Promise<Configuration> {
        const op = this.events.begin('config.load', {}, scope);
        try {
            const value = await this.resource.json('config.jsonc', op.scope, signal);
            const config = this.parse(value);
            if (config.model.switch)
                config.model.apiKey = await this.credential.lookup(
                    config.model.switch,
                    config.model.baseUrl,
                    op.scope,
                    signal,
                );
            if (config.model.dsh) config.model.apiKey = await this.credential.read(config.model.dsh, op.scope, signal);
            this.events.privacy.add(config.model.apiKey);
            if (config.model.apiKeyEnv) this.events.privacy.add(process.env[config.model.apiKeyEnv]);
            const digest = new Bun.CryptoHasher('sha256').update(JSON.stringify(config)).digest('hex');
            const changed = this.digest !== digest;
            this.digest = digest;
            if (changed) op.note('config.changed', { decision: !!config.decision });
            op.finish({ changed, decision: !!config.decision });
            return config;
        } catch (error) {
            op.fail(error, signal);
            throw error;
        }
    }
    private decision(value: unknown): DecisionConfiguration | undefined {
        if (value === undefined) return;
        const input = this.object(value, 'decision');
        if (input.enabled !== undefined && typeof input.enabled !== 'boolean')
            throw new Error('Invalid decision.enabled');
        if (input.enabled === false) return;
        const file = (name: string) => {
            const value = input[name];
            if (
                typeof value !== 'string' ||
                !value.trim() ||
                value.length > 1024 ||
                value.split('/').some((part) => part === '..' || part === '.' || !part) ||
                /[\\:\0]/.test(value)
            )
                throw new Error('Invalid decision.' + name);
            return value;
        };
        const threshold = input.threshold;
        if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)
            throw new Error('Invalid decision.threshold');
        const { architecture, temperature, calibration } = input;
        if (architecture !== 'pair' && architecture !== 'marker') throw new Error('Invalid decision.architecture');
        const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
        if (!Array.isArray(temperature) || temperature.length !== 3 || !temperature.every(positive))
            throw new Error('Invalid decision.temperature');
        if (calibration !== undefined && !Object.values(this.object(calibration, 'calibration')).every(positive))
            throw new Error('Invalid decision.calibration');
        return {
            architecture,
            temperature: temperature as [number, number, number],
            calibration: calibration as Record<string, number> | undefined,
            external: input.external ? file('external') : undefined,
            model: file('model'),
            graph: file('graph'),
            tokenizer: file('tokenizer'),
            settings: file('settings'),
            threads: this.bounded(input, 'threads', 1, 1, 16),
            maxTokens: this.bounded(input, 'maxTokens', 512, 32, 4096),
            threshold,
        };
    }
    public parse(source: unknown): Configuration {
        const value = this.object(source, 'Configuration');
        const model = this.object(value.model, 'model');
        if (typeof model.protocol !== 'string' || !['auto', 'openai', 'anthropic'].includes(model.protocol))
            throw new Error('model.protocol must be auto, openai, or anthropic');
        if (typeof model.id !== 'string' || !model.id.trim() || model.id.length > 512)
            throw new Error('model.id must be a string of at most 512 characters');
        if (typeof model.baseUrl !== 'string') throw new Error('model.baseUrl must be a URL');
        let base: URL;
        try {
            base = new URL(model.baseUrl);
        } catch {
            throw new Error('model.baseUrl must be a URL');
        }
        if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash)
            throw new Error(
                'model.baseUrl must be an HTTP(S) endpoint without embedded credentials, query, or fragment',
            );
        const config: ModelConfiguration = {
            protocol: model.protocol as ModelConfiguration['protocol'],
            baseUrl: base.toString().replace(/\/+$/, ''),
            id: model.id.trim(),
        };
        if (model.apiKey !== undefined) {
            if (typeof model.apiKey !== 'string' || model.apiKey.length > 16_384 || /[\r\n]/.test(model.apiKey))
                throw new Error('model.apiKey must be a single-line string');
            config.apiKey = model.apiKey;
        }
        if (model.apiKeyEnv !== undefined) {
            if (typeof model.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(model.apiKeyEnv))
                throw new Error('model.apiKeyEnv must be an environment variable name');
            config.apiKeyEnv = model.apiKeyEnv;
        }
        if (model.switch !== undefined) {
            if (
                typeof model.switch !== 'string' ||
                !/^[a-zA-Z0-9_-]{1,128}$/.test(model.switch) ||
                model.protocol !== 'openai' ||
                base.protocol !== 'https:' ||
                model.apiKey !== undefined ||
                model.apiKeyEnv !== undefined ||
                model.dsh !== undefined
            )
                throw new Error('Use model.switch alone with an HTTPS OpenClaw provider');
            config.switch = model.switch;
        }
        if (model.dsh !== undefined) {
            if (
                typeof model.dsh !== 'string' ||
                !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(model.dsh) ||
                model.apiKey !== undefined ||
                model.apiKeyEnv !== undefined
            )
                throw new Error('Use model.dsh alone with a named reference');
            config.dsh = model.dsh;
        }
        if (model.thinking !== undefined) {
            if (model.thinking !== 'disabled' || model.protocol !== 'openai')
                throw new Error('Unsupported model.thinking');
            config.thinking = model.thinking;
        }
        if (model.stream !== undefined) {
            if (typeof model.stream !== 'string' || !['auto', 'on', 'off'].includes(model.stream))
                throw new Error('model.stream must be auto, on or off');
            config.stream = model.stream as ModelConfiguration['stream'];
        }
        for (const key of ['contextWindow', 'maxInputTokens', 'maxOutputTokens'] as const) {
            if (model[key] === undefined) continue;
            if (!Number.isSafeInteger(model[key]) || (model[key] as number) < 1)
                throw new Error('model.' + key + ' must be a positive integer');
            config[key] = model[key] as number;
        }
        if (
            config.contextWindow !== undefined &&
            config.maxOutputTokens !== undefined &&
            config.maxOutputTokens > config.contextWindow
        )
            throw new Error('model.maxOutputTokens cannot exceed model.contextWindow');
        if (model.modalities !== undefined) {
            if (
                !Array.isArray(model.modalities) ||
                model.modalities.length === 0 ||
                model.modalities.some((modality) => modality !== 'text' && modality !== 'image')
            )
                throw new Error('model.modalities must contain text and/or image');
            config.modalities = [...new Set(model.modalities)] as ('text' | 'image')[];
        }
        return {
            model: config,
            decision: this.decision(value.decision),
            context: this.context(value.context),
            agents: this.agents(value.agents),
            summarizer: this.summarizer(value.summarizer),
        };
    }

    private context(value: unknown): ContextConfiguration {
        const input = value === undefined ? {} : this.object(value, 'context');
        const triggerRatio = this.ratio(input, 'triggerRatio', 0.8);
        const targetRatio = this.ratio(input, 'targetRatio', 0.6);
        if (targetRatio >= triggerRatio) throw new Error('context.targetRatio must be lower than context.triggerRatio');
        return {
            triggerRatio,
            targetRatio,
            reserveTokens: this.bounded(input, 'reserveTokens', 8192, 0, 1_000_000),
            keepRecentTurns: this.bounded(input, 'keepRecentTurns', 2, 0, 128),
            toolResultLimit: this.bounded(input, 'toolResultLimit', 8192, 256, 1_000_000),
            archiveThreshold: this.bounded(input, 'archiveThreshold', 4096, 0, 1_000_000),
            summaryMaxTokens: this.bounded(input, 'summaryMaxTokens', 1024, 64, 100_000),
            summaryCalls: this.bounded(input, 'summaryCalls', 2, 1, 16),
        };
    }

    private agents(value: unknown): AgentsConfiguration {
        const input = value === undefined ? {} : this.object(value, 'agents');
        return {
            concurrency: this.bounded(input, 'concurrency', 4, 1, 16),
            maxTasks: this.bounded(input, 'maxTasks', 8, 1, 8),
        };
    }

    private summarizer(value: unknown): SummarizerConfiguration {
        const input = value === undefined ? {} : this.object(value, 'summarizer');
        if (input.model === undefined) return {};
        if (typeof input.model !== 'string' || !input.model.trim() || input.model.length > 512)
            throw new Error('summarizer.model must be a nonempty model id');
        return { model: input.model.trim() };
    }

    private ratio(input: Record<string, unknown>, key: string, fallback: number): number {
        const value = input[key] === undefined ? fallback : input[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value >= 1)
            throw new Error('context.' + key + ' must be a number between 0 and 1');
        return value;
    }

    private bounded(
        input: Record<string, unknown>,
        key: string,
        fallback: number,
        minimum: number,
        maximum: number,
    ): number {
        const value = input[key] === undefined ? fallback : input[key];
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum)
            throw new Error(key + ' must be an integer between ' + minimum + ' and ' + maximum);
        return value;
    }

    private object(value: unknown, name: string): Record<string, unknown> {
        if (value === null || typeof value !== 'object' || Array.isArray(value))
            throw new Error(name + ' must be an object');
        return value as Record<string, unknown>;
    }
}
