import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Component, Inject } from '../container';
import { ModelService } from '../model';
import type { Completion, Message, ModelDescription, TextListener, ToolDefinition } from '../model';
import type { Configuration, ModelConfiguration } from '../config';
import type { ChildResult } from '../tool';
import type { PromptPack } from '../prompt';
import { EventCenter, type Scope } from '../event';
export interface Calibration {
    ratio: number;
}

export interface FitOptions {
    pack: PromptPack;
    messages: Message[];
    tools: ToolDefinition[];
    description: ModelDescription;
    config: Configuration;
    signal: AbortSignal;
    calibration: Calibration;
    scope: Scope;
    usage?: (completion: Completion) => void;
    artifacts?: { directory: string };
}

interface Segment {
    start: number;
    end: number;
}

interface Selection {
    attempted: Set<Message>;
    oversized: number;
    unchanged: number;
}

interface Summary {
    model: ModelConfiguration;
    description: ModelDescription;
    calibration: Calibration;
    limit: number;
}

interface Compaction extends FitOptions {
    summary?: Summary;
}

const IMAGE_TOKENS = 2_048;
const MINIMUM_CALIBRATION = 1.5;
const MAXIMUM_CALIBRATION = 6;
const OBSERVE_WEIGHT = 0.3;
const MAXIMUM_INPUT = 2_000_000;
const MAXIMUM_BODY = 8_000_000;
const RETAINED_BYTES = 8_000_000;
const PINNED_RATIO = 0.95;
const SUMMARY_BYTES_PER_TOKEN = 8;
const MERGE_SUMMARIES = 4;
const ARTIFACT_PREVIEW = 512;
const DEFAULT_SUMMARY_OUTPUT = 4_096;
const PREVIEW_SHARE = 0.6;
const TAIL_SHARE = 0.2;

@Component()
export class Context {
    @Inject() public model!: ModelService;

