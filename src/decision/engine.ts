import { Tokenizer } from '@huggingface/tokenizers';
import { Cpu, type Tensor } from './cpu';
import type { Settings, Advice, Question } from './types';

export class Engine {
    private readonly config: Settings;
    private runtime?: Cpu;
    private tokenizer?: Tokenizer;
    public constructor(config: Settings) {
        this.config = config;
    }
    public async load() {
        const { graph, threads, runtime, tokenizer, settings } = this.config;
        this.tokenizer = new Tokenizer(await Bun.file(tokenizer).json(), await Bun.file(settings).json());
        this.runtime = new Cpu(runtime);
        this.runtime.load(graph, threads);
    }
    public dispose() {
        this.runtime?.dispose();
        this.runtime = undefined;
        this.tokenizer = undefined;
    }
    public infer(q: Question, index: number): Advice {
        const options = q.type === 'noul' ? this.config.layout.noul : q.options!;
        const marker = this.config.architecture === 'marker';
        const kind = q.type === 'choice' ? 0 : q.type === 'score' ? 1 : 2;
        const inputs = marker ? this.markers(q, kind, options) : this.pairs(q, options);
        const values = this.runtime!.predict(inputs, marker ? 'logits' : 'probs', options.length);
        const max = Math.max(...values);
        const delta = this.config.calibration?.[String(options.length)] ?? 1;
        const weights = values.map((v) =>
            marker ? Math.exp((v - max) / this.config.temperature[kind]) : Math.pow(Math.max(0, v), delta),
        );
        const sum = weights.reduce((a, b) => a + b, 0);
        if (!Number.isFinite(sum) || sum <= 0) throw new Error('Invalid probability mass');
        const probabilities = weights.map((v) => v / sum),
            confidence = Math.max(...probabilities),
            uncertain = confidence < this.config.threshold;
        return {
            index,
            options: [...options],
            choice: uncertain ? null : options[probabilities.indexOf(confidence)]!,
            probabilities,
            uncertain,
        };
    }
    private markers(q: Question, type: number, options: string[]): Tensor[] {
        const encode = (text: string) =>
            this.tokenizer!.encode(text.replaceAll('<mask>', ' '), { add_special_tokens: false }).ids;
        const head = this.config.layout.head.replace(/{{(type|question)}}/g, (_, key) =>
            key === 'type' ? q.type : q.question,
        );
        const ids = [2, ...encode(head), 1],
            positions: number[] = [];
        for (const option of options) {
            positions.push(ids.length);
            ids.push(4, ...encode(' ' + option));
        }
        ids.push(1, ...encode(q.state), 1);
        if (ids.length > this.config.maxTokens) throw new Error('Local decision exceeds token limit');
        return [
            { name: 'input_ids', values: ids, shape: [1, ids.length] },
            { name: 'attention_mask', values: ids.map(() => 1), shape: [1, ids.length] },
            { name: 'marker_pos', values: positions, shape: [1, positions.length] },
            { name: 'marker_mask', values: positions.map(() => 1), shape: [1, positions.length], boolean: true },
            { name: 'qtype', values: [type], shape: [1] },
        ];
    }
    private pairs(q: Question, options: string[]): Tensor[] {
        const text = this.config.layout.pair.replace(/{{(state|question)}}/g, (_, key) =>
            key === 'state' ? q.state : q.question,
        );
        const ids = this.tokenizer!.encode(text).ids,
            rows = options.map((opt) => this.tokenizer!.encode(opt).ids);
        const width = Math.max(...rows.map((r) => r.length));
        if (ids.length > Math.min(this.config.maxTokens, 128) || width > 48)
            throw new Error('Local pair exceeds token limit');
        const values = rows.flatMap((row) => [...row, ...(Array(width - row.length).fill(0) as number[])]);
        return [
            { name: 'ctx_input_ids', values: ids, shape: [1, ids.length] },
            { name: 'ctx_attention_mask', values: ids.map(() => 1), shape: [1, ids.length] },
            { name: 'opt_input_ids', values, shape: [1, options.length, width] },
            {
                name: 'opt_attention_mask',
                values: values.map((id) => Number(id !== 0)),
                shape: [1, options.length, width],
            },
        ];
    }
}
