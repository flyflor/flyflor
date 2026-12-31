import type { KernelEvent } from '../../docs/protocol/types';

// A turn can contain several public replies separated by model tool calls.
// The last one is reconciled with chat.start's result. Only public text is
// kept here, never the much larger diagnostic or shell payloads.
interface Display {
    span?: string;
    before: string;
    current: string;
    bytes: number;
    clipped: boolean;
    earlierClipped: boolean;
    commands: number;
    children: number;
    ms?: number;
}

export interface Page {
    display?: Display;
    events: KernelEvent[];
    gap: boolean;
}

export function reply(page: Page, result?: string) {
    const display = page.display;
    if (!display) return { text: result ?? '', clipped: false };
    const current = result ?? display.current;
    return {
        text: display.before && current ? display.before + '\n\n' + current : display.before || current,
        clipped: display.earlierClipped || (result === undefined && display.clipped),
    };
}

// Store events synchronously. Vue observes the array reference on each
// shallow-reactive turn, so publishing one snapshot per paint avoids parsing
// Markdown and forcing scroll layout for every single WebSocket fragment.
export class ViewBuffer {
    private readonly entries: { target: Page; bytes: number }[];
    private readonly dirty: Map<Page, Display>;
    private readonly encoder: TextEncoder;
    private readonly notify: () => void;
    private readonly schedule: (callback: () => void) => number;
    private readonly cancel: (handle: number) => void;
    private handle?: number;
    private bytes: number;
    public constructor(
        notify: () => void,
        schedule = (callback: () => void) => requestAnimationFrame(callback),
        cancel = (handle: number) => cancelAnimationFrame(handle),
    ) {
        this.notify = notify;
        this.schedule = schedule;
        this.cancel = cancel;
        this.entries = [];
        this.dirty = new Map();
        this.encoder = new TextEncoder();
        this.bytes = 0;
    }
    // Clone only once per paint. Put the published values in a fresh
    // snapshot so new fragments cannot mutate the page before the next paint.
    private pending(target: Page) {
        const queued = this.dirty.get(target);
        if (queued) return queued;
        const display: Display = target.display
            ? { ...target.display }
            : {
                  before: '',
                  current: '',
                  bytes: 0,
                  clipped: false,
                  earlierClipped: false,
                  commands: 0,
                  children: 0,
              };
        this.dirty.set(target, display);
        return display;
    }
    private record(display: Display, event: KernelEvent) {
        if (event.name === 'agent.child.started') display.children++;
        else if (event.name === 'exec.run.started') display.commands++;
        else if (event.name === 'agent.turn.finished') display.ms = event.data.ms;
        else if (event.name === 'agent.text.started' || event.name === 'agent.text.delta') {
            const limit = 1024 * 1024;
            if (display.span !== event.span) {
                display.span = event.span;
                if (display.current) display.before += (display.before ? '\n\n' : '') + display.current;
                display.earlierClipped ||= display.clipped;
                display.clipped = false;
                display.current = '';
            }
            if (event.name !== 'agent.text.delta' || display.clipped) return;
            const separator = display.before && !display.current ? 2 : 0;
            const bytes = separator + this.encoder.encode(event.data.text).byteLength;
            // Stop on a whole sanitized fragment. A later successful result
            // can still replace the final fragment group in full.
            if (display.bytes + bytes > limit) display.clipped = true;
            else {
                display.current += event.data.text;
                display.bytes += bytes;
            }
        }
    }
    public push(target: Page, event: KernelEvent) {
        const bytes = this.encoder.encode(JSON.stringify(event)).byteLength;
        target.events.push(event);
        this.entries.push({ target, bytes });
        this.record(this.pending(target), event);
        this.bytes += bytes;
        while (this.entries.length > 8192 || this.bytes > 12 * 1024 * 1024) {
            const entry = this.entries.shift()!;
            entry.target.events.shift();
            entry.target.gap = true;
            this.pending(entry.target);
            this.bytes -= entry.bytes;
        }
        this.handle ??= this.schedule(() => {
            this.handle = undefined;
            this.flush();
        });
    }
    public flush() {
        this.unschedule();
        if (!this.dirty.size) return;
        for (const [target, display] of this.dirty) {
            target.display = display;
            target.events = target.events.slice();
        }
        this.dirty.clear();
        this.notify();
    }
    public forget(target: Page) {
        for (let i = this.entries.length - 1; i >= 0; i--) {
            if (this.entries[i]!.target !== target) continue;
            this.bytes -= this.entries[i]!.bytes;
            this.entries.splice(i, 1);
        }
        target.events = [];
        target.display = undefined;
        this.dirty.delete(target);
        if (!this.dirty.size) this.unschedule();
    }
    public reset() {
        this.unschedule();
        this.entries.length = 0;
        this.bytes = 0;
        this.dirty.clear();
    }
    private unschedule() {
        if (this.handle !== undefined) this.cancel(this.handle);
        this.handle = undefined;
    }
}