    @Inject() public events!: EventCenter;
    // Keys are specific to a history snapshot. Original text is never serialized
    // into model requests, summaries, history responses or token estimates.
    private readonly previews: WeakMap<Message, string | undefined>;
    public constructor() {
        this.previews = new WeakMap();
    }
    // Keep every branch addressable even if eight large UTF-8 replies cannot
    // fit into one observation. Count escaped JSON, including the array delimiters.
    public results(children: ChildResult[], limit: number): string {
        const quota = Math.floor((limit - 1 - children.length) / children.length);
        const size = (s: string) => Buffer.byteLength(JSON.stringify(s)) - 2;
        const clip = (s: string, available: number) => {
            if (size(s) <= available) return s;
            let low = 0,
                high = s.length;
            while (low < high) {
                const mid = Math.ceil((low + high) / 2);
                if (size(s.slice(0, mid)) <= available) low = mid;
                else high = mid - 1;
            }
            if (low && /[\ud800-\udbff]/.test(s[low - 1]!)) low--;
            return s.slice(0, low);
        };
        const parts = children.map((child) => {
            const original = JSON.stringify(child);
            if (Buffer.byteLength(original) <= quota) return original;
            const entry: ChildResult = { ...child, task: '', summary: '', truncated: true };
            if (child.error !== undefined) entry.error = '';
            const available = quota - Buffer.byteLength(JSON.stringify(entry));
            // With a tiny L1 target keep at least the outcome at each input position.
            if (available < 32) {
                const key = child.error === undefined ? 'summary' : 'error';
                const minimal = { truncated: true, [key]: '' };
                const space = quota - Buffer.byteLength(JSON.stringify(minimal));
                return JSON.stringify({ ...minimal, [key]: clip(child.error ?? child.summary, space) });
            }
            // A failed child has an error in place of a summary.
            entry.task = clip(child.task, Math.floor(available / 4));
            const remaining = available - size(entry.task);
            if (child.error !== undefined) entry.error = clip(child.error, remaining);
            else entry.summary = clip(child.summary, remaining);
            return JSON.stringify(entry);
        });
        return '[' + parts.join(',') + ']';
    }
    public observe(
        state: Calibration,
        bytes: number,
        inputTokens: number | undefined,
        visual: boolean,
        scope: Scope,
    ): void {
        if (
            visual ||
            !inputTokens ||
            !Number.isFinite(inputTokens) ||
            inputTokens <= 0 ||
            !Number.isFinite(bytes) ||
            bytes <= 0
        )
            return;
        state.ratio = Math.min(
            MAXIMUM_CALIBRATION,
            Math.max(MINIMUM_CALIBRATION, state.ratio * (1 - OBSERVE_WEIGHT) + (bytes / inputTokens) * OBSERVE_WEIGHT),
        );
        this.events.emit('context.calibration', { ratio: state.ratio }, scope);
    }
    public async fit(options: FitOptions): Promise<number> {
        options.signal.throwIfAborted();
        const limit = this.limit(options.description, options.config);
        const target = Math.floor(options.config.context.targetRatio * limit);
        const before = this.estimate(options.pack.system, options.tools, options.messages, options.calibration);
        const bytes = this.bytes(options.messages, options.tools);
        const oversized = bytes > MAXIMUM_BODY;
        this.events.emit('context.estimate', { tokens: before, limit }, options.scope);
        if (!oversized && before < Math.min(options.config.context.triggerRatio, PINNED_RATIO) * limit) return bytes;
        const op = this.events.begin('context.compact', { before, target }, options.scope);
        options = { ...options, scope: op.scope };
        try {
            if (oversized) op.note('context.capacity', { bytes, byteLimit: MAXIMUM_BODY });
            const staged = [...options.messages];
            const overBytes = () => oversized && this.bytes(staged, options.tools) > MAXIMUM_BODY;
            let current = before,
                summaryCalls = 0;
            const candidates = this.candidates(staged, options);
            if (this.shrink(staged, options, candidates)) current = this.report(options, staged, 'l1', current, 0);
            if (
                (current > target || overBytes()) &&
                candidates.size &&
                (await this.archive(staged, options, candidates))
            )
                current = this.report(options, staged, 'l2', current, 0);
            if (current > target || overBytes()) {
                const selection: Selection = { attempted: new Set(), oversized: 0, unchanged: 0 };
                try {
                    summaryCalls = await this.summarize(staged, options, target, overBytes, selection);
                } finally {
                    const { oversized, unchanged } = selection;
                    if (oversized || unchanged) op.note('context.skipped', { oversized, unchanged });
                }
                if (summaryCalls > 0) current = this.report(options, staged, 'l3', current, summaryCalls);
            }
            if (
                (current > target || overBytes()) &&
                summaryCalls < options.config.context.summaryCalls &&
                this.histories(staged).length > MERGE_SUMMARIES &&
                (await this.collapse(staged, options))
            )
                current = this.report(options, staged, 'l4', current, 1);
            if (current > limit * PINNED_RATIO) throw new Error('Pinned context exceeds input budget');
            options.signal.throwIfAborted();
            const afterBytes = this.bytes(staged, options.tools);
            if (afterBytes > MAXIMUM_BODY) throw new Error('Conversation exceeds eight million bytes');
            options.messages.splice(0, options.messages.length, ...staged);
            op.finish({ after: current });
            return afterBytes;
        } catch (error) {
            op.note('context.rollback', {});
            op.fail(error, options.signal);
            throw error;
        }
    }

    private bytes(messages: Message[], tools: ToolDefinition[]) {
        return Buffer.byteLength(JSON.stringify({ messages, tools }));
    }

