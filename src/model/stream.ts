import { Component, Singleton } from '../container';
import type { ServerEvent } from './types';

@Component()
@Singleton()
export class Stream {
    public constructor() {}

    public async *events(response: Response, signal: AbortSignal): AsyncGenerator<ServerEvent> {
        if (!response.body) throw new Error('Model returned an empty response body');
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const abort = () => {
            void reader.cancel().catch(() => undefined);
        };
        signal.addEventListener('abort', abort, { once: true });
        let buffer = '';
        let data: string[] = [];
        let event = 'message';
        let size = 0;
        let total = 0;
        try {
            while (true) {
                signal.throwIfAborted();
                const chunk = await reader.read();
                signal.throwIfAborted();
                if (chunk.done) {
                    buffer += decoder.decode();
                    if (buffer.trim() || data.length > 0) throw new Error('Model stream ended inside an SSE event');
                    return;
                }
                total += chunk.value.byteLength;
                if (total > 33_554_432) throw new Error('Model stream exceeds 32 MiB');
                buffer += decoder.decode(chunk.value, { stream: true });
                let newline: number;
                while ((newline = buffer.indexOf('\n')) !== -1) {
                    let line = buffer.slice(0, newline);
                    buffer = buffer.slice(newline + 1);
                    if (line.endsWith('\r')) line = line.slice(0, -1);
                    size += Buffer.byteLength(line);
                    if (size > 1_048_576) throw new Error('Model SSE event exceeds one MiB');
                    if (line === '') {
                        if (data.length > 0) yield { event, data: data.join('\n') };
                        data = [];
                        event = 'message';
                        size = 0;
                    } else if (!line.startsWith(':')) {
                        const separator = line.indexOf(':');
                        const field = separator < 0 ? line : line.slice(0, separator);
                        let value = separator < 0 ? '' : line.slice(separator + 1);
                        if (value.startsWith(' ')) value = value.slice(1);
                        if (field === 'data') data.push(value);
                        else if (field === 'event') event = value;
                    }
                }
                if (Buffer.byteLength(buffer) > 1_048_576) throw new Error('Model SSE line exceeds one MiB');
            }
        } finally {
            signal.removeEventListener('abort', abort);
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
        }
    }

    public async json(response: Response, signal: AbortSignal): Promise<unknown> {
        if (!response.body) throw new Error('Model returned an empty response body');
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const abort = () => {
            void reader.cancel().catch(() => undefined);
        };
        signal.addEventListener('abort', abort, { once: true });
        let text = '';
        let bytes = 0;
        try {
            while (true) {
                signal.throwIfAborted();
                const chunk = await reader.read();
                signal.throwIfAborted();
                if (chunk.done) break;
                bytes += chunk.value.byteLength;
                if (bytes > 4_194_304) throw new Error('Model JSON response exceeds four MiB');
                text += decoder.decode(chunk.value, { stream: true });
            }
            text += decoder.decode();
            try {
                return JSON.parse(text) as unknown;
            } catch {
                throw new Error('Model returned invalid JSON');
            }
        } finally {
            signal.removeEventListener('abort', abort);
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
        }
    }
}
