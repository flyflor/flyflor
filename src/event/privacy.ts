// Protect values before delivery. Hold incomplete credential prefixes between pipe and provider chunks.
const markers = [
    'api_key',
    'apikey',
    'api-key',
    'accesskey',
    'access_key',
    'access-key',
    'secret',
    'password',
    'passwd',
    'token',
    'authorization',
    'cookie',
    'bearer',
    'basic',
    'sk-',
    'data:image',
    '--token',
    '--api-key',
    '--password',
    '--secret',
    '--access-key',
    'iVBORw0KGgo',
    '/9j/',
    'R0lGOD',
    'UklGR',
    'reasoning_content',
    '"PATH"',
    '"USERPROFILE"',
    '"HOME"',
    '"SHELL"',
    '"SystemRoot"',
];
// Wait for a delimiter only while a field could still be an assignment. A sentence
// about a token count, for example, must keep streaming without waiting for a newline.
const marker =
    /(?:api[_-]?key|access[_-]?key|secret|password|passwd|token|authorization|cookie|reasoning_content)["']?[ \t]*(?:[:=]|$)|--(?:token|api-key|password|secret|access-key)(?=[ \t]|$)|\bbearer(?=[ \t]|$)|\bbasic(?:[ \t]+[\w+/=]*)?$|\bsk-|data:image|iVBORw0KGgo|\/9j\/|R0lGOD|UklGR|"(?:PATH|USERPROFILE|HOME|SHELL|SystemRoot)"[ \t]*(?::|$)/i;
function prefix(text: string, count: number) {
    if (text.length <= count) return text;
    if (/[\ud800-\udbff]/.test(text[count - 1]!)) count--;
    return text.slice(0, count);
}
export class Privacy {
    private readonly secrets: Set<string>;
    public constructor() {
        this.secrets = new Set();
        for (const [key, value] of Object.entries(process.env)) {
            if (/(?:KEY|TOKEN|SECRET|CREDENTIAL|PASSWORD|AUTH|COOKIE)/i.test(key) && value && value.length >= 6)
                this.add(value);
        }
    }
    public add(value?: string) {
        if (value) this.secrets.add(value);
    }
    public clean(text: string): string {
        for (const secret of this.secrets) if (text.includes(secret)) text = text.replaceAll(secret, '[redacted]');
        if (/"(?:PATH|Path)"\s*:/.test(text) && /"(?:HOME|USERPROFILE|SHELL|SystemRoot)"\s*:/.test(text)) {
            text = text.replace(/^.*"(?:PATH|Path|HOME|USERPROFILE|SHELL|SystemRoot)"\s*:.*$/gm, '[environment]');
        }
        return text
            .replace(/(\b(?:authorization|cookie)[ \t]*:[ \t]*)[^\r\n]+/gi, '$1[redacted]')
            .replace(
                /("(?:PATH|Path|HOME|USERPROFILE|SHELL|SystemRoot)"[ \t]*:[ \t]*)"(?:\\.|[^"\\\n])*(?:"|$)/gm,
                '$1"[environment]"',
            )
            .replace(/\bBearer[ \t]+[\w.+/=-]+/gi, '[redacted]')
            .replace(/\bBasic[ \t]+([a-z0-9+/=]+)/gi, (match, value: string) =>
                Buffer.from(value, 'base64').includes(58) ? '[redacted]' : match,
            )
            .replace(
                /((?:api[_-]?key|password|passwd|secret|access[_-]?key|token|authorization|cookie|reasoning_content)["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\n])*(?:"|$)|'[^'\n]*(?:'|$)|[^\s,;}]+)/gim,
                '$1[redacted]',
            )
            .replace(
                /(--(?:token|api-key|password|secret|access-key)[ \t]+)(?:"[^"\n]*(?:"|$)|'[^'\n]*(?:'|$)|\S+)/gim,
                '$1[redacted]',
            )
            .replace(/\bsk-[a-z0-9_-]{6,}/gi, '[redacted]')
            .replace(/data:image\/[\w+.-]+;base64,[\w+/=]+/gi, '[image]')
            .replace(/(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)[A-Za-z0-9+/=]{12,}/g, '[image]')
            .replace(/(^|\n)[A-Z_][A-Z0-9_]*=[^\n]*/g, '$1[environment]');
    }
    public stream(write: (text: string) => void) {
        let pending = '',
            suppress = false,
            lineStart = true;
        const flush = (end: boolean) => {
            if (suppress) {
                const newline = pending.indexOf('\n');
                if (newline === -1) {
                    pending = '';
                    return;
                }
                pending = pending.slice(newline);
                suppress = false;
            }
            let cut = pending.length;
            if (!end) {
                const line = pending.lastIndexOf('\n') + 1;
                const tail = pending.slice(line);
                const index = tail.search(marker);
                if (index !== -1) cut = line + index;
                if ((lineStart || line > 0) && /^[A-Z_][A-Z0-9_]*(?:=|$)/.test(tail)) cut = line;
                if (/[\uD800-\uDBFF]$/.test(tail)) cut = Math.min(cut, pending.length - 1);
                const ending = tail.slice(-20).toLowerCase();
                for (const key of markers) {
                    const lower = key.toLowerCase();
                    for (let n = Math.min(ending.length, lower.length - 1); n > 0; n--) {
                        if (ending.endsWith(lower.slice(0, n))) {
                            if (key === 'sk-' && /\w/.test(tail[tail.length - n - 1] ?? '')) break;
                            cut = Math.min(cut, pending.length - n);
                            break;
                        }
                    }
                }
                // Keep a word boundary across fragments so the tail of “task-...” never
                // looks like the beginning of a standalone key.
                const boundary = (index: number) =>
                    index && /\w/.test(pending[index - 1]!) && /^(?:s$|sk$|sk-|$)/i.test(pending.slice(index))
                        ? index - 1
                        : index;
                cut = boundary(cut);
                // A marker may itself occur inside a registered secret.
                for (const secret of this.secrets) {
                    let i = pending.indexOf(secret[0]!, Math.max(0, cut - secret.length + 1));
                    while (i !== -1 && i < cut) {
                        if (pending.startsWith(secret, i) || secret.startsWith(pending.slice(i))) {
                            cut = boundary(i);
                            break;
                        }
                        i = pending.indexOf(secret[0]!, i + 1);
                    }
                }
            }
            if (cut) {
                const chunk = pending.slice(0, cut);
                pending = pending.slice(cut);
                lineStart = chunk.endsWith('\n');
                write(this.clean(chunk));
            }
            if (pending.length > 16384) {
                write('[redacted]');
                suppress = true;
                pending = '';
            }
        };
        return {
            push: (value: string) => {
                pending += value;
                flush(false);
            },
            end: (truncated = false) => {
                if (truncated && pending) {
                    write('[redacted]');
                    pending = '';
                } else flush(true);
            },
        };
    }
    public preview(value: string, count: number): string {
        return prefix(this.clean(value), count);
    }
    public data(value: unknown): unknown {
        if (typeof value === 'string') return this.preview(value, 8192);
        if (Array.isArray(value))
            return value
                .slice(0, 128)
                .map((item) => (typeof item === 'string' ? prefix(this.clean(item), 512) : this.data(item)));
        if (!value || typeof value !== 'object') return value;
        const clean: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            clean[key] =
                /^(?:api[_-]?key|password|secret|token|authorization|cookie|reasoning_content|env|base64)$/i.test(key)
                    ? '[redacted]'
                    : this.data(item);
        }
        return clean;
    }
}