    // Only complete groups from the current turn qualify. Keep the latest observation and all pending tool calls intact.
    private exchanges(messages: Message[]): Segment[] {
        const result: Segment[] = [];
        let start = messages.findLastIndex((m) => m.role === 'user' && !m.memory) + 1;
        for (; start < messages.length;) {
            const entry = messages[start]!;
            // A prior pass can leave a summary between intact groups. It separates
            // consecutive runs but does not make earlier groups ineligible forever.
            if (entry.memory === 'exchange') {
                start++;
                continue;
            }
            if (entry.role !== 'assistant' || !entry.calls?.length) break;
            const end = start + entry.calls.length + 1;
            const ids = new Set(entry.calls.map((c) => c.id));
            if (ids.size !== entry.calls.length || end > messages.length) break;
            const replies = messages.slice(start + 1, end);
            if (
                replies.some((m) => m.role !== 'tool' || !m.call || !ids.delete(m.call) || m.images?.length) ||
                ids.size
            )
                break;
            result.push({ start, end });
            start = end;
        }
        return result.slice(0, -1);
    }

    private async exchange(staged: Message[], options: Compaction, selection: Selection) {
        const groups = this.exchanges(staged);
        if (!groups.length) return false;
        const summary = await this.summarizer(options);
        const fits = (start: number, end: number) => {
            const message: Message = { role: 'user', content: JSON.stringify(staged.slice(start, end)) };
            return this.fitsSummary([message], options, summary);
        };
        // Never split a multi-call reply. One large exchange must not prevent
        // disjoint smaller ones from fitting within a separate summarizer's window.
        const first = groups.findIndex(({ start, end }) => {
            const owner = staged[start]!;
            if (selection.attempted.has(owner)) return false;
            if (fits(start, end)) return true;
            selection.attempted.add(owner);
            selection.oversized++;
            return false;
        });
        if (first === -1) return false;
        const start = groups[first]!.start;
        let last = first;
        while (last + 1 < groups.length) {
            const next = groups[last + 1]!.start;
            if (groups[last]!.end !== next || selection.attempted.has(staged[next]!)) break;
            last++;
        }
        let low = first;
        while (low < last) {
            const index = Math.ceil((low + last) / 2);
            if (fits(start, groups[index]!.end)) low = index;
            else last = index - 1;
        }
        const end = groups[low]!.end;
        const op = this.events.begin('context.exchange', { count: end - start }, options.scope);
        try {
            const content = JSON.stringify(staged.slice(start, end));
            const completion = await this.invoke({ ...options, scope: op.scope }, [{ role: 'user', content }], summary);
            if (!this.validSummary(completion, options.config)) throw new Error('Invalid exchange summary');
            const { replacement, bytes, count } = this.memory(completion.text, staged.slice(start, end), 'exchange');
            const replaced = bytes < Buffer.byteLength(content);
            if (replaced) {
                staged.splice(start, end - start, replacement);
                this.events.emit('context.memory', { count, bytes, folded: false }, options.scope);
            } else {
                for (let i = first; i <= low; i++) selection.attempted.add(staged[groups[i]!.start]!);
                selection.unchanged += low - first + 1;
            }
            op.finish({ bytes });
            return true;
        } catch (error) {
            op.fail(error, options.signal);
            throw error;
        }
    }
    private limit(description: ModelDescription, config: Configuration): number {
        const window =
            description.contextWindow === null ? Infinity : description.contextWindow - config.context.reserveTokens;
        const limit = Math.min(description.maxInputTokens ?? Infinity, window, MAXIMUM_INPUT);
        if (!Number.isFinite(limit)) return MAXIMUM_INPUT;
        return limit < 1 ? 1 : Math.floor(limit);
    }

    private estimate(system: string, tools: ToolDefinition[], messages: Message[], calibration: Calibration): number {
        const bytes = Buffer.byteLength(
            JSON.stringify([system, tools, messages], (key, value) =>
                key === 'images' && Array.isArray(value) ? value.map(() => null) : value,
            ),
        );
        let tokens = Math.ceil(bytes / calibration.ratio);
        for (const message of messages) tokens += (message.images?.length ?? 0) * IMAGE_TOKENS;
        return tokens;
    }

    private estimateText(content: string, options: FitOptions): number {
        return Math.ceil(Buffer.byteLength(content) / options.calibration.ratio);
    }

