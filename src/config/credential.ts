import { open, lstat } from 'node:fs/promises';
import { Database } from 'bun:sqlite';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Component, Inject, Singleton } from '../container';
import { EventCenter, type Scope } from '../event';

// Only the installation config can select a reference. RPCs and project files never choose a credentials file.
@Component()
@Singleton()
export class Credential {
    @Inject() public events!: EventCenter;
    public constructor() {}
    public async lookup(provider: string, endpoint: string, scope: Scope, signal?: AbortSignal, home = homedir()) {
        const op = this.events.begin('resource.read', { resource: 'cc-switch' }, scope);
        try {
            signal?.throwIfAborted();
            const file = join(home, '.cc-switch', 'cc-switch.db');
            const stat = await lstat(file);
            if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) throw new Error();
            signal?.throwIfAborted();
            const source = new Database(file, { readonly: true, strict: true });
            try {
                source.run('PRAGMA trusted_schema = OFF');
                const rows = source
                    .query<{ settings_config: string }, [string]>(
                        "SELECT settings_config FROM providers WHERE app_type = 'openclaw' AND id = ? LIMIT 2",
                    )
                    .all(provider);
                if (rows.length !== 1 || Buffer.byteLength(rows[0].settings_config) > 1048576) throw new Error();
                const raw = rows[0].settings_config;
                const entry = JSON.parse(raw);
                if (entry.api !== 'openai-completions' || typeof entry.baseUrl !== 'string') throw new Error();
                const base = new URL(entry.baseUrl);
                if (base.protocol !== 'https:' || base.toString().replace(/\/+$/, '') !== endpoint) throw new Error();
                const key = entry.apiKey;
                if (typeof key !== 'string' || !key.trim() || key.length > 16384 || /[\r\n]/.test(key))
                    throw new Error();
                signal?.throwIfAborted();
                this.events.privacy.add(key);
                op.finish({ bytes: Buffer.byteLength(raw) });
                return key;
            } finally {
                source.close();
            }
        } catch {
            const error = new Error(
                'Unable to resolve model.switch. Check the CC Switch OpenClaw provider, endpoint and file permissions.',
            );
            op.fail(error, signal);
            signal?.throwIfAborted();
            throw error;
        }
    }
    public async read(reference: string, scope: Scope, signal?: AbortSignal, home = homedir()) {
        const op = this.events.begin('resource.read', { resource: 'dsh' }, scope);
        try {
            signal?.throwIfAborted();
            const source = await open(
                join(home, '.dsh', '.credentials.yaml'),
                constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
            );
            let raw: Buffer;
            try {
                const stat = await source.stat();
                if (
                    !stat.isFile() ||
                    stat.size > 1048576 ||
                    (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
                )
                    throw new Error();
                raw = await source.readFile({ signal });
                if (raw.length > 1048576) throw new Error();
            } finally {
                await source.close();
            }
            signal?.throwIfAborted();
            const document = Bun.YAML.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as {
                refs?: Record<string, unknown>;
            };
            if (!document?.refs || !Object.hasOwn(document.refs, reference)) throw new Error();
            const key = document.refs[reference];
            if (typeof key !== 'string' || !key.trim() || key.length > 16384 || /[\r\n]/.test(key)) throw new Error();
            this.events.privacy.add(key);
            op.finish({ bytes: raw.length });
            return key;
        } catch {
            const error = new Error(
                'Unable to resolve model.dsh. Check the local reference and private file permissions.',
            );
            op.fail(error, signal);
            signal?.throwIfAborted();
            throw error;
        }
    }
}