    private report(
        options: FitOptions,
        staged: Message[],
        stage: 'l1' | 'l2' | 'l3' | 'l4',
        before: number,
        calls: number,
    ): number {
        const after = this.estimate(options.pack.system, options.tools, staged, options.calibration);
        this.events.emit('context.stage', { stage, before, after, calls }, options.scope);
        return after;
    }

    /**
     * L1: shrink oversized tool results without calling the model. Results the
     * archive stage can preserve in full are left untouched so L2 writes the original.
     */
    private shrink(staged: Message[], options: FitOptions, candidates: ReadonlySet<number>): boolean {
        const config = options.config;
        const budget = Math.floor(config.context.toolResultLimit * options.calibration.ratio);
        let changed = false;
        let available = RETAINED_BYTES;
        for (const item of staged) {
            const original = this.previews.get(item);
            if (original) available -= Buffer.byteLength(original);
        }
        for (let index = 0; index < staged.length; index += 1) {
            const message = staged[index]!;
            if (message.role !== 'tool' || message.archived || this.previews.has(message)) continue;
            if (this.estimateText(message.content, options) <= config.context.toolResultLimit) continue;
            if (candidates.has(index)) continue;
            const bytes = Buffer.byteLength(message.content);
            const content = message.batch
                ? this.results(JSON.parse(message.content), budget)
                : JSON.stringify({
                      truncated: true,
                      bytes,
                      preview: this.leading(message.content, Math.floor(budget * PREVIEW_SHARE)),
                      tail: this.trailing(message.content, Math.floor(budget * TAIL_SHARE)),
                      note: options.pack.omission,
                  });
            // A barely oversized result is only replaced when the marker is actually smaller.
            const visible = Buffer.byteLength(content);
            if (visible >= bytes) continue;
            const preview = { ...message, content };
            const retained =
                !!options.artifacts &&
                bytes <= available &&
                this.estimateText(message.content, options) > config.context.archiveThreshold;
            if (retained) available -= bytes;
            this.previews.set(preview, retained ? message.content : undefined);
            staged[index] = preview;
            this.events.emit('context.preview', { bytes, visible, retained }, options.scope);
            changed = true;
        }
        return changed;
    }

    // L1 and L2 must agree on which raw observations to preserve. A long, still
    // active turn may have no older turns but many complete tool exchanges.
    private candidates(staged: Message[], options: FitOptions) {
        const result = new Set<number>();
        if (!options.artifacts) return result;
        const { keepRecentTurns, archiveThreshold } = options.config.context;
        const boundary = this.boundary(staged, Math.max(1, keepRecentTurns));
        const select = (index: number) => {
            const item = staged[index]!;
            if (item.role !== 'tool' || item.archived) return;
            const original = this.previews.has(item) ? this.previews.get(item) : item.content;
            if (original && this.estimateText(original, options) > archiveThreshold) result.add(index);
        };
        for (let index = 0; index < boundary; index++) select(index);
        for (const group of this.exchanges(staged))
            for (let index = group.start + 1; index < group.end; index++) select(index);
        return result;
    }

    /** L2: archive complete results. Failures are observable and do not discard the original content. */
    private async archive(staged: Message[], options: FitOptions, candidates: ReadonlySet<number>): Promise<boolean> {
        const directory = options.artifacts?.directory;
        if (!directory) return false;
        let changed = false;
        for (const index of candidates) {
            const message = staged[index]!;
            const content = this.previews.get(message) ?? message.content;
            const bytes = Buffer.byteLength(content);
            const hash = createHash('sha256').update(content).digest('hex').slice(0, 8);
            const name = crypto.randomUUID() + '-' + hash + '.json';
            const artifact = join(directory, name);
            const children: ChildResult[] | undefined = message.batch ? JSON.parse(content) : undefined;
            const current = Buffer.byteLength(JSON.stringify(message));
            let replacement: Message | undefined;
            let previewBytes = 0;
            // A prefix of JSON would erase all but the first child. Keep a parseable
            // outcome for each position, or leave the previous preview untouched.
            const minimum = children ? children.length * 48 : 0;
            for (let length = ARTIFACT_PREVIEW; ; length = Math.max(minimum, Math.floor(length / 2))) {
                const preview = children ? JSON.parse(this.results(children, length)) : this.leading(content, length);
                const marker = JSON.stringify({ artifact, bytes, preview });
                const next = { ...message, archived: true, content: marker };
                if (
                    Buffer.byteLength(marker) < Buffer.byteLength(message.content) &&
                    Buffer.byteLength(JSON.stringify(next)) < current
                ) {
                    replacement = next;
                    if (children) previewBytes = Buffer.byteLength(JSON.stringify(preview));
                    break;
                }
                if (length <= minimum) break;
            }
            if (!replacement) continue;
            const op = this.events.begin('context.archive', { bytes }, options.scope);
            try {
                await mkdir(directory, { recursive: true, mode: 0o700 });
                await writeFile(join(directory, name), content, { flag: 'wx', mode: 0o600, signal: options.signal });
                if (children)
                    op.note('context.batch', {
                        count: children.length,
                        errors: children.filter((entry) => entry.error !== undefined).length,
                        previewBytes,
                    });
                op.finish({ artifact: join(directory, name) });
            } catch (error) {
                op.fail(error, options.signal);
                options.signal.throwIfAborted();
                continue;
            }
            staged[index] = replacement;
            changed = true;
        }
        return changed;
    }

    /** L3: replace complete old segments with a model-generated history summary. */
    private async summarize(
        staged: Message[],
        options: Compaction,
        target: number,
        overBytes: () => boolean,
        selection: Selection,
    ): Promise<number> {
        const maximum = options.config.context.summaryCalls;
        let calls = 0;
        const { attempted } = selection;
        while (
            calls < maximum &&
            (this.estimate(options.pack.system, options.tools, staged, options.calibration) > target || overBytes())
        ) {
            const boundary = this.boundary(staged, options.config.context.keepRecentTurns);
            let replaced = false;
            for (const segment of this.segmentList(staged, boundary)) {
                if (calls >= maximum) break;
                const source = staged.slice(segment.start, segment.end);
                if (!this.eligible(source) || attempted.has(source[0]!)) continue;
                attempted.add(source[0]!);
                const request: Message[] = [{ role: 'user', content: JSON.stringify(source) }];
                const summary = await this.summarizer(options);
                if (!this.fitsSummary(request, options, summary)) {
                    selection.oversized++;
                    continue;
                }
                const completion = await this.invoke(options, request, summary);
                calls += 1;
                if (!this.validSummary(completion, options.config))
                    throw new Error('Model returned an invalid or incomplete history summary');
                const { replacement, bytes, count } = this.memory(completion.text, source, 'summary');
                if (bytes >= Buffer.byteLength(JSON.stringify(source))) {
                    selection.unchanged++;
                    continue;
                }
                staged.splice(segment.start, segment.end - segment.start, replacement);
                this.events.emit('context.memory', { count, bytes, folded: false }, options.scope);
                replaced = true;
                break;
            }
            if (!replaced) {
                if (calls >= maximum) break;
                if (!(await this.exchange(staged, options, selection))) break;
                calls++;
            }
        }
        return calls;
    }

    /** L4: fold the oldest summaries into one memo. Failure here never blocks compaction. */
    private async collapse(staged: Message[], options: Compaction): Promise<boolean> {
        const indices = this.histories(staged);
        if (indices.length <= MERGE_SUMMARIES) return false;

        const selected = indices.slice(0, MERGE_SUMMARIES);
        const records = selected.map((index) => staged[index]!);
        const request: Message[] = [{ role: 'user', content: JSON.stringify(records) }];
        try {
            const summary = await this.summarizer(options);
            if (!this.fitsSummary(request, options, summary)) return false;
            const completion = await this.invoke(options, request, summary);
            if (!this.validSummary(completion, options.config)) return false;
            const { replacement, bytes, count } = this.memory(completion.text, records, 'memo');
            if (bytes >= Buffer.byteLength(request[0]!.content)) return false;
            for (let position = selected.length - 1; position >= 1; position -= 1)
                staged.splice(selected[position]!, 1);
            staged[selected[0]!] = replacement;
            this.events.emit('context.memory', { count, bytes, folded: true }, options.scope);
            return true;
        } catch {
            options.signal.throwIfAborted();
            return false;
        }
    }

    private async invoke(options: FitOptions, source: Message[], summary: Summary): Promise<Completion> {
        options.signal.throwIfAborted();

        const ignore: TextListener = () => {};
        const completion = await this.model.complete(
            summary.model,
            { system: options.pack.summary, messages: source, tools: [] },
            ignore,
            options.signal,
            summary.description,
            options.scope,
            'summary',
            1,
            options.usage,
        );
        options.signal.throwIfAborted();
        return completion;
    }

    private fitsSummary(request: Message[], options: FitOptions, summary: Summary) {
        return (
            this.estimate(options.pack.summary, [], request, summary.calibration) <= summary.limit &&
            this.bytes(request, []) <= MAXIMUM_BODY
        );
    }

    // The detached fit options own this lazy snapshot. A simultaneous branch
    // never inherits a sibling's selected model or its token calibration.
    private async summarizer(options: Compaction): Promise<Summary> {
        if (options.summary) return options.summary;
        const { config, signal, scope } = options;
        signal.throwIfAborted();
        const id = config.summarizer.model;
        let model = config.model;
        let description = options.description;
        const separate = id !== undefined && id !== config.model.id;
        if (separate) {
            // The connection and credential are shared, the primary model's
            // configured capabilities are not evidence about a different id.
            const { contextWindow, maxOutputTokens, maxInputTokens, modalities, ...connection } = model;
            model = { ...connection, protocol: description.protocol, id };
            description = await this.model.describe(model, signal, scope);
            signal.throwIfAborted();
        }
        const outputLimit = Math.min(
            description.maxOutputTokens ?? DEFAULT_SUMMARY_OUTPUT,
            config.context.summaryMaxTokens,
        );
        const limit = separate
            ? Math.max(
                  0,
                  Math.min(
                      description.maxInputTokens ?? Infinity,
                      (description.contextWindow ?? Infinity) - outputLimit,
                      this.limit(options.description, config),
                  ),
              )
            : this.limit(description, config);
        options.summary = {
            model,
            description: { ...description, maxOutputTokens: outputLimit },
            limit,
            calibration: separate ? { ratio: 3 } : options.calibration,
        };
        this.events.emit('context.summarizer', { model: model.id, limit, outputLimit }, scope);
        return options.summary;
    }

    private validSummary(completion: Completion, config: Configuration): boolean {
        return (
            completion.calls.length === 0 &&
            completion.text.trim().length > 0 &&
            (completion.stop === 'stop' || completion.stop === 'end_turn') &&
            Buffer.byteLength(completion.text) <= config.context.summaryMaxTokens * SUMMARY_BYTES_PER_TOKEN
        );
    }

    // Only the model selects excerpts. Check them against the corresponding
    // source and carry earlier verified excerpts forward even if a later model
    // omits them. A user message resembling a memory record is ordinary text.
    private memory(text: string, source: Message[], kind: NonNullable<Message['memory']>) {
        const value = this.json(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
        const structured = !!value && typeof value === 'object' && !Array.isArray(value);
        const record: Record<string, unknown> = structured ? { ...value } : { summary: text };
        const requested = Array.isArray(record.retain) ? record.retain.slice(0, 64) : [];
        delete record.retain;
        const pending = new Set<string>();
        for (const piece of requested) {
            if (
                typeof piece === 'string' &&
                piece.trim() &&
                piece.length <= 512 &&
                piece.isWellFormed() &&
                this.events.privacy.clean(piece) === piece
            )
                pending.add(piece);
        }
        const retain: string[] = [];
        for (const item of source) {
            if (item.memory) {
                const stored = this.json(item.content) as
                    { historyMemo?: { retain?: unknown }; historySummary?: { retain?: unknown } } | undefined;
                const previous = (stored?.historyMemo ?? stored?.historySummary)?.retain;
                if (Array.isArray(previous)) {
                    for (const piece of previous) {
                        if (typeof piece === 'string' && this.events.privacy.clean(piece) === piece) retain.push(piece);
                    }
                }
                continue;
            }
            const matches = Array.from(pending, (piece) => ({ piece, at: item.content.indexOf(piece) })).filter(
                (hit) => hit.at >= 0,
            );
            for (const { piece } of matches.sort((a, b) => a.at - b.at)) {
                retain.push(piece);
                pending.delete(piece);
            }
        }
        if (retain.length) record.retain = retain;
        const memo = kind === 'memo';
        const marker = memo ? { historyMemo: structured || retain.length ? record : text } : { historySummary: record };
        const replacement: Message = {
            role: 'user',
            memory: memo && source[0]?.memory === 'exchange' ? 'exchange' : kind,
            content: JSON.stringify(marker, (_key, v) => (typeof v === 'string' ? this.events.privacy.clean(v) : v)),
        };
        return { replacement, bytes: Buffer.byteLength(JSON.stringify(replacement)), count: retain.length };
    }

    private json(content: string): unknown {
        try {
            return JSON.parse(content);
        } catch {
            return undefined;
        }
    }

    private histories(messages: Message[]): number[] {
        // Folding across a pinned user message would move facts back in time.
        // Only merge contiguous records of the same kind, including prior memos.
        const indices: number[] = [];
        for (let index = 0; index < messages.length; index += 1) {
            const message = messages[index]!;
            if (!message.memory) {
                indices.length = 0;
                continue;
            }
            if (indices.length && (message.memory === 'exchange') !== (messages[index - 1]!.memory === 'exchange'))
                indices.length = 0;
            indices.push(index);
            if (indices.length > MERGE_SUMMARIES) break;
        }
        return indices;
    }

    /** Index of the first message pinned by the most recent user turns. */
    private boundary(messages: Message[], keepRecentTurns: number): number {
        if (keepRecentTurns <= 0) return messages.length;
        const users: number[] = [];
        for (let index = 0; index < messages.length; index += 1) {
            if (messages[index]!.role === 'user' && !messages[index]!.memory) users.push(index);
        }
        if (users.length === 0) return messages.length;
        const position = users.length - keepRecentTurns;
        return users[position > 0 ? position : 0]!;
    }

    private segmentList(messages: Message[], boundary: number): Segment[] {
        const segments: Segment[] = [];
        let start = 0;
        for (let index = 1; index <= boundary; index += 1) {
            if (index < boundary && (messages[index]!.role !== 'user' || messages[index]!.memory === 'exchange'))
                continue;
            segments.push({ start, end: index });
            start = index;
        }
        return segments;
    }

    private eligible(segment: Message[]): boolean {
        if (segment[0]?.role !== 'user' || segment[0].memory) return false;
        const last = segment[segment.length - 1];
        if (last?.role !== 'assistant' || (last.calls?.length ?? 0) > 0) return false;
        return !segment.some((message) => message.images?.length);
    }

    private leading(content: string, count: number): string {
        const raw = Buffer.from(content);
        if (raw.length <= count) return content;
        while (count > 0 && (raw[count]! & 0xc0) === 0x80) count--;
        return raw.toString('utf8', 0, count);
    }

    private trailing(content: string, count: number): string {
        const raw = Buffer.from(content);
        if (raw.length <= count) return content;
        let start = raw.length - count;
        while (start < raw.length && (raw[start]! & 0xc0) === 0x80) start++;
        return raw.toString('utf8', start);
    }
}
